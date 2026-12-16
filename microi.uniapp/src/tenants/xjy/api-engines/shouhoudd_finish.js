/*
 * V8 ApiEngine
 * ApiEngineKey: shouhoudd_finish
 * Version: v1.2.6
 * Function:
 * - 完成售后服务并推进验收流程，保留周期收款、回访任务已有的有效专项验收人，实际验收按售后流程权限校验。收款支持三个日期与收款过程，回访按订单重算下一期并按任务唯一记录跟进，全程共享事务。
 */

function getTypePolicy(task) {
  var defaults = { needMerchantAcceptance: true, needCustomerAcceptance: true, needEvaluation: true, allowTaskOverride: false };
  var typeKey = String(task.LeixingZ === undefined || task.LeixingZ === null ? '' : task.LeixingZ).trim();
  if (!typeKey) return { Code: 1, Data: defaults };
  var result = V8.FormEngine.GetFormData({
    FormEngineKey: 'Diy_ShouhouTypePolicy',
    _Where: [{ Name: 'TypeKey', Value: typeKey, Type: '=' }],
    _SelectFields: ['Enabled', 'NeedMerchantAcceptance', 'NeedCustomerAcceptance', 'NeedEvaluation', 'AllowTaskOverride']
  }, V8.DbTrans);
  if (result && Number(result.Code) === 2) return { Code: 1, Data: defaults };
  if (!result || Number(result.Code) !== 1 || !result.Data) return { Code: 0, Msg: '任务类型流程策略读取失败！' };
  var row = result.Data;
  if (Number(row.Enabled) !== 1) return { Code: 1, Data: defaults };
  var fields = ['NeedMerchantAcceptance', 'NeedCustomerAcceptance', 'NeedEvaluation', 'AllowTaskOverride'];
  for (var i = 0; i < fields.length; i++) {
    if ([0, 1].indexOf(Number(row[fields[i]])) < 0) return { Code: 0, Msg: '任务类型流程策略配置不完整！' };
  }
  var resolved = {
    needMerchantAcceptance: Number(row.NeedMerchantAcceptance) === 1,
    needCustomerAcceptance: Number(row.NeedCustomerAcceptance) === 1,
    needEvaluation: Number(row.NeedEvaluation) === 1,
    allowTaskOverride: Number(row.AllowTaskOverride) === 1
  };
  if (resolved.allowTaskOverride && Number(task.PolicyOverrideEnabled) === 1) {
    var overrides = [
      ['MerchantAcceptanceOverride', 'needMerchantAcceptance'],
      ['CustomerAcceptanceOverride', 'needCustomerAcceptance'],
      ['EvaluationOverride', 'needEvaluation']
    ];
    for (var j = 0; j < overrides.length; j++) {
      if ([0, 1].indexOf(Number(task[overrides[j][0]])) < 0) return { Code: 0, Msg: '单任务流程覆盖配置不完整！' };
      resolved[overrides[j][1]] = Number(task[overrides[j][0]]) === 1;
    }
  }
  return { Code: 1, Data: resolved };
}


