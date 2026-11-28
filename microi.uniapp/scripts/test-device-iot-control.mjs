import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { deviceActionSectionKey } from '../src/tenants/xjy/device-detail-actions.mjs'
import { createDeviceControlSession, deviceControlFields, deviceControlActions, DEVICE_CONTROL_OPERATIONS, newDeviceCommandId } from '../src/pages/business/utils/device-iot-control.mjs'

const descriptor = () => ({ Ready: true, Capabilities: { Operations: DEVICE_CONTROL_OPERATIONS.map(item => item.key) },
  FilterReset: { Ready: true, Filters: [{ Level: 2, Basis: 'server-basis', Used: 42, Threshold: 360, Enabled: 1 }] } })
const commandId = '12345678-1234-4123-8123-123456789abc'
const command = patch => ({ CommandId: commandId, Terminal: false, Success: null, Message: '等待设备确认', ...patch })
function fixture(handler = () => null, options = {}) {
  const calls = [], refreshed = [], successMessages = [], notices = []
  const session = createDeviceControlSession({ parentId: 'parent-id', menuId: 'menu-id', newId: () => commandId,
    canOperate: () => true, wait: async () => {}, attempts: 2,
    refreshSnapshot: () => refreshed.push(true),
    onSuccess: message => successMessages.push(message),
    onIssue: notice => notices.push(notice),
    call: async (key, params) => {
      calls.push(params)
      const result = await handler(params)
      return result || { Code: 1, Data: params.Action === 'Inspect' ? descriptor() : params.Action === 'Status' ? { Command: command({ Terminal: true, Success: true }) } : command() }
    }, ...options })
  return { session, calls, refreshed, successMessages, notices }
}
const confirm = async () => true

test('服务端回执等待结束后，及时解除锁并保留超时指令的原编号', async () => {
  const elapsed = command({ State: 'TimedOut', Terminal: true, Message: '等待设备回执超时，无法确认设备是否执行。' })
  const { session, calls, notices } = fixture(({ Action }) =>
    Action === 'Status' ? { Code: 1, Data: { Command: elapsed } } : null)
  await session.execute('power-on', { confirm })
  assert.equal(session.state.uncertainId, '')
  assert.equal(session.state.command.CommandId, commandId)
  assert.equal(calls.filter(item => item.Action === 'Dispatch').length, 1)
  assert.deepEqual(notices, [{ title: '操作超时', message: elapsed.Message }])
})

test('已打开页面在服务端回执期限到达时自动回读并解除原指令锁', async () => {
  let value = { ...descriptor(), Ready: false, PendingCommand: command({ WaitSeconds: 2 }) }
  let timer
  const { session, calls } = fixture(() => ({ Code: 1, Data: value }), {
    scheduleRefresh(callback, milliseconds) { timer = { callback, milliseconds }; return 1 },
    cancelRefresh() { timer = null }
  })
  await session.inspect()
  assert.equal(session.state.uncertainId, commandId)
  assert.ok(timer.milliseconds >= 2000)
  value = { ...descriptor(), PendingCommand: null, LatestCommand: command({ State: 'TimedOut', Terminal: true }) }
  await timer.callback()
  assert.equal(session.state.descriptor.Ready, true)
  assert.equal(session.state.uncertainId, '')
  assert.equal(session.state.command.State, 'TimedOut')
  assert.ok(calls.every(item => item.Action === 'Inspect'))
  session.dispose()
  assert.equal(timer, null)
})

test('刷新接纳同编号终态解除旧锁；空列表及另一条指令不能误解除', async () => {
  let value = { ...descriptor(), PendingCommand: command({ Operation: 'week-schedule' }) }
  const { session } = fixture(() => ({ Code: 1, Data: value }))
  await session.inspect(); assert.equal(session.state.uncertainId, commandId)
  value = descriptor(); await session.inspect(); assert.equal(session.state.uncertainId, commandId)
  value = { ...descriptor(), LatestCommand: command({ CommandId: 'another-id', Terminal: true }) }
  await session.inspect(); assert.equal(session.state.uncertainId, commandId)
  value = { ...descriptor(), LatestCommand: command({ Terminal: true, Success: true }) }
  await session.inspect(); assert.equal(session.state.uncertainId, ''); assert.equal(session.state.command.Success, true)
})

