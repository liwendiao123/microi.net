/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-repair-notify-runtime
 * Version: v1.0.5
 * Function:
 * - 仅服务端调用的报修通知运行时：按真实任务菜单、商家和行权限解析人员，按轮次幂等消费已提交事件；统计使用模块引擎保留菜单JOIN与数据范围，保持 StopHttp=1、AllowAnonymous=0。
 */

var TASK_MENU = 'aab7df97-4009-4d9f-89f7-ed30e5eba3fb';
var POLICY_KEY = 'xjy_repair_submitted';
var DELIVERY_KEY = 'xjy_repair_delivery';
var action = String(V8.Param.Action || 'Tick');
var now = DateNow('yyyy-MM-dd HH:mm:ss');
if (V8.InvokeType === 'Client') return {Code:0,Msg:'该报修运行时仅允许服务端调用'};

/** 宿主集合先转普通 JSON，空值与损坏配置均不扩大授权。 */
function plain(value) { return value == null ? null : JSON.parse(JSON.stringify(value)); }
function list(value) {
  if (typeof value === 'string') { try { value=JSON.parse(value); } catch(e) { return []; } }
  value=plain(value);
  return Array.isArray(value) ? value : [];
}
function ids(value) {
  var result=[];
  list(value).forEach(function(item){var id=String(item && (item.Id || item.UserId) || item || '').trim();if(id && id.length<=64 && result.indexOf(id)<0) result.push(id);});
  return result;
}
function checked(result,message) { if(!result || Number(result.Code)!==1) throw new Error(message); return result; }
function get(table,id) { var r=V8.FormEngine.GetFormData(table,{Id:id},V8.DbTrans);if(r && Number(r.Code)===2)return null;return plain(checked(r,'关联资料读取失败').Data); }
function rows(sql,parameters) {
  var q=V8.DbTrans.FromSql(sql);
  Object.keys(parameters || {}).forEach(function(key){q=q.AddInParameter(key,parameters[key]);});
  return plain(q.ToArray()) || [];
}
/** 一次批量读取有效角色和菜单动作，不信任 CurrentUser 中缓存的角色或等级。 */
function permissions(users) {
  var grants=rows("SELECT r.Id AS RoleId,g.Permission,r.Name,r.Level FROM sys_role r LEFT JOIN sys_rolelimit g ON g.RoleId=r.Id AND g.FkId=@menu AND g.Type='Menu' AND IFNULL(g.IsDeleted,0)=0 WHERE IFNULL(r.IsDeleted,0)=0",{'@menu':TASK_MENU});
  var byRole={};
  grants.forEach(function(g){byRole[String(g.RoleId)]=g;});
  var result={};
  users.forEach(function(u){
    var p={Read:false,Assign:false,Accept:false,Support:false,Admin:false,GlobalScope:false,Names:[]};
    ids(u.RoleIds).forEach(function(id){
      var g=byRole[id];if(!g)return;
      var a=list(g.Permission);p.Names.push(String(g.Name||''));
      if(['31d0abd5-8769-42ad-852b-06bfec5da90c','030e9f54-7eb9-4bd8-8101-e8fe86b3f5dc','01KKXHE2XYV2AP8DH2VNYV7B01','99b3a372-ea79-480b-92f7-8e4e458915ed'].indexOf(id)>=0)p.GlobalScope=true;
      if(Number(u.Level)>=9999 && Number(g.Level)>=9999)p.Admin=true;
      p.Read=p.Read || a.indexOf('Read')>=0;
      p.Assign=p.Assign || a.indexOf('6c979682-0dec-4f38-b107-3994b8f66cc5')>=0 || a.indexOf('指派')>=0;
      p.Accept=p.Accept || a.indexOf('718cc780-fe95-4af4-a7a8-96c829f15f45')>=0 || a.indexOf('接单')>=0;
      p.Support=p.Support || a.indexOf('a5e16b3d-c542-4f0c-9685-71b1c8aed403')>=0 || a.indexOf('商家验收通过')>=0;
    });
    if(p.Admin)p.Read=p.Assign=p.Accept=p.Support=true;
    result[String(u.Id)]=p;
  });
  return result;
}
/** 通知采用现有任务数据范围的保守子集；动作权限不能单独授予整商家任务读取权。 */
function canRead(u,p,task,customer) {
  if(!u || !p || !p.Read || Number(u.State)!==1 || Number(u.IsDeleted)===1 || String(u.TenantId||'')!==String(task.TenantId||'') || !task.TenantId)return false;
  var id=String(u.Id), account=String(u.Account||'');
  if(p.Admin || p.GlobalScope || Number(u.Level)>997)return true;
  if([task.ShouhouRYID,task.UserId,customer && customer.FuzeRID,customer && customer.ShouhouRYID,customer && customer.ZhuanshuKFID].some(function(v){return v && String(v)===id;}))return true;
  if(p.Names.some(function(name){return name.indexOf('客服')>=0 || name.indexOf('售后主管')>=0;}))return true;
  return !!account && [task.KehuGLZH,customer && customer.WaibuXZR].some(function(v){return v && String(v).indexOf(account)>=0;});
}
function policy() {
  var r=V8.FormEngine.GetFormData('mic_msgset',{_Where:[['Key','=',POLICY_KEY]],_SelectFields:['Id','Key','IsEnable','Receivers','ReceiversRoles','ConfigRevision']},V8.DbTrans);
  if(r && Number(r.Code)===2)return null;
  return plain(checked(r,'报修通知配置读取失败').Data);
}
function configured(u,rule) {
  if(!rule || Number(rule.IsEnable)!==1)return false;
  var roleIds=ids(u.RoleIds), selectedRoles=ids(rule.ReceiversRoles);
  return ids(rule.Receivers).indexOf(String(u.Id))>=0 || roleIds.some(function(id){return selectedRoles.indexOf(id)>=0;});
}