// 回访只接受表单核心信息；客户、负责人和商家均从任务及权威资料重算。
function returnVisitValues(task) {
  var content = String((V8.Param.Jieguo === undefined ? task.Jieguo : V8.Param.Jieguo) || '').trim();
  var method = String((V8.Param.GenjinFS === undefined ? task.GenjinFS : V8.Param.GenjinFS) || '').trim();
  var time = String((V8.Param.GenjinSJ === undefined ? task.GenjinSJ : V8.Param.GenjinSJ) || '').trim();
  var next = String((V8.Param.XiaciGJRQ === undefined ? task.XiaciGJRQ : V8.Param.XiaciGJRQ) || '').trim();
  // 共用只读计划解析器并共享事务；旧客户端不传摘要时也以服务端的下一期计划为准。
  var plan = V8.ApiEngine.Run('shouhoudd_next_return_visit', { Id: String(task.Id) }, V8.DbTrans);
  if (!plan || Number(plan.Code) !== 1 || !plan.Data) return plan || { Code: 0, Msg: '回访计划读取失败，请重试。' };
  if (['auto', 'manual'].indexOf(plan.Data.Mode) < 0 || !plan.Data.PlanToken) return { Code: 0, Msg: '回访计划数据无效，请重试。' };
  if (V8.Param.FollowupPlanToken && String(V8.Param.FollowupPlanToken) !== String(plan.Data.PlanToken)) {
    return { Code: 0, Msg: '回访计划已变更，请刷新下次跟进时间后重新提交。' };
  }
  var automaticNext = plan.Data.Mode === 'auto';
  if (automaticNext) next = String(plan.Data.NextTime || '');
  if (content.length > 1500) return { Code: 0, Msg: '服务汇总最多1500字。' };
  // 回访服务信息均可选填；时间未填写时用真实服务完成时间，内容和方式不虚构默认值。
  if (!time) time = String(V8.Action.GetDateTimeNow());
  // 严格校验日期并保留分钟/秒精度，拒绝 2 月 30 日等自动进位的非法值。
  function validTime(value) {
    var parts = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
    if (!parts) return false;
    var date = new Date(Number(parts[1]), Number(parts[2])-1, Number(parts[3]), Number(parts[4]), Number(parts[5]), Number(parts[6] || 0));
    return date.getFullYear() === Number(parts[1]) && date.getMonth()+1 === Number(parts[2]) &&
      date.getDate() === Number(parts[3]) && date.getHours() === Number(parts[4]) &&
      date.getMinutes() === Number(parts[5]) && date.getSeconds() === Number(parts[6] || 0);
  }
  if (!validTime(time)) return { Code: 0, Msg: '请填写有效的跟进时间。' };
  var normalizedTime = time.length === 16 ? time + ':00' : time;
  var normalizedNext = next.length === 16 ? next + ':00' : next;
  // 补录逾期回访时，下一期计划可能早于实际跟进时间；自动计划仍保留订单真实排期。
  if (next && (!validTime(next) || (!automaticNext && normalizedNext < normalizedTime))) return { Code: 0, Msg: '下次跟进时间不能早于跟进时间。' };
  var dictionaryData = { Value: '', Key: null };
  if (method) {
    var dictionary = V8.FormEngine.GetFormData('Sys_BaseData', {
      _Where: [['ParentKey', '=', 'GenjinFS'], ['Value', '=', method]],
      _SelectFields: ['Key', 'Value']
    }, V8.DbTrans);
    if (!dictionary || Number(dictionary.Code) !== 1 || !dictionary.Data) return { Code: 0, Msg: '跟进方式无效，请重新选择。' };
    dictionaryData = dictionary.Data;
  }
  var customer = V8.FormEngine.GetFormData('Diy_Kehu', {
    Id: task.KehuID, _SelectFields: ['Id', 'KehuMC', 'TenantId', 'TenantName', 'Zhuangtai', 'ZhuangtaiZ', 'ZuijinGJSJ']
  }, V8.DbTrans);
  if (!task.KehuID || !customer || Number(customer.Code) !== 1 || !customer.Data ||
    String(customer.Data.TenantId || '') !== String(task.TenantId || '')) return { Code: 0, Msg: '任务关联客户不存在或不属于当前商家。' };
  var owner = V8.FormEngine.GetFormData('Sys_User', {
    Id: task.ShouhouRYID, _SelectFields: ['Id', 'Name', 'TenantId', 'State']
  }, V8.DbTrans);
  if (!task.ShouhouRYID || !owner || Number(owner.Code) !== 1 || !owner.Data ||
    String(owner.Data.TenantId || '') !== String(task.TenantId || '') || Number(owner.Data.State) !== 1) return { Code: 0, Msg: '回访负责人无效，请重新指派。' };
  return { Code: 1, Data: { content: content, method: dictionaryData.Value, methodKey: dictionaryData.Key,
    time: normalizedTime, next: normalizedNext,
    customer: customer.Data, owner: owner.Data } };
}

