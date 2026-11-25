/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-iot-fault-action
 * Version: v1.1.4
 * Function:
 * - 按设备订单专属客服、订单未配置时的客户专属客服、同商家客服主管或已指派售后统计故障，并校验操作权限。
 */

// 当前账号、有效角色和菜单按钮授权均来自主库；不使用客户端角色或固定派单角色名单。
function faultRoleIds(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch (e) { value = value.split(/[,|]/); }
  }
  var ids = [];
  if (!value || typeof value.length !== 'number') return ids;
  for (var i = 0; i < value.length && i < 200; i++) {
    var id = String(value[i] && value[i].Id || value[i] || '').trim();
    if (/^[A-Za-z0-9-]{20,50}$/.test(id) && ids.indexOf(id) < 0) ids.push(id);
  }
  return ids;
}

// 返回管理身份和指派能力；缓存仅使用当前数据处理请求的 CacheData，不跨请求保留撤权结果。
function faultMenuPermission(user) {
  // 列表/详情数据处理事件可能没有写事务，仍从主库读取当前授权事实。
  var permissionDb = V8.DbTrans || V8.Db;
  var ids = faultRoleIds(user.RoleIds), result = { Admin: false, CanAssign: false, SupportSupervisor: false };
  if (!ids.length || Number(user.State) !== 1 || Number(user.IsDeleted) === 1) return result;
  var cache = V8.CacheData, key = 'FaultAssign:' + String(user.Id);
  if (cache && cache[key]) return cache[key];
  var tokens = ids.map(function (_, i) { return '@fr' + i; }).join(',');
  var rolesQuery = permissionDb.FromSql('SELECT Id,Level FROM sys_role WHERE IFNULL(IsDeleted,0)=0 AND Id IN (' + tokens + ')');
  ids.forEach(function (id, i) { rolesQuery = rolesQuery.AddInParameter('@fr' + i, id); });
  var roles = rolesQuery.ToArray(), active = [];
  for (var n = 0; n < roles.length; n++) {
    active.push(String(roles[n].Id));
    if (Number(user.Level) >= 9999 && Number(roles[n].Level) >= 9999) result.Admin = true;
    if (String(roles[n].Id) === '1c4283aa-68c4-4680-a066-f931f593435e') result.SupportSupervisor = true;
  }
  if (result.Admin) result.CanAssign = true;
  if (!result.Admin && active.length) {
    var grants = permissionDb.FromSql("SELECT r.Permission FROM sys_rolelimit r INNER JOIN sys_menu m ON m.Id=r.FkId WHERE r.Type='Menu' AND r.FkId=@fm AND m.DiyTableId=@ft AND IFNULL(m.IsDeleted,0)=0 AND IFNULL(r.IsDeleted,0)=0 AND r.RoleId IN (" + active.map(function (_, i) { return '@fa' + i; }).join(',') + ')')
      .AddInParameter('@fm', '01M6D9BGBVYEA0BF6EBJ9W1GTS').AddInParameter('@ft', '01M6D9B88YJPX6T07JR4J29SHV');
    active.forEach(function (id, i) { grants = grants.AddInParameter('@fa' + i, id); });
    var limits = grants.ToArray();
    for (var j = 0; j < limits.length; j++) {
      var permission;
      try { permission = JSON.parse(String(limits[j].Permission || '[]')); } catch (e) { continue; }
      if (!permission || typeof permission === 'string' || typeof permission.length !== 'number') continue;
      for (var p = 0; p < permission.length; p++) {
        if (permission[p] === 'iotfault-assign' || permission[p] === '指派接单') result.CanAssign = true;
      }
    }
  }
  if (cache) cache[key] = result;
  return result;
}