/** 报修的服务人员、客服分别按合同再客户兜底；无有效人员时留空交给待分派流程。 */
function resolveOwners() {
  var task=plain(V8.Param.Row || {}), order=task.DingdanID?get('Diy_Dingdan',task.DingdanID):null;
  var customer=task.KehuID?get('Diy_Kehu',task.KehuID):null;
  if(!customer || !task.TenantId || String(customer.TenantId)!==String(task.TenantId) || (order && (String(order.TenantId)!==String(task.TenantId) || String(order.KehuID)!==String(customer.Id))))return {Code:0,Msg:'报修客户、合同和商家关联无效'};
  var serviceIds=[order && order.ShouhouRYID,customer.ShouhouRYID],supportIds=[order && order.ZhaunshuKFID,customer.ZhuanshuKFID];
  var all=serviceIds.concat(supportIds).filter(Boolean).map(String);
  var found=all.length?plain(checked(V8.FormEngine.GetTableData('sys_user',{_Where:[['Id','In',all],['TenantId','=',task.TenantId],['State','=',1]],_SelectFields:['Id','Name','Account','Phone','TenantId','State','IsDeleted','Level','RoleIds'],_PageSize:10},V8.DbTrans),'人员读取失败').Data):[];
  var grants=permissions(found),byId={};found.forEach(function(u){byId[String(u.Id)]=u;});
  function select(candidates,kind) { for(var i=0;i<candidates.length;i++){var u=byId[String(candidates[i]||'')],p=u && grants[String(u.Id)];if(u && p && p.Read && p[kind] && Number(u.IsDeleted)!==1 && (kind==='Accept' || canRead(u,p,task,customer)))return {User:u,Source:i===0?'合同订单':'客户默认'};}return null; }
  var service=select(serviceIds,'Accept'),support=select(supportIds,'Support');
  return {Code:1,Data:{ShouhouRYID:service?service.User.Id:'',ShouhouRY:service?(service.User.Name||service.User.Account):'',ShouhouRYDH:service?(service.User.Phone||''):'',
    HouxuFZRID:support?support.User.Id:'',HouxuFZR:support?(support.User.Name||support.User.Account):'',HouxuFZRDH:support?(support.User.Phone||''):'',HouxuFPLY:support?support.Source+'专属客服':'',HouxuFPSJ:support?now:''}};
}