test('设备资料动作固定完整定义中的资料分组，切换 IoT/售后 Tab 不会重定位', () => {
  const definition = { relatedGroups: [
    { key: 'basic', name: '设备信息', tabKey: 'base', fields: [{ Name: 'ShebeiBH' }] },
    { key: 'iot', name: '', tabKey: 'iot', fields: [{ Name: 'IoTControlFeedback' }] },
    { key: 'after-sales', name: '售后记录', tabKey: 'after-sales', fields: [] }
  ] }
  for (const active of ['base', 'iot', 'after-sales']) {
    const key = deviceActionSectionKey(definition)
    assert.deepEqual(definition.relatedGroups.filter(group => group.tabKey === active && group.key === key).map(group => group.key), active === 'base' ? ['basic'] : [])
  }
  assert.equal(deviceActionSectionKey({ groups: [{ key: 'renamed', name: '资料', fields: [{ Name: 'ShebeiBH' }] }] }), 'renamed')
  assert.equal(deviceActionSectionKey({ groups: [{ key: 'iot', fields: [{ Name: 'IoTControlFeedback' }] }] }), '')
})

test('按钮同时遵守字段角色/显隐、所属 Tab 与后端能力，不能执行任意后台 V8', () => {
  const fields = DEVICE_CONTROL_OPERATIONS.map((item, Sort) => ({ Name: item.field, Label: item.label, Sort, formTabKey: 'iot', Component: 'Button', AppVisible: 1 }))
  const definition = { fields }
  assert.equal(deviceControlFields(definition, {}, 'base').length, 0)
  const projected = deviceControlActions(deviceControlFields(definition, {}, 'iot'), { Capabilities: { Operations: ['power-on', 'filter-reset', 'arbitrary-code'] } })
  assert.deepEqual(projected.map(item => item.key), ['power-on', 'filter-reset'])
  for (const patch of [{ Visible: 0, AppVisible: undefined }, { AppVisible: 0 }, { visible: false }, { IsDeleted: 1 }, { BindRole: '["revoked"]' }]) {
    const result = deviceControlFields({ fields: [{ ...fields[0], ...patch }] }, {}, 'iot')
    assert.equal(result.length, 0)
  }
})

test('每周定时入口由后台字段决定，不被即时控制能力列表吞掉', () => {
  const field = { Name: 'IoTControlSchedule', Label: '每周定时开关机', Component: 'Button', AppVisible: 1, formTabKey: 'iot', BindRole: '["operator"]' }
  const definition = { fields: [field] }
  const user = { Id: 'user', RoleIds: ['operator'] }
  assert.deepEqual(deviceControlActions(deviceControlFields(definition, user, 'iot'), {}).map(action => action.key), ['week-schedule'])
  assert.equal(deviceControlFields(definition, { RoleIds: ['other'] }, 'iot').length, 0)
  assert.equal(deviceControlFields({ fields: [{ ...field, AppVisible: 0 }] }, user, 'iot').length, 0)
  assert.equal(deviceControlFields(definition, user, 'base').length, 0)
  assert.equal(deviceControlFields({ fields: [{ ...field, Visible: 0, AppVisible: 1 }] }, user, 'iot').length, 1)
})

test('确认后先准备再下发，只展示同一编号的设备确认；双击只提交一次', async () => {
  const message = '设备开机成功（设备已确认）。'
  const { session, calls, refreshed, successMessages } = fixture(({ Action }) => Action === 'Status'
    ? { Code: 1, Data: { Command: command({ Terminal: true, Success: true, Message: message }) } } : null)
  await Promise.all([session.execute('power-on', { confirm }), session.execute('power-on', { confirm })])
  assert.deepEqual(calls.map(item => item.Action), ['Inspect', 'Prepare', 'Dispatch', 'Status', 'Inspect'])
  assert.ok(calls.every(item => item.ParentId === 'parent-id' && item._SysMenuId === 'menu-id'))
  assert.ok(calls.filter(item => item.CommandId).every(item => item.CommandId === commandId))
  assert.equal(session.state.command.Success, true)
  assert.equal(session.state.busy, false)
  assert.equal(refreshed.length, 1)
  assert.deepEqual(successMessages, [message])
  await session.status()
  assert.deepEqual(successMessages, [message])
})

