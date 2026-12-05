import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createHash } from 'node:crypto'

const source = readFileSync(new URL('../src/tenants/xjy/api-engines/shenqing-shouhou.js', import.meta.url), 'utf8')
const photoDeviceId = '50f37a2c-14b8-4227-bfc7-01fdf2f4c4a7'
const signedCode = '37'.repeat(32)
const requestId = 'repair-request-001'
const sha256 = value => createHash('sha256').update(value).digest('hex')

// 执行真实接口正文，只替换持久化边界；不创建线上任务或修改设备状态。
export function submit(params = {}, overrides = {}, rows = {}) {
  const writes = []
  const orderReads = []
  const device = { Id: 'device-1', KehuID: 'customer-1', TenantId: 'tenant-1', KehuZHID: 'user-1', DingdanID: 'order-1', ...rows.device }
  const customer = { Id: 'customer-1', LianxiR: '普通客户联系人', LianxiDH: '13800000000', ...rows.customer }
  const V8 = {
    OsClient: 'xjy',
    Cache: { SetIfNotExists: () => true },
    Param: { KehuSBID: device.Id, ...params },
    CurrentUser: { Id: 'user-1', Level: 1 },
    Method: { NewGuid: () => 'task-1' },
    EncryptHelper: { Sha256Hex: sha256 },
    DbTrans: { FromSql: sql => ({ AddInParameter() { return this }, First: () => {
      if (sql.includes('FROM Diy_KehuSB')) return { Id: device.Id }
      if (sql.includes('FROM sys_user')) return rows.reporter === undefined ? { Name: '扫码报修人', Phone: '13700000000' } : rows.reporter
      return rows.activeTask || null
    } }) },
    ApiEngine: { Run: () => ({ Code: 1, Data: { ShouhouRYID: 'service-1' } }) },
    FormEngine: {
      GetFormData(table, query) {
        const FormEngineKey = typeof table === 'string' ? table : table.FormEngineKey
        if (FormEngineKey === 'Diy_KehuSB') return { Code: 1, Data: device }
        if (FormEngineKey === 'Diy_Kehu') return { Code: 1, Data: customer }
        if (['Diy_Dingdan', 'Diy_DingdanSP'].includes(FormEngineKey)) {
          orderReads.push({ table: FormEngineKey, ...query })
          const row = FormEngineKey === 'Diy_Dingdan' ? rows.order : rows.orderItem
          if (row && query._Where.every(([field, , value]) => row[field] === value)) return { Code: 1, Data: row }
        }
        if (FormEngineKey === 'Diy_ShouhouDD' && query?._Where?.[0]?.[2] === rows.receipt?.key && rows.receipt) {
          return { Code: 1, Data: rows.receipt.task }
        }
        return { Code: 2 }
      },
      AddFormData(request,row) { writes.push(typeof request==='string'?{FormEngineKey:request,...row}:request); return { Code: 1 } },
      UptFormData() { return { Code: 1 } }
    },
    ...overrides
  }
  const result = new Function('V8', 'DateNow', 'DateAdd', source)(V8, () => '2026-11-05 12:00', () => '2026-11-05 16:00')
  return { result, writes, orderReads, task: writes.find((row) => row.FormEngineKey === 'Diy_ShouhouDD')?._RowModel }
}

test('报修联系人写入安装字段，普通客户联系方式保持独立', () => {
  const { result, task, writes } = submit({ AnzhuangLXR: '本次安装联系人', AnzhuangLXRDH: '13900000000' })
  assert.equal(result.Code, 1)
  assert.equal(result.Data.TaskId, 'task-1')
  assert.equal(task.AnzhuangLXR, '本次安装联系人')
  assert.equal(task.AnzhuangLXRDH, '13900000000')
  assert.equal(task.KehuLXRR, '普通客户联系人')
  assert.equal(task.KehuDH, '13800000000')
  assert.equal(task.KehuSBID, 'device-1')
  assert.equal(task.DingdanID, 'order-1')
  assert.equal(task.ShouhouRYID, 'service-1')
  assert.equal(writes.length, 3)
  assert.equal(writes[2].TaskId, 'task-1')
  assert.equal(task.TaskSource, 'CustomerRepair')
})