/** 统计与列表共用真实任务菜单；已读、投递状态与待接单统计互不替代。 */
function metrics() {
  var actor=V8.CurrentUser && V8.CurrentUser.Id?get('sys_user',V8.CurrentUser.Id):null;
  if(!actor || Number(actor.State)!==1 || Number(actor.IsDeleted)===1)return {Code:0,Msg:'请重新登录'};
  var p=permissions([actor])[String(actor.Id)];
  var zero={Code:1,Data:{Value:0,Pending:0,Unassigned:0,MenuId:''}};
  if(!p.Read || !actor.TenantId)return zero;
  var rule=policy(),where=[{Name:'TaskSource',Type:'=',Value:'CustomerRepair'},{Name:'ZhuangtaiZ',Type:'=',Value:1},{Name:'TenantId',Type:'=',Value:String(actor.TenantId)}];
  if(!p.Assign && !configured(actor,rule))where=where.concat([{GroupStart:true,Name:'ShouhouRYID',Type:'=',Value:actor.Id},{AndOr:'OR',Name:'HouxuFZRID',Type:'=',Value:actor.Id,GroupEnd:true}]);
  // 必须走模块引擎，保留任务菜单的 JOIN / SqlWhere / 行范围，与移动列表使用同一边界。
  function query(conditions) {return checked(V8.ModuleEngine.GetTableData({_SysMenuId:TASK_MENU,ModuleEngineKey:'Diy_ShouhouDD',_Where:conditions,_SelectFields:['Id'],_PageIndex:1,_PageSize:1}),'报修提醒读取失败');}
  var total=query(where),count=Number(total.DataCount||0);
  if(!count)return zero;
  var unassigned=Number(query(where.concat([{GroupStart:true,Name:'ShouhouRYID',Type:'=',Value:null},{AndOr:'OR',Name:'ShouhouRYID',Type:'=',Value:'',GroupEnd:true}])).DataCount||0);
  return {Code:1,Data:{Value:count,Pending:count-unassigned,Unassigned:unassigned,MenuId:TASK_MENU,AllAuthorized:p.Assign||configured(actor,rule),TaskId:count===1?String(total.Data[0].Id):''}};
}

/** 按当前归属解析接收人；所有配置用户/角色只在本商家与真实数据权限范围内生效。 */
function recipients(task,customer,rule) {
  var direct=ids(rule.Receivers), selectedRoles=ids(rule.ReceiversRoles);
  if(direct.length>100 || selectedRoles.length>50)throw new Error('报修额外接收配置超过人数或角色上限');
  var q=rows('SELECT Id,Name,Account,Phone,TenantId,State,IsDeleted,Level,RoleIds FROM sys_user WHERE TenantId=@tenant AND State=1 AND IFNULL(IsDeleted,0)=0 ORDER BY Id LIMIT 1001',{'@tenant':task.TenantId});
  if(q.length>1000)throw new Error('商家人员超过当前批量核查上限，请缩小通知配置范围');
  var grants=permissions(q),byId={};q.forEach(function(u){byId[String(u.Id)]=u;});
  var service=byId[String(task.ShouhouRYID||'')],serviceP=service && grants[String(service.Id)];
  var hasService=service && serviceP && serviceP.Accept && canRead(service,serviceP,task,customer);
  var result=q.filter(function(u){var p=grants[String(u.Id)];return canRead(u,p,task,customer) &&
    ((String(u.Id)===String(task.ShouhouRYID||'') && p.Accept) || String(u.Id)===String(task.HouxuFZRID||'') || configured(u,rule) || (!hasService && p.Assign));});
  if(result.length>100)throw new Error('报修接收人超过100人，请缩小额外接收范围');
  return {Users:result,HasService:!!hasService};
}

