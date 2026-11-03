export const FAULT_TABLE = 'diy_xjy_iot_fault'
export const FAULT_ASSIGNMENT_COMMAND = 'xjy-iot-fault-assign'

export function isFaultAssignment(context = {}) {
  return String(context.tableName || '').toLowerCase() === FAULT_TABLE &&
    context.defaultValues?.FaultCommand === FAULT_ASSIGNMENT_COMMAND
}

// 页面标记只选择提交适配器；实际权限、人员归属、状态和审计由接口重新计算。
export function faultAssignmentParams(id, form = {}, menuId = '') {
  const selected = form.AssignUserId
  const personId = typeof selected === 'object' && selected ? selected.Id : selected
  if (!id) throw new Error('缺少故障记录，请返回列表重试')
  if (typeof personId !== 'string' || !personId.trim()) throw new Error('请选择服务人员')
  if (!String(form.PlannedServiceAt || '').trim()) throw new Error('请选择计划服务时间')
  return {
    Action: 'Assign', Id: id, AssignUserId: personId.trim(),
    PlannedServiceAt: String(form.PlannedServiceAt).trim(),
    AssignmentReason: String(form.AssignmentReason || '').trim().slice(0, 500),
    ...(menuId ? { _SysMenuId: menuId } : {})
  }
}

export async function saveFaultAssignment(context, callApiEngine) {
  if (String(context.tableName || '').toLowerCase() !== FAULT_TABLE ||
    context.values?.FaultCommand !== FAULT_ASSIGNMENT_COMMAND) return null
  // 只提交指派所需的白名单字段，绝不落入通用 CRUD 或传递客户端审计/能力值。
  const result = await callApiEngine('xjy-iot-fault-action',
    faultAssignmentParams(context.rowId, context.values, context.menuId))
  if (!result || Number(result.Code) !== 1) throw new Error(result?.Msg || '指派失败，请重试')
  return result
}
