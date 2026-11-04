/*
 * V8 ApiEngine
 * ApiEngineKey: shouhoudd_resolve_stage_owners
 * Version: v1.0.2
 * Function:
 * - 供服务端任务生成入口解析服务人员与客服。周期收款、回访按合同负责人/客户负责人和合同专项验收人员/客户专项验收人员成组解析，校验账号启用与商家归属，电话取对应来源；其他类型保留原有客服规则。实际验收动作继续由现有流程权限校验。
 */

var task = V8.Param.Row || {};
var tenantId = String(task.TenantId || '').trim();
if (!tenantId) return { Code: 0, Msg: '售后任务所属商家不能为空！' };
var order = null;
var customer = null;
if (task.DingdanID) {
  var orderResult = V8.FormEngine.GetFormData({ FormEngineKey: 'Diy_Dingdan', Id: task.DingdanID,
    _SelectFields: ['Id', 'TenantId', 'KehuID', 'ShouhouRYID', 'ZhaunshuKFID', 'YewuY', 'YewuYID', 'YewuYDH', 'ZhuanxiangYSR', 'ZhuanxiangYSRID', 'ZhuanxiangYSRDH'] }, V8.DbTrans);
  if (orderResult && Number(orderResult.Code) === 1) order = orderResult.Data;
}
if (task.KehuID) {
  var customerResult = V8.FormEngine.GetFormData({ FormEngineKey: 'Diy_Kehu', Id: task.KehuID,
    _SelectFields: ['Id', 'TenantId', 'ShouhouRYID', 'ZhuanshuKFID', 'FuzeR', 'FuzeRID', 'FuzeRDH', 'ZhuanxiangYSR', 'ZhuanxiangYSRID', 'ZhuanxiangYSRDH'] }, V8.DbTrans);
  if (customerResult && Number(customerResult.Code) === 1) customer = customerResult.Data;
}
if (order && order.TenantId && String(order.TenantId) !== tenantId) return { Code: 0, Msg: '售后任务与订单所属商家不一致！' };
if (customer && customer.TenantId && String(customer.TenantId) !== tenantId) return { Code: 0, Msg: '售后任务与客户所属商家不一致！' };

// 仅客户周期生成入口的收款、回访启用专项来源；其他类型继续使用原来的解析规则。
if (V8.Param.AssignmentMode === 'CollectionFollowup') {
  if (Number(task.ShifouZQXSH) !== 1 || [7,10].indexOf(Number(task.LeixingZ)) < 0) return { Code:0, Msg:'专项分配仅适用于周期收款、回访任务！' };
  if (!order || !customer || String(order.KehuID || '') !== String(customer.Id)) return { Code:0, Msg:'专项任务的合同与客户关联无效！' };
  // 从数据库重新取来源，忽略客户端人员快照；选项资格与同商家账号数据源一致，不增加验收权限。
  function specialPerson(row,nameKey,idKey,phoneKey,label) {
    var id=String(row[idKey]||'').trim(),name=String(row[nameKey]||'').trim();
    if(!id&&!name)return null;
    var user=null;
    if(id){
      var found=V8.FormEngine.GetFormData({FormEngineKey:'Sys_User',Id:id,_SelectFields:['Id','Name','Account','TenantId','State','IsDeleted']},V8.DbTrans);
      if(found&&Number(found.Code)===1)user=found.Data;
    }else{
      var found=V8.FormEngine.GetTableData('Sys_User',{_Where:[['Name','=',name],['TenantId','=',tenantId],['IsDeleted','=',0]],_SelectFields:['Id','Name','Account','TenantId','State','IsDeleted'],_PageIndex:1,_PageSize:2},V8.DbTrans);
      if(found&&Number(found.Code)===1&&found.Data&&found.Data.length===1&&Number(found.DataCount||1)===1)user=found.Data[0];
    }
    if(!user||Number(user.State)!==1||Number(user.IsDeleted)===1||String(user.TenantId||'')!==tenantId)return {Error:label+'账号未启用、不属于任务商家或无法唯一匹配，请重新选择！'};
    return {Id:user.Id,Name:user.Name||user.Account||'',Phone:String(row[phoneKey]||''),Source:label};
  }
  var ownerRow=(order.YewuYID||order.YewuY)?order:customer;
  var owner=specialPerson(ownerRow,ownerRow===order?'YewuY':'FuzeR',ownerRow===order?'YewuYID':'FuzeRID',ownerRow===order?'YewuYDH':'FuzeRDH',ownerRow===order?'合同订单负责人':'客户负责人');
  var inspectorRow=(order.ZhuanxiangYSRID||order.ZhuanxiangYSR)?order:customer;
  var inspector=specialPerson(inspectorRow,'ZhuanxiangYSR','ZhuanxiangYSRID','ZhuanxiangYSRDH',inspectorRow===order?'合同订单专项验收人员':'客户专项验收人员');
  if(owner&&owner.Error)return {Code:0,Msg:owner.Error};
  if(inspector&&inspector.Error)return {Code:0,Msg:inspector.Error};
  return {Code:1,Data:{ShouhouRYID:owner?owner.Id:'',ShouhouRY:owner?owner.Name:'',ShouhouRYDH:owner?owner.Phone:'',
    HouxuFZRID:inspector?inspector.Id:'',HouxuFZR:inspector?inspector.Name:'',HouxuFZRDH:inspector?inspector.Phone:'',
    HouxuFPLY:inspector?inspector.Source:'',HouxuFPSJ:inspector?V8.Action.GetDateTimeNow():''}};
}