function plain(x){return x?JSON.parse(JSON.stringify(x)):null;}
// 兼容表单控件经 form-urlencoded 传递的 JSON 与内部调用对象，只提取记录编号。
function recordId(value){
  if(typeof value==='string'){
    value=value.trim();
    if(value.charAt(0)==='{'){
      try{value=JSON.parse(value);}catch(e){return '';}
    }
  }
  if(value&&typeof value==='object')return typeof value.Id==='string'?value.Id.trim():'';
  return typeof value==='string'&&value.length<=64?value:'';
}
function get(table,id){var r=V8.FormEngine.GetFormData(table,{Id:id},V8.DbTrans);return r&&Number(r.Code)===1?plain(r.Data):null;}
function checked(r,message){if(!r||Number(r.Code)!==1)throw new Error(r&&r.Msg||message);return r;}
var serviceRoles=['b88f4300-839a-49ef-bbfc-97edf8366579','e0d8e90e-de93-4937-9988-176095377d32','5c5e9de0-1f1f-4c8c-be8b-2c86df093433','79bddd8f-eebb-45c0-9a11-6f4238336774','1d2773cd-7ca7-4a76-992d-2eccc81f15ad'];
function hasRole(u,ids){var roles=faultRoleIds(u.RoleIds);return ids.some(function(id){return roles.indexOf(id)>=0;});}
var actor=V8.CurrentUser||{},action=String(V8.Param.Action||(V8.Param._FieldId?'Candidates':'Metrics'));
if(!actor.Id)return {Code:0,Msg:'请先登录'};
// 写权限采用数据库当前角色和帐号状态，前端只能提交目标人员编号。
var user=get('Sys_User',actor.Id);
if(!user||Number(user.State)!==1||Number(user.IsDeleted)===1)return {Code:0,Msg:'帐号不可用'};
var authorization=faultMenuPermission(user);
if(action==='Capabilities')return {Code:1,Data:authorization};
// 订单客服字段为空时实时查同商家客户，避免客户或订单换人后旧客服继续看到报警。
var where="IFNULL(fault.IsDeleted,0)=0 AND (@admin=1 OR (fault.TenantId=@tenant AND @tenant<>'' AND (@supervisor=1 OR fault.RecipientId=@user OR EXISTS (SELECT 1 FROM Diy_KehuSB device INNER JOIN Diy_Dingdan orders ON orders.Id=device.DingdanID AND orders.TenantId=device.TenantId AND orders.KehuID=device.KehuID AND IFNULL(orders.IsDeleted,0)=0 LEFT JOIN Diy_Kehu customer ON customer.Id=orders.KehuID AND customer.TenantId=orders.TenantId AND IFNULL(customer.IsDeleted,0)=0 WHERE device.Id=fault.ParentId AND device.TenantId=fault.TenantId AND IFNULL(device.IsDeleted,0)=0 AND COALESCE(NULLIF(TRIM(orders.ZhaunshuKFID),''),NULLIF(TRIM(customer.ZhuanshuKFID),''))=@user))))";
function query(sql){return V8.DbTrans.FromSql(sql).AddInParameter('@admin',authorization.Admin?1:0).AddInParameter('@tenant',String(user.TenantId||'')).AddInParameter('@supervisor',authorization.SupportSupervisor?1:0).AddInParameter('@user',user.Id);}
if(action==='Metrics'){
  var rows=plain(query('SELECT fault.Status,COUNT(*) AS Total FROM diy_xjy_iot_fault fault WHERE '+where+' GROUP BY fault.Status').ToArray())||[];
  var counts={Value:0,Pending:0,Processing:0,Unassigned:0};
  rows.forEach(function(r){var n=Number(r.Total)||0;if(r.Status==='待接单')counts.Pending+=n;if(r.Status==='处理中')counts.Processing+=n;if(r.Status==='待人工分派')counts.Unassigned+=n;});
  counts.Value=counts.Pending+counts.Unassigned;
  var menu=V8.FormEngine.GetFormData('sys_menu',{_Where:[['Url','=','/xjy-iot-fault']],_SelectFields:['Id']},V8.DbTrans);
  counts.MenuId=menu&&menu.Data?String(menu.Data.Id):'';
  return {Code:1,Data:counts};
}
if(['Candidates','Assign','Acknowledge','Complete'].indexOf(action)<0)return {Code:0,Msg:'不支持的处理动作'};
var id=recordId(V8.Param.Id)||recordId(V8.Param._FormData);
if(!id)return {Code:0,Msg:'缺少有效的报警编号'};
var row=plain(query('SELECT fault.* FROM diy_xjy_iot_fault fault WHERE '+where+' AND fault.Id=@id'+(action==='Candidates'?'':' FOR UPDATE')).AddInParameter('@id',id).First());
if(!row)return {Code:0,Msg:'报警不存在或无权处理'};
if(action==='Candidates'){
  if(!authorization.CanAssign)return {Code:0,Msg:'没有指派接单权限'};
  if(row.TaskId||['待接单','待人工分派'].indexOf(row.Status)<0)return {Code:0,Msg:'当前故障不能指派，请刷新列表'};
  var roleSql=serviceRoles.map(function(_,i){return 'RoleIds LIKE @role'+i;}).join(' OR ');
  var cq=V8.DbTrans.FromSql('SELECT Id,Name,Phone FROM Sys_User WHERE IFNULL(IsDeleted,0)=0 AND State=1 AND TenantId=@tenant AND ('+roleSql+') AND (Name LIKE @keyword OR Phone LIKE @keyword) ORDER BY Name,Id LIMIT 50').AddInParameter('@tenant',row.TenantId).AddInParameter('@keyword','%'+String(V8.Param._Keyword||'').slice(0,50)+'%');
  serviceRoles.forEach(function(role,i){cq.AddInParameter('@role'+i,'%'+role+'%');});
  return {Code:1,Data:plain(cq.ToArray())||[]};
}
var now=DateNow('yyyy-MM-dd HH:mm:ss'),patch={Id:row.Id};
if(action==='Assign'){
  if(!authorization.CanAssign)return {Code:0,Msg:'没有指派接单权限或权限已撤销'};
  if(row.TaskId)return {Code:0,Msg:'已经生成售后任务，请在关联售后任务中跟进'};
  if(['待接单','待人工分派'].indexOf(row.Status)<0)return {Code:0,Msg:'当前状态不能指派'};
  var recipient=get('Sys_User',recordId(V8.Param.AssignUserId));
  if(!recipient||Number(recipient.State)!==1||String(recipient.TenantId)!==String(row.TenantId)||!hasRole(recipient,serviceRoles))return {Code:0,Msg:'请选择本商家有效的售后人员'};
  var planned=String(V8.Param.PlannedServiceAt||'').trim().replace('T',' ');
  if(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(planned))planned+=':00';
  var parsed=new Date(planned.replace(' ','T')+'Z');
  if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(planned)||isNaN(parsed.getTime())||parsed.toISOString().slice(0,19).replace('T',' ')!==planned)return {Code:0,Msg:'请选择有效的计划服务日期和时间'};
  var sameRecipient=row.ManualRecipientId===recipient.Id&&row.RecipientId===recipient.Id&&row.Status==='待接单';
  var reason=String(V8.Param.AssignmentReason||'').trim().slice(0,500);
  // 相同人员和计划重复提交不重发；调整计划保留通知轮次，并留下独立审计。
  if(sameRecipient&&row.PlannedServiceAt===planned&&String(row.AssignmentReason||'')===reason)return {Code:1,Msg:'该服务安排已保存',Data:{Id:row.Id,Status:row.Status}};
  var history=JSON.parse(String(row.AttemptsJson||'[]'));
  history.push({At:now,Result:sameRecipient?'调整服务计划':'人工指派',OperatorId:user.Id,OperatorName:user.Name,UserId:recipient.Id,Name:recipient.Name,Reason:reason,PlannedServiceAt:planned});
  patch.Status='待接单';patch.ManualRecipientId=recipient.Id;patch.AssignmentRevision=Number(row.AssignmentRevision||0)+(sameRecipient?0:1);
  patch.RecipientId=recipient.Id;patch.RecipientName=recipient.Name;patch.RecipientSource='人工指派';
  patch.AssignedBy=user.Id;patch.AssignedName=user.Name;patch.AssignedAt=now;patch.AssignmentReason=reason;patch.AssignUserId=recipient.Id;patch.AssignUserPhone=recipient.Phone||'';patch.PlannedServiceAt=planned;
  patch.AttemptsJson=JSON.stringify(history);
  if(!sameRecipient){
    // 换人只唤醒新接收人的首次投递，已发过同一故障的人仍由永久账本去重；历史报警不补发。
    if(row.WxNotifyState&&row.DeviceStatus==='故障中'){patch.WxNextCheckAt=now;patch.WxNotifyState='待发送';}
    patch.Stage=0;patch.AttemptedUserIds='|';patch.RetryCount=0;
    patch.NotifyState='待发送';patch.NotifiedAt=null;patch.NextActionAt=now;patch.LastError='';
  }
}else{
  if(row.RecipientId!==user.Id)return {Code:0,Msg:'仅当前接收人可以处理；管理人员请先指派给实际售后人员'};
  if(action==='Acknowledge'){
    if(row.TaskId)return {Code:1,Msg:'已接单，请继续关联售后任务',Data:{Id:row.Id,TaskId:row.TaskId,TaskNo:row.TaskNo,Status:row.Status}};
    if(['待接单','处理中'].indexOf(row.Status)<0)return {Code:0,Msg:'当前状态不能接单'};
    if(String(user.TenantId)!==String(row.TenantId))return {Code:0,Msg:'请指派给设备所属商家的售后人员接单'};
    var device=get('Diy_KehuSB',row.ParentId);
    if(!device||!device.KehuID||String(device.TenantId)!==String(row.TenantId))return {Code:0,Msg:'设备或客户关联失效，请联系管理员'};
    var task={Leixing:'维修',LeixingZ:4,Zhuangtai:'待服务',ZhuangtaiZ:2,ReworkSourceTaskId:null,
      TenantId:row.TenantId,TenantName:device.TenantName||'',KehuID:device.KehuID,KehuMC:device.KehuMC||row.CustomerName,
      KehuZHID:device.KehuZHID||'',KehuGLZH:device.KehuGLZH||'',DingdanID:device.DingdanID||'',DingdanBH:device.DingdanBH||'',DingdanSPID:device.DingdanSPID||'',
      ShangpinID:device.ShangpinID||'',ShangpinMC:device.ShangpinMC||row.DeviceName,AnzhuangWZ:String(device.AnzhuangWZ||'').slice(0,255),
      ShouhouRYID:user.Id,ShouhouRY:user.Name,ShouhouRYDH:user.Phone||'',JiedanSJ:now,ZhipaiSJ:row.AssignedAt||row.NotifiedAt||now,
      ZhipaiRID:row.AssignedBy||user.Id,ZhipaiR:row.AssignedName||user.Name,YujiSHSJ:row.PlannedServiceAt||null,ShebeiSL:'1',ShouhouFY:0,
      Neirong:'设备物联网报警：'+row.FaultDescription+'\n设备编号：'+row.DeviceCode+'\n报警时间：'+row.FirstReportedAt+'\n报警记录：'+row.Id,
      _InvokeType:'Client'};
    // 复用已有新增事件填充客户、合同和客服；报警行锁保证并发接单只创建一次，全部使用共享事务。
    var added=checked(V8.FormEngine.AddFormData('Diy_ShouhouDD',task,V8.DbTrans),'创建维修任务失败');
    var taskId=String(added.Data&&added.Data.Id||'');
    if(!taskId)throw new Error('维修任务未返回记录编号');
    checked(V8.FormEngine.AddFormData('diy_shouhousp',{ShouhouDDID:taskId,KehuSBID:device.Id,DingdanID:device.DingdanID||'',DingdanBH:device.DingdanBH||'',DingdanSPID:device.DingdanSPID||'',ShangpinID:device.ShangpinID||'',ShebeiMC:device.ShangpinMC||row.DeviceName,ShebeiXH:device.ShebeiXH||'',ShebeiBH:device.ShebeiBH||row.DeviceCode,AnzhuangWZ:device.AnzhuangWZ||'',AnzhuangWZ_Lng:device.KehuSB_Lng||'',AnzhuangWZ_Lat:device.KehuSB_Lat||'',FuwuZT:'待服务',FuwuZTZ:'0'},V8.DbTrans),'创建设备服务明细失败');
    var created=get('Diy_ShouhouDD',taskId);
    if(!created)throw new Error('维修任务创建后无法回读');
    checked(V8.FormEngine.AddFormData('Diy_ShouhouFlowLog',{TaskId:taskId,TaskNo:created.ShouhouFWBH||'',ActionKey:'iotFaultAcknowledged',ActionName:'设备故障接单',FromState:'设备故障待接单',ToState:'待服务',OperatorName:user.Name,TenantName:device.TenantName||'',ContextJson:JSON.stringify({FaultId:row.Id,DeviceId:row.ParentId,AssigneeId:user.Id})},V8.DbTrans),'接单记录保存失败');
    patch.TaskId=taskId;patch.TaskNo=created.ShouhouFWBH||'';patch.TaskStatus=created.Zhuangtai||'待服务';
    patch.Status='处理中';patch.AcknowledgedBy=user.Id;patch.AcknowledgedName=user.Name;patch.AcknowledgedAt=now;patch.NextActionAt=null;patch.LastError='请在关联售后任务中逐台服务、提交结果并按流程验收';
  }else{
    if(row.Status==='已完成')return {Code:1,Msg:'已经完成'};
    var finished=row.TaskId?get('Diy_ShouhouDD',row.TaskId):null;
    if(!finished||Number(finished.ZhuangtaiZ)!==9)return {Code:0,Msg:'请先完成关联售后任务及其验收流程'};
    if(row.DeviceStatus==='故障中')return {Code:0,Msg:'设备仍在报告故障，请等待设备明确上报恢复'};
    patch.Status='已完成';patch.CompletedAt=now;patch.NextActionAt=null;patch.TaskStatus=finished.Zhuangtai;patch.ServiceRecordId=finished.ServiceRecordId||null;patch.LastError='';
  }
}
checked(V8.FormEngine.UptFormData('diy_xjy_iot_fault',patch,V8.DbTrans),'保存失败');
return {Code:1,Msg:action==='Assign'?'已指派，等待售后人员确认接单':action==='Acknowledge'?'已接单并生成维修任务':'处理完成',Data:{Id:row.Id,Status:patch.Status||row.Status,TaskId:patch.TaskId||row.TaskId,TaskNo:patch.TaskNo||row.TaskNo}};
