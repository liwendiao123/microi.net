/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-iot-fault-runtime
 * Version: v1.1.2
 * Function:
 * - 保存设备故障周期。客服优先取设备订单专属客服，订单未配置时取客户专属客服。报警与设备快照同事务写入，独立调度通知。
 */

var TABLE = 'diy_xjy_iot_fault';
var MSG_KEY = 'xjy_iot_fault_assigned';
var now = DateNow('yyyy-MM-dd HH:mm:ss');
var action = String(V8.Param.Action || 'Tick');
if (String(V8.InvokeType || V8.Param._InvokeType || '').toLowerCase() !== 'server') return {Code:0,Msg:'仅允许服务端内部调度'};
/** 将宿主返回值落为普通对象，避免动态对象和空值影响状态判断。 */
function plain(value) { return value ? JSON.parse(JSON.stringify(value)) : null; }
/** 解析历史 JSON；损坏的非空记录必须报错，不能丢失既有通知去重事实。 */
function json(value, fallback) { return value ? JSON.parse(String(value)) : fallback; }
/** 查询固定业务表，所有动态值参数化；锁顺序始终为客户设备、报警。 */
function parent(id, lock) {
  return plain(V8.DbTrans.FromSql('SELECT Id,TenantId,IoTDeviceId,ShangpinMC,ShebeiBH,AnzhuangWZ,KehuID,KehuMC,DingdanID FROM Diy_KehuSB WHERE Id=@id AND IFNULL(IsDeleted,0)=0' + (lock ? ' FOR UPDATE' : '')).AddInParameter('@id', id).First());
}
/** 读取固定业务关系并强制同商家，拒绝错误关联带来的跨商家派单。 */
function owners(device, support) {
  if (support) {
    var linkedOrder = device.DingdanID ? plain(V8.DbTrans.FromSql("SELECT NULLIF(TRIM(orders.ZhaunshuKFID),'') AS OrderSupportId,NULLIF(TRIM(customer.ZhuanshuKFID),'') AS CustomerSupportId FROM Diy_Dingdan orders LEFT JOIN Diy_Kehu customer ON customer.Id=orders.KehuID AND customer.TenantId=orders.TenantId AND IFNULL(customer.IsDeleted,0)=0 WHERE orders.Id=@order AND orders.TenantId=@tenant AND orders.KehuID=@customer AND IFNULL(orders.IsDeleted,0)=0")
      .AddInParameter('@order',device.DingdanID).AddInParameter('@tenant',device.TenantId).AddInParameter('@customer',device.KehuID).First()) : null;
    if(!linkedOrder)return [];
    return linkedOrder.OrderSupportId
      ? [{Id:linkedOrder.OrderSupportId,Source:'合同专属客服'}]
      : [{Id:linkedOrder.CustomerSupportId,Source:'客户专属客服'}];
  }
  var order = device.DingdanID ? plain(V8.FormEngine.GetFormData('Diy_Dingdan', { Id: device.DingdanID, _SelectFields:['Id','TenantId','ShouhouRYID'] }, V8.DbTrans).Data) : null;
  var customer = device.KehuID ? plain(V8.FormEngine.GetFormData('Diy_Kehu', { Id: device.KehuID, _SelectFields:['Id','TenantId','ShouhouRYID'] }, V8.DbTrans).Data) : null;
  if (order && String(order.TenantId) !== String(device.TenantId)) order = null;
  if (customer && String(customer.TenantId) !== String(device.TenantId)) customer = null;
  return [
    { Id:order && order.ShouhouRYID, Source:'合同售后' },
    { Id:customer && customer.ShouhouRYID, Source:'客户售后' }
  ];
}
/** 故障产生时固定两种职责，微信未绑定不影响人员归属；客服不替代售后。 */
function initialOwner(device,support){
  var list=owners(device,support);
  for(var i=0;i<list.length;i++){var u=activeUser(list[i].Id,device.TenantId);if(u)return {Id:u.Id,Name:u.Name,Source:list[i].Source};}
  return {Id:null,Name:'',Source:''};
}
/** 每次投递前回读帐号状态和商家，不以旧缓存或前端指定接收人为准。 */
function activeUser(id, tenant) {
  if (!id) return null;
  var user = plain(V8.FormEngine.GetFormData('Sys_User', { Id:id, _SelectFields:['Id','Name','State','IsDeleted','TenantId'] }, V8.DbTrans).Data);
  return user && Number(user.State) === 1 && Number(user.IsDeleted) !== 1 && tenant && String(user.TenantId) === String(tenant) ? user : null;
}
/** 保存业务状态时校验实际结果，失败交由上层事务回滚。 */
function save(row) {
  var result = V8.FormEngine.UptFormData(TABLE, row, V8.DbTrans);
  if (!result || Number(result.Code) !== 1) throw new Error(result && result.Msg || '报警状态保存失败');
  return { Code:1, Data:{ Id:row.Id, Status:row.Status, NotifyState:row.NotifyState } };
}
/** 三字节故障位与设备详情使用同一协议顺序，未知位保留明确标记。 */
function faultText(bits) {
  var names=['限制使用','一级滤芯报警','二级滤芯报警','三级滤芯报警','四级滤芯报警','五级滤芯报警','传感器2故障','传感器3故障','传感器1或90度故障','通讯故障','进水异常','进水流故障','保温超时故障','制热超时故障','保温异常','漏水故障','龙头1出水流量计故障','龙头2出水流量计故障','龙头3出水流量计故障','龙头4出水流量计故障','CO₂故障'];
  var labels=[];
  for(var i=0;i<24;i++) if(parseInt(bits.substr(Math.floor(i/8)*2,2),16)&(1<<(i%8))) labels.push(names[i]||'未定义故障位 DATA'+(Math.floor(i/8)+1)+'.'+(i%8));
  return labels.join('、');
}
/** 从已经写入的权威快照取故障，不接受调用参数伪造位码、商家或接收人。 */
function ingest() {
  var device=parent(String(V8.Param.ParentId||''),true);
  if (!device || !device.TenantId) return { Code:0, Msg:'设备缺少有效商家，不能登记报警' };
  var snapshot=plain(V8.DbTrans.FromSql('SELECT Remark,OrgId FROM diy_yuelong_device WHERE XjySBID=@id AND IFNULL(IsDeleted,0)=0 ORDER BY LastPushTime DESC LIMIT 1').AddInParameter('@id',device.Id).First());
  if(!snapshot || String(snapshot.OrgId)!==String(device.TenantId)) return { Code:0, Msg:'未找到同商家设备快照' };
  var detail=json(snapshot.Remark,{}), bits=String(detail.FaultBits||'').toUpperCase();
  if(detail.Provider!=='xinjiyuan' || detail.Command!=='0004' || !/^[0-9A-F]{6}$/.test(bits)) return { Code:0, Msg:'只接受已校验的0004故障上报' };
  var previous=plain(V8.DbTrans.FromSql('SELECT * FROM diy_xjy_iot_fault WHERE OpenKey=@id AND IFNULL(IsDeleted,0)=0 LIMIT 1 FOR UPDATE').AddInParameter('@id',device.Id).First());
  if(previous && previous.FaultBits===bits) return save({ Id:previous.Id, LastReportedAt:now });
  if(previous) {
    // 恢复和故障变化结束当前设备周期，不替代人工确认与维修记录。
    save({ Id:previous.Id, OpenKey:null, DeviceStatus:bits==='000000'?'已恢复':'故障已变化', RecoveredAt:bits==='000000'?now:null, LastReportedAt:now,
      NextActionAt:previous.NotifiedAt ? null : previous.NextActionAt });
  }
  if(bits==='000000') return { Code:1, Msg:'已记录设备恢复', Data:{ Created:false } };
  var technician=initialOwner(device,false),support=initialOwner(device,true);
  var row={ Id:V8.Method.NewUlid(), OpenKey:device.Id, ParentId:device.Id, TenantId:device.TenantId, IoTDeviceId:device.IoTDeviceId,
    DeviceName:device.ShangpinMC, DeviceCode:device.ShebeiBH, Location:device.AnzhuangWZ, CustomerName:device.KehuMC,
    FaultBits:bits, FaultDescription:faultText(bits), DeviceStatus:'故障中', Status:'待接单', FirstReportedAt:now, LastReportedAt:now,
    RecipientId:technician.Id,RecipientName:technician.Name,RecipientSource:technician.Source,
    SupportUserId:support.Id,SupportName:support.Name,SupportSource:support.Source,
    WxNotifyState:'待发送',WxNextCheckAt:now,
    Stage:0, NextActionAt:now, NotifyState:'待发送', AttemptedUserIds:'|', AttemptsJson:'[]', RetryCount:0 };
  var added=V8.FormEngine.AddFormData(TABLE,row,V8.DbTrans);
  if(!added || Number(added.Code)!==1) return added || { Code:0,Msg:'报警登记失败' };
  return { Code:1,Data:{ Id:row.Id,Created:true } };
}
/** 读取消息持久化结果，Code=1、SignalR 在线及已读均不等于售后已确认。 */
function delivery(eventId, userId) {
  var logs=plain(V8.Db.FromSql('SELECT IsSuccess,MsgResult FROM mic_msg_event_log WHERE EventId=@event AND ReceiverUserId=@user AND ChannelType=@channel AND IFNULL(IsDeleted,0)=0').AddInParameter('@event',eventId).AddInParameter('@user',userId).AddInParameter('@channel','平台内部').ToArray())||[];
  if(logs.some(function(l){return Number(l.IsSuccess)===1;})) return '已送达平台';
  if(logs.length && logs.every(function(l){return json(l.MsgResult,{}).State==='Failed';})) return '发送失败';
  return '结果待核实';
}
/** 单条报警使用数据库行锁串行推进，进程退出回滚后沿相同 EventId 回读消息账本。 */
function processOne() {
  var hint=plain(V8.DbTrans.FromSql('SELECT ParentId FROM diy_xjy_iot_fault WHERE Id=@id AND IFNULL(IsDeleted,0)=0').AddInParameter('@id',String(V8.Param.Id||'')).First());
  if(!hint) return { Code:1,Msg:'报警已不存在' };
  var device=parent(hint.ParentId,true);
  var row=plain(V8.DbTrans.FromSql('SELECT * FROM diy_xjy_iot_fault WHERE Id=@id AND IFNULL(IsDeleted,0)=0 FOR UPDATE').AddInParameter('@id',String(V8.Param.Id)).First());
  if(!row || !row.NextActionAt || String(row.NextActionAt)>now || row.Status!=='待接单') return { Code:1,Msg:'无需处理' };
  // 兼容旧记录遗留的三十分钟调度：送达后只等待接单，清除旧调度且不改接收人。
  if(row.NotifiedAt) return save({Id:row.Id,NextActionAt:null});
  if(!device || String(device.TenantId)!==String(row.TenantId)) return save({Id:row.Id,Status:'待人工分派',NotifyState:'设备关联失效',NextActionAt:null});
  var ruleResult=V8.FormEngine.GetFormData('mic_msgset',{_Where:[['Key','=',MSG_KEY]]},V8.DbTrans);
  var rule=plain(ruleResult&&ruleResult.Data);
  // 本业务只允许按设备关系精确派单，禁止通知规则额外合并固定用户或整个角色。
  var extraRecipients=rule && [rule.Receivers,rule.ReceiversRoles].some(function(value){return value && String(value)!=='[]' && String(value)!=='null';});
  if(!rule || Number(rule.IsEnable)!==1 || extraRecipients) return save({Id:row.Id,NextActionAt:DateAdd(now,'m',1,'yyyy-MM-dd HH:mm:ss'),NotifyState:'通知配置待检查',LastError:'请启用设备故障通知规则，并保持固定接收人和接收角色为空。'});
  var attempts=json(row.AttemptsJson,[]), tried=String(row.AttemptedUserIds||'|');
  // 接收人第一次选定后持久化；重试、资料修改和时间流逝都不能隐式换人。
  var fixed=!!(row.RecipientId||row.ManualRecipientId);
  var candidates=fixed?[{Id:row.RecipientId||row.ManualRecipientId,Source:row.RecipientSource||'人工指派'}]:owners(device);
  for(var stage=0;stage<candidates.length;stage++) {
    var candidate=candidates[stage], user=activeUser(candidate.Id,row.TenantId);
    row.Stage=stage+1;
    if(!user) { attempts.push({Source:candidate.Source,At:now,Result:'未配置或帐号不可用'}); continue; }
    row.RecipientId=user.Id;row.RecipientName=user.Name;row.RecipientSource=candidate.Source;
    var eventId='iotfault-'+row.Id+'-'+user.Id+(Number(row.AssignmentRevision||0)>0?'-a'+row.AssignmentRevision:'');
    var suffix=row.DeviceStatus==='故障中'?'请在设备故障报警中确认接单。':'设备状态已变化，请查看报警记录并复核。';
    var content=(row.DeviceName||'设备')+'（'+(row.DeviceCode||'无编号')+'）发生'+row.FaultDescription+'。位置：'+(row.Location||'未填写')+'。'+suffix;
    var dispatch;
    try {
      // 消息账本独立提交。报警事务异常后重试相同 EventId，不重复通知。
      dispatch=V8.ApiEngine.Run('msg_event',{MsgKey:MSG_KEY,EventId:eventId,ReceiverUserIds:[user.Id],Title:'设备故障待处理',Content:content,
        LinkUrl:'/#/xjy-iot-fault?FormDataId='+encodeURIComponent(row.Id),
        Payload:{BusinessType:'DeviceFault',BusinessId:row.Id,DeviceId:row.ParentId} });
    } catch(error) { dispatch={Code:0}; }
    var state=delivery(eventId,user.Id);
    // 未生成消息账本的基础设施故障允许有界重试；不能把故障当成成功。
    if(state==='结果待核实') {
      var retries=Number(row.RetryCount||0)+1;
      if(retries<=3) {
        row.RetryCount=retries;row.NextActionAt=DateAdd(now,'s',60,'yyyy-MM-dd HH:mm:ss');
        row.NotifyState='发送异常待重试';row.LastError='通知结果待核实，保持原接收人及事件编号重试';
        row.AttemptsJson=JSON.stringify(attempts);
        return save(row);
      }
    }
    if(tried.indexOf('|'+user.Id+'|')<0)tried+=user.Id+'|';
    attempts.push({UserId:user.Id,Name:user.Name,Source:candidate.Source,At:now,Result:state,EventId:eventId});
    row.RecipientId=user.Id;row.RecipientName=user.Name;row.RecipientSource=candidate.Source;
    row.AttemptedUserIds=tried;row.AttemptsJson=JSON.stringify(attempts);row.NotifyState=state;row.RetryCount=0;row.LastError='';
    if(state==='已送达平台') {
      row.NotifiedAt=now;
      row.NextActionAt=null;
      return save(row);
    }
    // 发送失败只保留异常供客服核查；不能把传输问题变成自动转交。
    row.Status='待人工分派';row.NextActionAt=null;
    row.LastError='已固定接收人，但通知'+state+'，请客服核查通知渠道或指派；不会自动转交。';
    return save(row);
  }
  row.Status='待人工分派';row.NextActionAt=null;row.AttemptsJson=JSON.stringify(attempts);row.AttemptedUserIds=tried;
  row.LastError=fixed?'固定接收人帐号不可用，请客服核查或指派；不会自动转交。':'合同及客户均未配置有效售后，请客服人工指派。';
  return save(row);
}
/** 售后任务是服务/验收状态的唯一来源；设备恢复并且任务结束才自动结单。 */
function syncTask(){
  var row=plain(V8.DbTrans.FromSql('SELECT * FROM diy_xjy_iot_fault WHERE Id=@id AND IFNULL(IsDeleted,0)=0 FOR UPDATE').AddInParameter('@id',String(V8.Param.Id||'')).First());
  if(!row||!row.TaskId||row.Status!=='处理中')return {Code:1,Msg:'无需同步'};
  var result=V8.FormEngine.GetFormData('Diy_ShouhouDD',{Id:row.TaskId},V8.DbTrans);
  var task=result&&Number(result.Code)===1?plain(result.Data):null;
  if(!task||String(task.TenantId)!==String(row.TenantId))return save({Id:row.Id,TaskStatus:'关联失效',LastError:'关联售后任务不存在或商家不一致，请管理员核查'});
  var patch={Id:row.Id,TaskStatus:task.Zhuangtai||'',ServiceRecordId:task.ServiceRecordId||null};
  if(Number(task.ZhuangtaiZ)===9&&row.DeviceStatus!=='故障中'){patch.Status='已完成';patch.CompletedAt=now;patch.LastError='';}
  else if(Number(task.ZhuangtaiZ)===5)patch.LastError='关联售后任务已取消，请主管核查；故障不会自动结单';
  else if(Number(task.ZhuangtaiZ)===9)patch.LastError='售后任务已结束，等待设备明确上报恢复';
  else patch.LastError='请在关联售后任务中继续服务和验收';
  return save(patch);
}
if(action==='SyncTask')return syncTask();
if(action==='Ingest') return ingest();
if(action==='Process') return processOne();
if(action==='Preview') {
  if(!V8.CurrentUser || Number(V8.CurrentUser.Level)<9999) return {Code:0,Msg:'仅管理员可预览'};
  var preview=parent(String(V8.Param.ParentId||''),false);
  if(!preview) return {Code:0,Msg:'设备不存在'};
  return {Code:1,Data:{Candidates:owners(preview).concat(owners(preview,true)).map(function(c){var u=activeUser(c.Id,preview.TenantId);return {Source:c.Source,UserId:u?u.Id:null,Available:!!u};}),Technician:initialOwner(preview,false),Support:initialOwner(preview,true),TimeoutMinutes:0,AutoTransfer:false,Channels:['平台内部','微信公众号模板消息'],Writes:false}};
}
if(action!=='Tick') return {Code:0,Msg:'不支持的内部操作'};
// 只选到期记录，每条以独立事务执行；数据库行锁与消息唯一索引共同抵抗并发任务。
var due=plain(V8.Db.FromSql('SELECT Id FROM diy_xjy_iot_fault WHERE Status=@status AND NextActionAt<=@now AND IFNULL(IsDeleted,0)=0 ORDER BY NextActionAt,Id LIMIT 20').AddInParameter('@status','待接单').AddInParameter('@now',now).ToArray())||[];
var processed=0,failed=0;
due.forEach(function(item){try{var r=V8.ApiEngine.Run('xjy-iot-fault-runtime',{Action:'Process',Id:item.Id});if(r&&Number(r.Code)===1)processed++;else failed++;}catch(error){failed++;}});
// 仅扫描发生变化的关联任务，避免全量逐条查询及固定前二十条阻塞后续记录。
var changed=plain(V8.Db.FromSql("SELECT f.Id FROM diy_xjy_iot_fault f LEFT JOIN Diy_ShouhouDD t ON t.Id=f.TaskId AND IFNULL(t.IsDeleted,0)=0 AND t.TenantId=f.TenantId WHERE IFNULL(f.IsDeleted,0)=0 AND f.Status=@status AND f.TaskId IS NOT NULL AND f.TaskId<>'' AND ((t.Id IS NULL AND IFNULL(f.TaskStatus,'')<>'关联失效') OR (t.Id IS NOT NULL AND (IFNULL(f.TaskStatus,'')<>IFNULL(t.Zhuangtai,'') OR IFNULL(f.ServiceRecordId,'')<>IFNULL(t.ServiceRecordId,'') OR (t.ZhuangtaiZ=9 AND f.DeviceStatus<>'故障中')))) ORDER BY f.Id LIMIT 20").AddInParameter('@status','处理中').ToArray())||[];
var synced=0;
changed.forEach(function(item){try{var r=V8.ApiEngine.Run('xjy-iot-fault-runtime',{Action:'SyncTask',Id:item.Id});if(r&&Number(r.Code)===1)synced++;else failed++;}catch(error){failed++;}});
// 微信首次投递独立于站内已通知标记；现有三十秒任务是处理队列，不是重复提醒。
var wechat;
try{wechat=V8.ApiEngine.Run('xjy-iot-fault-wechat',{Action:'Tick',_InvokeType:'Server'});}catch(error){wechat={Code:0};}
return {Code:1,Data:{Selected:due.length,Processed:processed,TasksSynced:synced,Failed:failed,Wechat:wechat}};