// 以任务真实主键作为跟进记录主键，结合任务行锁和主键约束，重复/退回重提不会产生第二条记录。
function syncReturnVisit(task, values, photos) {
  var customer = values.customer;
  var record = {
    Id: task.Id, RecordType: 'return_visit', SourceTaskId: task.Id, SourceTaskNo: task.ShouhouFWBH || '',
    ShifouYHFSC: 1, BaifangDXLX: '客户', BaifangDX: customer.KehuMC, KehuID: customer.Id,
    KehuMC: customer.KehuMC, KehuMCCD: customer.KehuMC, TenantId: task.TenantId, TenantName: task.TenantName || customer.TenantName || '',
    KehuHZZT: customer.Zhuangtai || '', ZhuangtaiZ: customer.ZhuangtaiZ || '',
    GenjinJL: values.content, GenjinFS: values.method, GenjinFSZ: values.methodKey,
    GenjinSJ: values.time, XiaciGJRQ: values.next, GenjinZP: photos || '[]',
    BaifangR: JSON.stringify([{ Id: values.owner.Id, Name: values.owner.Name }]),
    ShenpiZT: '待审批', ShenpiZTZ: '2'
  };
  var existing = V8.FormEngine.GetFormData('Diy_GenjinJL', { Id: task.Id }, V8.DbTrans);
  if (!existing || [1, 2].indexOf(Number(existing.Code)) < 0) return existing || { Code: 0, Msg: '跟进记录读取失败。' };
  var saved;
  if (Number(existing.Code) === 1) {
    if (String(existing.Data.SourceTaskId || '') !== String(task.Id)) return { Code: 0, Msg: '跟进记录标识冲突，请联系管理员。' };
    saved = V8.FormEngine.UptFormData('Diy_GenjinJL', record, V8.DbTrans);
  } else {
    record.BeibaiFR = '[]';
    record.GuanjianJCR = 0;
    saved = V8.FormEngine.AddFormData('Diy_GenjinJL', record, V8.DbTrans);
  }
  if (!saved || Number(saved.Code) !== 1) return saved || { Code: 0, Msg: '生成跟进记录失败。' };
  // 服务端写入默认不触发跟进表事件，在当前事务中显式同步客户时间；失败与任务一并回滚。
  var customerUpdate = { Id: customer.Id };
  if (!customer.ZuijinGJSJ || String(values.time) >= String(customer.ZuijinGJSJ)) {
    customerUpdate.ZuijinGJSJ = values.time;
    if (values.next) customerUpdate.XiaciGJRQ = values.next;
    return V8.FormEngine.UptFormData('Diy_Kehu', customerUpdate, V8.DbTrans);
  }
  return { Code: 1 };
}

if(!V8.Param.Id){
  V8.Result = { Code : 0, Msg : '参数错误！' };
  return;
}
// 主库任务行锁在整个事务内持有，串行化跨节点完成及退回后的再次提交。
if (!V8.CurrentUser || !V8.CurrentUser.Id) return { Code: 0, Msg: '请先登录。' };
var lockedTask = V8.DbTrans.FromSql('SELECT Id FROM Diy_ShouhouDD WHERE Id=@taskId AND IsDeleted=0 FOR UPDATE')
  .AddInParameter('@taskId', String(V8.Param.Id)).First();
