import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { isWideSnapshotMetric } from '../src/platform/snapshot-presentation.mjs'

// 默认与绑定状态回归使用同一份真实接口源；显式替换路径仅用于旧行为失败验证。
const source = fs.readFileSync(process.env.IOT_SNAPSHOT_SOURCE || new URL('../src/tenants/xjy/api-engines/xjy-device-iot-snapshot.js', import.meta.url), 'utf8')
const run = new Function('V8', 'DateNow', source)
const parentId = 'c3dc60a5-2702-495e-b819-3afb1be78d28'
const parent = { Id: parentId, TenantId: 'merchant-a', UserId: 'user-a', ShebeiBH: 'business-code', ShangpinMC: '饮水设备', ShebeiXH: '型号甲', AnzhuangWZ: '大厅' }

// 执行真实接口源码；查询替身只返回授权设备及指定快照，写库方法刻意不提供。
function snapshot({ provider = '', telemetry = null, yunque = null, filters = [], user = { Id: 'user-a', TenantId: 'merchant-a', Level: 1 }, linked = null, id = parentId } = {}) {
  const queries = []
  const iot = linked || { Id: 'iot-id', Provider: provider, DeviceCode: 'vendor-code', DeviceName: '厂商设备', IMEI: 'imei-code', VendorDeviceId: 'vendor-id', TenantId: 'merchant-a', KehuSBID: parentId }
  const V8 = {
    Param: { ParentId: id }, CurrentUser: user,
    Db: { FromSql(sql) {
      assert.match(sql, /^SELECT /)
      const parameters = {}
      queries.push({ sql, parameters })
      return {
        AddInParameter(key, value) { parameters[key] = value; return this },
        First() {
          if (sql.includes('FROM Diy_KehuSB')) return { ...parent, IoTDeviceId: provider ? 'iot-id' : '' }
          if (sql.includes('FROM diy_iot_device')) return iot
          if (sql.includes('FROM diy_yuelong_device')) return telemetry
          if (sql.includes('FROM diy_yunque_device ')) return yunque
          if (sql.includes('FROM diy_xjy_iot_command ')) return null
          // 正式接口已增加独立展示快照回退；本组场景没有展示快照，仍应验证空值而非模拟数值。
          if (sql.includes('FROM diy_xjy_iot_demo_snapshot')) return null
          throw new Error(`意外查询：${sql}`)
        },
        ToArray() { assert.ok(sql.includes('FROM diy_yunque_device_filter')); return filters }
      }
    } }
  }
  return { result: run(V8, () => '2026-10-12 12:00:01'), queries }
}

function fields(result) { return result.Data.Sections.flatMap(section => section.Fields) }
function value(result, label) { return fields(result).find(item => item.Label === label)?.Value }
function labels(result) { return fields(result).map(item => item.Label) }

for (const provider of ['xinjiyuan', 'yuelong', 'yunque']) {
  test(`${provider || '未关联'}设备没有快照时保留完整字段，未知状态不伪造`, () => {
    const { result, queries } = snapshot({ provider })
    assert.equal(result.Code, 1)
    assert.equal(result.Data.Bound, Boolean(provider))
    assert.equal(result.Data.DataStatus, provider ? 'bound' : 'unbound')
    assert.equal(result.Data.Provider, provider)
    assert.equal(value(result, '在线状态'), '--')
    assert.equal(result.Data.LastPushTime, '')
    assert.ok(result.Data.Sections.length >= 5)
    assert.ok(fields(result).length >= 24)
    assert.ok(labels(result).includes(provider === 'yunque' ? 'TDS' : '纯水TDS'))
    assert.ok(labels(result).includes(provider === 'yunque' ? '累计流量' : provider === 'xinjiyuan' ? '累计制水量' : '累计用水'))
    assert.equal(result.Data.Sections.find(section => section.Name === '滤芯寿命').Fields.length, 5)
    if (provider) assert.equal(value(result, 'IoT设备编号'), 'vendor-code')
    if (provider === 'xinjiyuan') assert.equal(value(result, '温度通道1（协议：冰水）'), '--')
    if (provider === 'yunque') assert.equal(value(result, '报警状态'), '--')
    assert.ok(queries.length <= 10, '已关联空快照保留只读控制回执查询，不写库')
  })
}

test('零数值、离线状态和滤芯零剩余保持有效，普通用户ICCID继续脱敏', () => {
  const { result } = snapshot({ provider: 'xinjiyuan', telemetry: {
    Remark: JSON.stringify({ Provider: 'xinjiyuan', ColdTemperature: 0 }), LastPushTime: '2026-10-12 12:00:00',
    IMEI: 'imei-code', IsOnline: 0, DeviceState: 0, RawTDS: 0, PurityTDS: 0, UsedFlow: 0, F1Flux: 0, F1FluxMax: 100, ICCID: '1234567890123456'
  } })
  assert.equal(result.Code, 1)
  assert.equal(result.Data.DataStatus, 'synced')
  assert.equal(value(result, '在线状态'), '离线')
  for (const label of ['状态码', '原水TDS', '纯水TDS', '累计制水量']) assert.equal(value(result, label), 0)
  assert.equal(value(result, '温度通道1（协议：冰水）'), '0（探头或零值含义待确认）')
  assert.equal(value(result, '一级滤芯'), '历史累计值/提醒值：0 / 100（计量依据待确认）')
  assert.equal(value(result, 'ICCID'), '1234****3456')
})

