/*
 * V8 ApiEngine
 * ApiEngineKey: shouhoudd_next_return_visit
 * Version: v1.0.0
 * Function:
 * - 只读解析当前周期回访所属订单的下一期计划，复核操作人及订单归属，返回时间和计划摘要；历史无订单及非周期任务保留手填。
 */

// 统一分钟/秒精度并校验真实日历；返回空串表示计划数据无效。
function normalizeTime(value) {
  var text = String(value || '').trim();
  var parts = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!parts) return '';
  var date = new Date(Number(parts[1]), Number(parts[2])-1, Number(parts[3]), Number(parts[4]), Number(parts[5]), Number(parts[6] || 0));
  if (date.getFullYear() !== Number(parts[1]) || date.getMonth()+1 !== Number(parts[2]) ||
    date.getDate() !== Number(parts[3]) || date.getHours() !== Number(parts[4]) ||
    date.getMinutes() !== Number(parts[5]) || date.getSeconds() !== Number(parts[6] || 0)) return '';
  return text.length === 16 ? text + ':00' : text;
}

// 摘要用于发现打开页面后计划变更；提交端仍重算时间，摘要不承担授权。
function planResult(task, mode, reason, currentTime, nextTask) {
  var nextTime = nextTask ? normalizeTime(nextTask.YujiSHSJ) : '';
  if (nextTask && !nextTime) return { Code: 0, Msg: '下一期回访的计划服务时间无效，请先核对任务计划。' };
  var data = { Mode: mode, Reason: reason, NextTaskId: nextTask ? String(nextTask.Id) : '',
    NextTaskNo: nextTask ? String(nextTask.ShouhouFWBH || '') : '', NextTime: nextTime };
  data.PlanToken = V8.EncryptHelper.SHA256(JSON.stringify([
    String(task.Id), String(task.DingdanID || ''), String(task.KehuID || ''), String(task.TenantId || ''),
    mode, currentTime, data.NextTaskId, nextTime
  ]));
  return { Code: 1, Data: data };
}

var input = JSON.parse(JSON.stringify(V8.Param || {}));
if (typeof input.Id !== 'string' || !input.Id.trim() || input.Id.length > 50) return { Code: 0, Msg: '缺少有效的任务编号。' };
var operator = V8.CurrentUser;
if (!operator || !operator.Id) return { Code: 0, Msg: '请先登录。' };
var taskResult = V8.FormEngine.GetFormData('Diy_ShouhouDD', {
  Id: input.Id.trim(), _SelectFields: ['Id', 'DingdanID', 'KehuID', 'TenantId', 'ShouhouRYID', 'Leixing', 'LeixingZ', 'ShifouZQXSH', 'YujiSHSJ']
}, V8.DbTrans);
if (!taskResult || Number(taskResult.Code) !== 1 || !taskResult.Data) return { Code: 0, Msg: '回访任务不存在或无权读取。' };
var task = taskResult.Data;
// 授权与完成服务入口一致；不会因为下一期指派给其他人而将它误认为不存在。
if (Number(operator.Level || 0) < 9999 &&
  (!task.TenantId || String(operator.TenantId || '') !== String(task.TenantId) ||
   (String(operator.Id) !== String(task.ShouhouRYID || '') && Number(operator.Level || 0) < 999))) {
  return { Code: 0, Msg: '仅当前服务人员或同商家管理员可读取回访计划。' };
}
if (!(Number(task.LeixingZ) === 7 || task.Leixing === '回访')) return { Code: 0, Msg: '当前任务不是回访任务。' };
if (!(task.ShifouZQXSH === true || Number(task.ShifouZQXSH) === 1)) return planResult(task, 'manual', '当前为非周期回访，请按实际安排填写下次跟进时间。', '', null);
if (!String(task.DingdanID || '').trim()) return planResult(task, 'manual', '当前任务未关联订单，无法确定下一期回访，请核对订单或手动填写。', '', null);
if (!task.KehuID || !task.TenantId) return { Code: 0, Msg: '任务客户或商家信息缺失，请先核对任务。' };
var orderResult = V8.FormEngine.GetFormData('Diy_Dingdan', {
  Id: task.DingdanID, _SelectFields: ['Id', 'KehuID', 'TenantId']
}, V8.DbTrans);
if (!orderResult || Number(orderResult.Code) !== 1 || !orderResult.Data ||
  String(orderResult.Data.KehuID || '') !== String(task.KehuID) ||
  String(orderResult.Data.TenantId || '') !== String(task.TenantId)) return { Code: 0, Msg: '任务关联订单不存在或客户、商家不一致，请先核对订单。' };
var currentTime = normalizeTime(task.YujiSHSJ);
if (!currentTime) return { Code: 0, Msg: '当前回访的计划服务时间无效，请先核对任务计划。' };
// 时间字段为历史 varchar，转为 DATETIME 比较分钟/秒；固定查询只返回最近一期。
// 必须显式限定订单、客户、商家和周期回访；排除已删除、已取消任务，其他执行状态均参与排序。
var nextTask = V8.DbTrans.FromSql(
  "SELECT Id,ShouhouFWBH,YujiSHSJ FROM Diy_ShouhouDD WHERE DingdanID=@orderId AND KehuID=@customerId AND TenantId=@tenantId " +
  "AND ShifouZQXSH=1 AND (LeixingZ=7 OR Leixing='回访') AND IFNULL(IsDeleted,0)<>1 AND IFNULL(ZhuangtaiZ,0)<>5 " +
  "AND Id<>@taskId AND CAST(YujiSHSJ AS DATETIME)>CAST(@currentTime AS DATETIME) ORDER BY CAST(YujiSHSJ AS DATETIME),Id LIMIT 1"
).AddInParameter('@orderId', String(task.DingdanID)).AddInParameter('@customerId', String(task.KehuID))
  .AddInParameter('@tenantId', String(task.TenantId)).AddInParameter('@taskId', String(task.Id))
  .AddInParameter('@currentTime', currentTime).First();
return planResult(task, 'auto', nextTask ? '' : '本订单暂无后续回访任务。', currentTime, nextTask);