if (!lockedTask) return { Code: 0, Msg: '任务不存在。' };
var shouhouDDModelResult = V8.FormEngine.GetFormData({
  FormEngineKey : 'Diy_ShouhouDD',
  Id : V8.Param.Id
}, V8.DbTrans);
if(shouhouDDModelResult.Code != 1){
  V8.Result = shouhouDDModelResult;
  return;
}
var shouhouDDModel = shouhouDDModelResult.Data;
// 普通账号只能完成本人任务；商家管理员仅能处理同商家任务，平台管理员保留运维能力。
var operator = V8.CurrentUser;
if (Number(operator.Level || 0) < 9999 &&
  (String(operator.TenantId || '') !== String(shouhouDDModel.TenantId || '') ||
   (String(operator.Id) !== String(shouhouDDModel.ShouhouRYID || '') && Number(operator.Level || 0) < 999))) {
  return { Code: 0, Msg: '仅当前服务人员或同商家管理员可完成任务。' };
}
var isReturnVisit = Number(shouhouDDModel.LeixingZ) === 7 || shouhouDDModel.Leixing === '回访';
if(shouhouDDModel.ZhuangtaiZ != 2){
  V8.Result = { Code : 0, Msg : '当前订单状态不为待服务！' };
  return;
}
var returnValues = isReturnVisit ? returnVisitValues(shouhouDDModel) : { Code: 1 };
// 新版收款页在同一任务行锁和事务内校验版本，避免最终提交覆盖较新的暂存。
// 历史 PC/旧客户端未传版本时保留原入口兼容；摘要不承担授权。
if ((shouhouDDModel.Leixing ? shouhouDDModel.Leixing === '收款' : Number(shouhouDDModel.LeixingZ) === 10) && V8.Param.PaymentProgressVersion) {
  var paymentVersionResult = V8.ApiEngine.Run('shouhoudd_payment_save', {
    Id: shouhouDDModel.Id, Action: 'Check', ExpectedVersion: String(V8.Param.PaymentProgressVersion)
  }, V8.DbTrans);
  if (!paymentVersionResult || Number(paymentVersionResult.Code) !== 1) return paymentVersionResult || { Code: 0, Msg: '收款进度版本校验失败，请刷新。' };
}
if (Number(returnValues.Code) !== 1) return returnValues;
var typePolicyResult = getTypePolicy(shouhouDDModel);
if(typePolicyResult.Code != 1){
  V8.Result = typePolicyResult;
  return;
}
var typePolicy = typePolicyResult.Data;
// 兼容旧任务：进入客服验收前，补齐后续负责人；不改变原服务人员。
function resolveSupportEmployee(task) {
  var tenantId = String(task.TenantId || '').trim();
  if (!tenantId) return null;
  var order = null;
  var customer = null;
  if (task.DingdanID) {
    var orderResult = V8.FormEngine.GetFormData({
      FormEngineKey: 'Diy_Dingdan', Id: task.DingdanID,
      _SelectFields: ['Id', 'TenantId', 'ZhaunshuKFID']
    }, V8.DbTrans);
    if (orderResult && Number(orderResult.Code) === 1 && String(orderResult.Data.TenantId || '') === tenantId) order = orderResult.Data;
  }
  if (task.KehuID) {
    var customerResult = V8.FormEngine.GetFormData({
      FormEngineKey: 'Diy_Kehu', Id: task.KehuID,
      _SelectFields: ['Id', 'TenantId', 'ZhuanshuKFID']
    }, V8.DbTrans);
    if (customerResult && Number(customerResult.Code) === 1 && String(customerResult.Data.TenantId || '') === tenantId) customer = customerResult.Data;
  }
  var candidates = [
    { Id: task.HouxuFZRID, Source: task.HouxuFPLY || '任务手动指定客服' },
    { Id: order && order.ZhaunshuKFID, Source: '合同订单专属客服' },
    { Id: customer && customer.ZhuanshuKFID, Source: '客户专属客服' }
  ];
  for (var i = 0; i < candidates.length; i++) {
    if (!candidates[i].Id) continue;
    var found = V8.FormEngine.GetFormData({
      FormEngineKey: 'Sys_User', Id: String(candidates[i].Id).trim(),
      _SelectFields: ['Id', 'Name', 'Account', 'Phone', 'TenantId', 'State', 'RoleIds']
    }, V8.DbTrans);
    var user = found && Number(found.Code) === 1 ? found.Data : null;
    var roles = String(user && user.RoleIds || '');
    var isSupport = roles.indexOf('e757d4f5-e204-4039-9624-960bc3c60cbf') >= 0 ||
      roles.indexOf('1c4283aa-68c4-4680-a066-f931f593435e') >= 0;
    if (user && Number(user.State) === 1 && String(user.TenantId || '') === tenantId && isSupport) {
      return { User: user, Source: candidates[i].Source };
    }
  }
  return null;
}
var inspectorId = String(shouhouDDModel.HouxuFZRID || '').trim();
var useAssignedInspector = typePolicy.needMerchantAcceptance && Number(shouhouDDModel.ShifouZQXSH) === 1 &&
  [7, 10].indexOf(Number(shouhouDDModel.LeixingZ)) >= 0 && inspectorId !== '';
