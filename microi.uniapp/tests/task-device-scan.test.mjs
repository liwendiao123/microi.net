import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { parseTaskDeviceQr, resolveTaskDeviceScan } from '../src/tenants/xjy/task-device-scan.mjs'

const deviceId = '4bfa713c-50b4-4244-981b-e5eaac8ff734'
const deviceQr = `https://qr2xcx.jifulii.com?shebeiId=${deviceId}`
const taskId = 'installation-task'
const authorization = { ParentSysMenuId: 'task-menu', ParentFieldId: 'child-field', ParentRowId: taskId }
const primaryRow = { Id: 'installation-detail', ShouhouDDID: taskId, KehuSBID: deviceId }
const legacyRow = { Id: 'legacy-detail', ShouhouDDID: taskId, KehuSBID: '', DingdanID: 'order-1', ShebeiBH: '00027' }
const taskRecord = { Id: taskId, TenantId: 'merchant-1', KehuID: 'customer-1', DingdanID: 'order-1' }
const deviceRecord = { ...taskRecord, Id: deviceId, ShebeiBH: '00027' }

test('识别现有设备标签、带报修码的标签和纯档案 Id', () => {
  const ulid = '01M346M238FDBCX1WH03E13C7K'
  for (const [input, expected] of [
    [deviceQr, deviceId],
    [`${deviceQr}&repairCode=${'a'.repeat(64)}`, deviceId],
    [deviceId, deviceId],
    [ulid, ulid]
  ]) assert.equal(parseTaskDeviceQr(input), expected)

  for (const input of [
    'https://other.example/?shebeiId=' + deviceId,
    `${deviceQr}&shebeiId=${ulid}`,
    deviceQr.replace(deviceId, '%'),
    '167394384529831',
    ''
  ]) assert.equal(parseTaskDeviceQr(input), '')
})

test('扫码查询当前工单的全部明细范围，唯一命中只发一次请求', async () => {
  const rows = [
    { ...primaryRow, Id: 'filter-detail', ShouhouDDID: 'filter-task' },
    ...Array.from({ length: 40 }, (_, index) => ({ Id: `unrelated-${index}`, ShouhouDDID: taskId, KehuSBID: 'other-device' })),
    primaryRow
  ]
  const calls = []
  const result = await resolveTaskDeviceScan(taskId, deviceId, authorization, {
    getRows(table, params) {
      calls.push({ table, params })
      return rows.filter((row) => params._Where.every((condition) => row[condition.Name] === condition.Value)).slice(0, params._PageSize)
    },
    getDeviceMenuId() { assert.fail('唯一命中无需查询客户设备档案') }
  })
  assert.deepEqual(result, { state: 'matched', device: primaryRow })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].table, 'diy_shouhousp')
  assert.equal(calls[0].params._TableChildAuth, authorization)
  assert.equal(calls[0].params._PageIndex, 1)
  assert.equal(calls[0].params._PageSize, 2)
  assert.deepEqual(calls[0].params._Where, [
    { Name: 'ShouhouDDID', Type: '=', Value: taskId },
    { Name: 'KehuSBID', Type: '=', Value: deviceId }
  ])
})

test('子表未授权、查询失败或返回跨工单明细时停止匹配', async () => {
  const blocked = {
    getRows() { assert.fail('授权上下文缺失时禁止查询') },
    getDeviceMenuId() { assert.fail('子表失败时禁止按档案兜底') }
  }
  for (const auth of [null, { ...authorization, ParentRowId: 'different-task' }]) {
    await assert.rejects(resolveTaskDeviceScan(taskId, deviceId, auth, blocked), /权限/)
  }
  const denied = new Error('无访问权限')
  await assert.rejects(resolveTaskDeviceScan(taskId, deviceId, authorization, {
    ...blocked,
    async getRows() { throw denied }
  }), denied)
  await assert.rejects(resolveTaskDeviceScan(taskId, deviceId, authorization, {
    ...blocked,
    getRows: () => [{ ...primaryRow, ShouhouDDID: 'different-task' }]
  }), /当前任务不一致/)
})

