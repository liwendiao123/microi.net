import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { createMicroiV8 } from '../src/utils/microi.v8.js'

const source = file => fs.readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
const actions = source('tenants/xjy/row-actions.js')
const tableChildAuth = { ParentSysMenuId: 'parent-menu', ParentTableRowId: 'parent-row', FieldId: 'child-field' }
const actor = { Id: 'employee', Name: '姓名', Account: 'account', Avatar: 'avatar' }

function fixture(related, replies = []) {
  const calls = [], invalidations = [], tips = []
  const V8 = createMicroiV8({
    apiBase: 'https://fixture.invalid', osClient: 'xjy', appendOsClientQuery: true,
    requestAdapter: async request => {
      calls.push(request)
      const reply = replies.shift()
      if (reply instanceof Error) throw reply
      return reply || { statusCode: 200, data: { Code: 1, Data: { Id: request.data.RequestId } } }
    }
  })
  const sandbox = vm.createContext({
    V8, removeCachePrefix: key => invalidations.push(key),
    uni: { showLoading() {}, hideLoading() {}, showToast({ title }) { tips.push(title) } }
  })
  vm.runInContext(actions.slice(actions.indexOf('const MENU_IDS'), actions.indexOf('export default')).replace(/export /g, ''), sandbox)
  const list = source(related ? 'components/mci-business-related-list/mci-business-related-list.vue' : 'pages/business/list.vue')
  const page = {
    currentUser: actor, menuId: related ? '' : 'visits-menu', childMenuId: 'child-menu',
    tableChildAuth: related ? tableChildAuth : undefined, activeRow: { Id: 'visit-1' },
    actionInput: '  需再次回访  ', actionSubmitting: false, config: {}, loadData() {}, loadRelatedMetrics() {}
  }
  for (const method of ['submitActionInput', 'runRowAction']) {
    const start = list.indexOf('    async ' + method + '(')
    assert.ok(start >= 0)
    const end = list.indexOf('\n    },', start)
    Object.assign(page, vm.runInContext('({' + list.slice(start, end) + '\n    }})', sandbox))
  }
  page.activeAction = sandbox.getBusinessRowActions('visits', page.activeRow, actor).find(item => item.key === 'visit-message')
  assert.equal(page.activeAction.label, '留言')
  return { page, calls, tips, invalidations, execute: sandbox.executeBusinessRowAction }
}

for (const related of [false, true]) {
  test((related ? '关联列表' : '跟进列表') + '留言使用受保护的评论接口，响应丢失后重试只产生一个提交编号', async () => {
    const { page, calls, tips, invalidations } = fixture(related, [
      new Error('响应中断'), { statusCode: 200, data: { Code: 1, Data: { Reused: true } } }
    ])
    await page.submitActionInput()
    assert.deepEqual(tips, ['响应中断'])
    assert.ok(page.activeAction)
    assert.equal(page.actionInput.trim(), '需再次回访')
    assert.equal(invalidations.length, 0)
    await page.submitActionInput()
    assert.equal(calls.length, 2)
    const first = calls[0]
    assert.equal(first.method, 'POST')
    assert.equal(first.url, 'https://fixture.invalid/api/FormEngine/AddFormComment?OsClient=xjy')
    assert.match(first.data.RequestId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    assert.deepEqual(structuredClone(first.data), {
      ParentFormEngineKey: 'Diy_GenjinJL', ParentTableRowId: 'visit-1', Content: '需再次回访',
      _SysMenuId: related ? 'child-menu' : 'visits-menu', RequestId: first.data.RequestId,
      ...(related ? { _TableChildAuth: tableChildAuth } : {})
    })
    assert.deepEqual(first.data, calls[1].data)
    assert.deepEqual(invalidations, ['module:'])
    assert.equal(page.activeAction, null)
    assert.equal(page.actionInput, '')
    assert.equal(tips.at(-1), '留言成功')
  })
}

test('空白、超长和缺少记录编号的留言在发送前拦截', async () => {
  const { execute, calls } = fixture(false)
  for (const input of ['', '  ', null, '字'.repeat(20001)]) {
    await assert.rejects(execute('visit-message', { Id: 'visit-1' }, input, actor), /留言内容/)
  }
  await assert.rejects(execute('visit-message', {}, '跟进', actor), /编号/)
  assert.equal(calls.length, 0)
})

test('评论未启用、缺少父表绑定和拒绝访问时保留输入、展示原因且不另写日志', async () => {
  const { calls, tips, invalidations, page } = fixture(false, [
    { statusCode: 200, data: { Code: 0, Msg: '当前表未启用数据评论。' } },
    { statusCode: 200, data: { Code: 0, DataAppend: { DataCommentUnavailableMessage: '缺少父表绑定' } } },
    { statusCode: 403, data: { Code: 0, Msg: '当前记录不可访问' } }
  ])
  for (let i = 0; i < 3; i++) await page.submitActionInput()
  assert.deepEqual(tips, ['当前表未启用数据评论。', '缺少父表绑定', '当前记录不可访问'])
  assert.equal(page.actionInput.trim(), '需再次回访')
  assert.equal(calls.length, 3)
  assert.ok(calls.every(req => new URL(req.url).pathname === '/api/FormEngine/AddFormComment'))
  assert.deepEqual(invalidations, [])
})

test('修改内容、记录或作者后重新编号，成功后相同内容也允许再次留言', async () => {
  const { calls, execute } = fixture(false, Array.from({length: 3}, () => new Error('中断')))
  const context = { action: {}, menuId: 'visits-menu' }
  const send = (id, input, user) => execute('visit-message', { Id: id }, input, user, context)
  await assert.rejects(send('1', 'A', actor))
  await assert.rejects(send('1', 'B', actor))
  await assert.rejects(send('2', 'B', actor))
  await send('2', 'B', { Id: 'other' })
  await send('2', 'B', { Id: 'other' })
  assert.equal(new Set(calls.map(item => item.data.RequestId)).size, 5)
})
