import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import vm from 'node:vm'
import * as visibility from '../src/platform/native-field-visibility.mjs'
import { nativeTreeConfig } from '../src/platform/native-tree-options.mjs'
import { composeDetailPhoneRows } from '../src/platform/detail-contact-phone.mjs'
import { createDeviceControlSession, deviceControlActions, deviceControlFields, isDeviceControlField } from '../src/pages/business/utils/device-iot-control.mjs'
import * as schedule from '../src/pages/business/utils/device-iot-schedule.mjs'

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8')
const nativeSource = read('../src/platform/native-form.js').replace(/import[\s\S]*?from ['"][^'"]+['"]/g, '').replace(/export default[\s\S]*$/, '').replace(/export /g, '')
const native = vm.runInNewContext(`${nativeSource}\n;({ createNativeFormDefinition, scopeNativeFormDefinition })`, {
  nativeControls: JSON.parse(read('../src/config/mci-native-controls.json')), getUser: () => ({}), nativeTreeConfig, ...visibility
})
const pageSource = read('../src/pages/business/detail.vue')
const closeScheduleSource = pageSource.slice(pageSource.indexOf('\t\t\tcloseDeviceScheduleDialog()'), pageSource.indexOf('\t\t\tclearRelatedViewportMeasureTimers() {'))
const computeSource = pageSource.slice(pageSource.indexOf('\t\t\tvisibleSections()'), pageSource.indexOf('\t\t\tdeviceActionSectionKey()'))
const page = vm.runInNewContext(`({${computeSource}})`, {
  scopeNativeFormDefinition: native.scopeNativeFormDefinition, deviceControlFields, isDeviceControlField, composeDetailPhoneRows,
  DETAIL_EXCLUDED_FIELDS: new Set(), detailFieldFormat: () => 'text'
})
const field = (Name, Component, Sort, extra = {}) => ({ Id: Name, Name, Label: Name, Component, Sort, AppVisible: 1, Config: '{}', Tab: 'iot', ...extra })

test('小程序关闭定时弹窗后更新快照版本，保留当前 IoT 页签及弹窗实例', () => {
  const { closeDeviceScheduleDialog } = vm.runInNewContext(`({${closeScheduleSource}})`)
  const detail = { showDeviceScheduleDialog: true, deviceScheduleOpened: true, activeFormTabKey: 'iot', iotSnapshotRevision: 3 }
  closeDeviceScheduleDialog.call(detail)
  closeDeviceScheduleDialog.call(detail)
  assert.equal(detail.showDeviceScheduleDialog, false)
  assert.equal(detail.deviceScheduleOpened, true)
  assert.equal(detail.activeFormTabKey, 'iot')
  assert.equal(detail.iotSnapshotRevision, 4)
  assert.match(pageSource, /@close="closeDeviceScheduleDialog"/)
  assert.match(pageSource, /:key="\x60\$\{relatedTab.key\}:\$\{iotSnapshotRevision\}\x60"/)
})
const fields = [
  field('controls', 'CollapseGroup', 10, { Config: '{"CollapseGroup":{"DefaultCollapsed":true,"ShowFieldCount":true}}' }),
  field('IoTControlPowerOn', 'Button', 20), field('IoTControlPowerOff', 'Button', 30),
  field('snapshot', 'CollapseGroup', 40), field('JoinForm184', 'JoinForm', 50, { Config: '{"JoinForm":{"TableName":"device","JoinFieldName":"IoTDeviceId"}}' })
]

test('未关联设备的IoT Tab不挂载控制、关联快照或空折叠分组', () => {
  assert.deepEqual(Array.from(page.visibleSections.call({ unboundDeviceIoTTab: true })), [])
})

const tabMethods = vm.runInNewContext(`({${pageSource.slice(pageSource.indexOf('\t\t\tselectFormTab(tab)'), pageSource.indexOf('\t\t\tsetStandaloneRelatedAddState('))}})`, {
  loadNativeFormDefinition: async () => ({ fields: [] })
})