test('任务设备授权查询可定位未回传客户设备 Id 的子表明细', async () => {
  const row = { Id: primaryRow.Id, ShouhouDDID: taskId }
  const adapter = {
    getRows(table, params) {
      assert.equal(table, 'diy_shouhousp')
      assert.deepEqual(params._Where.at(-1), { Name: 'KehuSBID', Type: '=', Value: deviceId })
      return [row]
    },
    getDeviceMenuId() { assert.fail('授权查到唯一明细后无需回查设备档案') }
  }
  assert.deepEqual(await resolveTaskDeviceScan(taskId, deviceId, authorization, adapter), { state: 'matched', device: row })
  assert.deepEqual(await resolveTaskDeviceScan(taskId, deviceId, authorization, {
    ...adapter,
    getRows: () => [{ ...row, KehuSBID: 'different-device' }]
  }), { state: 'conflict' })
})

test('历史明细仅在同商家同客户订单内按原编号唯一匹配', async () => {
  async function lookup({ legacy = [legacyRow], device = deviceRecord, direct = [], deviceMenuId = 'device-menu' } = {}) {
    return resolveTaskDeviceScan(taskId, deviceId, authorization, {
      getDeviceMenuId: () => deviceMenuId,
      getRows(table, params) {
        if (table === 'Diy_ShouhouDD') {
          assert.equal(params._SysMenuId, authorization.ParentSysMenuId)
          return [taskRecord]
        }
        if (table === 'Diy_KehuSB') {
          assert.equal(params._SysMenuId, deviceMenuId)
          return [device]
        }
        assert.equal(params._TableChildAuth, authorization)
        if (params._Where.some(({ Name }) => Name === 'KehuSBID')) return direct
        assert.deepEqual(params._Where.map(({ Value }) => Value), [taskId, '00027', 'order-1'])
        return legacy
      }
    })
  }

  assert.deepEqual(await lookup(), { state: 'matched', device: legacyRow })
  assert.deepEqual(await lookup({ legacy: [] }), { state: 'notFound' })
  assert.deepEqual(await lookup({ deviceMenuId: '' }), { state: 'unverified' })
  for (const change of [{ TenantId: 'other' }, { KehuID: 'other' }, { DingdanID: 'other' }]) {
    assert.deepEqual(await lookup({ device: { ...deviceRecord, ...change } }), { state: 'notFound' })
  }
  assert.deepEqual(await lookup({ legacy: [{ ...legacyRow, KehuSBID: 'different-device' }] }), { state: 'conflict' })
  assert.deepEqual(await lookup({ legacy: [{ ...legacyRow, ShebeiBH: '27' }] }), { state: 'conflict' })
  assert.deepEqual(await lookup({ legacy: [legacyRow, { ...legacyRow, Id: 'duplicate' }] }), { state: 'multiple' })
  assert.deepEqual(await lookup({ direct: [primaryRow, { ...primaryRow, Id: 'duplicate' }] }), { state: 'multiple' })
})

test('历史明细的关联字段隐藏时由服务端确认该明细尚未关联设备', async () => {
  const row = { Id: legacyRow.Id, ShouhouDDID: taskId }
  for (const confirmed of [true, false]) {
    const calls = []
    const result = await resolveTaskDeviceScan(taskId, deviceId, authorization, {
      getDeviceMenuId: () => 'device-menu',
      getRows(table, params) {
        if (table === 'Diy_ShouhouDD') return [taskRecord]
        if (table === 'Diy_KehuSB') return [deviceRecord]
        calls.push(params._Where)
        if (calls.length === 1) return []
        if (calls.length === 2) return [row]
        return confirmed ? [row] : []
      }
    })
    assert.deepEqual(calls[2].slice(-3), [
      { Name: 'Id', Type: '=', Value: row.Id },
      { Name: 'KehuSBID', Type: '=', Value: null, GroupStart: true },
      { Name: 'KehuSBID', Type: '=', Value: '', AndOr: 'OR', GroupEnd: true }
    ])
    assert.deepEqual(result, confirmed ? { state: 'matched', device: row } : { state: 'conflict' })
  }
})

