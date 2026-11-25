import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const targets = process.argv.slice(2)
assert.ok(targets.length, 'Pass each demo as language=http://127.0.0.1:port')

for (const target of targets) {
  const split = target.indexOf('=')
  assert.ok(split > 0, `Invalid demo target ${target}`)
  const language = target.slice(0, split)
  const base = new URL(target.slice(split + 1))
  let ready = false
  for (let attempt = 0; attempt < 40; attempt++) {
    const response = await fetch(new URL('/readyz', base), { signal: AbortSignal.timeout(1000) }).catch(() => null)
    if (response?.ok && (await response.json()).status === 'ready') {
      ready = true
      break
    }
    await delay(250)
  }
  assert.ok(ready, `${language} demo is not ready`)

  const tenant = `fixture-${randomUUID()}`
  const otherTenant = `fixture-${randomUUID()}`
  const form = { FormEngineKey: 'demo_records', _SysMenuId: 'fixture-menu' }
  const credentials = (current = tenant) => ({
    authorization: `Bearer fixture-${current}`, osclient: current, did: 'grpc-fixture-terminal',
  })
  async function call(operation, params, headers = credentials(), wanted = 200) {
    const route = operation.startsWith('/') ? operation : `/form/${operation}`
    const response = await fetch(new URL(route, base), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(12000),
    })
    const text = await response.text()
    const value = text ? JSON.parse(text) : null
    assert.equal(response.status, wanted, `${language}/${operation} ${JSON.stringify(value)}`)
    return { value, headers: response.headers }
  }

  const unauthenticated = await call('GetTableData', form, { osclient: tenant }, 502)
  assert.equal(unauthenticated.value.grpcStatus, 16, `${language} ${JSON.stringify(unauthenticated.value)}`)
  assert.equal((await call('GetTableData', form, { ...credentials(), authorization: 'Bearer wrong' }, 502)).value.grpcStatus, 7)
  assert.equal((await call('GetTableData', { ...form, OsClient: otherTenant }, credentials(), 502)).value.grpcStatus, 3)
  await call('SystemSettings', form, credentials(), 404)

  const anonymous = { osclient: tenant, did: 'grpc-fixture-terminal' }
  const login = { Account: 'fixture-user', Pwd: 'fixture-password', Action: 'Logout' }
  const session = await call('/engine/Login', login, anonymous)
  assert.equal(session.value.code, 1)
  assert.equal(session.headers.get('authorization'), credentials().authorization)
  assert.equal((await call('/engine/Login', { ...login, Pwd: 'wrong' }, anonymous)).value.code, 0)
  assert.equal((await call('/engine/Login', login, { osclient: tenant }, 502)).value.grpcStatus, 3)
  assert.equal((await call('/engine/RefreshToken', {})).value.data, 'RefreshToken')
  assert.equal((await call('/engine/Logout', {})).value.data, 'Logout')
  const keyCall = await call('/engine/Invoke', { route: 'fixture-echo', json: '{"Name":"语言支持"}' }, anonymous)
  assert.equal(keyCall.value.data.key, 'fixture-echo')
  assert.equal(keyCall.value.data.body.Name, '语言支持')
  assert.equal((await call('/engine/Invoke', { route: '/fixture/echo', method: 'GET', query: { name: 'a+b&c' } })).value.data, 'a+b&c')
  assert.equal((await call('/engine/Invoke', { route: 'fixture-private' }, anonymous, 502)).value.grpcStatus, 16)
  for (const route of ['fixture-stopped', 'fixture-disabled']) {
    assert.equal((await call('/engine/Invoke', { route })).value.code, 0)
  }
  for (const [route, status] of Object.entries({
    'fixture-file': 9, 'fixture-key-conflict': 5, 'fixture-unavailable': 14,
    '/api/ApiEngine/Run': 5, '/api/Protocol/Details': 5,
    'https://example.com/api/Protocol/Details': 3, '/../api/Protocol/Details': 3,
  })) {
    assert.equal((await call('/engine/Invoke', { route, method: route.endsWith('Details') ? 'GET' : 'POST', json: '{}' },
      credentials(), 502)).value.grpcStatus, status)
  }
  const controller = '/controller/Invoke'
  assert.equal((await call(controller, { route: '/api/Protocol/Details', method: 'GET', query: { name: '控制器' } })).value.data, '控制器')
  assert.equal((await call(controller, { route: '/api/Protocol/Batch', json: '[{},{}]' })).value.data, 2)
  assert.equal((await call(controller, { route: '/api/Protocol/Raw', json: '{}' }, credentials(), 502)).value.grpcStatus, 9)
  assert.equal((await call(controller, { route: '/api/Protocol/File', method: 'GET' }, credentials(), 502)).value.grpcStatus, 9)
  assert.equal((await call(controller, { route: '/api/Protocol/Limited', json: JSON.stringify({ name: 'x'.repeat(128) }) },
    credentials(), 502)).value.grpcStatus, 8)
  assert.equal((await call(controller, { route: '/api/Protocol/Details', method: 'GET', query: { OsClient: otherTenant } },
    credentials(), 502)).value.grpcStatus, 3)
  assert.equal((await call(controller, { route: '/api/SysUser/Login', json: JSON.stringify(login) }, anonymous)).value.code, 1)

  const added = await call('AddFormData', { ...form, Name: '初始记录' })
  assert.equal(added.value.code, 1)
  assert.equal(added.headers.get('authorization'), credentials().authorization)
  const record = { ...form, Id: added.value.data.id }
  try {
    assert.equal((await call('GetFormData', record)).value.data.name, '初始记录')
    assert.equal((await call('GetFormData', record, credentials(otherTenant))).value.code, 2)
    assert.equal((await call('GetTableData', form)).value.data.length, 1)
    assert.equal((await call('GetTableDataCount', form)).value.data, 1)
    assert.equal((await call('UptFormData', { ...record, Name: '已更新' })).value.code, 1)
    assert.equal((await call('GetFormData', record)).value.data.name, '已更新')
  } finally {
    assert.equal((await call('DelFormData', record)).value.code, 1)
  }
  assert.equal((await call('GetFormData', record)).value.code, 2)
  assert.equal((await call('GetTableDataCount', form)).value.data, 0)
  console.log(`${language}: HTTP/2 login, API Engine, Controller, FormEngine CRUD and transport boundaries passed`)
}