test('未关联IoT页签只展示业务空态，不自动重载元数据或追加通用重试提示', async () => {
  for (const unbound of [true, false]) {
    let refreshes = 0
    const context = { unboundDeviceIoTTab: unbound, visibleSections: [], activeRelatedTabs: [],
      emptyFormTabRequestId: 0, emptyFormTabLoading: false, emptyFormTabMessage: '旧提示',
      clearRelatedViewportMeasureTimers() {}, scheduleRelatedViewportMeasure() {},
      $nextTick: fn => fn(), refreshEmptyFormTab() { refreshes++ } }
    tabMethods.selectFormTab.call(context, { key: 'iot' })
    assert.equal(refreshes, unbound ? 0 : 1)
    assert.equal(context.emptyFormTabMessage, '')
    if (unbound) {
      // 没有 moduleConfig；若继续请求元数据，此夹具会报错并写入失败提示。
      await tabMethods.refreshEmptyFormTab.call(context)
      assert.equal(context.emptyFormTabMessage, '')
      assert.equal(context.emptyFormTabLoading, false)
    }
  }
})

test('真实缺配置的普通页签仍可刷新并显示重试原因', async () => {
  const context = { unboundDeviceIoTTab: false, activeFormTabKey: 'other',
    emptyFormTabRequestId: 0, emptyFormTabLoading: false, emptyFormTabMessage: '',
    moduleConfig: { table: 'example' }, menuId: 'menu', visibleSections: [], activeRelatedTabs: [],
    initializeFormTabs() {}, $nextTick: fn => fn() }
  await tabMethods.refreshEmptyFormTab.call(context)
  assert.equal(context.emptyFormTabMessage, '该页签没有可显示的关联内容，请检查表单字段配置')
  assert.equal(context.emptyFormTabLoading, false)
})

test('只有受控按钮或关联表单的分组仍保留后台名称、归属、计数和默认折叠', () => {
  const definition = native.createNativeFormDefinition({ Name: 'device', Tabs: '[{"Id":"iot","Name":"IoT"}]' }, fields)
  const context = { key: 'devices', definition, currentUser: {}, formTabs: [{ key: 'iot' }], activeFormTabKey: 'iot',
    activeRelatedTabs: definition.joinFields.map(field => ({ key: field.Id, type: 'join', field })), moduleConfig: { table: 'device' },
    isEmbeddedChildRelated: () => false, isEmbeddedOpenTableRelated: () => false,
    isTenantMapCoordinateHelper: () => false, tenantDetailFieldPresentation: () => ({}) }
  const sections = page.visibleSections.call(context)
  assert.equal(sections.length, 2)
  assert.equal(sections[0].title, 'controls')
  assert.equal(sections[0].defaultExpanded, false)
  assert.deepEqual(Array.from(sections[0].controlFields, field => field.Name), ['IoTControlPowerOn', 'IoTControlPowerOff'])
  assert.equal(sections[0].fieldCount, 2)
  assert.equal(sections[1].joinTabs[0].field.Name, 'JoinForm184')
  assert.equal(sections[1].fieldCount, 1)
})

test('未关联仍按移动可见和角色展示禁用入口；关联后取单台配置及有效能力交集', () => {
  const raw = [field('IoTControlPowerOn', 'Button', 1, { BindRole: '["operator"]' }), field('IoTControlPowerOff', 'Button', 2, { AppVisible: 0 }), field('IoTControlSchedule', 'Button', 3)]
  const visible = deviceControlFields({ fields: raw }, { RoleIds: ['operator'] })
  assert.deepEqual(deviceControlActions(visible, {}, { linked: false }).map(item => item.key), ['power-on', 'week-schedule'])
  assert.deepEqual(deviceControlActions(deviceControlFields({ fields: raw }, { RoleIds: ['other'] }), {}, { linked: false }).map(item => item.key), ['week-schedule'])
  const descriptor = { Capabilities: { Operations: ['power-on'] } }
  const options = { linked: true, configuration: { IoTControlMode: 'override', IoTControlActions: '["power-on"]' } }
  assert.deepEqual(deviceControlActions(visible, descriptor, options).map(item => item.key), ['power-on'])
  assert.deepEqual(deviceControlActions(visible, descriptor, { ...options, configuration: { IoTControlMode: 'disabled' } }), [])
  assert.deepEqual(deviceControlActions(visible, descriptor, { ...options, configuration: { IoTControlMode: 'override', IoTControlActions: 'broken' } }), [])
  assert.equal(deviceControlActions(visible, descriptor, { requireConfiguration: true }).some(item => item.editor), false)
})