test('旧版平铺与 _RowModel 联系参数均能生成安装联系快照', () => {
  for (const legacy of [{ KehuLXR: '旧版联系人', KehuDH: '13900000000' }, { KehuLXRR: '旧版联系人', KehuDH: '13900000000' }]) {
    for (const params of [legacy, { _RowModel: legacy }]) {
      const { task } = submit(params)
      assert.equal(task.AnzhuangLXR, '旧版联系人')
      assert.equal(task.AnzhuangLXRDH, '13900000000')
    }
  }
})

test('新安装字段优先于旧字段，显式空电话不会回退普通客户电话', () => {
  for (const params of [
    { AnzhuangLXR: '上门联系人', AnzhuangLXRDH: '', KehuLXR: '普通联系人', KehuDH: '13800000000' },
    { _RowModel: { AnzhuangLXR: '上门联系人', AnzhuangLXRDH: '', KehuLXRR: '普通联系人', KehuDH: '13800000000' } }
  ]) {
    const { task } = submit(params)
    assert.equal(task.AnzhuangLXR, '上门联系人')
    assert.equal(task.AnzhuangLXRDH, '')
    assert.equal(task.KehuLXRR, '普通联系人')
    assert.equal(task.KehuDH, '13800000000')
  }
})

test('未登录与无设备权限的请求仍拒绝且不写任务', () => {
  for (const CurrentUser of [null, { Id: 'other-user', Level: 1 }]) {
    const { result, writes } = submit({ AnzhuangLXR: '上门联系人' }, { CurrentUser })
    assert.equal(result.Code, 0)
    assert.equal(writes.length, 0)
  }
})

test('阶段负责人解析失败时保持失败，不写任务', () => {
  const { result, writes } = submit({}, { ApiEngine: { Run: () => ({ Code: 0, Msg: '负责人不可用' }) } })
  assert.equal(result.Code, 0)
  assert.equal(writes.length, 0)
})

const photoDevice = {
  Id: photoDeviceId, ShebeiBH: '117395395558986', ShebeiXH: 'FY-T2PRO', ShebeiZT: '待安装',
  ShebeiEWMPath: '/test/device-label.png', AnzhuangWZ: '梅山街道七星南路169号宁波大学(梅山校区)'
}
const newUser = { Id: 'new-user', Level: 1, TenantId: 'tenant-1' }
function scanSettings(Mode, Code = '', CustomerId = 'customer-1') {
  const policy = {
    Mode, Code, CustomerId, TenantId: 'tenant-1',
    InstallationAddress: photoDevice.AnzhuangWZ, Region: ['浙江省', '宁波市', '北仑区']
  }
  return { ServerPrivateSettings: { [`Repair.Scan.${photoDeviceId}`]: JSON.stringify(policy) } }
}

test('图示旧码按设备开放，扫码预览只返回报修字段', () => {
  const params = { Action: 'ScanPreview', RepairDeviceId: photoDeviceId }
  assert.equal(submit(params, { CurrentUser: newUser }, { device: photoDevice }).result.Code, 0)
  const rows = { device: photoDevice, customer: { Chengshi: '["浙江省","宁波市","鄞州区"]', XiangxiDZ: '潘火街道金信路中物科技园' } }
  const { result, writes } = submit(params, { CurrentUser: newUser, SysConfig: scanSettings('LegacyPublic') }, rows)
  assert.equal(result.Code, 1)
  assert.deepEqual(result.Data, {
    Id: photoDeviceId, ShebeiXH: 'FY-T2PRO', ShebeiBH: '117395395558986',
    Region: ['浙江省', '宁波市', '北仑区'], Address: photoDevice.AnzhuangWZ
  })
  assert.equal(writes.length, 0)
})