test('新纪源只有水质和心跳时，滤芯默认零不作为实测寿命', () => {
  const { result } = snapshot({ provider: 'xinjiyuan', telemetry: {
    Remark: JSON.stringify({ Provider: 'xinjiyuan', Command: '0011', FieldSourceCommand: { RawTDS: '0002' } }),
    LastPushTime: '2026-10-12 12:00:00', IMEI: 'imei-code', RawTDS: 30, PurityTDS: 3,
    F1Flux: 0, F1FluxMax: 0, F2Flux: 0, F2FluxMax: 0, F3Flux: 0, F3FluxMax: 0,
    F4Flux: 0, F4FluxMax: 0, F5Flux: 0, F5FluxMax: 0
  } })
  const filters = result.Data.Sections.find(section => section.Name === '滤芯寿命').Fields
  assert.equal(value(result, '原水TDS'), 30)
  assert.equal(value(result, '设备故障'), '尚未收到故障状态上报')
  assert.equal(filters.length, 5)
  for (const filter of filters) {
    assert.equal(filter.Value, '待设备上报')
    assert.equal(filter.TimeStatus, 'not_reported')
  }
  assert.deepEqual(result.Data.Filters, [])
})

test('有效的新纪源耗材报文保留实测累计、零阈值和实际故障位', () => {
  const { result } = snapshot({ provider: 'xinjiyuan', telemetry: {
    Remark: JSON.stringify({
      Provider: 'xinjiyuan', Command: '0011', FilterReportHex: '0000159C0000000001002001680000000000',
      FaultBits: '020000', FaultUpdatedAt: '2026-10-12 11:58:00'
    }),
    LastPushTime: '2026-10-12 12:00:00', IMEI: 'imei-code',
    F1Flux: 32, F1FluxMax: 360, F2Flux: 0, F2FluxMax: 0, F3Flux: 1, F3FluxMax: 100
  } })
  assert.equal(value(result, '一级滤芯'), '累计 32 L；提醒 360 L；剩余约 328 L')
  assert.equal(value(result, '二级滤芯'), '累计 0 L；提醒未启用或阈值未设置')
  assert.equal(value(result, '三级滤芯'), '本次上报未包含该级滤芯')
  assert.equal(value(result, '设备故障'), '一级滤芯报警')
  assert.equal(result.Data.Filters.length, 2)
})

test('云雀实测零数据和正常报警保持原义，缺少滤芯时仍展示五级', () => {
  const { result } = snapshot({ provider: 'yunque', yunque: { Id: 'cloud-id', EquipNo: 'vendor-code', LastDataUpdateTime: '2026-10-12 12:00:00', IsOnline: 1, AlarmStatus: 0, Tsd: 0, Flow: 0 } })
  assert.equal(value(result, '在线状态'), '在线')
  assert.equal(value(result, '报警状态'), '正常')
  assert.equal(value(result, 'TDS'), 0)
  assert.equal(value(result, '累计流量'), 0)
  assert.equal(result.Data.Sections.find(section => section.Name === '滤芯寿命').Fields.length, 5)
})

test('无登录、无权限、参数非法和关联归属变化继续拒绝', () => {
  for (const options of [
    { user: null }, { id: "' OR 1=1" }, { user: { Id: 'other', TenantId: 'other', Level: 1 } },
    { provider: 'xinjiyuan', linked: { TenantId: 'other', KehuSBID: parentId } }
  ]) {
    const { result } = snapshot(options)
    assert.equal(result.Code, 0)
    assert.equal(result.Data, null)
  }
})

test('PC模板显示已关联空快照的全部字段并转义厂商设备名称', async () => {
  const template = fs.readFileSync(new URL('../../Microi-V8-Engine/集福鲤平台 (api.jifulii.com)/xjy.Product.Internal/表单引擎/客户设备（Diy_KehuSB）/字段V8事件/IoT物联网（JoinForm184）/模板V8引擎（表单）（V8TmpEngineForm）.js', import.meta.url), 'utf8')
  const result = snapshot({ provider: 'xinjiyuan' }).result
  result.Data.Sections[0].Fields[2].Value = '<script>unsafe</script>'
  const V8 = { Form: { Id: parentId, IoTDeviceId: 'iot-id' }, FormMode: 'View', ApiEngine: { async Run() { return result } } }
  await new (Object.getPrototypeOf(async function () {}).constructor)('V8', template)(V8)
  for (const label of ['纯水TDS', '累计制水量', '一级滤芯', '温度通道1']) assert.ok(V8.Result.includes(label))
  assert.ok(V8.Result.includes('&lt;script&gt;'))
  assert.ok(!V8.Result.includes('<script>'))
})

test('小程序关联组件无需发版即可消费同一完整空快照；接口错误仍独立显示', async () => {
  const vue = fs.readFileSync(new URL('../src/components/mci-join-form/mci-join-form.vue', import.meta.url), 'utf8')
  const script = vue.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm, '').replace('export default', 'return')
  const result = snapshot({ provider: 'xinjiyuan' }).result
  const component = new Function('V8', 'isWideSnapshotMetric', script)({ ApiEngine: { async Run() { return result } } }, isWideSnapshotMetric)
  const context = { ...component.data(), snapshotPresentation: {}, parentForm: { Id: parentId }, snapshotApiEngineKey: 'xjy-device-iot-snapshot' }
  await component.methods.loadSnapshot.call(context)
  assert.equal(context.snapshotError, '')
  assert.deepEqual(component.computed.snapshotSections.call(context), result.Data.Sections)
  assert.ok(component.computed.snapshotSections.call(context).some(section => section.Name === '水质'))
  const failed = new Function('V8', 'isWideSnapshotMetric', script)({ ApiEngine: { async Run() { return { Code: 0, Msg: '无权限' } } } }, isWideSnapshotMetric)
  await failed.methods.loadSnapshot.call(context)
  assert.equal(context.snapshotError, '无权限')
})
