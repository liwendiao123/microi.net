import assert from 'node:assert/strict'
import test from 'node:test'
import { applyWorkdaySchedule, createDeviceScheduleSession, emptySchedule, normalizedSchedule, scheduleLocked, scheduleResult, validateSchedule } from '../src/pages/business/utils/device-iot-schedule.mjs'

const id = '12345678-1234-4123-8123-123456789abc'
const days = () => emptySchedule().map((day, index) => index < 5 ? { ...day, Mode: 1, On: '08:00', Off: '18:00' } : day)
const info = () => ({ Capability: { CanSend: true }, Connection: { Online: true }, Latest: null })
const plan = (State, patch = {}) => ({ CommandId: id, State, StateLabel: State, Days: days(), Revision: 'revision', ...patch })
function fixture(handler = () => null, options = {}) {
  const calls = []
  const session = createDeviceScheduleSession({ parentId: 'parent', call: async (key, params) => {
    assert.equal(key, 'xjy-device-iot-schedule'); assert.equal(params.ParentId, 'parent')
    assert.equal(params._SysMenuId, options.menuId)
    calls.push(params)
    if (params.Action === 'CalendarInspect' && !options.calendar) return { Code: 0, Msg: '设备或操作参数无效。' }
    return await handler(params) || { Code: 1, Data: params.Action === 'Inspect' ? info() : plan(({ SaveDraft: 'Draft', Prepare: 'Prepared', Dispatch: 'Written', Status: 'Reported' })[params.Action]) }
  }, canOperate: () => true, newId: () => id, wait: async () => {}, attempts: 2, ...options })
  return { session, calls }
}
const confirm = async () => true

test('首次打开带出设备已上报计划；不同账号的只读计划不会复用别人的编号', async () => {
  const configured = { State: 'Reported', StateLabel: '设备当前已配置计划', CommandId: '', Days: days(), Source: 'device_report', PlanVerified: true }
  const { session, calls } = fixture(() => ({ Code: 1, Data: { ...info(), CurrentPlan: configured } }))
  await session.load()
  assert.deepEqual(session.state.days, days())
  assert.equal(session.state.commandId, '')
  assert.equal(session.state.current.Source, 'device_report')
  assert.deepEqual(calls.map(p => p.Action), ['Inspect', 'CalendarInspect'])
})

test('重开未编辑的计划接纳设备新配置；本地修改和未确认原编号仍保留', async () => {
  let configured = { ...plan('Reported', { CommandId: '' }), Source: 'device_report' }
  const { session } = fixture(() => ({ Code: 1, Data: { ...info(), Latest: configured } }))
  await session.load()
  configured = { ...configured, Days: days().map(day => day.Day === 1 ? { ...day, On: '09:30' } : day) }
  await session.refresh({ preserveEdits: false })
  assert.equal(session.state.days[0].On, '09:30')
  configured.Days[0].On = '10:00'
  await session.refresh({ preserveEdits: true })
  assert.equal(session.state.days[0].On, '09:30')
  session.state.current = plan('Queued'); session.state.commandId = id; session.state.needsQuery = true
  await session.refresh({ preserveEdits: false })
  assert.equal(session.state.commandId, id)
  assert.equal(session.state.days[0].On, '09:30')
})

test('重开刷新查询原编号并保留草稿；真实终态解除锁，查询失败不解除', async () => {
  let response = plan('Queued')
  const { session, calls } = fixture(p => ({ Code: 1, Data: p.Action === 'Inspect' ? { ...info(), Latest: response } : response }))
  await session.load()
  session.state.days[0].On = '09:20'
  assert.equal(scheduleLocked(session.state), true)
  await session.refresh()
  assert.equal(scheduleLocked(session.state), true); assert.equal(session.state.days[0].On, '09:20')
  response = plan('Reported', { PlanVerified: true })
  const result = await session.refresh()
  assert.equal(result.tone, 'success'); assert.equal(scheduleLocked(session.state), false)
  assert.equal(session.state.days[0].On, '09:20'); assert.equal(session.state.commandId, id)
  assert.ok(calls.every(p => ['Inspect', 'CalendarInspect', 'Status'].includes(p.Action)))
  const failed = fixture(p => { if(p.Action === 'Status') throw Error('查询超时'); return {Code:1,Data:{...info(),Latest:plan('Queued')}} })
  await failed.session.load(); await failed.session.refresh()
  assert.equal(scheduleLocked(failed.session.state), true); assert.equal(failed.session.state.loading, false)
})