test('仅已授权设备能读取与当前安装点匹配的地区，地区配置不授予报修权限', () => {
  const params = { Action: 'ScanPreview', RepairDeviceId: photoDeviceId }
  const regionKey = `Repair.Region.${photoDeviceId}`
  const region = { TenantId: 'tenant-1', CustomerId: 'customer-1', InstallationAddress: photoDevice.AnzhuangWZ, Region: ['浙江省', '宁波市', '北仑区'] }
  const settings = { ServerPrivateSettings: { [regionKey]: JSON.stringify(region) } }
  const rows = {
    device: photoDevice,
    customer: { Chengshi: '["浙江省","宁波市","鄞州区"]', XiangxiDZ: '其他客户地址' },
    order: { Id: 'order-1', TenantId: 'tenant-1', KehuID: 'customer-1', Chengshi: '["浙江省","宁波市","鄞州区"]' }
  }
  const owner = { Id: 'user-1', Level: 1, TenantId: 'tenant-1' }
  const preview = submit(params, { CurrentUser: owner, SysConfig: settings }, rows)
  assert.deepEqual(preview.result.Data.Region, region.Region)
  assert.deepEqual(preview.orderReads, [])
  const denied = submit(params, { CurrentUser: newUser, SysConfig: settings }, rows)
  assert.equal(denied.result.Code, 0)
  assert.deepEqual(denied.orderReads, [])
  for (const changed of [
    { InstallationAddress: '旧安装地址' },
    { TenantId: 'other-tenant' },
    { CustomerId: 'other-customer' },
    { Region: ['浙江省'] }
  ]) {
    const invalid = { ServerPrivateSettings: { [regionKey]: JSON.stringify({ ...region, ...changed }) } }
    assert.deepEqual(submit(params, { CurrentUser: owner, SysConfig: invalid }, rows).result.Data.Region, ['浙江省', '宁波市', '鄞州区'])
  }
})

test('扫码按关联订单回填省市区，保留设备地址并拒绝不匹配的订单', () => {
  const params = { Action: 'ScanPreview', RepairDeviceId: photoDeviceId, DingdanID: 'request-order' }
  const rows = {
    device: photoDevice,
    order: { Id: 'order-1', TenantId: 'tenant-1', KehuID: 'customer-1', Chengshi: '["浙江省","宁波市","北仑区"]' }
  }
  const preview = submit(params, {}, rows)
  assert.deepEqual(preview.result.Data.Region, ['浙江省', '宁波市', '北仑区'])
  assert.equal(preview.result.Data.Address, photoDevice.AnzhuangWZ)
  assert.deepEqual(preview.orderReads, [{
    table: 'Diy_Dingdan',
    _Where: [['Id', '=', 'order-1'], ['TenantId', '=', 'tenant-1'], ['KehuID', '=', 'customer-1']],
    _SelectFields: ['Chengshi']
  }])
  for (const changed of [{ KehuID: 'other-customer' }, { TenantId: 'other-tenant' }, { Chengshi: '[]' }]) {
    const invalid = submit(params, {}, { ...rows, order: { ...rows.order, ...changed } })
    assert.deepEqual(invalid.result.Data.Region, [])
  }
  const moved = submit(params, {}, {
    ...rows,
    device: { ...photoDevice, AnzhuangWZ: '浙江省宁波市鄞州区新安装点' }
  })
  assert.deepEqual(moved.result.Data.Region, ['浙江省', '宁波市', '鄞州区'])
})

test('设备没有订单 ID 时用同商家同客户的关联商品回查订单', () => {
  const params = { Action: 'ScanPreview', RepairDeviceId: photoDeviceId }
  const rows = {
    device: { ...photoDevice, DingdanID: '', DingdanSPID: 'order-item' },
    order: { Id: 'order-from-item', TenantId: 'tenant-1', KehuID: 'customer-1', Chengshi: '["浙江省","宁波市","北仑区"]' },
    orderItem: { Id: 'order-item', TenantId: 'tenant-1', KehuID: 'customer-1', DingdanID: 'order-from-item' }
  }
  const preview = submit(params, {}, rows)
  assert.deepEqual(preview.result.Data.Region, ['浙江省', '宁波市', '北仑区'])
  assert.deepEqual(preview.orderReads.map(read => read.table), ['Diy_DingdanSP', 'Diy_Dingdan'])
  const invalid = submit(params, {}, { ...rows, orderItem: { ...rows.orderItem, TenantId: 'other-tenant' } })
  assert.deepEqual(invalid.result.Data.Region, [])
  assert.equal(invalid.orderReads.length, 1)
})