test('更多控制是原loT按钮内的入口，不新增独立折叠分组，也不合并到顶部刷新区', () => {
  const definition = native.createNativeFormDefinition({ Name: 'device', Tabs: '[{"Id":"iot","Name":"IoT"}]' }, [
    field('ShuaxinIoTKZ', 'Button', 1),
    field('LotAN', 'CollapseGroup', 10, { Label: 'loT按钮' }), field('IoTControlPowerOn', 'Button', 20), field('IoTControlPowerOff', 'Button', 30),
    field('IoTControlMore', 'Button', 40, { AppVisible: 0 }),
    field('IoTControlFilterReset', 'Button', 50), field('IoTControlSchedule', 'Button', 60)
  ])
  const context = { key: 'devices', definition, currentUser: {}, formTabs: [{ key: 'iot' }], activeFormTabKey: 'iot',
    activeRelatedTabs: [], moduleConfig: { table: 'device' }, isEmbeddedChildRelated: () => false, isEmbeddedOpenTableRelated: () => false,
    isTenantMapCoordinateHelper: () => false, tenantDetailFieldPresentation: () => ({}) }
  const sections = page.visibleSections.call(context)
  assert.equal(sections.length, 2)
  assert.deepEqual(Array.from(sections[0].controlFields, field => field.Name), ['ShuaxinIoTKZ'])
  assert.equal(sections[1].title, 'loT按钮')
  assert.deepEqual(Array.from(sections[1].controlFields, field => field.Name), ['IoTControlPowerOn', 'IoTControlPowerOff', 'IoTControlFilterReset', 'IoTControlSchedule'])
})

test('周计划关闭保留草稿和原编号；下发中防误关，查询中可关闭', () => {
  const source = read('../src/pages/business/components/device-iot-schedule.vue')
  const script = source.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import[\s\S]*?from ['"][^'"]+['"]/gm, '').replace('export default', 'return')
  const component = new Function(script)()
  const context = { state: { busy: true, commandId: 'original-id' }, operation: 'send', days: [{ Mode: 1, On: '08:00' }], $emit: event => events.push(event) }
  const events = []
  component.methods.close.call(context); assert.deepEqual(events, [])
  context.operation = 'query'
  component.methods.close.call(context); assert.deepEqual(events, ['close'])
  assert.equal(context.state.commandId, 'original-id'); assert.equal(context.days[0].On, '08:00')
  assert.match(source, /role="dialog"/); assert.match(source, /<scroll-view scroll-y/)
  // 微信 hidden 会被 flex 展示规则覆盖；关闭必须移除弹层节点，组件实例仍保留草稿。
  assert.match(source, /<view v-if="visible" class="mci-device-schedule-mask"/)
  assert.doesNotMatch(source, /v-show="visible"/)
  assert.match(source, /class="mci-device-schedule-backdrop" @touchmove.stop.prevent/)
  assert.doesNotMatch(source, /class="mci-device-schedule-mask" @touchmove/)
  assert.doesNotMatch(source, /pageScrollTo|createSelectorQuery/)
})

const controlComponent = call => {
  const script = read('../src/pages/business/components/device-iot-controls.vue').match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import .*$/gm, '').replace('export default', 'return')
  return new Function('V8', 'createDeviceControlSession', script)(
    { ApiEngine: { Run: call } }, createDeviceControlSession)
}