/** 独立事务消费一条已提交事件；数据库行锁与消息唯一键共同抵抗多节点重复投递。 */
function processOne() {
  var id=String(V8.Param.Id||'');if(!id || id.length>64)return {Code:0,Msg:'通知编号无效'};
  var locked=V8.DbTrans.FromSql('SELECT * FROM diy_xjy_repair_notice WHERE Id=@id AND IFNULL(IsDeleted,0)=0 FOR UPDATE').AddInParameter('@id',id).First();
  if(!locked)return {Code:1,Msg:'无需投递'};
  var outbox=plain(locked),task=get('Diy_ShouhouDD',outbox.TaskId);
  if(!task || task.TaskSource!=='CustomerRepair' || String(task.TenantId)!==String(outbox.TenantId) || [1,2,10].indexOf(Number(task.ZhuangtaiZ))<0)return {Code:1,Msg:'任务已离开报修受理阶段'};
  var signature=String(task.ShouhouRYID||'')+'|'+String(task.HouxuFZRID||'');
  if(outbox.State==='Done' && outbox.Signature===signature)return {Code:1,Msg:'本轮已通知'};
  if(outbox.NextAttemptAt && String(outbox.NextAttemptAt)>now)return {Code:1,Msg:'等待下次重试'};
  var revision=Number(outbox.Revision||0)+(String(outbox.Signature||'')!==signature?1:0);
  var patch={Id:id,Signature:signature,Revision:revision,NextAttemptAt:DateAdd(now,'m',1,'yyyy-MM-dd HH:mm:ss')};
  try {
    var rule=policy();if(!rule || Number(rule.IsEnable)!==1)throw new Error('请启用客户报修通知配置');
    // 配置规则只负责额外接收人；固定空接收人的投递规则避免通用消息引擎再次扩展跨商家对象。
    var delivery=V8.FormEngine.GetFormData('mic_msgset',{_Where:[['Key','=',DELIVERY_KEY]],_SelectFields:['Id','IsEnable','Type','Receivers','ReceiversRoles']},V8.DbTrans);
    var d=plain(checked(delivery,'报修投递规则未配置').Data);
    if(Number(d.IsEnable)!==1 || ids(d.Receivers).length || ids(d.ReceiversRoles).length || JSON.stringify(list(d.Type))!==JSON.stringify(['平台内部']))throw new Error('报修内部投递规则必须启用平台内部通道且固定接收人为空');
    var customer=task.KehuID?get('Diy_Kehu',task.KehuID):null,selected=recipients(task,customer,rule);
    var userIds=selected.Users.map(function(u){return String(u.Id);}).sort();
    if(!userIds.length)throw new Error('没有有效接收人，请检查工程师、客服和派单权限');
    // 轮次与人员变更绑定，重试不因配置变化换事件；转派回原人员仍产生新轮次。
    var eventId='repair-'+String(task.Id)+'-a'+revision;
    var title=selected.HasService?'客户报修待处理':'客户报修待分派';
    var content=(task.KehuMC||'客户')+'提交了设备报修，任务 '+(task.ShouhouFWBH||'待编号')+'。'+(selected.HasService?'请工程师接单，客服协助跟进。':'未找到有效工程师，请有派单权限的人员安排服务。');
    var payload={BusinessType:'CustomerRepair',BusinessId:String(task.Id),TaskId:String(task.Id),MobileUrl:'/pages/task/detail?id='+encodeURIComponent(task.Id),MessageKind:'PlatformSystem',SenderUserId:'AI',SenderAccount:'AI',SenderName:'AI助手',ReadOnly:false};
    var link='/#/shouhoudingdan?FormDataId='+encodeURIComponent(task.Id);
    // 消息账本独立提交；外层消费失败后仍复用同一事件编号，不能换号盲目补发。
    V8.ApiEngine.Run('msg_event',{MsgKey:DELIVERY_KEY,EventId:eventId,ReceiverUserIds:userIds,Title:title,Content:content,LinkUrl:link,Payload:payload});
    var logs=plain(checked(V8.FormEngine.GetTableData('mic_msg_event_log',{_Where:[['EventId','=',eventId],['ChannelType','=','平台内部'],['ReceiverUserId','In',userIds]],_SelectFields:['Id','ReceiverUserId','IsSuccess'],_PageSize:100}),'消息投递结果核查失败').Data);
    var byUser={};logs.forEach(function(log){byUser[String(log.ReceiverUserId)]=log;});
    // 复用已有失败日志的 NotificationId 重试实时投影，禁止删除日志或生成新事件。
    var failed=0;
    userIds.forEach(function(userId){
      var log=byUser[userId];if(!log){failed++;return;}if(Number(log.IsSuccess)===1)return;
      var sent=V8.Notification.Send({NotificationId:log.Id,EventId:eventId,ReceiverUserId:userId,Title:title,Content:content,LinkUrl:link,Payload:payload});
      if(!sent || Number(sent.Code)!==1){failed++;return;}
      checked(V8.FormEngine.UptFormData('mic_msg_event_log',{Id:log.Id,IsSuccess:1,MsgResult:JSON.stringify({State:'Succeeded',Code:1})}),'消息结果保存失败');
    });
    if(failed)throw new Error('部分报修消息投递未确认，将使用原事件编号重试');
    patch.State='Done';patch.LastError='';patch.RetryCount=0;patch.NotifiedUserIds=JSON.stringify(userIds);
  } catch(error) {
    patch.State='Retry';patch.RetryCount=Number(outbox.RetryCount||0)+1;
    patch.LastError=String(error.message||'报修通知投递失败').slice(0,500);
    patch.NextAttemptAt=DateAdd(now,'m',Math.min(30,patch.RetryCount),'yyyy-MM-dd HH:mm:ss');
  }
  checked(V8.FormEngine.UptFormData('diy_xjy_repair_notice',patch,V8.DbTrans),'投递状态保存失败');
  return {Code:1,Data:{State:patch.State,TaskId:task.Id},Msg:patch.LastError||'报修通知已处理'};
}