test('周计划回执超时后结束等待，保留原编号和未下发的编辑', async () => {
  let response = plan('Queued', { WaitSeconds: 2 })
  const { session, calls } = fixture(request => ({
    Code: 1, Data: request.Action === 'Inspect' ? { ...info(), Latest: response } : response
  }))
  await session.load()
  session.state.days[0].On = '09:20'
  assert.equal(scheduleLocked(session.state), true)
  response = plan('TimedOut', { Terminal: true, Message: '等待设备计划回执超时。' })
  const result = await session.refresh()
  assert.equal(result.title, '计划回执超时')
  assert.equal(scheduleLocked(session.state), false)
  assert.equal(session.state.commandId, id)
  assert.equal(session.state.days[0].On, '09:20')
  assert.deepEqual(calls.map(request => request.Action), ['Inspect', 'CalendarInspect', 'Inspect', 'CalendarInspect', 'Status'])
})

test('七天计划校验、全天归零与跨午夜提示兼容后台', () => {
  assert.equal(validateSchedule(days()), '')
  const allDay = days(); allDay[0] = { Day: 1, Mode: 2, On: 'stale', Off: 'stale' }
  assert.deepEqual(normalizedSchedule(allDay)[0], { Day: 1, Mode: 2, On: '00:00', Off: '00:00' })
  for (const patch of [{ On: '25:00' }, { Off: '08:00' }, { On: '19:00' }, { Mode: 3 }, { Day: 2 }]) {
    const invalid = days(); Object.assign(invalid[0], patch); assert.ok(validateSchedule(invalid))
  }
  assert.ok(validateSchedule(days().slice(1)))
})

test('确认前无写入，连续点击只按同一编号保存、准备、下发一次', async () => {
  const { session, calls } = fixture()
  await session.load()
  assert.deepEqual(calls.map(call => call.Action), ['Inspect', 'CalendarInspect'])
  await Promise.all([session.send(days(), confirm), session.send(days(), confirm)])
  assert.deepEqual(calls.map(call => call.Action), ['Inspect', 'CalendarInspect', 'Inspect', 'SaveDraft', 'Prepare', 'Dispatch', 'Status'])
  assert.ok(calls.filter(call => call.CommandId).every(call => call.CommandId === id))
  assert.equal(session.state.current.State, 'Reported'); assert.equal(scheduleLocked(session.state), false)
})

test('取消、离线、能力未确认和权限撤销均不会写计划或下发', async () => {
  const cancelled = fixture(); await cancelled.session.send(days(), async () => false); assert.equal(cancelled.calls.length, 0)
  for (const inspected of [{ ...info(), Connection: { Online: false } }, { ...info(), Capability: { CanSend: false, Message: '未确认固件' } }]) {
    const { session, calls } = fixture(() => ({ Code: 1, Data: inspected }))
    await session.send(days(), confirm); assert.deepEqual(calls.map(call => call.Action), ['Inspect']); assert.ok(session.state.error)
  }
  let allowed = true
  const denied = fixture(() => null, { canOperate: () => allowed })
  await denied.session.send(days(), async () => { allowed = false; return true }); assert.equal(denied.calls.length, 0)
})

test('准备之后再次撤权不派发；保存返回内容或编号不一致也不派发', async () => {
  let allowed = true
  const denied = fixture(params => { if (params.Action === 'Prepare') allowed = false }, { canOperate: () => allowed })
  await denied.session.send(days(), confirm); assert.equal(denied.calls.some(call => call.Action === 'Dispatch'), false)
  for (const data of [plan('Draft', { CommandId: 'other' }), plan('Draft', { Days: emptySchedule() })]) {
    const { session, calls } = fixture(params => params.Action === 'SaveDraft' ? { Code: 1, Data: data } : null)
    await session.send(days(), confirm); assert.equal(calls.some(call => call.Action === 'Prepare'), false); assert.equal(session.state.needsQuery, true)
  }
})

test('响应丢失只查询原编号，未知结果阻止刷新或新发送', async () => {
  const { session, calls } = fixture(params => {
    if (params.Action === 'Dispatch') throw new Error('超时')
    if (params.Action === 'Status') return { Code: 1, Data: plan('Unknown') }
  })
  await session.send(days(), confirm)
  assert.equal(scheduleLocked(session.state), true)
  await session.send(days(), confirm); await session.status()
  assert.equal(calls.filter(call => call.Action === 'Dispatch').length, 1)
  assert.equal(calls.filter(call => call.Action === 'SaveDraft').length, 1)
  const uncertain = fixture(params => { if (params.Action === 'SaveDraft') throw new Error('保存响应丢失') })
  await uncertain.session.send(days(), confirm); await uncertain.session.load(); await uncertain.session.send(days(), confirm)
  assert.equal(uncertain.calls.filter(call => call.Action === 'SaveDraft').length, 1)
  assert.equal(uncertain.session.state.commandId, id)
})