test('普通登录角色可使用可见控制按钮，不再要求管理员等级', () => {
  const component = controlComponent(() => null)
  assert.equal(component.computed.authorized.call({ user: { Id: 'operator', Level: 1 } }), true)
  assert.equal(component.computed.authorized.call({ user: {} }), false)
  assert.equal(component.computed.authorized.call({ user: { Id: 'operator', _AccessKeySession: true } }), false)
  const begin = pageSource.indexOf('deviceScheduleAllowed()')
  const code = pageSource.slice(begin, pageSource.indexOf('canGenerateDeviceQrCodeAction()', begin))
  const page = new Function('deviceControlFields', `return ({${code}})`)(deviceControlFields)
  const context = { currentUser: { Id: 'operator', Level: 1, _Roles: [{ Id: 'operator' }] }, detail: { IoTDeviceId: 'iot' },
    definition: { fields: [field('IoTControlSchedule', 'Button', 1, { BindRole: '["operator"]' })] } }
  assert.equal(page.deviceScheduleAllowed.call(context), true)
  context.currentUser._Roles = [{ Id: 'another-role' }]
  assert.equal(page.deviceScheduleAllowed.call(context), false)
})

test('服务端撤销按钮可见授权后，缓存字段不能保留操作入口', () => {
  const fields = [field('IoTControlPowerOn', 'Button', 1), field('IoTControlSchedule', 'Button', 2)]
  const descriptor = { Capabilities: { Operations: ['power-on'] }, Authorization: { Fields: [] } }
  assert.deepEqual(deviceControlActions(fields, descriptor), [])
  descriptor.Authorization.Fields = ['IoTControlPowerOn']
  assert.deepEqual(deviceControlActions(fields, descriptor).map(action => action.key), ['power-on'])
})

test('只默认展示开关机；滤芯与定时同组并且少量动作也默认折叠', () => {
  const component = controlComponent(() => null)
  const visible = deviceControlFields({ fields: ['IoTControlPowerOn', 'IoTControlPowerOff', 'IoTControlFilterReset', 'IoTControlSchedule'].map((Name, Sort) => field(Name, 'Button', Sort, { Label: Name === 'IoTControlFilterReset' ? '滤芯复位' : Name })) })
  const actions = deviceControlActions(visible, {}, { linked: false })
  const context = { actions, expanded: false }
  context.extraCount = component.computed.extraCount.call(context)
  assert.equal(context.extraCount, 2)
  assert.deepEqual(component.computed.groups.call(context).flatMap(group => group.actions.map(action => action.key)), ['power-on', 'power-off'])
  context.expanded = true
  const expandedGroups = component.computed.groups.call(context)
  assert.equal(expandedGroups[0].name, '电源控制')
  assert.equal(expandedGroups.at(-1).more, true)
  assert.equal(expandedGroups.slice(0, -1).some(group => group.more), false)
  const maintenance = expandedGroups.find(group => group.name === '维护操作')
  assert.deepEqual(maintenance.actions.map(action => action.label), ['滤芯复位', '定时开关机'])
  context.actions = actions.filter(action => !action.primary)
  context.extraCount = component.computed.extraCount.call(context)
  context.expanded = false
  assert.equal(context.extraCount, 2)
  assert.deepEqual(component.computed.groups.call(context).flatMap(group => group.actions), [])
  assert.equal(component.computed.groups.call(context)[0].more, true)
})