test('专用码必须匹配当前设备、客户、商家和租户，可通过轮换停用', () => {
  const params = { Action: 'ScanPreview', RepairDeviceId: photoDeviceId, RepairCode: signedCode }
  const settings = scanSettings('Signed', signedCode)
  assert.equal(submit(params, { CurrentUser: newUser, SysConfig: settings }, { device: photoDevice }).result.Code, 1)
  for (const options of [
    { CurrentUser: null, SysConfig: settings },
    { CurrentUser: { ...newUser, TenantId: 'other-tenant' }, SysConfig: settings },
    { CurrentUser: newUser, SysConfig: settings, OsClient: 'another' },
    { CurrentUser: newUser, SysConfig: scanSettings('Signed', '9d'.repeat(32)) },
    { CurrentUser: newUser, SysConfig: scanSettings('Signed', signedCode, 'other-customer') }
  ]) {
    const { result, writes } = submit(params, options, { device: photoDevice })
    assert.equal(result.Code, 0)
    assert.equal(writes.length, 0)
  }
  assert.equal(submit({ ...params, RepairCode: '' }, { CurrentUser: newUser, SysConfig: settings }, { device: photoDevice }).result.Code, 0)
  assert.equal(submit(params, { CurrentUser: newUser, SysConfig: settings }, { device: { ...photoDevice, ShebeiZT: '已报废' } }).result.Code, 0)
  assert.equal(submit(params, { CurrentUser: newUser, SysConfig: settings }, { device: { ...photoDevice, AnzhuangWZ: '已移机' } }).result.Code, 0)
  assert.match(submit(params, { CurrentUser: newUser, SysConfig: settings, Cache: { SetIfNotExists: () => false } }, { device: photoDevice }).result.Msg, /频繁/)
})

test('扫码提交以账号资料建工单，忽略伪造联系人和租户，保留长地址', () => {
  const address = '某楼二层走廊'.repeat(10)
  const params = {
    Action: 'Submit', RepairSource: 'Scan', RepairDeviceId: photoDeviceId, RequestId: requestId,
    Chengshi: '["江苏省","苏州市","吴中区"]', Dizhi: address, BaoxiuLX: '["设备不通电"]',
    AnzhuangLXR: '伪造姓名', AnzhuangLXRDH: '13900000000', TenantId: '伪造租户'
  }
  const options = { CurrentUser: newUser, SysConfig: scanSettings('LegacyPublic') }
  const { result, task, writes } = submit(params, options, { device: photoDevice })
  assert.equal(result.Code, 1)
  assert.equal(task.KehuSBID, photoDeviceId)
  assert.equal(task.TenantId, 'tenant-1')
  assert.equal(task.AnzhuangLXR, '扫码报修人')
  assert.equal(task.AnzhuangLXRDH, '13700000000')
  assert.equal(task.Dizhi, address.slice(0, 50))
  assert.equal(task.AnzhuangWZ, address)
  assert.equal(writes.length, 3)
  assert.deepEqual(submit(params, options, { device: photoDevice, reporter: { Name: '没有电话' } }).writes, [])
  assert.deepEqual(submit(params, { CurrentUser: newUser }, { device: photoDevice }).writes, [])
  const duplicate = submit(params, options, { device: photoDevice, activeTask: { Id: 'existing-task' } })
  assert.equal(duplicate.result.Code, 0)
  assert.equal(duplicate.result.Data, undefined)
  assert.deepEqual(duplicate.writes, [])
})

