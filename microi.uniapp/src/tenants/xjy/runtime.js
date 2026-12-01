import { buildTaskScopeWhere } from './task-responsibility.mjs'
import { navigateToVisitCheckin } from './checkin-location.js'

async function repairMetrics(callApiEngine, context) {
  if (!context.QueryRequired) return context
  if (!context.MenuId || !context.ActorId || !context.TenantId) throw new Error('报修提醒范围无效')
  const where = [
    { Name: 'TaskSource', Type: '=', Value: 'CustomerRepair' },
    { Name: 'ZhuangtaiZ', Type: '=', Value: 1 },
    { Name: 'TenantId', Type: '=', Value: context.TenantId },
    ...(context.AllAuthorized === true ? [] : [
      { GroupStart: true, Name: 'ShouhouRYID', Type: '=', Value: context.ActorId },
      { AndOr: 'OR', Name: 'HouxuFZRID', Type: '=', Value: context.ActorId, GroupEnd: true }
    ])
  ]
  const query = async (conditions) => {
    const result = await callApiEngine('platform-module-data', {
      Action: 'GetTableData', ModuleEngineKey: 'Diy_ShouhouDD', _SysMenuId: context.MenuId,
      _PageIndex: 1, _PageSize: 1, _SelectFields: ['Id'],
      _Keyword: '', _OrderBy: 'YujiSHSJ', _OrderByType: 'ASC', _Where: conditions
    })
    if (!result || Number(result.Code) !== 1) throw new Error(result?.Msg || '报修提醒读取失败')
    if (result.DataCount == null || !Number.isSafeInteger(Number(result.DataCount)) || Number(result.DataCount) < 0) throw new Error('报修提醒数量无效')
    return result
  }
  const total = await query(where)
  const count = Number(total.DataCount)
  if (!count) return { ...context, Value: 0 }
  const free = await query([...where,
    { GroupStart: true, Name: 'ShouhouRYID', Type: '=', Value: null },
    { AndOr: 'OR', Name: 'ShouhouRYID', Type: '=', Value: '', GroupEnd: true }
  ])
  const unassigned = Math.min(count, Number(free.DataCount))
  return { ...context, Value: count, Pending: count - unassigned, Unassigned: unassigned,
    TaskId: count === 1 ? String(total.Data?.[0]?.Id || '') : '' }
}

/** 工作台独立待办提醒，不依赖消息 Tab 或 AI 助手开关。 */
export async function loadWorkspaceNotices({ callApiEngine, previousNotices = [] }) {
  const sources = [
    { key: 'device-fault', engine: 'xjy-iot-fault-action', title: '物联网故障', tone: 'danger' },
    { key: 'customer-repair', engine: 'xjy-repair-notices', title: '客户报修', tone: 'warning' }
  ]
  // 两个来源独立刷新；单个来源失败保留其上次结果，不能把失败解释为没有待办。
  const results = await Promise.allSettled(sources.map(async (source) => {
    const result = await callApiEngine(source.engine, { Action: 'Metrics' })
    if (!result || Number(result.Code) !== 1) throw new Error(result?.Msg || `${source.title}提醒加载失败`)
    const data = source.key === 'customer-repair'
      ? await repairMetrics(callApiEngine, result.Data || {}) : result.Data || {}
    const count = Number(data.Value || 0)
    if (!Number.isFinite(count) || count <= 0 || !data.MenuId) return []
    return [{
      key: source.key, title: source.title, tone: source.tone, count,
      detail: `${Number(data.Pending || 0)} 条待接单 · ${Number(data.Unassigned || 0)} 条待分派`,
      metrics: [
        { label: '待接单', value: Number(data.Pending || 0) },
        { label: '待分派', value: Number(data.Unassigned || 0) }
      ],
      menuId: String(data.MenuId), allAuthorized: data.AllAuthorized === true,
      taskId: source.key === 'customer-repair' && count === 1 ? String(data.TaskId || '') : ''
    }]
  }))
  if (results.every((result) => result.status === 'rejected')) throw results[0].reason
  const notices = results.flatMap((result, index) => result.status === 'fulfilled'
    ? result.value : previousNotices.filter((notice) => notice.key === sources[index].key))
  if (results.some((result) => result.status === 'rejected')) notices.hasErrors = true
  return notices
}

