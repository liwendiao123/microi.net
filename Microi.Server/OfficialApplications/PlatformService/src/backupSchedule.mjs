export const backupJobName = 'microiDatabaseBackupScheduler'

export function missingTenantKeys(settings, catalog) {
  if (settings?.BackupAllEligible !== false || !Array.isArray(settings.TenantOsClients)) return []
  const valid = new Set((catalog || []).map(item => String(item?.OsClient || '').toLowerCase()))
  return [...new Set(settings.TenantOsClients.filter(key => !valid.has(String(key).toLowerCase())))]
}

// 备份表只反映已开始的任务。未注册、停用和无法读取运行态必须分别显示，避免用历史 LastTime 冒充执行证据。
export function backupScheduleState(job, catalog, response) {
  const warning = (title, detail) => ({ title, detail, warning:true })
  const settings = job?.Settings
  if (!settings) return warning('无法核实计划', '请重新读取备份设置')
  if (job.Status === '暂停' || settings.Enabled === false) {
    return { title:'计划已停用', detail:'需要定时备份时，请确认租户范围，启用并保存设置', warning:false }
  }
  if (missingTenantKeys(settings, catalog).length ||
      (settings.BackupAllEligible === false && !settings.TenantOsClients?.length)) {
    return warning('备份租户不可用', '请重新选择当前环境的租户并保存设置')
  }
  if (response?.Code !== 1 || !Array.isArray(response.Data)) return warning('无法核实计划', '请检查任务调度应用和查询权限')
  const info = response.DataAppend || {}
  if (info.Acquisition?.LastSelectionDisabled) return warning('系统已关闭任务调度', '请检查系统设置中的任务调度开关')
  if (info.Scheduler?.IsStarted === false || info.Scheduler?.IsShutdown || info.Scheduler?.InStandbyMode) {
    return warning('调度器未运行', '请检查任务调度服务')
  }
  const task = response.Data.find(item => item.JobName === backupJobName)
  if (!task || (Array.isArray(info.StoreTriggers) && info.StoreTriggers.length === 0)) {
    return warning('计划未注册', '请核对备份范围并重新保存设置')
  }
  if (!task.NextTime || task.Status !== '正常' ||
      info.StoreTriggers?.some(item => ['PAUSED','PAUSED_BLOCKED','ERROR','COMPLETE'].includes(item.TRIGGER_STATE))) {
    return warning('计划未就绪', '请在任务调度中检查触发器状态')
  }
  if (job.CronExpression !== task.CronExpression) return warning('运行计划与设置不一致', '请重新读取设置并核对执行周期')
  const previous = task.LastTime ? `上次触发 ${task.LastTime} · ` : ''
  const detail = `北京时间 · ${previous}下次执行 ${task.NextTime}`
  // 运行节点的系统时区可能与管理端不同。以实际触发器的下一次时间为准，不自行加减八小时。
  if (settings.ScheduleType === 'Daily') {
    const match = /[ T](\d{2}):(\d{2})/.exec(task.NextTime)
    if (match && (+match[1] !== Number(settings.Hour) || +match[2] !== Number(settings.Minute))) {
      return warning('执行时间与设置不一致', `${detail}，请核对服务器时区`)
    }
  }
  return { title:'计划已注册', detail, warning:false }
}