test('手选预览读取订单安装资料，扫码权限不能用于读取订单联系人', () => {
  const params = { Action: 'ManualPreview', RepairDeviceId: photoDeviceId }
  const rows = {
    device: photoDevice,
    order: {
      Id: 'order-1', TenantId: 'tenant-1', KehuID: 'customer-1', AnzhuangLXR: '订单安装联系人',
      AnzhuangLXRDH: '13900000000', Chengshi: '["浙江省","宁波市","鄞州区"]', XiangxiDZ: '订单详细地址'
    }
  }
  const preview = submit(params, {}, rows)
  assert.equal(preview.result.Code, 1)
  assert.equal(preview.result.Data.Contact, '订单安装联系人')
  assert.equal(preview.result.Data.Phone, '13900000000')
  assert.deepEqual(preview.result.Data.Region, ['浙江省', '宁波市', '鄞州区'])
  assert.equal(preview.result.Data.Address, '订单详细地址')
  assert.deepEqual(preview.writes, [])
  for (const CurrentUser of [newUser, { Id: 'cross-merchant', TenantId: 'tenant-2', RoleName: '客服' }]) {
    const denied = submit(params, { CurrentUser, SysConfig: scanSettings('LegacyPublic') }, rows)
    assert.equal(denied.result.Code, 0)
    assert.deepEqual(denied.orderReads, [])
  }
})

test('手选提交保存安装联系人，兼容旧包缺少联系字段及显式留空电话', () => {
  const params = {
    Action: 'Submit', RepairSource: 'Manual', RepairDeviceId: photoDeviceId, RequestId: requestId,
    Chengshi: '["浙江省","宁波市","鄞州区"]', Dizhi: '订单详细地址', BaoxiuLX: '["设备不通电"]'
  }
  const rows = {
    device: photoDevice,
    reporter: null,
    order: { Id: 'order-1', TenantId: 'tenant-1', KehuID: 'customer-1', AnzhuangLXR: '订单安装联系人', AnzhuangLXRDH: '13900000000' }
  }
  const oldClient = submit(params, {}, rows)
  assert.equal(oldClient.result.Code, 1)
  assert.equal(oldClient.task.AnzhuangLXR, '订单安装联系人')
  assert.equal(oldClient.task.AnzhuangLXRDH, '13900000000')
  const edited = submit({ ...params, AnzhuangLXR: '本次上门联系人', AnzhuangLXRDH: '' }, {}, rows)
  assert.equal(edited.result.Code, 1)
  assert.equal(edited.task.AnzhuangLXR, '本次上门联系人')
  assert.equal(edited.task.AnzhuangLXRDH, '')
  assert.equal(edited.task.Dizhi, '订单详细地址')
})

test('回执只接受当前登录人对应的请求号', () => {
  const rows = { receipt: { key: sha256(`${newUser.Id}:${requestId}`), task: { ShouhouFWBH: 'RX-001', Zhuangtai: '待接单', CreateTime: '2026-12-04 10:00:00' } } }
  const params = { Action: 'Receipt', RequestId: requestId }
  assert.equal(submit(params, { CurrentUser: newUser }, rows).result.Data.Number, 'RX-001')
  assert.equal(submit(params, { CurrentUser: { Id: 'another-user' } }, rows).result.Code, 0)
})

test('退役的独立制码动作失败且不会生成二维码或写业务数据', () => {
  const params = { Action: 'IssueLabel', RepairDeviceId: photoDeviceId, SysMenuId: 'device-menu' }
  const options = {
    CurrentUser: { Id: 'owner', Level: 9999, TenantId: 'tenant-1' },
    SysConfig: scanSettings('Signed', signedCode),
    Image: { CreateQRCode() { assert.fail('报修接口不得生成二维码') } },
    Method: { Upload() { assert.fail('报修接口不得上传二维码') } }
  }
  const outcome = submit(params, options, { device: photoDevice })
  assert.deepEqual(outcome.result, { Code: 0, Msg: '无效的报修操作' })
  assert.equal(outcome.writes.length, 0)
})