test('设备离线时禁用所有控制按钮，恢复在线后仍可在待回执期间编辑定时草稿', async () => {
  const component = controlComponent(() => null)
  const actions = deviceControlActions([
    field('IoTControlPowerOn', 'Button', 1), field('IoTControlPowerOff', 'Button', 2),
    field('IoTControlFilterReset', 'Button', 3), field('IoTControlSchedule', 'Button', 4)
  ], { Capabilities: { Operations: ['power-on', 'power-off', 'filter-reset'] } })
  const events = []
  const context = { authorized: true, linked: true, actions,
    state: { descriptor: { Online: false, Ready: false, FilterReset: { Ready: true } } },
    $emit: event => events.push(event) }
  context.scheduleAllowed = component.computed.scheduleAllowed.call(context)
  context.disabled = component.methods.disabled.bind(context)

  const scheduleAction = actions.find(action => action.editor)
  for (const action of actions) assert.equal(context.disabled(action), true, action.key)
  await component.methods.execute.call(context, scheduleAction)
  assert.deepEqual(events, [])

  context.state.descriptor.PendingCommand = { CommandId: 'original-command' }
  assert.equal(context.disabled(scheduleAction), true)
  assert.equal(component.computed.schedulePreview.call(context), false)
  await component.methods.execute.call(context, scheduleAction)
  assert.deepEqual(events, [])

  context.state.descriptor.Online = true
  assert.equal(context.disabled(actions[0]), true)
  assert.equal(context.disabled(scheduleAction), false)
  assert.equal(component.computed.schedulePreview.call(context), true)
  await component.methods.execute.call(context, scheduleAction)
  assert.deepEqual(events, ['open-schedule'])

  context.state.descriptor = { Online: true, Ready: true, FilterReset: { Ready: true } }
  for (const action of actions) assert.equal(context.disabled(action), false, action.key)
  assert.equal(component.computed.schedulePreview.call(context), false)

  context.state.descriptor.Online = false
  for (const action of actions) assert.equal(context.disabled(action), true, action.key)
  delete context.state.descriptor.Online
  for (const action of actions) assert.equal(context.disabled(action), false, action.key)
})

test('未登录和未关联不请求控制；普通角色通过控制接口取配置，销毁后拒绝迟到结果', async () => {
  const calls = []
  const component = controlComponent(async (...args) => { calls.push(args); return { Code: 0, Msg: '当前角色无权查看设备配置' } })
  const context = { ...component.data(), parentId: 'parent', linked: false, authorized: false, form: { IoTDeviceId: 'iot' }, definition: {} }
  await component.methods.start.call(context)
  assert.equal(calls.length, 0)
  context.linked = true
  await component.methods.start.call(context)
  assert.equal(calls.length, 0)
  context.authorized = true
  await component.methods.start.call(context)
  assert.equal(context.configuration, null)
  assert.equal(context.state.error, '当前角色无权查看设备配置')
  assert.equal(calls[0][0], 'xjy-device-iot-control')
  assert.equal(calls[0][1].Action, 'Inspect')
  let resolve
  const late = controlComponent(() => new Promise(done => { resolve = done }))
  const pendingContext = { ...late.data(), parentId: 'parent', linked: true, authorized: true, form: { IoTDeviceId: 'iot' }, definition: {} }
  const pending = late.methods.start.call(pendingContext)
  late.beforeUnmount.call(pendingContext)
  resolve({ Code: 1, Data: { IoTControlMode: 'override' } })
  await pending
  assert.equal(pendingContext.configuration, null)
})

test('刷新不会丢弃执行中或结果未知的原指令会话', () => {
  const component = controlComponent(() => null)
  const restarts = []
  let queries = 0
  const context = { state: { busy: true }, start: options => restarts.push(options), session: { status: () => queries++ } }
  component.watch.revision.call(context)
  context.state = { uncertainId: 'original-command' }
  component.watch.revision.call(context)
  assert.equal(restarts.length, 0)
  assert.equal(queries, 1)
  context.state = { busy: false, uncertainId: '' }
  component.watch.revision.call(context)
  assert.deepEqual(restarts, [{ preserveExpansion: true }])
})

function scheduleComponent() {
  const modals = []
  const events = []
  const script = read('../src/pages/business/components/device-iot-schedule.vue').match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace(/^import[\s\S]*?from ['"][^'"]+['"]/gm, '').replace('export default', 'return')
  const component = new Function(...Object.keys(schedule), 'uni', script)(...Object.values(schedule), { showModal: options => modals.push(options) })
  const context = { ...component.data(), allowed: true, visible: true, editingDisabled: false, canSend: true, $nextTick: run => run(), $emit: event => events.push(event) }
  for (const [name, method] of Object.entries(component.methods)) context[name] = method.bind(context)
  return { context, component, modals, events }
}

