import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { tableSelectionDisabled, tableSelectionFieldNames, tableSelectionStatus } from '../src/platform/table-selection-policy.mjs'
import { IOT_DEVICE_TABLE, IOT_OCCUPANCY_FIELDS, IOT_SELECTOR_FIELDS, deviceIoTField, deviceIoTMenuId,
  deviceIoTSelectorField, deviceIoTWhere, installationIoTSelectionValues, isUnboundDeviceIoTTab,
  newIoTDeviceDefaults } from '../src/tenants/xjy/device-iot-actions.mjs'

// 回归绑定版本管理的真实接口正文，不随开发机未跟踪的远端同步缓存变化。
const source = fs.readFileSync(new URL('../src/tenants/xjy/api-engines/xjy-device-iot-snapshot.js', import.meta.url), 'utf8')
const parentId = 'c3dc60a5-2702-495e-b819-3afb1be78d28'

test('已绑定任意设备（包括当前设备）的候选不可选，空关联仍可选择，缺字段失败关闭', () => {
  for (const value of ['another-device', parentId]) assert.equal(tableSelectionDisabled({ KehuSBID: value }, 'KehuSBID'), true)
  for (const value of [null, '', '  ']) assert.equal(tableSelectionDisabled({ KehuSBID: value }, 'KehuSBID'), false)
  assert.equal(tableSelectionDisabled({}, 'KehuSBID'), true)
  assert.equal(tableSelectionDisabled({}), false)
})

test('未关联空态只影响 IoT Tab，关联后恢复原分组', () => {
  const definition = { fields: [{ formTabKey: 'iot', config: { JoinForm: { SnapshotApiEngineKey: 'xjy-device-iot-snapshot' } } }] }
  assert.equal(isUnboundDeviceIoTTab('devices', {}, definition, 'iot'), true)
  assert.equal(isUnboundDeviceIoTTab('devices', {}, definition, 'basic'), false)
  assert.equal(isUnboundDeviceIoTTab('devices', { IoTDeviceId: 'iot' }, definition, 'iot'), false)
  assert.equal(isUnboundDeviceIoTTab('customers', {}, definition, 'iot'), false)
})

function selectorComponent(V8 = {}) {
  const vue = fs.readFileSync(new URL('../src/components/mci-table-selector/mci-table-selector.vue', import.meta.url), 'utf8')
  const script = vue.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/import[\s\S]*?from ['"][^'"]+['"]/g, '').replace('export default', 'return')
  return new Function('tableSelectionStatus', 'tableSelectionFieldNames', 'MciListFilterField', 'V8', 'getOpenTableWhere', script)(
    tableSelectionStatus, tableSelectionFieldNames, {}, V8, () => []
  )
}

test('实际选择器忽略禁选行，确认时再次拒绝变成已绑定的选择', async () => {
  const component = selectorComponent()
  const ctx = { ...component.data(), config: { SelectionDisabledText: '已关联设备' },
    selectionFields: IOT_OCCUPANCY_FIELDS, multiple: false }
  for (const [name, fn] of Object.entries(component.methods)) ctx[name] = fn.bind(ctx)
  ctx.toggleRow({ Id:'bound', KehuSBID:'another' })
  assert.deepEqual(ctx.selectedIds, [])
  assert.equal(ctx.rowDisabledReason({ Id: 'missing' }), '关联状态暂不可用')
  assert.equal(ctx.rowDisabledReason({ Id: 'bound', ShebeiWZID: 'position' }), '已关联设备')
  const row = { Id:'free', KehuSBID:null, DingdanSPID:null, ShebeiWZID:null }
  ctx.toggleRow(row)
  assert.deepEqual(ctx.selectedIds, ['free'])
  row.DingdanSPID = 'became-bound'
  ctx.submitSelection = () => assert.fail('已占用的选择不能提交')
  await ctx.confirmSelection()
  assert.equal(ctx.submitting, false)
})

test('弹窗查询显式取回未展示的三个占用字段和回填所需字段', async () => {
  let query
  const row = { Id: 'free', DeviceCode: '000b01473e04598a', KehuSBID: null, DingdanSPID: null, ShebeiWZID: null }
  const component = selectorComponent({ FormEngine: { GetTableData: async (table, request) => {
    query = request
    assert.equal(table, 'diy_iot_device')
    return { Code: 1, Data: [row], DataCount: 1 }
  } } })
  const merchant = { Name: 'TenantId', Type: '=', Value: 'merchant' }
  const ctx = { ...component.data(), table: { Name: 'diy_iot_device' }, targetMenuId: 'iot-menu',
    columns: [{ Name: 'DeviceName' }], selectionFields: IOT_OCCUPANCY_FIELDS, filterWhere: [],
    presentation: { selectFields: IOT_SELECTOR_FIELDS, loadWhere: async () => [merchant] },
    resolveTable: async () => {} }
  for (const [name, fn] of Object.entries(component.methods)) {
    if (name !== 'resolveTable') ctx[name] = fn.bind(ctx)
  }
  await ctx.loadRows(true)
  assert.deepEqual(query._Where, [merchant])
  assert.equal(query._SysMenuId, 'iot-menu')
  for (const field of [...IOT_SELECTOR_FIELDS, ...IOT_OCCUPANCY_FIELDS]) assert.ok(query._SelectFields.includes(field))
  assert.equal(ctx.isRowDisabled(ctx.rows[0]), false)
})