test('超时后查询原指令才提示成功，空文案兜底且历史回执不弹提示', async () => {
  let completed = false
  const receipt = command({ Terminal: true, Success: true, Message: ' ' })
  const previous = { ...receipt, CommandId: 'previous-command' }
  const { session, successMessages } = fixture(({ Action, CommandId }) => {
    if (Action === 'Inspect') return { Code: 1, Data: { ...descriptor(), LatestCommand: previous } }
    if (Action === 'Status') {
      const result = CommandId === previous.CommandId ? previous : completed ? receipt : command()
      return { Code: 1, Data: { Command: result } }
    }
    return null
  })
  await session.inspect()
  await session.status()
  assert.deepEqual(successMessages, [])
  await session.execute('power-on', { confirm })
  assert.deepEqual(successMessages, [])
  completed = true
  await session.status()
  assert.deepEqual(successMessages, ['操作成功'])
})

test('取消、离线、能力不支持或确认期间撤权均不会 Prepare/Dispatch', async () => {
  const cancelled = fixture()
  await cancelled.session.execute('power-on', { confirm: async () => false })
  assert.deepEqual(cancelled.calls.map(item => item.Action), ['Inspect'])
  assert.deepEqual(cancelled.notices, [])
  for (const value of [{ ...descriptor(), Ready: false, Message: '设备离线' }, { ...descriptor(), Capabilities: { Operations: [] } }]) {
    const { session, calls } = fixture(() => ({ Code: 1, Data: value }))
    await session.execute('power-on', { confirm })
    assert.deepEqual(calls.map(item => item.Action), ['Inspect'])
    assert.ok(session.state.error)
  }
  let allowed = true
  const revoked = fixture(() => null, { canOperate: () => allowed })
  await revoked.session.execute('power-on', { confirm: async () => { allowed = false; return true } })
  assert.equal(revoked.calls.some(item => item.Action === 'Prepare'), false)
})

test('设备拒绝时提示接口原因，重复查询同一失败回执不再弹窗', async () => {
  const message = '设备关机失败，设备返回处理失败。'
  const { session, notices, successMessages, refreshed } = fixture(({ Action }) => Action === 'Status'
    ? { Code: 1, Data: { Command: command({ Terminal: true, Success: false, Message: message }) } } : null)
  await session.execute('power-off', { confirm })
  await session.status()
  assert.deepEqual(notices, [{ title: '操作失败', message }])
  assert.deepEqual(successMessages, [])
  assert.deepEqual(refreshed, [])
})

test('操作期间能力读取失败或准备被拒绝，主动展示接口返回原因', async () => {
  const message = '当前角色无权操作该设备。'
  for (const rejectedAction of ['Inspect', 'Prepare']) {
    const { session, calls, notices } = fixture(({ Action }) => Action === rejectedAction ? { Code: 0, Msg: message } : null)
    await session.execute('power-on', { confirm })
    assert.equal(calls.some(item => item.Action === 'Dispatch'), false)
    assert.equal(notices.length, 1)
    assert.equal(notices[0].title, '操作失败')
    assert.ok(notices[0].message.startsWith(message))
  }
})

test('滤芯需手动选级别并确认，只传后端给的 Basis；回执待复核不显示成功', async () => {
  const { session, calls, refreshed, successMessages } = fixture(params => params.Action === 'Status'
    ? { Code: 1, Data: { Command: command({ Terminal: true, ReceiptConfirmed: true, Success: null, Verification: { Verified: false } }) } } : null)
  await session.execute('filter-reset', { selectFilter: async rows => rows[0], confirm: async row => row.Level === 2 })
  const prepared = calls.find(item => item.Action === 'Prepare')
  assert.deepEqual(prepared, { ParentId: 'parent-id', _SysMenuId: 'menu-id', Action: 'Prepare', Operation: 'filter-reset', CommandId: commandId, FilterLevel: 2, ResetBasis: 'server-basis' })
  assert.equal(session.state.command.Success, null)
  assert.equal(refreshed.length, 1)
  assert.deepEqual(successMessages, [])
  const cancelled = fixture()
  await cancelled.session.execute('filter-reset', { selectFilter: async () => null, confirm })
  assert.equal(cancelled.calls.some(item => item.Action === 'Prepare'), false)
})

