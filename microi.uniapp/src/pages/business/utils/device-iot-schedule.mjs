import { newDeviceCommandId } from './device-iot-control.mjs'

export const SCHEDULE_ENGINE = 'xjy-device-iot-schedule'
export const scheduleWeekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
export const emptySchedule = () => scheduleWeekdays.map((_, index) => ({ Day: index + 1, Mode: 0, On: '00:00', Off: '00:00' }))
const copy = days => days.map(day => ({ ...day }))
const terminal = plan => plan?.Terminal === true || ['Confirmed', 'Reported', 'Rejected', 'RejectedBeforeSend', 'ExpiredBeforeSend', 'TimedOut'].includes(plan?.State)
const clockTime = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
const dateStamp = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN
const dayMilliseconds = 86400000
const syncStates = {
  NotStarted: '尚未启动日期同步', Pending: '已保存，等待后台同步', Waiting: '等待设备回执或计划回读',
  Verified: '设备周计划已回读一致', Offline: '设备离线，等待重连', Unknown: '原下发结果待核对',
  Rejected: '设备拒绝了计划', Disabled: '设备定时能力已停用', TaskFailed: '后台同步失败', TaskStopped: '后台同步已停止'
}
const calendarDraft = calendar => ({
  HolidayOff: calendar.HolidayOff === true,
  Exceptions: copy(calendar.Exceptions),
  ExpectedRevision: calendar.Revision || ''
})
const same = (first, second) => JSON.stringify(first) === JSON.stringify(second)
export const calendarMaxDate = today => Number.isFinite(dateStamp(today))
  ? new Date(dateStamp(today) + 365 * dayMilliseconds).toISOString().slice(0, 10) : ''
export const calendarSyncLabel = calendar => syncStates[calendar?.SyncState] || '等待确认同步状态'
export const calendarCanRetry = calendar => Boolean(calendar?.Managed && (!calendar.WorkerTaskId ||
  ['TaskFailed', 'TaskStopped', 'Disabled'].includes(calendar.SyncState)))
export const calendarNeedsPolling = calendar => Boolean(calendar?.Managed && ['Pending', 'Waiting'].includes(calendar.SyncState))

export function normalizeDateException(entry, today) {
  const date = dateStamp(entry?.Date)
  if (!Number.isFinite(date) || date < dateStamp(today) || entry.Date > calendarMaxDate(today) ||
      new Date(date).toISOString().slice(0, 10) !== entry.Date) throw new Error('请选择从今天起一年内的有效日期。')
  if (![0, 1, 2].includes(entry.Mode)) throw new Error('请选择指定日期的运行模式。')
  if (entry.Mode === 1 && (!clockTime(entry.On) || !clockTime(entry.Off) || entry.On >= entry.Off)) {
    throw new Error('指定日期的开机时间须早于关机时间，暂不支持跨午夜。')
  }
  return { Date: entry.Date, Mode: entry.Mode, On: entry.Mode === 1 ? entry.On : '00:00', Off: entry.Mode === 1 ? entry.Off : '00:00' }
}

function calendarSettings(days, settings, today) {
  const exceptions = settings?.Exceptions
  if (typeof settings?.HolidayOff !== 'boolean' || !Array.isArray(exceptions) || exceptions.length > 366) {
    throw new Error('节假日设置无效，最多支持 366 条指定日期。')
  }
  const normalized = exceptions.map(entry => normalizeDateException(entry, today)).sort((first, second) => first.Date.localeCompare(second.Date))
  if (normalized.some((entry, index) => index > 0 && entry.Date === normalized[index - 1].Date)) throw new Error('指定日期不能重复。')
  return { Days: normalizedSchedule(days), HolidayOff: settings.HolidayOff, Exceptions: normalized }
}

function calendarResult(calendar) {
  const title = calendarSyncLabel(calendar)
  if (calendar.SyncState === 'Verified') return { tone: 'success', title: '计划已保存并同步', message: '设备上报的七天计划已回读一致。' }
  if (['Rejected', 'TaskFailed', 'TaskStopped', 'Disabled'].includes(calendar.SyncState)) {
    return { tone: 'error', title, message: calendar.SyncMessage || '请确认设备状态后重新同步已保存的计划。' }
  }
  if (calendar.SyncState === 'Unknown') return { tone: 'pending', title, message: '请刷新状态核对设备最近上报计划。' }
  return { tone: 'pending', title: '计划已保存', message: `${title}。设备同步结果见下方状态。` }
}