const pageSource = readFileSync(new URL('../src/pages/task/devices.vue', import.meta.url), 'utf8')
const pageScript = pageSource.match(/<script>([\s\S]*?)<\/script>/)[1]
  .replace(/^import .+$/gm, '')
  .replace('export default {', '({') + ')'

function loadPage({ scanCode, loadDevice }) {
  const routes = []
  const toasts = []
  const page = runInNewContext(pageScript, {
    MciListFilterField: {},
    themeMixin: {},
    listReturnMixin: {},
    parseTaskDeviceQr,
    loadScannedTaskDevice: loadDevice,
    uni: { scanCode, showToast: (entry) => toasts.push(entry.title) }
  })
  const instance = {
    taskId,
    taskType: '旧类型',
    task: { type: '安装' },
    scanAvailable: true,
    scanPhase: '',
    scanRequestId: 0,
    tableChildAuth: authorization,
    mciNavigateToDetail: (url) => routes.push(url),
    keyword: '原搜索',
    serviceStatus: 'unfinished',
    ...page.methods
  }
  return { page, instance, routes, toasts }
}

test('页面合并连续点击，打开对应类型的原处理页并保留筛选', async () => {
  let camera
  let queryCount = 0
  const { page, instance, routes, toasts } = loadPage({
    scanCode(options) { camera = options },
    loadDevice(currentTaskId, scannedDeviceId, auth) {
      assert.equal(currentTaskId, taskId)
      assert.equal(scannedDeviceId, deviceId)
      assert.equal(auth, authorization)
      queryCount += 1
      return { state: 'matched', device: primaryRow }
    }
  })
  const lookup = instance.scanDevice()
  page.onHide.call(instance)
  await instance.scanDevice()
  assert.equal(camera.onlyFromCamera, true)
  camera.success({ result: deviceQr })
  await lookup
  assert.equal(queryCount, 1)
  assert.deepEqual(routes, [`/pages/task/device?id=${primaryRow.Id}&taskId=${taskId}&taskType=${encodeURIComponent('安装')}`])
  assert.equal(instance.keyword, '原搜索')
  assert.equal(instance.serviceStatus, 'unfinished')
  assert.deepEqual(toasts, [])

  instance.task = { type: '换芯+保养' }
  const nextLookup = instance.scanDevice()
  camera.success({ result: deviceQr })
  await nextLookup
  assert.equal(routes[1], `/pages/task/device?id=${primaryRow.Id}&taskId=${taskId}&taskType=${encodeURIComponent('换芯+保养')}`)
})

test('取消扫码无提示，离开设备列表后忽略迟到的查询结果', async () => {
  let resolveLookup
  const { page, instance, routes, toasts } = loadPage({
    scanCode: (options) => options.fail({ errMsg: 'scanCode:fail cancel' }),
    loadDevice: () => new Promise((resolve) => { resolveLookup = resolve })
  })
  await instance.scanDevice()
  assert.equal(instance.scanPhase, '')
  assert.deepEqual(toasts, [])

  const active = loadPage({
    scanCode: (options) => options.success({ result: deviceQr }),
    loadDevice: () => new Promise((resolve) => { resolveLookup = resolve })
  })
  const pending = active.instance.scanDevice()
  await Promise.resolve()
  page.onHide.call(active.instance)
  resolveLookup({ state: 'matched', device: primaryRow })
  await pending
  assert.deepEqual(active.routes, [])
  assert.deepEqual(routes, [])
  assert.equal(active.instance.scanPhase, '')
})