test('安装位置仅接受空闲候选并生成正常回显，订单商品或点位占用也不能回填', () => {
  const row = { Id: 'free', Provider: 'xinjiyuan', DeviceCode: '000b01473e04598a', DeviceName: '饮水设备',
    KehuSBId: null, DingdanSPID: null, ShebeiWZID: null }
  assert.deepEqual(installationIoTSelectionValues(row), { IoTDeviceId: 'free', IoTDeviceNames: '新纪源 / 000b01473e04598a / 饮水设备' })
  for (const field of IOT_OCCUPANCY_FIELDS) {
    assert.throws(() => installationIoTSelectionValues({ ...row, [field]: 'used' }), /已关联或被占用/)
  }
})

test('合同安装位置把三个操作挂在关联状态下，关联和解除只随表单提交 Id', async () => {
  const formSource = fs.readFileSync(new URL('../src/tenants/xjy/form.js', import.meta.url), 'utf8')
  const hooks = formSource.replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*/g, '')
    .replace(/export default/, 'return').replace(/export (?=(?:async )?function|const)/g, '')
  const calls = []
  const adapters = {
    deviceIoTField, deviceIoTMenuId, deviceIoTSelectorField, deviceIoTWhere, installationIoTSelectionValues,
    newIoTDeviceDefaults, IOT_DEVICE_TABLE, IOT_SELECTOR_FIELDS,
    isReusedInstallationPosition: form => Boolean(form.ReuseKehuSBID),
    renewalPositionSubmitValues: () => ({}),
    getUser: () => ({ TenantId: 'operator-tenant' }),
    canAddMenuRecord: menu => menu === 'iot-menu',
    findMenu: async (aliases, table, refresh, menuId) => ({ Id: menuId }),
    loadFormRecord: async ({ rowId }) => {
      assert.equal(rowId, 'product')
      return { Code: 1, Data: { Id: rowId, TenantId: 'draft-tenant', TenantName: '合同商家', ShangpinMC: '饮水设备' } }
    },
    openForm: async payload => calls.push(payload),
    uni: { showToast: () => {} }
  }
  const formHooks = new Function(...Object.keys(adapters), hooks)(...Object.values(adapters))
  const link = { Name: 'XuanzeIoT', visible: true, config: { OpenTable: { SysMenuId: 'iot-menu' } } }
  const context = { tableName: 'diy_shebeiwz', mode: 'Edit', form: { DingdanSPID: 'product', ShangpinXH: 'RO', AnzhuangWZ: '一楼' },
    definition: { fields: [link, { Name: 'XinzengIoT', visible: true }, { Name: 'JiechuIoT', visible: true }] }, state: {} }
  context.patchForm = values => Object.assign(context.form, values)
  const anchor = { Name: 'IoTDeviceNames' }
  const related = formHooks.getRelatedPresentation(context, link)
  assert.equal(related.afterField, anchor.Name)
  assert.deepEqual(await related.loadWhere(), [
    { Name: 'Enabled', Type: '=', Value: 1 }, { Name: 'TenantId', Type: '=', Value: 'draft-tenant' }
  ])
  const [create, unlink] = formHooks.getFieldActions(context, anchor)
  assert.equal(unlink.disabled, true)
  await formHooks.runFieldAction(context, anchor, create)
  assert.equal(calls[0].defaultValues.TenantId, 'draft-tenant')
  assert.equal(calls[0].defaultValues.Location, '一楼')
  assert.deepEqual(await formHooks.beforeSubmit(context), {})
  related.submitSelection({ rows: [{ Id: 'iot', DeviceName: '饮水设备', KehuSBID: null, DingdanSPID: null, ShebeiWZID: null }] })
  assert.equal(context.form.IoTDeviceNames, '饮水设备')
  assert.deepEqual(await formHooks.beforeSubmit(context), { IoTDeviceId: 'iot' })
  await formHooks.runFieldAction(context, anchor, formHooks.getFieldActions(context, anchor)[1])
  assert.equal(context.form.IoTDeviceNames, '')
  assert.deepEqual(await formHooks.beforeSubmit(context), { IoTDeviceId: null })
  context.form.ReuseKehuSBID = 'inherited'
  assert.equal(formHooks.getRelatedPresentation(context, link).visible, false)
  assert.deepEqual(formHooks.getFieldActions(context, anchor), [])
  assert.deepEqual(await formHooks.beforeSubmit(context), {})
  context.mode = 'View'
  assert.equal(formHooks.getRelatedPresentation(context, link).visible, false)
})
test('权威设备未关联时只返回空态，存在历史快照也不再查询或展示', () => {
  let queries = 0
  const V8 = { CurrentUser: { Id: 'user', TenantId: 'merchant' }, Param: { ParentId: parentId },
    Db: { FromSql(sql) {
      queries++
      assert.match(sql, /FROM Diy_KehuSB/)
      return { AddInParameter() { return this }, First() { return { Id: parentId, IoTDeviceId: null, TenantId: 'merchant' } } }
    } } }
  const result = new Function('V8', source)(V8)
  assert.equal(result.Code, 1)
  assert.equal(result.Data.Bound, false)
  assert.equal(result.Data.Message, '未关联物联网设备')
  assert.deepEqual(result.Data.Sections, [])
  assert.equal(queries, 1)
})

test('水质排在用水与时长之前，零值和原单位保持不变', () => {
  const result = new Function('V8', `${source.split("if (!V8.CurrentUser")[0]}\nreturn unifiedResult({}, { DeviceId:'vendor', RawTDS:0, UsedFlow:0 }, 1);`)({})
  const sections = result.Data.Sections
  assert.ok(sections.findIndex(s => s.Name === '水质') < sections.findIndex(s => s.Name === '用水与时长'))
  assert.equal(sections.find(s => s.Name === '水质').Fields[0].Value, 0)
  assert.equal(sections.find(s => s.Name === '用水与时长').Fields.find(f => f.Label === '累计用水').Unit, ' L')
})