test('下发超时只查询原编号，未知状态阻止新指令；手动查询不补发', async () => {
  const { session, calls, notices } = fixture(params => {
    if (params.Action === 'Dispatch') throw new Error('连接超时')
    if (params.Action === 'Status') return { Code: 1, Data: { Command: command() } }
    return null
  })
  await session.execute('power-on', { confirm })
  const before = calls.length
  await session.execute('power-off', { confirm })
  assert.equal(calls.length, before)
  assert.equal(session.state.uncertainId, commandId)
  await session.status()
  assert.equal(calls.filter(item => item.Action === 'Dispatch').length, 1)
  assert.equal(calls.filter(item => item.Action === 'Prepare').length, 1)
  assert.ok(calls.filter(item => item.Action === 'Status').every(item => item.CommandId === commandId))
  assert.match(session.state.message, /等待设备确认/)
  assert.equal(notices.length, 1)
  assert.equal(notices[0].title, '结果待确认')
  assert.match(notices[0].message, /连接超时[\s\S]+勿重复下发/)
})

test('准备响应丢失或编号不匹配，不继续下发也不换号重试', async () => {
  for (const result of [() => { throw new Error('响应丢失') }, () => ({ Code: 1, Data: command({ CommandId: 'other-command' }) })]) {
    const { session, calls } = fixture(params => params.Action === 'Prepare' ? result() : null)
    await session.execute('power-on', { confirm })
    assert.equal(calls.some(item => item.Action === 'Dispatch'), false)
    assert.equal(session.state.uncertainId, commandId)
    assert.match(session.state.error, /原指令编号/)
  }
})

test('切换 Tab/记录后处置实例，迟到的 Prepare 响应不会继续下发', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const { session, calls } = fixture(async params => { if (params.Action === 'Prepare') { await gate; return { Code: 1, Data: command() } } })
  const pending = session.execute('power-on', { confirm })
  while (!calls.some(item => item.Action === 'Prepare')) await new Promise(resolve => setImmediate(resolve))
  session.dispose()
  release()
  await pending
  assert.equal(calls.some(item => item.Action === 'Dispatch'), false)
})

test('错误的最近指令不能冒充本次结果，查询失败关闭旧能力', async () => {
  const { session, calls } = fixture(params => params.Action === 'Status'
    ? { Code: 1, Data: { Command: command({ CommandId: 'other', Terminal: true, Success: true }) } } : null)
  await session.execute('power-on', { confirm })
  assert.equal(session.state.command.Success, null)
  assert.equal(session.state.uncertainId, commandId)
  assert.equal(calls.filter(item => item.Action === 'Dispatch').length, 1)
  let fail = false
  const errors = fixture(() => fail ? { Code: 0, Msg: '权限已撤销' } : null)
  await errors.session.inspect()
  fail = true
  await errors.session.inspect()
  assert.equal(errors.session.state.descriptor, null)
  assert.equal(errors.session.state.error, '权限已撤销')
})

test('小程序编号格式兼容现有后端，控制卡片含双列、展开、触摸区与反馈', () => {
  assert.match(newDeviceCommandId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  const component = fs.readFileSync(new URL('../src/pages/business/components/device-iot-controls.vue', import.meta.url), 'utf8')
  assert.match(component, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/)
  assert.match(component, /更多控制/)
  assert.match(component, /min-height: 46px/)
  assert.match(component, /state.command\?\.Success === true/)
  assert.match(component, /beforeUnmount\(\).*dispose/)
  assert.doesNotMatch(component, /\beval\(|new Function|V8Code/)
})