export function validateSchedule(days) {
  if (!Array.isArray(days) || days.length !== 7) return '请完整设置周一至周日。'
  for (let index = 0; index < 7; index++) {
    const day = days[index], name = scheduleWeekdays[index]
    if (day?.Day !== index + 1 || ![0, 1, 2].includes(day.Mode)) return `${name}：请选择运行模式。`
    if (day.Mode === 1) {
      if (![day.On, day.Off].every(clockTime)) return `${name}：请填写有效的开关机时间。`
      if (day.On >= day.Off) return `${name}：开机时间须早于关机时间，暂不支持跨午夜。`
    }
  }
  return ''
}

export function normalizedSchedule(days) {
  const error = validateSchedule(days)
  if (error) throw new Error(error)
  return days.map(day => ({ Day: day.Day, Mode: day.Mode, On: day.Mode === 1 ? day.On : '00:00', Off: day.Mode === 1 ? day.Off : '00:00' }))
}

export function applyWorkdaySchedule(days, on, off) {
  const next = days.map((day, index) => index < 5 ? { ...day, Mode: 1, On: on, Off: off } : { ...day })
  const error = validateSchedule(next)
  if (error) throw new Error(error)
  return next
}

/** 传输受理不能当设备执行成功；错误优先于旧计划的成功标记，避免新下发失败仍提示成功。 */
export function scheduleResult(state, query = false) {
  const plan = state.current
  if (state.error) return { tone: !query && state.needsQuery ? 'pending' : 'error', title: query ? '查询失败' : state.needsQuery ? '下发结果待确认' : '下发失败', message: state.error }
  if (['Rejected', 'RejectedBeforeSend', 'ExpiredBeforeSend'].includes(plan?.State)) return { tone: 'error', title: '计划下发失败', message: plan.Message || plan.StateLabel || '设备拒绝了本次计划，请检查设备后重试。' }
  if (plan?.State === 'TimedOut') return { tone: 'error', title: '计划回执超时', message: plan.Message || '未收到设备回执，请核对设备计划后再操作。' }
  if (plan?.PlanVerified === true) return { tone: 'success', title: '计划下发成功', message: '设备上报的七天计划已与本次设置核对一致。' }
  if (plan?.ReceiptConfirmed === true) return { tone: 'pending', title: '设备已确认，待回读', message: '设备已确认接收计划，尚待回读核对。请稍后查询下发结果。' }
  return { tone: 'pending', title: '下发结果待确认', message: `${plan?.Message || plan?.StateLabel || '尚未收到设备执行结果。'} 请稍后查询下发结果，勿重复下发。` }
}

export function scheduleLocked(state) {
  return state.needsQuery || Boolean(state.current && state.current.State !== 'Draft' && !terminal(state.current))
}