var supportEmployee;
if (useAssignedInspector) {
  // 周期任务生成时已保存专项验收人。流转只检查账号有效性，验收权限由独立流程规则校验。
  var inspectorResult = V8.FormEngine.GetFormData({
    FormEngineKey: 'Sys_User', Id: inspectorId,
    _SelectFields: ['Id', 'TenantId', 'State', 'IsDeleted']
  }, V8.DbTrans);
  var inspector = inspectorResult && Number(inspectorResult.Code) === 1 ? inspectorResult.Data : null;
  if (!inspector || Number(inspector.State) !== 1 || Number(inspector.IsDeleted) !== 0 ||
    !inspector.TenantId || String(inspector.TenantId) !== String(shouhouDDModel.TenantId)) {
    return { Code: 0, Msg: '该任务的专项验收账号无效，请核对负责人后再完成服务。' };
  }
  supportEmployee = { User: inspector, Source: shouhouDDModel.HouxuFPLY || '任务专项验收人员' };
} else {
  supportEmployee = resolveSupportEmployee(shouhouDDModel);
}
// 所有入口最终都经过这里；只要存在一台未完成设备，就禁止任务进入商家验收。
var pendingTaskDevice = isReturnVisit ? null : V8.Db.FromSql([
  'SELECT Id, AnzhuangWZ FROM diy_shouhousp',
  'WHERE IsDeleted = 0 AND ShouhouDDID = @taskId',
  'AND (FuwuZT IS NULL OR FuwuZT <> @completedState)',
  'ORDER BY CreateTime ASC LIMIT 1'
].join(' '))
  .AddInParameter('@taskId', shouhouDDModel.Id)
  .AddInParameter('@completedState', '已完成')
  .First();
