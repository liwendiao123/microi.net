import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { tableSelectionDisabled } from '../src/platform/table-selection-policy.mjs'
import { isUnboundDeviceIoTTab } from '../src/tenants/xjy/device-iot-actions.mjs'

const require = createRequire(import.meta.url)
const { findSyncedXjyEngine } = require('./lib/workspace-paths.js')
const source = fs.readFileSync(findSyncedXjyEngine(fileURLToPath(new URL('..', import.meta.url)), 'xjy-device-iot-snapshot'), 'utf8')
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

test('实际选择器忽略禁选行，确认时再次拒绝变成已绑定的选择', async () => {
  const vue = fs.readFileSync(new URL('../src/components/mci-table-selector/mci-table-selector.vue', import.meta.url), 'utf8')
  const script = vue.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/import[\s\S]*?from ['"][^'"]+['"]/g, '').replace('export default', 'return')
  const component = new Function('tableSelectionDisabled', 'MciListFilterField', script)(tableSelectionDisabled, {})
  const ctx = { ...component.data(), config: { SelectionDisabledField: 'KehuSBID' }, multiple: false }
  for (const [name, fn] of Object.entries(component.methods)) ctx[name] = fn.bind(ctx)
  ctx.toggleRow({ Id:'bound', KehuSBID:'another' })
  assert.deepEqual(ctx.selectedIds, [])
  const row = { Id:'free', KehuSBID:null }
  ctx.toggleRow(row)
  assert.deepEqual(ctx.selectedIds, ['free'])
  row.KehuSBID = 'became-bound'
  ctx.submitSelection = () => assert.fail('已占用的选择不能提交')
  await ctx.confirmSelection()
  assert.equal(ctx.submitting, false)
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