/** 复用 PC 的草稿→准备→派发契约；服务端独立验证身份、绑定和固件能力，不接收客户端角色或报文。 */
export function createDeviceScheduleSession({ parentId, menuId, call, canOperate, changed = () => {}, newId = newDeviceCommandId,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 12 }) {
  const state = { info: null, current: null, commandId: '', days: emptySchedule(), calendar: null, calendarDraft: null,
    calendarError: '', retryCalendarStart: false, loading: false, refreshing: false, busy: false, needsQuery: false, error: '', message: '', active: true }
  const update = patch => { if (state.active) { Object.assign(state, patch); changed({ ...state }) } }
  const request = async (Action, params = {}) => {
    if (!canOperate()) throw new Error('当前账号没有定时设置权限，请刷新后重试。')
    const response = await call(SCHEDULE_ENGINE, { Action, ParentId: parentId, ...(menuId ? { _SysMenuId: menuId } : {}), ...params })
    if (Action === 'CalendarInspect' && Number(response?.Code) === 0 && response.Msg === '设备或操作参数无效。') return null
    if (!response || Number(response.Code) !== 1 || !response.Data) throw new Error(response?.Msg || '定时计划读取失败')
    return response.Data
  }
  function applyCalendar(calendar, preserveEdits = false) {
    const patch = { calendar, calendarError: '' }
    if (!preserveEdits) {
      patch.calendarDraft = calendar ? calendarDraft(calendar) : null
      if (calendar?.Managed) patch.days = copy(calendar.Days)
    }
    update(patch)
  }
  async function inspectCalendar(preserveEdits) {
    try {
      const calendar = await request('CalendarInspect')
      if (!state.active || !canOperate()) return
      if (calendar === null || calendar.Ready === false) {
        if (state.calendar || state.calendarDraft) throw new Error('日期计划暂不可用，请刷新后重试。')
        applyCalendar(null, preserveEdits)
        return
      }
      if (calendar.Ready !== true || !Array.isArray(calendar.Week) || calendar.Week.length !== 7 ||
          !Array.isArray(calendar.Exceptions) || typeof calendar.HolidayOff !== 'boolean' ||
          validateSchedule(calendar.Days) || !calendarMaxDate(calendar.Today)) {
        throw new Error('日期计划数据不完整，请刷新后重试。')
      }
      applyCalendar(calendar, preserveEdits)
    } catch (error) { update({ calendarError: error.message }) }
  }
  function accept(plan, id) {
    if (String(plan?.CommandId || '').toLowerCase() !== id.toLowerCase()) throw new Error('计划编号不匹配，请查询原编号，未继续下发。')
    update({ current: plan, message: plan.StateLabel || plan.Message || '' })
    return plan
  }
  async function load() {
    if (!state.active || state.busy || state.loading || state.refreshing || state.needsQuery) return
    update({ loading: true, error: '', info: null })
    try {
      const info = await request('Inspect')
      if (!state.active || !canOperate()) return
      const plan = info.Latest || info.CurrentPlan || null
      update({ info, current: plan, commandId: plan?.CommandId || '', days: plan?.Days ? copy(plan.Days) : emptySchedule() })
      await inspectCalendar(false)
    } catch (error) { update({ error: error.message }) }
    finally { update({ loading: false }) }
  }
  async function status() {
    if (!state.active || state.busy || !state.commandId) return
    update({ busy: true, error: '' })
    try {
      const plan = await request('Status', { CommandId: state.commandId })
      if (!state.active) return
      accept(plan, state.commandId)
      update({ needsQuery: false })
      return scheduleResult(state, true)
    } catch (error) { update({ error: error.message }); return scheduleResult(state, true) }
    finally { update({ busy: false }) }
  }
  // 重开或查询时更新能力与原编号，保留未下发的编辑草稿；只读状态流程绝不进入派发。
  async function refresh({ preserveEdits = true, silent = false } = {}) {
    if (!state.active || state.busy || state.loading || state.refreshing) return
    update({ [silent ? 'refreshing' : 'loading']: true, error: '' })
    try {
      const info = await request('Inspect')
      if (!state.active || !canOperate()) return
      update({ info })
      await inspectCalendar(preserveEdits)
      if (!state.active || !canOperate()) return
      if (state.calendarError) return { tone: 'error', title: '日期计划读取失败', message: state.calendarError }
      if (state.calendar?.Managed) {
        if (state.calendar.SyncState === 'Verified') update({ retryCalendarStart: false })
        return calendarResult(state.calendar)
      }
      // 重开未编辑的面板时接纳设备当前计划；个人草稿与结果未知的原编号继续保留。
      if (!preserveEdits && !state.needsQuery && (!state.current || terminal(state.current))) {
        const plan = info.Latest || info.CurrentPlan || null
        update({ current: plan, commandId: plan?.CommandId || '', days: plan?.Days ? copy(plan.Days) : emptySchedule() })
        return { tone: 'info', title: '计划已刷新', message: plan?.Days ? '已载入当前设备的七天计划。' : '设备尚无已配置计划。' }
      }
      if (state.commandId) {
        const id = state.commandId
        const plan = await request('Status', { CommandId: id })
        if (!state.active) return
        accept(plan, id)
        update({ needsQuery: false })
        return scheduleResult(state, true)
      }
      return { tone: 'info', title: '状态已刷新', message: '已重新读取设备状态，当前编辑草稿已保留。' }
    } catch (error) { update({ error: error.message }); return state.active ? scheduleResult(state, true) : undefined }
    finally { update({ [silent ? 'refreshing' : 'loading']: false }) }
  }
  async function saveCalendar(days, settings, confirm) {
    if (!state.active || state.busy || state.loading || state.refreshing || state.calendarError || !state.calendarDraft) return
    let payload
    try { payload = calendarSettings(days, settings, state.calendar.Today) }
    catch (error) { return { tone: 'error', title: '请检查计划设置', message: error.message } }
    update({ busy: true, error: '' })
    let saved = false
    try {
      if (!await confirm(payload) || !state.active || !canOperate()) return
      if (!state.info?.Capability?.CanSend) throw new Error(state.info?.Capability?.Message || '当前设备未开放定时计划。')
      const stored = await request('CalendarSave', { ...payload, ExpectedRevision: state.calendarDraft.ExpectedRevision })
      if (!state.active || !canOperate()) return
      if (stored.Managed !== true || !stored.Revision || !same(calendarSettings(stored.Days, stored, stored.Today), payload)) {
        throw new Error('保存返回的策略与确认内容不一致，请刷新核对。')
      }
      saved = true
      applyCalendar(stored)
      const started = await request('CalendarStart')
      if (!state.active || !canOperate()) return
      if (started.Managed !== true || !started.WorkerTaskId || !same(calendarSettings(started.Days, started, started.Today), payload)) {
        throw new Error('同步任务返回的策略与确认内容不一致，请刷新核对。')
      }
      applyCalendar(started)
      update({ retryCalendarStart: false })
      return calendarResult(started)
    } catch (error) {
      update({ retryCalendarStart: saved })
      return state.active && canOperate() ? { tone: 'error', title: saved ? '计划已保存，同步未确认' : '保存结果待确认',
        message: `${error.message} 请刷新状态核对。` } : undefined
    } finally { update({ busy: false }) }
  }
  async function retryCalendar(confirm) {
    if (!state.active || state.busy || state.loading || state.refreshing || !state.calendar?.Managed ||
        !state.info?.Capability?.CanSend || (!calendarCanRetry(state.calendar) && !state.retryCalendarStart)) return
    update({ busy: true, error: '' })
    try {
      if (!await confirm() || !state.active || !canOperate()) return
      const latest = await request('CalendarInspect')
      if (!state.active || !canOperate()) return
      if (latest?.Revision !== state.calendarDraft?.ExpectedRevision) throw new Error('设备计划已更新，请刷新后重新核对。')
      const started = await request('CalendarStart')
      if (!state.active || !canOperate()) return
      if (!started?.Managed || !started.WorkerTaskId) throw new Error('同步任务状态未确认，请刷新核对。')
      applyCalendar(started)
      update({ retryCalendarStart: false })
      return calendarResult(started)
    } catch (error) {
      return state.active && canOperate() ? { tone: 'error', title: '同步未确认', message: error.message } : undefined
    } finally { update({ busy: false }) }
  }
  async function send(days, confirm) {
    if (!state.active || state.busy || state.loading || state.refreshing || state.calendarError || state.calendar?.Managed || scheduleLocked(state)) return
    let submitted
    try { submitted = normalizedSchedule(days) } catch (error) { update({ error: error.message }); return scheduleResult(state) }
    update({ busy: true, error: '', message: '' })
    try {
      if (!await confirm(copy(submitted)) || !state.active) return
      // 确认之后再回读设备能力及在线状态，避免使用打开面板时的旧状态。
      const info = await request('Inspect')
      if (!state.active) return
      update({ info })
      if (!info.Capability?.CanSend) throw new Error(info.Capability?.Message || '当前设备未开放定时下发。')
      if (!info.Connection?.Online) throw new Error('设备离线，请恢复在线后再下发。')
      const id = state.current?.State === 'Draft' ? state.commandId : newId()
      update({ commandId: id, needsQuery: true })
      const draft = await request('SaveDraft', { CommandId: id, Days: submitted, ExpectedRevision: state.current?.State === 'Draft' ? state.current.Revision || '' : '' })
      if (!state.active) return
      accept(draft, id)
      if (draft.State !== 'Draft' || JSON.stringify(normalizedSchedule(draft.Days)) !== JSON.stringify(submitted)) throw new Error('保存的计划与确认内容不一致，请查询原编号。')
      update({ days: copy(draft.Days) })
      const prepared = await request('Prepare', { CommandId: id })
      if (!state.active) return
      accept(prepared, id)
      if (prepared.State !== 'Prepared') { update({ needsQuery: false }); return scheduleResult(state) }
      if (JSON.stringify(normalizedSchedule(prepared.Days)) !== JSON.stringify(submitted)) throw new Error('计划已被其他页面修改，未继续下发。')
      // 每阶段都是独立持久请求；响应丢失后只查原编号，离页后不再进入下一阶段。
      try {
        const sent = await request('Dispatch', { CommandId: id })
        if (!state.active) return
        accept(sent, id)
      } catch (error) { update({ message: `${error.message}；正在查询原编号，不会重发。` }) }
      for (let index = 0; index < attempts && state.active; index++) {
        const plan = await request('Status', { CommandId: id })
        if (!state.active) return
        accept(plan, id)
        update({ needsQuery: false })
        if (terminal(plan)) return scheduleResult(state)
        if (index < attempts - 1) await wait(3000)
      }
      if (state.active) return scheduleResult(state)
    } catch (error) { update({ error: `${error.message}${state.needsQuery ? ' 请保留原编号查询，勿重复下发。' : ''}` }); return state.active ? scheduleResult(state) : undefined }
    finally { update({ busy: false }) }
  }
  return { state, load, status, refresh, send, saveCalendar, retryCalendar, dispose() { state.active = false } }
}