if(pendingTaskDevice){
  var pendingPosition = String(pendingTaskDevice.AnzhuangWZ || '').trim();
  V8.Result = {
    Code : 0,
    Msg : pendingPosition
      ? '该客户【' + pendingPosition + '】点位的设备还未完成！'
      : '当前任务仍有设备未完成，请先逐台处理！'
  };
  return;
}
// 如果售后订单类型为维修并且状态为待服务时，更改设备工作状态为正常
if (shouhouDDModel.LeixingZ == 4 && shouhouDDModel.ZhuangtaiZ == 2) {
  var res = V8.FormEngine.GetFormData({
    FormEngineKey : 'Diy_KehuSB',
    _Where: [{Name: 'ShouhouDDID', Value: shouhouDDModel.Id, Type: '='}],
  });
  if (res.Code == 1) {
    var resUpt = V8.FormEngine.UptFormData({
      FormEngineKey : 'Diy_KehuSB',
      Id : res.Data.Id,
      _RowModel : {
        ShebeiGZZT : "正常"
      }
    }, V8.DbTrans);
    if(resUpt.Code != 1){
      return resUpt;
    }
  }
}
//如果售后订单类型为安装并且状态为待评价时，更改设备状态为使用中
if (shouhouDDModel.LeixingZ == 1 && shouhouDDModel.ZhuangtaiZ == 3) {
  var res = V8.FormEngine.GetTableData({
    FormEngineKey : 'Diy_KehuSB',
    _Where: [{Name: 'ShouhouDDID', Value: shouhouDDModel.Id, Type: '='}],
  });
  if (res.Code == 1) {
    //循环安装的设备列表，如果已完成，则更改设备状态为使用中
    res.Data.forEach(element => {
      if (element.FuwuZT == '已完成') {
        var resUpt = V8.FormEngine.UptFormData({
          FormEngineKey : 'Diy_KehuSB',
          Id : element.Id,
          _RowModel : {
            ShebeiZT : "使用中",
            ShebeiZTZ:3
          }
        }, V8.DbTrans);
        if(resUpt.Code != 1){
          return resUpt;
        }
      }
    });
  }
}
var updateModel = {
  Id : shouhouDDModel.Id,
  ZhuangtaiZ : typePolicy.needMerchantAcceptance ? 11 : (typePolicy.needEvaluation ? 3 : 9),
  Zhuangtai : typePolicy.needMerchantAcceptance ? '待客服验收' : (typePolicy.needEvaluation ? '待评价' : '已结束'),
  ShangjiaYSZT : '',
  ShangjiaYSSJ : '',
  ShangjiaYSYJ : '',
  KehuYSZT : '',
  KehuYSSJ : '',
  KehuYSYJ : '',
  FinishTime : V8.Action.GetDateTimeNow()
};
if (supportEmployee) {
  if (!useAssignedInspector) {
    updateModel.HouxuFZRID = supportEmployee.User.Id;
    updateModel.HouxuFZR = supportEmployee.User.Name || supportEmployee.User.Account || '';
    updateModel.HouxuFZRDH = supportEmployee.User.Phone || '';
    updateModel.HouxuFPLY = supportEmployee.Source;
  }
  if (typePolicy.needMerchantAcceptance) updateModel.HouxuFPSJ = V8.Action.GetDateTimeNow();
} else if (shouhouDDModel.HouxuFZRID) {
  // 不把停用或跨商家的历史账号继续当成待办负责人。
  updateModel.HouxuFZRID = '';
  updateModel.HouxuFZR = '';
  updateModel.HouxuFZRDH = '';
  updateModel.HouxuFPLY = '待分配客服';
}
// zhy：V8.Param 是 Newtonsoft.Json 的宿主对象，只读取参数，不向其写入 JS 对象。
var allowedUpdateFields = [
  'ShouhouFY',
  'Jieguo',
  'JieguoTP',
  'ShipinSC',
  'GenjinFS',
  'GenjinFSZ',
  'Neirong'
];
for(var fieldIndex = 0; fieldIndex < allowedUpdateFields.length; fieldIndex++){
  var fieldName = allowedUpdateFields[fieldIndex];
  var fieldValue = V8.Param[fieldName];
  if(fieldValue !== undefined && fieldValue !== null){
    updateModel[fieldName] = fieldValue;
  }
}
// 仅以数据库任务类型接收日期，省略参数保留原值；空串表示用户主动清空。
if (shouhouDDModel.Leixing === '收款') {
  var paymentDateFields = [['YujiSKSJ', '预计收款日期'], ['KaipiaoSJ', '开票日期'], ['ShoukuanDZSJ', '收款到账日期']];
  for (var paymentDateIndex = 0; paymentDateIndex < paymentDateFields.length; paymentDateIndex++) {
    var paymentDateField = paymentDateFields[paymentDateIndex];
    var paymentDateValue = V8.Param[paymentDateField[0]];
    if (paymentDateValue === undefined || paymentDateValue === null) continue;
    var paymentDateText = String(paymentDateValue).trim();
    if (paymentDateText) {
      var paymentDateParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(paymentDateText);
      var paymentDate = paymentDateParts ? new Date(Number(paymentDateParts[1]), Number(paymentDateParts[2]) - 1, Number(paymentDateParts[3])) : null;
      if (!paymentDateParts || paymentDate.getFullYear() !== Number(paymentDateParts[1]) ||
        paymentDate.getMonth() + 1 !== Number(paymentDateParts[2]) || paymentDate.getDate() !== Number(paymentDateParts[3])) {
        return { Code: 0, Msg: '请填写有效的' + paymentDateField[1] + '。' };
      }
    }
    updateModel[paymentDateField[0]] = paymentDateText;
  }
}
if (isReturnVisit) {
  updateModel.Jieguo = returnValues.Data.content;
  updateModel.GenjinFS = returnValues.Data.method;
  updateModel.GenjinFSZ = returnValues.Data.methodKey;
  updateModel.GenjinSJ = returnValues.Data.time;
  updateModel.XiaciGJRQ = returnValues.Data.next;
  var followupResult = syncReturnVisit(shouhouDDModel, returnValues.Data, updateModel.JieguoTP || shouhouDDModel.JieguoTP);
  if (!followupResult || Number(followupResult.Code) !== 1) return followupResult || { Code: 0, Msg: '跟进同步失败。' };
}
var result = V8.FormEngine.UptFormData(
  'Diy_ShouhouDD',
  updateModel,
  V8.DbTrans
);
if(result.Code != 1){
  return result;
}
if (typePolicy.needMerchantAcceptance) {
  var assignedLog = V8.FormEngine.AddFormData({
    FormEngineKey: 'Diy_ShouhouFlowLog',
    TaskId: shouhouDDModel.Id,
    TaskNo: shouhouDDModel.ShouhouFWBH || '',
    ActionKey: supportEmployee ? 'supportAssigned' : 'supportUnassigned',
    ActionName: supportEmployee ? '转待客服验收' : '待客服分配',
    FromState: shouhouDDModel.Zhuangtai || '待服务',
    ToState: '待客服验收',
    OperatorName: (V8.CurrentUser || {}).Name || '',
    TenantName: shouhouDDModel.TenantName || '',
    ContextJson: JSON.stringify({ SupportUserId: supportEmployee ? supportEmployee.User.Id : '', Source: supportEmployee ? supportEmployee.Source : '待分配客服' })
  }, V8.DbTrans);
  if (!assignedLog || Number(assignedLog.Code) !== 1) {
    return assignedLog || { Code: 0, Msg: '客服阶段流转日志保存失败！' };
  }
  if (supportEmployee) {
    var assignedNotification = V8.ApiEngine.Run('msg_event', {
      MsgKey: 'xjy_after_sale_support_assigned',
      EventId: 'support-arrival-' + shouhouDDModel.Id + '-' + String(updateModel.FinishTime).replace(/[^0-9]/g, ''),
      ReceiverUserIds: [supportEmployee.User.Id],
      Title: useAssignedInspector ? '售后任务待专项验收' : '售后任务待客服验收',
      Content: '售后任务 ' + (shouhouDDModel.ShouhouFWBH || shouhouDDModel.Id) + ' 已完成服务，请验收处理。',
      Payload: { TaskId: shouhouDDModel.Id, SupportUserId: supportEmployee.User.Id }
    }, V8.DbTrans);
    if (!assignedNotification || Number(assignedNotification.Code) !== 1) {
      return assignedNotification || { Code: 0, Msg: '通知客服失败，任务未流转！' };
    }
  }
}
//移机业务逻辑
var dataAppend = {};
if(result.Code == 1){
  if(shouhouDDModel.Leixing == '移机'){
    //获取售后的所有设备
    var diy_shouhouspList = V8.FormEngine.GetTableData('diy_shouhousp', {
      _Where:[{ Name : 'ShouhouDDID', Value : shouhouDDModel.Id, Type : '='}]
    });
    if(diy_shouhouspList.Code == 1 && diy_shouhouspList.Data.length > 0){
        var uptKehuSBList = [];
        diy_shouhouspList.Data.forEach(item => {
          if(item.KehuSBID){
            //修改客户设备的位置为新位置
            var upt2 = V8.FormEngine.UptFormData('Diy_KehuSB', {
              Id : item.KehuSBID,
              _RowModel : {
                AnzhuangWZ : item.YijiWZ
              }
            }, V8.DbTrans)
            if(upt2.Code != 1){
              return upt2;
            }
            //添加设备溯源
            var shebeiSuyuanModel = {
              ShebeiID : item.KehuSBID,
              sheBMC : item.ShebeiMC,
              ShebeiXH : item.ShebeiXH,
              DingdanBH : '',//dingdanModel.DingdanBH,
              DingdanID : '',//dingdanModel.Id,
              keHMC : shouhouDDModel.KehuMC,
              keHID : shouhouDDModel.KehuID,
              AnzhuangWZ : item.YijiWZ,
              sheBBH : item.ShebeiBH,
              kaiSSJ : DateNow('yyyy-MM-dd HH:mm:ss')
            };
            var add2 = V8.FormEngine.AddFormData('diy_shebei_source', {
              _RowModel : shebeiSuyuanModel
            });
            if(add2.Code != 1){
              return add2;
            }
          }
        });

    }
  }
}
// 商家验收被策略跳过时，服务完成即开放客户验收；客户验收仍是可选旁路。
if(result.Code===1&&!typePolicy.needMerchantAcceptance&&typePolicy.needCustomerAcceptance){
  var customerNotice=V8.ApiEngine.Run('shouhoudd_notify_customer_acceptance',{TaskId:shouhouDDModel.Id},V8.DbTrans);
  dataAppend.CustomerAcceptanceNotification=customerNotice&&customerNotice.Data||{NotificationState:'Failed',Reason:'客户验收通知没有返回结果。'};
}
if (isReturnVisit) dataAppend.FollowupRecordId = shouhouDDModel.Id;
result.DataAppend1 = dataAppend;
V8.Result = result;