function selectEmployee(candidates, manualSource, support) {
  for (var i = 0; i < candidates.length; i++) {
    if (!candidates[i].Id) continue;
    var found = V8.FormEngine.GetFormData({ FormEngineKey: 'Sys_User', Id: String(candidates[i].Id).trim(),
      _SelectFields: ['Id', 'Name', 'Account', 'Phone', 'TenantId', 'State', 'RoleIds'] }, V8.DbTrans);
    var user = found && Number(found.Code) === 1 ? found.Data : null;
    var active = user && Number(user.State) === 1 && String(user.TenantId || '') === tenantId;
    var roles = String(user && user.RoleIds || '');
    var eligible = !support || roles.indexOf('e757d4f5-e204-4039-9624-960bc3c60cbf') >= 0 ||
      roles.indexOf('1c4283aa-68c4-4680-a066-f931f593435e') >= 0;
    if (active && eligible) return { User: user, Source: candidates[i].Source };
    if (candidates[i].Source === manualSource) return { Error: manualSource + '账号未启用、不属于任务商家或不具备客服角色！' };
  }
  return null;
}
var service = selectEmployee([
  { Id: task.ShouhouRYID, Source: '任务手动指定售后人员' },
  { Id: order && order.ShouhouRYID, Source: '合同订单售后人员' },
  { Id: customer && customer.ShouhouRYID, Source: '客户默认售后人员' }
], '任务手动指定售后人员', false);
if (service && service.Error) return { Code: 0, Msg: service.Error };
var support = selectEmployee([
  { Id: task.HouxuFZRID, Source: '任务手动指定客服' },
  { Id: order && order.ZhaunshuKFID, Source: '合同订单专属客服' },
  { Id: customer && customer.ZhuanshuKFID, Source: '客户专属客服' }
], '任务手动指定客服', true);
if (support && support.Error) return { Code: 0, Msg: support.Error };
var resolved = {};
if (service) {
  resolved.ShouhouRYID = service.User.Id;
  resolved.ShouhouRY = service.User.Name || service.User.Account || '';
  resolved.ShouhouRYDH = service.User.Phone || '';
}
if (support) {
  resolved.HouxuFZRID = support.User.Id;
  resolved.HouxuFZR = support.User.Name || support.User.Account || '';
  resolved.HouxuFZRDH = support.User.Phone || '';
  resolved.HouxuFPLY = support.Source;
  resolved.HouxuFPSJ = V8.Action.GetDateTimeNow();
}
return { Code: 1, Data: resolved };


