import { nativeFieldRoleVisibility } from '../../../platform/native-field-visibility.mjs'

export const DEVICE_CONTROL_ENGINE = 'xjy-device-iot-control'
export const DEVICE_CONTROL_OPERATIONS = [
  { key: 'power-on', field: 'IoTControlPowerOn', label: '设备开机', group: '电源控制', icon: 'power', tone: 'success', primary: true },
  { key: 'power-off', field: 'IoTControlPowerOff', label: '设备关机', group: '电源控制', icon: 'power', tone: 'danger', primary: true },
  { key: 'standby', field: 'IoTControlStandby', label: '设备待机', group: '电源控制', icon: 'pause', tone: 'neutral' },
  { key: 'cooling-on', field: 'IoTControlCoolingOn', label: '开启制冷', group: '温度控制', icon: 'cool', tone: 'primary' },
  { key: 'cooling-off', field: 'IoTControlCoolingOff', label: '关闭制冷', group: '温度控制', icon: 'cool', tone: 'neutral' },
  { key: 'heating-on', field: 'IoTControlHeatingOn', label: '开启制热', group: '温度控制', icon: 'heat', tone: 'warning' },
  { key: 'heating-off', field: 'IoTControlHeatingOff', label: '关闭制热', group: '温度控制', icon: 'heat', tone: 'neutral' },
  { key: 'filter-reset', field: 'IoTControlFilterReset', label: '滤芯复位', group: '维护操作', icon: 'reset', tone: 'warning' }
]

// 定时设置是独立计划编辑器，能力由定时接口判断，不能混入即时指令的 Operations 交集。
const scheduleAction = { key: 'week-schedule', field: 'IoTControlSchedule', label: '定时开关机', group: '维护操作', icon: 'status', tone: 'primary', editor: true }
const controlNames = new Set([...DEVICE_CONTROL_OPERATIONS.map(item => item.field.toLowerCase()), scheduleAction.field.toLowerCase(), 'iotcontrolstatus', 'iotcontrolfeedback', 'shuaxiniotkz'])
export function isDeviceControlField(field = {}) { return controlNames.has(String(field.Name || field.name || '').toLowerCase()) }

function fieldVisible(field, user) {
  // AppVisible 是移动端独立配置；只在未配置时继承 PC Visible，与通用原生字段一致。
  return Boolean(field && field.visible !== false
    && Number(field.AppVisible ?? field.Visible ?? 1) !== 0 && Number(field.IsDeleted || 0) !== 1
    && nativeFieldRoleVisibility(field, user).visible)
}

export function deviceControlFields(definition = {}, user = {}, tabKey = '') {
  return (definition.fields || []).filter(field => isDeviceControlField(field) && fieldVisible(field, user)
    && (!tabKey || field.formTabKey === tabKey))
}

export function deviceControlActions(fields = [], descriptor = {}, options = {}) {
  const { linked = true, configuration = null } = options
  let configured = null
  if (configuration) {
    const mode = String(configuration.IoTControlMode || 'inherit')
    if (mode === 'disabled') configured = []
    if (mode === 'override') {
      // 单台多选是显示依据；配置损坏时关闭入口，不能推断设备支持全部动作。
      try {
        const value = typeof configuration.IoTControlActions === 'string' ? JSON.parse(configuration.IoTControlActions) : configuration.IoTControlActions
        configured = Array.isArray(value) && value.every(item => typeof item === 'string') ? value : []
      } catch { configured = [] }
    }
  }
  const supported = descriptor?.Capabilities?.Operations || configured || []
  return [...DEVICE_CONTROL_OPERATIONS, scheduleAction].flatMap(item => {
    const field = fields.find(field => String(field.Name || '').toLowerCase() === item.field.toLowerCase())
    if (!field) return []
    // 接口逐次回读可见角色；旧页面缓存里的按钮不能扩大服务器本次授权。
    if (descriptor?.Authorization && !descriptor.Authorization.Fields?.includes(item.field)) return []
    if (linked && item.editor && options.requireConfiguration && !configuration) return []
    // 未关联时保留后台允许的入口并由组件禁用；关联后才与该设备能力取交集。
    if (linked && (configured && !configured.includes(item.key) || !item.editor && !supported.includes(item.key))) return []
    return [{ ...item, label: item.editor ? item.label : field.Label || item.label, sort: Number(field.Sort || 0), readonly: Number(field.Readonly || 0) === 1 }]
  }).sort((a, b) => a.sort - b.sort)
}