test('已发送但未确认时可编辑时间、填入和重置，但不能再次下发；撤权仍禁止编辑', () => {
  const { context, component } = scheduleComponent()
  context.state = { current: { State: 'Queued' }, info: { Capability: { CanSend: true }, Connection: { Online: true } } }
  context.editingDisabled = component.computed.editingDisabled.call(context)
  context.submissionLocked = component.computed.submissionLocked.call(context)
  assert.equal(context.editingDisabled, false)
  assert.equal(component.computed.canSend.call(context), false)
  context.changeWorkdayTime('workdayOn', { detail: { value: '09:20' } }); context.preset()
  assert.equal(context.days[0].On, '09:20')
  context.reset(); assert.deepEqual(context.days, schedule.emptySchedule())
  context.allowed = false; assert.equal(component.computed.editingDisabled.call(context), true)
})

test('时间选择、批量填入与一键重置只改草稿；锁定或无效时段不改变七天计划', () => {
  const { context, modals } = scheduleComponent()
  context.changeWorkdayTime('workdayOn', { detail: { value: '09:30' } })
  context.changeWorkdayTime('workdayOff', { detail: { value: '17:15' } })
  context.preset(); assert.equal(context.days[4].On, '09:30'); assert.equal(context.days[4].Off, '17:15')
  const previous = structuredClone(context.days)
  context.workdayOff = '08:00'; context.preset()
  assert.deepEqual(context.days, previous); assert.equal(modals[0].title, '时间段不正确')
  context.editingDisabled = true; context.reset(); assert.deepEqual(context.days, previous)
  context.editingDisabled = false; context.reset()
  assert.deepEqual(context.days, schedule.emptySchedule()); assert.match(context.notice.title, /已清空/)
})

test('结果主动弹出且留在固定区，取消与离页后的迟到结果不弹提示', async () => {
  for (const tone of ['success', 'error', 'pending']) {
    const { context, modals, events } = scheduleComponent()
    const result = { tone, title: `结果-${tone}`, message: '完整结果原因' }
    context.session = { state: { active: true }, send: async () => result }
    await context.send()
    assert.deepEqual(context.notice, result); assert.equal(modals[0].content, result.message); assert.equal(modals[0].showCancel, false)
    assert.deepEqual(events, ['refresh'])
    assert.equal(context.operation, '')
  }
  for (const result of [undefined, { tone: 'success', title: '迟到结果', message: '忽略' }]) {
    const { context, modals } = scheduleComponent()
    context.session = { state: { active: true }, send: async () => { if (result) context.visible = false; return result } }
    await context.send(); assert.equal(modals.length, 0)
  }
})

test('小程序滚动到指定日期编辑区，仅改这天锁定日期，可校验并移除例外', () => {
  const { context, modals } = scheduleComponent()
  context.state.calendar = { Today: '2026-11-26' }
  context.editException('2026-11-25')
  assert.equal(context.exceptionEditor, null)
  context.editException('2026-11-27')
  assert.equal(context.scrollTarget, 'device-schedule-date-editor')
  context.changeException('Date', { detail: { value: '2026-11-28' } })
  context.changeException('Mode', { detail: { value: '1' } })
  context.changeException('Off', { detail: { value: '07:00' } })
  context.applyException()
  assert.match(modals.at(-1).content, /早于关机/)
  context.changeException('Off', { detail: { value: '16:00' } })
  context.applyException()
  assert.equal(context.exceptionEditor, null)
  assert.deepEqual(context.exceptions, [{ Date: '2026-11-27', Mode: 1, On: '08:00', Off: '16:00' }])
  context.removeException('2026-11-27')
  assert.deepEqual(context.exceptions, [])
})