/** 路由由租户代码固定构造；服务端只返回经过授权的业务编号。 */
export function openWorkspaceNotice({ notice, navigateTo }) {
  if (notice.key === 'device-fault' && notice.menuId) {
    // 与服务管理入口复用同一业务列表及其授权菜单解析，保留高级筛选、状态统计和业务操作。
    navigateTo({ url: '/pages/business/list?key=deviceFaults' })
    return true
  }
  if (notice.key !== 'customer-repair') return false
  const url = notice.taskId ? `/pages/task/detail?id=${encodeURIComponent(notice.taskId)}`
    : `/pages/task/list?source=CustomerRepair&repairScope=${notice.allAuthorized ? 'all' : 'assigned'}&scope=all&state=%E5%BE%85%E6%8E%A5%E5%8D%95&period=all`
  navigateTo({ url })
  return true
}

export async function loadHomeSummary(context, options = {}) {
  const {
    user = {},
    getRoleProfile,
    getBusinessModule,
    loadModuleRows,
    callApiEngine
  } = context
  const role = getRoleProfile(user)
  const summary = { orders: 0, devices: 0, services: 0, tasks: 0, customers: 0 }

  if (!role.isInternal) {
    try {
      const result = await callApiEngine('my_some_count', {})
      const data = result && result.Data ? result.Data : result || {}
      summary.orders = Number(data.orderCount ?? 0)
      summary.devices = Number(data.ShebeiCount ?? 0)
      summary.services = Number(data.FuwuCount ?? 0)
    } catch (error) {}
    return summary
  }

  const pendingStates = ['待接单', '待服务', '待客服验收', '待客户验收', '待评价', '暂停']
  const taskWhere = [{ Name: 'Zhuangtai', Type: 'In', Value: pendingStates }]
  if ((role.isService || role.isSupport) && !role.isAdmin && user.Id) {
    taskWhere.push(...buildTaskScopeWhere('todo', user.Id))
  }
  const common = { pageIndex: 1, pageSize: 1, refresh: options.refresh === true }
  const requests = [
    loadModuleRows(getBusinessModule('orders'), common),
    loadModuleRows(getBusinessModule('devices'), common),
    loadModuleRows(getBusinessModule('serviceRecords'), common),
    loadModuleRows(getBusinessModule('tasks'), { ...common, extraWhere: taskWhere }),
    loadModuleRows(getBusinessModule('customers'), common)
  ]
  const results = await Promise.allSettled(requests)
  const keys = ['orders', 'devices', 'services', 'tasks', 'customers']
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') summary[keys[index]] = Number(result.value.count || 0)
  })
  return summary
}

export async function openBusiness(context, key) {
  const { getBusinessEntry, getBusinessModule, openForm } = context
  const moduleConfig = getBusinessModule(key)
  const entry = getBusinessEntry(key)
  if (!moduleConfig) {
    uni.showToast({ title: '功能配置不存在', icon: 'none' })
    return null
  }
  if (key === 'tasks' || moduleConfig.target === 'task-list') {
    uni.navigateTo({ url: '/pages/task/list' })
  } else if (moduleConfig.target === 'native-list') {
    uni.navigateTo({ url: `/pages/business/list?key=${encodeURIComponent(key)}` })
  } else if (moduleConfig.target === 'native-page') {
    if (moduleConfig.path === '/pages/native/checkin') {
      navigateToVisitCheckin({ url: moduleConfig.path })
    } else {
      uni.navigateTo({ url: moduleConfig.path })
    }
  } else if (moduleConfig.target === 'form-add') {
    await openForm({
      table: moduleConfig.table,
      mode: 'Add',
      title: moduleConfig.title,
      menuAliases: moduleConfig.menuAliases
    })
  } else if (moduleConfig.table) {
    uni.navigateTo({ url: `/pages/business/list?key=${encodeURIComponent(key)}` })
  } else {
    uni.showToast({ title: '功能配置不完整', icon: 'none' })
  }
  return entry
}

export function scanDevice(context) {
  const { appConfig, parseDeviceId, requireLogin } = context
  if (!requireLogin()) return
  uni.scanCode({
    onlyFromCamera: false,
    success: (result) => {
      const deviceId = parseDeviceId(result.result)
      if (!deviceId) {
        uni.showModal({
          title: '未识别设备',
          content: `二维码中没有有效的设备编号，请确认扫描的是${appConfig.appName || '平台'}设备码。`,
          showCancel: false
        })
        return
      }
      uni.navigateTo({ url: `/pages/task/scan?deviceId=${encodeURIComponent(deviceId)}` })
    },
    fail: (error) => {
      const message = error && error.errMsg && error.errMsg.includes('cancel') ? '' : '扫码失败，请重试'
      if (message) uni.showToast({ title: message, icon: 'none' })
    }
  })
}

export default {
  loadWorkspaceNotices,
  openWorkspaceNotice,
  loadHomeSummary,
  openBusiness,
  scanDevice
}