export function newDeviceCommandId() {
  // 编号用于同一次 Prepare/Dispatch/Status 的幂等关联，不用于授权；小程序无需浏览器 crypto。
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, key => {
    const value = Math.floor(Math.random() * 16)
    return (key === 'x' ? value : (value & 3) | 8).toString(16)
  })
}

export function createDeviceControlSession({ parentId, menuId, call, canOperate, changed = () => {},
  refreshSnapshot = () => {}, onSuccess = () => {}, onIssue = () => {}, newId = newDeviceCommandId,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 12,
  scheduleRefresh = setTimeout, cancelRefresh = clearTimeout }) {
  const state = { descriptor: null, command: null, busy: false, loading: false, error: '', message: '', uncertainId: '', active: true }
  let submittedCommandId = ''
  let refreshTimer
  const update = patch => { if (state.active) { Object.assign(state, patch); changed({ ...state }) } }
  const sameId = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase()
  const request = async params => {
    const result = await call(DEVICE_CONTROL_ENGINE, { ParentId: parentId, _SysMenuId: menuId, ...params })
    if (!result || Number(result.Code) !== 1 || !result.Data) throw new Error(result?.Msg || '控制服务未返回有效结果')
    return result.Data
  }
  function showCommand(command) {
    update({ command, message: command.Message || '正在等待设备确认。', uncertainId: command.Terminal ? '' : command.CommandId })
    notifyResult(command)
    // 只有设备回执或后续耗材复核才刷新快照；提交成功不能冒充设备执行成功。
    if (state.active && (command.Success === true || command.ReceiptConfirmed === true)) refreshSnapshot()
  }
  function notifyResult(command) {
    // 只提示本会话发起的指令终态，避免初次加载或反复查询时重播历史回执。
    if (!state.active || !submittedCommandId || !command?.Terminal || !sameId(command.CommandId, submittedCommandId)) return
    submittedCommandId = ''
    const message = typeof command.Message === 'string' ? command.Message.trim() : ''
    if (command.Success === true) onSuccess(message || '操作成功')
    if (command.Success === false) onIssue({ title: '操作失败', message: message || '设备未能完成本次操作。' })
    if (command.State === 'TimedOut') onIssue({ title: '操作超时', message: message || '未收到设备回执，无法确认设备是否执行。' })
  }
  function clearPendingRefresh() {
    if (refreshTimer !== undefined) cancelRefresh(refreshTimer)
    refreshTimer = undefined
  }
  function refreshAfterDeadline(command) {
    const seconds = Number(command?.WaitSeconds)
    if (!state.active || !Number.isFinite(seconds) || seconds <= 0) return
    refreshTimer = scheduleRefresh(async () => {
      if (state.active && !state.busy && !state.loading) await inspect()
    }, Math.min(seconds, 30) * 1000 + 250)
  }
  async function inspect() {
    clearPendingRefresh()
    update({ loading: true, error: '' })
    try {
      const descriptor = await request({ Action: 'Inspect' })
      update({ descriptor })
      const current = descriptor.PendingCommand || descriptor.LatestCommand || null
      // 仅当服务端明确确认没有活跃指令时，才清除已失效或未落库的本地等待。
      if (!state.uncertainId || sameId(current?.CommandId, state.uncertainId) || descriptor.PendingCommand === null) {
        if (current) update({ command: current, uncertainId: current.Terminal ? '' : current.CommandId,
          message: current.Message || '' })
        else if (descriptor.PendingCommand === null) update({ uncertainId: '' })
      }
      notifyResult(current)
      refreshAfterDeadline(descriptor.PendingCommand)
      return descriptor
    } catch (error) {
      update({ descriptor: null, error: error.message || '控制状态读取失败' })
      return null
    } finally { update({ loading: false }) }
  }
  async function status() {
    if (!state.active || state.busy) return
    const id = state.uncertainId || state.command?.CommandId
    update({ busy: true, error: '' })
    try {
      if (id) {
        if (state.command?.Operation === 'week-schedule') {
          // 计划上报核对由原定时接口完成；另一管理员无权查询该计划时仍查即时控制原编号。
          try { await call('xjy-device-iot-schedule', { Action: 'Status', ParentId: parentId, _SysMenuId: menuId, CommandId: id }) } catch { /* 保留待确认状态，不能推断已完成。 */ }
        }
        const data = await request({ Action: 'Status', CommandId: id })
        if (!sameId(data.Command?.CommandId, id)) throw new Error('指令编号不匹配，请保留原编号核对')
        showCommand(data.Command)
      }
    } catch (error) { update({ error: error.message }) }
    try { await inspect() }
    finally { update({ busy: false }) }
  }
  async function execute(operation, { confirm, selectFilter } = {}) {
    if (!state.active || state.busy || state.loading || state.uncertainId) return
    update({ busy: true, error: '', message: '' })
    let id = ''
    let pendingMessage = ''
    try {
      const descriptor = await inspect()
      if (!state.active) return
      if (!descriptor) {
        onIssue({ title: '操作失败', message: state.error })
        return
      }
      if (!canOperate(operation) || !descriptor.Capabilities?.Operations?.includes(operation)) throw new Error('当前设备或账号未获此操作授权')
      if (!descriptor.Ready) throw new Error(descriptor.Message || '设备当前不可控制')
      let reset = null
      if (operation === 'filter-reset') {
        if (!descriptor.FilterReset?.Ready) throw new Error(descriptor.FilterReset?.Message || '暂无可复位的滤芯参数')
        reset = await selectFilter(descriptor.FilterReset.Filters || [])
        if (!reset) return
      }
      if (!state.active) return
      if (!await confirm(reset) || !state.active) return
      // 确认期间字段权限可能变化，提交前再检查；权威授权、能力和在线状态仍由后端逐请求重算。
      if (!canOperate(operation)) throw new Error('操作权限已变化，请刷新后重试')
      id = newId()
      submittedCommandId = id
      update({ uncertainId: id, command: null, message: '正在保存控制指令…' })
      const prepared = await request({ Action: 'Prepare', Operation: operation, CommandId: id,
        ...(reset ? { FilterLevel: reset.Level, ResetBasis: reset.Basis } : {}) })
      if (!state.active) return
      if (!sameId(prepared.CommandId, id)) throw new Error('指令编号不匹配，未继续下发')
      showCommand(prepared)
      if (prepared.Terminal) return
      // 准备事务提交后才发独立 Dispatch。任何超时/未知结果均只查原编号，绝不自动重发。
      let dispatchError = ''
      try {
        const dispatched = await request({ Action: 'Dispatch', CommandId: id })
        if (!state.active) return
        if (sameId(dispatched.CommandId, id)) {
          showCommand(dispatched)
          if (dispatched.Terminal) return
        }
      } catch (error) {
        // 保留下发错误供最后提示，设备是否执行仍由原编号回执确认。
        dispatchError = error?.message || ''
      }
      for (let index = 0; index < attempts && state.active; index++) {
        try {
          const data = await request({ Action: 'Status', CommandId: id })
          if (!state.active) return
          if (sameId(data.Command?.CommandId, id)) {
            showCommand(data.Command)
            if (data.Command.Terminal) return
          }
        } catch { /* 有界状态查询允许暂时网络失败，但不能再次 Dispatch。 */ }
        if (index < attempts - 1 && state.active) await wait(3000)
      }
      pendingMessage = [dispatchError, '暂未收到设备确认，请查询原指令状态，勿重复下发。'].filter(Boolean).join('\n')
    } catch (error) {
      const message = `${error?.message || '控制请求失败'}${id ? '；请保留原指令编号查询，勿重复下发。' : ''}`
      update({ error: message })
      if (state.active) onIssue({ title: '操作失败', message })
    } finally {
      // 后台刷新能力不能擦掉本次失败/结果未知的原因；保留原编号供人工查询。
      if (state.active && id) {
        const operationError = state.error
        await inspect()
        if (operationError) update({ error: operationError })
        // 最后一次检查也没有终态时再提示待确认，避免和刚到的成功或失败回执同时弹出。
        if (state.active && pendingMessage && sameId(submittedCommandId, id)) {
          update({ message: pendingMessage })
          onIssue({ title: '结果待确认', message: pendingMessage })
        }
      }
      update({ busy: false })
    }
  }
  return { state, inspect, status, execute, dispose() { state.active = false; clearPendingRefresh() } }
}