if(action==='Resolve')return resolveOwners();
if(action==='Metrics')return metrics();
if(action==='Process')return processOne();
if(action!=='Tick')return {Code:0,Msg:'不支持的报修通知操作'};
// 仅扫描首版登记的事件；无关维修和历史任务不补发。已完成轮次只在人员变化后再次领取。
var due=rows("SELECT n.Id FROM diy_xjy_repair_notice n INNER JOIN Diy_ShouhouDD t ON t.Id=n.TaskId AND t.TenantId=n.TenantId WHERE IFNULL(n.IsDeleted,0)=0 AND IFNULL(t.IsDeleted,0)=0 AND t.TaskSource='CustomerRepair' AND t.ZhuangtaiZ IN (1,2,10) AND n.NextAttemptAt<=@now AND (IFNULL(n.State,'')<>'Done' OR IFNULL(n.Signature,'')<>CONCAT(IFNULL(t.ShouhouRYID,''),'|',IFNULL(t.HouxuFZRID,''))) ORDER BY n.NextAttemptAt,n.Id LIMIT 50",{'@now':now});
var processed=0,failed=0;
due.forEach(function(row){try{var r=V8.ApiEngine.Run('xjy-repair-notify-runtime',{Action:'Process',Id:row.Id});if(r && Number(r.Code)===1)processed++;else failed++;}catch(e){failed++;}});
return {Code:1,Data:{Selected:due.length,Processed:processed,Failed:failed}};