test('离开页面后迟到的保存响应不会继续准备或下发', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const { session, calls } = fixture(async params => { if (params.Action === 'SaveDraft') await gate })
  const pending = session.send(days(), confirm)
  while (!calls.some(call => call.Action === 'SaveDraft')) await new Promise(resolve => setImmediate(resolve))
  session.dispose(); release(); await pending
  assert.equal(calls.some(call => call.Action === 'Prepare'), false)
})

test('回执确认与设备计划回读独立保留，草稿带原修订号保存', async () => {
  const { session, calls } = fixture(params => params.Action === 'Inspect'
    ? { Code: 1, Data: { ...info(), Latest: plan('Draft') } }
    : params.Action === 'Status' ? { Code: 1, Data: plan('Confirmed', { ReceiptConfirmed: true, PlanVerified: false }) } : null)
  await session.load(); await session.send(days(), confirm)
  assert.equal(calls.find(call => call.Action === 'SaveDraft').ExpectedRevision, 'revision')
  assert.equal(session.state.current.PlanVerified, false)
})

test('自选工作日时段只修改周一到周五，保留周末与原数组；无效时段拒绝', () => {
  const original = days(); original[5] = { Day: 6, Mode: 2, On: '00:00', Off: '00:00' }
  const result = applyWorkdaySchedule(original, '09:30', '17:15')
  assert.ok(result.slice(0, 5).every(day => day.Mode === 1 && day.On === '09:30' && day.Off === '17:15'))
  assert.deepEqual(result.slice(5), original.slice(5)); assert.equal(original[0].On, '08:00')
  for (const range of [['17:00', '09:00'], ['09:00', '09:00'], ['25:00', '26:00']]) assert.throws(() => applyWorkdaySchedule(original, ...range))
})

test('下发返回明确成功、拒绝、回执待核对和轮询未定结果，取消无提示', async () => {
  const cases = [
    [plan('Reported', { PlanVerified: true }), 'success', '计划下发成功'],
    [plan('Rejected', { Message: '设备拒绝当前计划' }), 'error', '计划下发失败'],
    [plan('Confirmed', { ReceiptConfirmed: true, PlanVerified: false }), 'pending', '设备已确认，待回读'],
    [plan('Written'), 'pending', '下发结果待确认']
  ]
  for (const [data, tone, title] of cases) {
    const { session } = fixture(params => params.Action === 'Status' ? { Code: 1, Data: data } : null)
    const result = await session.send(days(), confirm)
    assert.equal(result.tone, tone); assert.equal(result.title, title); assert.equal(session.state.busy, false)
    assert.equal((await session.status()).title, title)
  }
  const cancelled = fixture()
  assert.equal(await cancelled.session.send(days(), async () => false), undefined)
})

test('请求失败不得沿用旧成功；保存响应丢失提示待确认；拒绝原因原样保留', async () => {
  assert.equal(scheduleResult({ current: plan('Reported', { PlanVerified: true }), error: '无权下发' }).tone, 'error')
  const failed = fixture(params => params.Action === 'Inspect' ? { Code: 0, Msg: '当前账号没有权限' } : null)
  assert.equal((await failed.session.send(days(), confirm)).message, '当前账号没有权限')
  const unknown = fixture(params => { if (params.Action === 'SaveDraft') throw new Error('网络超时') })
  const result = await unknown.session.send(days(), confirm)
  assert.equal(result.tone, 'pending'); assert.match(result.message, /网络超时.*原编号/)
  const rejected = fixture(params => params.Action === 'Prepare' ? { Code: 1, Data: plan('RejectedBeforeSend', { Message: '设备当前不可用' }) } : null)
  assert.equal((await rejected.session.send(days(), confirm)).message, '设备当前不可用')
})

const calendar = (patch = {}) => ({
  Ready: true, Managed: true, Revision: 'current', Today: '2027-02-09', WeekStart: '2027-02-08', WeekEnd: '2027-02-14',
  Days: days(), Week: emptySchedule().map((day, index) => ({ ...day, Date: `2027-02-${String(8 + index).padStart(2, '0')}`, Source: 'Holiday', Holiday: '春节' })),
  HolidayOff: true, Exceptions: [], CalendarCovered: true, SyncState: 'Pending', WorkerTaskId: 'task', ...patch
})

