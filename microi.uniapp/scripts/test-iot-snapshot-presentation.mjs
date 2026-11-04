import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { isWideSnapshotMetric } from '../src/platform/snapshot-presentation.mjs'
import { iotSnapshotPresentation } from '../src/tenants/xjy/iot-form-presentation.mjs'

test('长编号、地址、周计划自动整行；短数字和分行滤芯保留双列', () => {
  for (const Value of ['01m5y7xan3c64bdgdtr3f6xxdtx', '浙江省宁波市鄞州区某某大学教学楼东侧一层饮水区', '周一 08:00–18:00；周二 08:00–18:00；周日 全天关']) assert.equal(isWideSnapshotMetric({ Value }), true)
  for (const Value of ['0', 0, '--', '37 ppm', '累计 56146 L\n提醒 360 L\n剩余约 0 L']) assert.equal(isWideSnapshotMetric({ Value }), false)
})

test('精简标题与说明时不丢遥测、编号、完整口径，保持源对象不变', () => {
  const snapshot = { Sections: [
    { Name: '连接状态', Fields: [{ Label: 'ICCID', Value: '89860813102370575037' }, { Label: '状态说明', Value: '参数值以设备上报为准；心跳在线不能代替主机开关状态。' }] },
    { Name: '扩展', Fields: [{ Label: '温度通道1（协议：冰水）', Value: '0（探头或零值含义待确认）', Unit: ' ℃', MappingConfirmed: false, Note: '本机探头待确认' }] },
    { Name: '计量与温度说明', Fields: [{ Label: '用水口径', Value: '累计制水量不等同于饮用量。' }] }
  ] }
  const original = JSON.stringify(snapshot), result = iotSnapshotPresentation(snapshot)
  assert.equal(JSON.stringify(snapshot), original)
  assert.equal(result.snapshotSections[0].Fields[0].Value, '89860813102370575037')
  assert.equal(result.snapshotSections[1].Fields[0].Label, '温度通道1')
  assert.equal(result.snapshotSections[1].Fields[0].Value, snapshot.Sections[1].Fields[0].Value)
  assert.equal(result.snapshotNotes.length, 3)
  assert.ok(result.snapshotNotes.some(note => note.Value.includes('心跳在线不能代替')))
})

test('滤芯结构化计量保留零值和未启用，不再添加待复核', () => {
  const result = iotSnapshotPresentation({ Sections: [{ Name: '滤芯寿命', Fields: [
    { Label: '一级滤芯', Value: '原展示文案', Metrics: { Used: 0, Threshold: 360, Remaining: 360, Unit: 'L', Enabled: true }, ResetVerification: { Verified: false } },
    { Label: '二级滤芯', Value: '原展示文案', Metrics: { Used: 10, Threshold: 0, Remaining: null, Unit: '天', Enabled: false } }
  ] }] })
  assert.equal(result.snapshotSections[0].Fields[0].Value, '累计 0 L\n提醒 360 L\n剩余约 360 L')
  assert.equal(result.snapshotSections[0].Fields[1].Value, '累计 10 天\n提醒未启用或阈值未设置')
})

test('IoT去掉重复外框，各快照板块默认展开、独立切换且不改动内容', () => {
  const source = fs.readFileSync(new URL('../src/components/mci-join-form/mci-join-form.vue', import.meta.url), 'utf8')
  const script = source.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm, '').replace('export default', 'return')
  const component = new Function('isWideSnapshotMetric', script)(isWideSnapshotMetric)
  const presentation = iotSnapshotPresentation()
  assert.equal(presentation.embeddedSnapshot, true)
  assert.equal(presentation.collapsibleSnapshotSections, true)
  const context = { ...component.data(), usesSnapshot: true, snapshotPresentation: presentation }
  Object.assign(context, component.methods)
  assert.equal(component.computed.embeddedSnapshot.call(context), true)
  for (const Name of ['主机开关与控制结果', '故障报警', '滤芯复位结果', '连接状态', '设备信息', '用水与时长', '水质', '滤芯寿命', '扩展', '设备定时计划']) {
    assert.equal(context.isSnapshotSectionExpanded({ Name }), true)
  }
  const section = { Name: '滤芯寿命', Fields: [{ Value: 0 }] }
  context.toggleSnapshotSection(section)
  assert.equal(context.isSnapshotSectionExpanded(section), false)
  assert.equal(context.isSnapshotSectionExpanded({ Name: '水质' }), true)
  context.toggleSnapshotSection(section)
  assert.equal(context.isSnapshotSectionExpanded(section), true)
  assert.equal(section.Fields[0].Value, 0)
  context.snapshotPresentation = {}
  assert.equal(component.computed.embeddedSnapshot.call(context), false)
  assert.equal(component.computed.collapsibleSnapshotSections.call(context), false)
})

test('真实关联组件接入租户精简呈现，后端错误仍保留，长值没有省略样式', async () => {
  const source = fs.readFileSync(new URL('../src/components/mci-join-form/mci-join-form.vue', import.meta.url), 'utf8')
  const script = source.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm, '').replace('export default', 'return')
  const snapshot = { Sections: [{ Name: '设备', Fields: [{ Label: '指令编号', Value: '01m5y7xan3c64bdgdtr3f6xxdtx' }, { Label: '状态说明', Value: '参数以上报为准' }] }] }
  let failed = false
  const component = new Function('V8', 'isWideSnapshotMetric', 'getTenantFormRelatedPresentation', script)(
    { ApiEngine: { Run: async () => failed ? { Code: 0, Msg: '权限已撤销' } : { Code: 1, Data: snapshot } } },
    isWideSnapshotMetric, context => context.snapshot ? iotSnapshotPresentation(context.snapshot) : {})
  const context = { ...component.data(), parentForm: { Id: 'device' }, snapshotApiEngineKey: 'read-snapshot', field: { config: {} } }
  await component.methods.loadSnapshot.call(context)
  context.snapshotPresentation = component.computed.snapshotPresentation.call(context)
  assert.equal(component.computed.snapshotSections.call(context)[0].Fields.length, 1)
  assert.equal(component.computed.snapshotNotes.call(context)[0].Value, '参数以上报为准')
  assert.equal(component.methods.isWideMetric(snapshot.Sections[0].Fields[0]), true)
  failed = true; await component.methods.loadSnapshot.call(context)
  assert.equal(context.snapshotError, '权限已撤销')
  const valueStyle = source.match(/\.join-form__metric-label, \.join-form__metric-value\s*\{([^}]+)\}/)[1]
  assert.match(valueStyle, /white-space: pre-wrap/)
  assert.doesNotMatch(valueStyle, /ellipsis|nowrap|overflow:\s*hidden/)
})