test('读取共用策略和本周历史，离线可保存，提交后等待设备回读', async () => {
  const original = calendar()
  let stored
  const { session, calls } = fixture(request => {
    if (request.Action === 'Inspect') return { Code: 1, Data: { ...info(), Connection: { Online: false }, CurrentPlan: plan('Reported', { Days: emptySchedule() }) } }
    if (request.Action === 'CalendarInspect') return { Code: 1, Data: stored || original }
    if (request.Action === 'CalendarSave') {
      stored = calendar({ Revision: 'saved', Days: request.Days, HolidayOff: request.HolidayOff, Exceptions: request.Exceptions })
      return { Code: 1, Data: stored }
    }
    if (request.Action === 'CalendarStart') return { Code: 1, Data: stored }
  }, { calendar: true, menuId: 'source-menu' })
  await session.load()
  assert.equal(session.state.days[0].On, '08:00')
  assert.equal(session.state.calendar.Week[0].Date, '2027-02-08')
  assert.equal(session.state.calendar.Week[0].Mode, 0)
  const settings = { HolidayOff: true, Exceptions: [{ Date: '2027-02-10', Mode: 1, On: '10:00', Off: '16:00' }] }
  assert.equal(await session.saveCalendar(days(), settings, () => false), undefined)
  assert.deepEqual(calls.map(request => request.Action), ['Inspect', 'CalendarInspect'])
  const result = await session.saveCalendar(days(), settings, confirm)
  assert.equal(result.title, '计划已保存')
  assert.equal(result.tone, 'pending')
  assert.deepEqual(calls.at(-2), { Action: 'CalendarSave', ParentId: 'parent', _SysMenuId: 'source-menu', Days: days(), ...settings, ExpectedRevision: 'current' })
  assert.deepEqual(calls.at(-1), { Action: 'CalendarStart', ParentId: 'parent', _SysMenuId: 'source-menu' })
  stored.SyncState = 'Verified'
  assert.equal((await session.refresh({ silent: true })).tone, 'success')
  assert.equal(calls.filter(request => request.Action === 'CalendarStart').length, 1)
})

test('指定日期拒绝过去、无效、重复与跨午夜，刷新不改变未保存编辑的修订号', async () => {
  let current = calendar()
  const { session, calls } = fixture(request => request.Action === 'CalendarInspect' ? { Code: 1, Data: current } : null, { calendar: true })
  await session.load()
  const oneDay = { Date: '2027-02-10', Mode: 1, On: '08:00', Off: '18:00' }
  for (const Exceptions of [[{ ...oneDay, Date: '2027-02-08' }], [{ ...oneDay, Date: '2027-02-30' }],
    [{ ...oneDay, Off: '02:00' }], [oneDay, oneDay], [{ ...oneDay, Date: '2028-02-11' }]]) {
    assert.equal((await session.saveCalendar(days(), { HolidayOff: true, Exceptions }, confirm)).tone, 'error')
  }
  assert.equal(calls.filter(request => request.Action === 'CalendarSave').length, 0)
  current = calendar({ Revision: 'pc-modified' })
  await session.refresh({ preserveEdits: true, silent: true })
  assert.equal(session.state.calendar.Revision, 'pc-modified')
  assert.equal(session.state.calendarDraft.ExpectedRevision, 'current')
  await session.refresh({ preserveEdits: false })
  assert.equal(session.state.calendarDraft.ExpectedRevision, 'pc-modified')
})

test('保存未确认或撤权不启动后台同步；计划已存但启动失败可显式重试', async () => {
  let allowed = true
  const denied = fixture(request => {
    if (request.Action === 'CalendarInspect') return { Code: 1, Data: calendar() }
    if (request.Action === 'CalendarSave') {
      allowed = false
      return { Code: 1, Data: calendar({ Revision: 'saved' }) }
    }
  }, { calendar: true, canOperate: () => allowed })
  await denied.session.load()
  await denied.session.saveCalendar(days(), { HolidayOff: true, Exceptions: [] }, confirm)
  assert.ok(denied.calls.every(request => request.Action !== 'CalendarStart'))

  let current = calendar(), submitted = false
  const retried = fixture(request => {
    if (request.Action === 'CalendarInspect') return { Code: 1, Data: current }
    if (request.Action === 'CalendarSave') {
      current = calendar({ Revision: 'saved' })
      return { Code: 1, Data: current }
    }
    if (request.Action === 'CalendarStart') {
      if (!submitted) { submitted = true; throw new Error('网络超时') }
      return { Code: 1, Data: current }
    }
  }, { calendar: true })
  await retried.session.load()
  assert.equal((await retried.session.saveCalendar(days(), { HolidayOff: true, Exceptions: [] }, confirm)).title, '计划已保存，同步未确认')
  assert.equal(retried.session.state.retryCalendarStart, true)
  assert.equal((await retried.session.retryCalendar(confirm)).title, '计划已保存')
  assert.equal(retried.calls.filter(request => request.Action === 'CalendarSave').length, 1)
})

test('日期读取失败保留原因，禁止退回旧下发入口', async () => {
  const { session, calls } = fixture(request => request.Action === 'CalendarInspect' ? { Code: 0, Msg: '日期规则暂不可读' } : null, { calendar: true })
  await session.load()
  assert.equal(session.state.calendarError, '日期规则暂不可读')
  assert.equal(await session.send(days(), confirm), undefined)
  assert.ok(calls.every(request => ['Inspect', 'CalendarInspect'].includes(request.Action)))
})
