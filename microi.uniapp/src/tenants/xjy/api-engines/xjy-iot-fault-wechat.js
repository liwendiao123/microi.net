/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-iot-fault-wechat
 * Version: v1.0.5
 * Function:
 * - 服务号首次投递覆盖责任售后、订单未配置时由客户专属客服兜底的当前专属客服，以及同商家客服主管。投递前复核权限并以消息账本防重。
 */

var CHANNEL='微信公众号模板消息', RULE_KEY='xjy_iot_fault_wechat';
var SUPERVISOR_ROLE='1c4283aa-68c4-4680-a066-f931f593435e';
var MP_ID='db25b413-c13d-4cbd-85b6-6ff7c45f6a13', APP_ID='wx82a711fd5f35953d';
var FAULT_MENU_ID='01M6D9BGBVYEA0BF6EBJ9W1GTS';
var LEGACY_PAGE_PATH='pages/business/detail?key=deviceFaults&id=$FaultId$';
var DETAIL_PAGE_PATH='pages/native-form/index?table=diy_xjy_iot_fault&id=$FaultId$&mode=View&menuId='+FAULT_MENU_ID+'&title='+encodeURIComponent('设备故障报警详情');
var SECRET_KEY='Integration.WeChat.Mp.'+APP_ID+'.AppSecret';
var CACHE_KEY='Microi:'+V8.OsClient+':IoTFaultWechat:StableToken:'+APP_ID;
var action=String(V8.Param.Action||'');
// MCP 管理员可执行诊断与只读预览；发送和调度始终只接受真正的服务端内部调用。
if(String(V8.InvokeType||V8.Param._InvokeType||'').toLowerCase()!=='server'&&!(action==='Probe'||action==='Preview'))return {Code:0,Msg:'仅限服务端物联网故障通知调用'};

function plain(v){return v==null?null:JSON.parse(JSON.stringify(v));}
function parse(v,fallback){try{return typeof v==='string'?JSON.parse(v):plain(v)||fallback;}catch(e){return fallback;}}
function checked(r,message){if(!r||Number(r.Code)!==1)throw new Error(message);return r;}
function get(table,p){var r=V8.FormEngine.GetFormData(table,p);if(r&&Number(r.Code)===2)return null;return plain(checked(r,'物联网故障通知关联数据读取失败').Data);}
function enabled(v){return v===true||Number(v)===1;}
function roleIds(user){
  var roles=parse(user.RoleIds,[]);
  return Array.isArray(roles)?roles.map(function(role){return String(role&&(role.Id||role.RoleId)||role||'');}).filter(Boolean):[];
}
function admin(){
  var u=V8.CurrentUser&&V8.CurrentUser.Id?get('sys_user',{Id:V8.CurrentUser.Id,_SelectFields:['Id','State','IsDeleted','Level','RoleIds']}):null;
  if(!u||!enabled(u.State)||enabled(u.IsDeleted)||Number(u.Level)<9999)return false;
  var ids=roleIds(u);
  if(!ids.length)return false;
  var r=V8.FormEngine.GetTableData('sys_role',{_Where:[['Id','In',ids],['Level','>=',9999]],_SelectFields:['Id','Level','IsDeleted'],_PageSize:50});
  return r&&Number(r.Code)===1&&(plain(r.Data)||[]).some(function(role){return !enabled(role.IsDeleted)&&Number(role.Level)>=9999;});
}
function configuration(){
  var rule=get('mic_msgset',{_Where:[['Key','=',RULE_KEY]]});
  if(!rule||JSON.stringify(parse(rule.Type,[]))!==JSON.stringify([CHANNEL])||parse(rule.Receivers,[]).length||parse(rule.ReceiversRoles,[]).length)throw new Error('物联网故障微信规则不完整或接收范围配置异常');
  var tpl=get('wx_tpl_msg',{Id:rule.WxTplMsgId});
  // 兼容尚未更新的模板记录，发送给微信的地址始终使用固定的新详情入口。
  if(!tpl||String(tpl.WxMpId)!==MP_ID||!tpl.TemplateId||!tpl.MiniProgramAppId||[DETAIL_PAGE_PATH,LEGACY_PAGE_PATH].indexOf(tpl.MiniProgramPagePath)<0)throw new Error('物联网故障模板或跳转配置不完整');
  var mp=get('wx_mp',{Id:MP_ID,_SelectFields:['Id','AppId']});
  if(!mp||mp.AppId!==APP_ID)throw new Error('发送服务号与专用私密配置不匹配');
  return {Rule:rule,Template:tpl};
}
function reason(code){
  var meanings={'40164':'请将 API 服务器出口 IP 加入服务号 IP 白名单','40013':'服务号 AppId 无效','40125':'服务号 AppSecret 无效','40001':'微信令牌无效','40014':'微信令牌无效','42001':'微信令牌过期','43004':'接收微信尚未关注该服务号','40003':'接收人的服务号 OpenID 无效','40037':'模板 ID 无效或不属于当前服务号','47003':'模板字段格式不符合微信要求','43101':'接收人拒绝接收消息','40165':'小程序跳转路径无效','45009':'微信接口调用额度已用尽','48001':'服务号没有当前接口权限','40243':'模板消息被微信拒绝'};
  return meanings[String(code)]||'微信返回错误，请按错误码核查服务号配置';
}
// 只返回明确错误码和固定解释；上游原始错误可能包含 OpenID、令牌或请求 URL。
function providerError(body,stage){
  var code=body&&body.errcode!=null?Number(body.errcode):null;
  var ip=code===40164?String(body.errmsg||'').match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/):null;
  return {State:'Failed',Stage:stage,WeChatError:code,Msg:code===null?'微信响应不完整':reason(code),EgressIP:ip?ip[0]:''};
}
function request(url,body){
  var r=V8.Http.PostResponse({Url:url,PostParamString:JSON.stringify(body),ParamType:'json',Timeout:15});
  if(!r||Number(r.StatusCode)!==200)throw new Error('微信 HTTP 响应未确认');
  // 微信 msgid 可能超过 JS 安全整数；在解析前保留十进制原文，避免审计 ID 被舍入。
  return parse(String(r.Content||'').replace(/("msgid"\s*:\s*)(\d{16,})(?=\s*[,}])/g,'$1"$2"'),null);
}
function token(fresh){
  var secret=String((V8.SysConfig.ServerPrivateSettings||{})[SECRET_KEY]||'');
  if(!secret)return {Error:{State:'Failed',Stage:'Credential',Msg:'请在安全与服务接入保存服务号专用 AppSecret'}};
  if(!fresh){try{var cached=V8.Cache.Get(CACHE_KEY);if(cached){var t=parse(String(V8.Method.UnprotectApiEngineSecret(String(cached))),null);if(t&&t.Value&&Number(t.Until)>Date.now()+30000)return {Value:String(t.Value)};}}catch(ignore){/* 失效缓存从稳定令牌接口恢复，不输出密文或异常。 */}}
  try{
    var b=request('https://api.weixin.qq.com/cgi-bin/stable_token',{grant_type:'client_credential',appid:APP_ID,secret:secret,force_refresh:false});
    if(!b||!b.access_token)return {Error:providerError(b,'Token')};
    var seconds=Number(b.expires_in),ttl=Math.floor(seconds-120);
    if(!(seconds>0))return {Error:{State:'Failed',Stage:'Token',Msg:'微信令牌有效期无效'}};
    if(ttl>0){try{V8.Cache.Set(CACHE_KEY,String(V8.Method.ProtectApiEngineSecret(JSON.stringify({Value:String(b.access_token),Until:Date.now()+ttl*1000}))),ttl);}catch(ignore){/* 缓存不可用时本轮仍使用已验证令牌，下轮稳定接口不会强制刷新。 */}}
    return {Value:String(b.access_token)};
  }catch(e){return {Error:{State:'Failed',Stage:'Token',Msg:'微信凭据接口未确认，本轮未发送消息'}};}
}
function probe(){
  if(!admin())return {Code:0,Msg:'仅当前租户管理员可诊断'};
  var cfg=configuration(),t=token(false);if(t.Error)return {Code:0,Data:t.Error,Msg:t.Error.Msg};
  try{
    var r=V8.Http.GetResponse({Url:'https://api.weixin.qq.com/cgi-bin/template/get_all_private_template',GetParam:{access_token:t.Value},Timeout:15});
    if(!r||Number(r.StatusCode)!==200)return {Code:0,Msg:'微信模板列表请求未确认'};
    var b=parse(String(r.Content||''),null);if(!b||b.errcode)return {Code:0,Data:providerError(b,'Template'),Msg:'微信模板权限检查未通过'};
    var list=plain(b.template_list)||[],found=list.filter(function(x){return String(x.template_id)===String(cfg.Template.TemplateId);})[0];
    var fields=['thing8','thing12','thing17','time10','thing5'];
    var matched=!!found&&fields.every(function(k){return String(found.content||'').indexOf('{{'+k+'.DATA}}')>=0;});
    return {Code:matched?1:0,Data:{TokenReady:true,TemplateFound:!!found,TemplateTitle:found?String(found.title||''):'',TemplateContent:found?String(found.content||'').slice(0,2000):'',FieldsMatch:matched,RuleEnabled:enabled(cfg.Rule.IsEnable),MiniProgramAppId:cfg.Template.MiniProgramAppId},Msg:matched?'服务号凭据及五个模板字段已验证':'服务号模板或字段与当前物联网故障配置不一致'};
  }catch(e){return {Code:0,Msg:'微信模板列表未确认，未发送消息'};}
}
// 菜单读取权来自当前有效角色；绑定微信不授予业务权限，也不改变售后责任人。
function readable(u){
  var ids=roleIds(u);
  if(!ids.length)return false;
  var q=V8.Db.FromSql("SELECT g.Permission FROM sys_role r INNER JOIN sys_rolelimit g ON g.RoleId=r.Id INNER JOIN sys_menu m ON m.Id=g.FkId WHERE IFNULL(r.IsDeleted,0)=0 AND IFNULL(g.IsDeleted,0)=0 AND IFNULL(m.IsDeleted,0)=0 AND g.Type='Menu' AND g.FkId=@menu AND m.DiyTableId=@table AND r.Id IN ("+ids.map(function(_,i){return '@r'+i;}).join(',')+")")
    .AddInParameter('@menu',FAULT_MENU_ID).AddInParameter('@table','01M6D9B88YJPX6T07JR4J29SHV');
  ids.forEach(function(id,i){q.AddInParameter('@r'+i,id);});
  return (plain(q.ToArray())||[]).some(function(g){return parse(g.Permission,[]).indexOf('Read')>=0;});
}
// 实时从正确关联的订单和客户解析专属客服，历史 SupportUserId 仅保留为审计快照。
function currentSupport(row){
  var order=V8.Db.FromSql("SELECT COALESCE(NULLIF(TRIM(orders.ZhaunshuKFID),''),NULLIF(TRIM(customer.ZhuanshuKFID),'')) AS SupportUserId FROM Diy_KehuSB device INNER JOIN Diy_Dingdan orders ON orders.Id=device.DingdanID AND orders.TenantId=device.TenantId AND orders.KehuID=device.KehuID AND IFNULL(orders.IsDeleted,0)=0 LEFT JOIN Diy_Kehu customer ON customer.Id=orders.KehuID AND customer.TenantId=orders.TenantId AND IFNULL(customer.IsDeleted,0)=0 WHERE device.Id=@device AND device.TenantId=@tenant AND IFNULL(device.IsDeleted,0)=0")
    .AddInParameter('@device',row.ParentId).AddInParameter('@tenant',row.TenantId).First();
  return order ? String(order.SupportUserId||'') : '';
}
function supervisorRoleExists(){
  return !!V8.Db.FromSql('SELECT Id FROM sys_role WHERE Id=@role AND IFNULL(IsDeleted,0)=0')
    .AddInParameter('@role',SUPERVISOR_ROLE).First();
}
function supervisors(tenant){
  if(!supervisorRoleExists())return [];
  // 仅将已经绑定的本商家主管纳入本次投递，避免未绑定主管造成全部故障持续重试。
  return plain(V8.Db.FromSql("SELECT Id FROM sys_user WHERE TenantId=@tenant AND State=1 AND IFNULL(IsDeleted,0)=0 AND WxMpId=@mp AND IFNULL(WxOpenId,'')<>'' AND (JSON_CONTAINS(IF(JSON_VALID(RoleIds),RoleIds,'[]'),JSON_OBJECT('Id',@role)) OR JSON_CONTAINS(IF(JSON_VALID(RoleIds),RoleIds,'[]'),JSON_QUOTE(@role)))")
    .AddInParameter('@tenant',tenant).AddInParameter('@mp',MP_ID).AddInParameter('@role',SUPERVISOR_ROLE).ToArray())||[];
}
// 仅新协议产生的报警有 WxNotifyState；历史记录不会因上线或人工指派而补发。
function eligible(row){return !!row&&!!row.WxNotifyState&&row.DeviceStatus==='故障中'&&row.OpenKey===row.ParentId&&!row.TaskId&&['待接单','待人工分派'].indexOf(row.Status)>=0;}
// Unicode 字符截断，完整故障留在详情；消息时间始终取首次上报时间。
function thing(value,fallback){var chars=Array.from(String(value||fallback).replace(/[\r\n\t]+/g,' ').trim());return {value:chars.slice(0,20).join('')};}
function context(lock){
  var cfg=configuration();if(!enabled(cfg.Rule.IsEnable)&&lock)throw new Error('物联网故障微信通知未启用');
  var row=plain((lock?V8.DbTrans:V8.Db).FromSql('SELECT * FROM diy_xjy_iot_fault WHERE Id=@id AND IFNULL(IsDeleted,0)=0'+(lock?' FOR UPDATE':'')).AddInParameter('@id',String(V8.Param.Id||'')).First());
  if(!row)throw new Error('故障不存在');
  var device=get('Diy_KehuSB',{Id:row.ParentId,_SelectFields:['Id','TenantId']});
  var valid=!!device&&!!row.TenantId&&String(device.TenantId)===String(row.TenantId);
  var recipients=[],seen=Object.create(null);
  var candidates=valid ? [{Id:row.ManualRecipientId||row.RecipientId,Role:'售后人员'},{Id:currentSupport(row),Role:'专属客服'}] : [];
  if(valid)supervisors(row.TenantId).forEach(function(u){candidates.push({Id:u.Id,Role:'客服主管'});});
  candidates.forEach(function(c){
    if(!c.Id||seen[String(c.Id)])return;seen[String(c.Id)]=true;
    var u=get('sys_user',{Id:c.Id,_SelectFields:['Id','Name','State','IsDeleted','TenantId','RoleIds','WxMpId','WxOpenId']});
    var available=valid&&!!u&&enabled(u.State)&&!enabled(u.IsDeleted)&&String(u.TenantId)===String(row.TenantId)&&readable(u);
    recipients.push({Id:String(c.Id),Name:u?String(u.Name||''):'',Role:c.Role,Available:available,Bound:available&&String(u.WxMpId)===MP_ID&&!!u.WxOpenId,Reason:!available?'帐号或故障查看权限不可用':String(u.WxMpId)!==MP_ID||!u.WxOpenId?'等待服务号绑定':''});
  });
  var at=String(row.FirstReportedAt||'');
  if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(at))throw new Error('故障首次发生时间无效');
  var p={FaultId:row.Id,TenantId:row.TenantId,Eligible:valid&&eligible(row),EventId:'iotfaultwx-'+row.Id,Recipients:recipients,
    PagePath:DETAIL_PAGE_PATH.replace('$FaultId$',encodeURIComponent(row.Id)),
    TemplateData:{thing8:thing(row.CustomerName,'客户未填写'),thing12:thing(row.FaultDescription,'设备故障'),thing17:thing(row.DeviceName,row.DeviceCode||'设备'),time10:{value:at},thing5:thing(row.Location,'位置未填写')},
    Writes:false,RepeatingReminder:false};
  return {Config:cfg,Preview:p,Row:row,Bound:recipients.filter(function(u){return u.Bound;})};
}
function logFor(eventId,receiver){return get('mic_msg_event_log',{_Where:[['EventId','=',eventId],['ChannelType','=',CHANNEL],['ReceiverUserId','=',receiver]],_SelectFields:['Id','EventId','MsgEventId','ReceiverUserId','ChannelType','MsgResult','MsgContent','Payload','IsSuccess']});}
function link(id){return 'https://saas.jifulii.com/#/xjy-iot-fault?FormDataId='+encodeURIComponent(id);}
function claim(c,u){
  var p=c.Preview,old=logFor(p.EventId,u.Id);if(old)return null;
  var id=String(V8.Method.NewUlid()),result=V8.FormEngine.AddFormData('mic_msg_event_log',{Id:id,MsgEventId:c.Config.Rule.Id,EventId:p.EventId,ChannelType:CHANNEL,ReceiverUserId:u.Id,Receivers:JSON.stringify([{Id:u.Id,Name:u.Name||''}]),Title:'设备故障待处理',MsgContent:JSON.stringify(p.TemplateData),LinkUrl:link(p.FaultId),Payload:JSON.stringify({FaultId:p.FaultId,TemplateData:p.TemplateData,PagePath:p.PagePath}),MsgResult:JSON.stringify({State:'Dispatching',Transport:'xjy-iot-fault-wechat'}),IsSuccess:0,IsRead:1,ReadTime:DateNow('yyyy-MM-dd HH:mm:ss')});
  if(result&&Number(result.Code)===1)return id;
  if(logFor(p.EventId,u.Id))return null;
  throw new Error('发送前持久化消息账本失败，本轮未发送');
}
function send(c,u,t){
  // 再读绑定，防止预览与发送之间账号被停用或解绑；地址、模板及数据不接受调用方覆盖。
  var receiver=get('sys_user',{Id:u.Id,_SelectFields:['Id','State','IsDeleted','TenantId','RoleIds','WxMpId','WxOpenId']});
  if(!receiver||!enabled(receiver.State)||enabled(receiver.IsDeleted)||String(receiver.WxMpId)!==MP_ID||!receiver.WxOpenId)return {State:'Failed',Stage:'Recipient',Msg:'接收账号已停用或服务号绑定已变化'};
  if(!readable(receiver)||String(receiver.TenantId)!==String(c.Preview.TenantId))return {State:'Failed',Stage:'Recipient',Msg:'接收人的故障权限或商家已变化'};
  var supervisor=roleIds(receiver).indexOf(SUPERVISOR_ROLE)>=0;
  if(u.Role!=='售后人员'&&currentSupport(c.Row)!==u.Id&&!(supervisor&&supervisorRoleExists()))return {State:'Failed',Stage:'Recipient',Msg:'接收人的专属客服归属或主管角色已变化'};
  var p=c.Preview,body={touser:String(receiver.WxOpenId),template_id:c.Config.Template.TemplateId,url:link(p.FaultId),miniprogram:{appid:c.Config.Template.MiniProgramAppId,pagepath:p.PagePath},data:p.TemplateData};
  // 稳定 client_msg_id 仅作为微信短时防重补充，永久防重仍以数据库唯一账本为准。
  body.client_msg_id=String(V8.EncryptHelper.SHA256(p.EventId+'|'+u.Id));
  try{
    var b=request('https://api.weixin.qq.com/cgi-bin/message/template/send?access_token='+encodeURIComponent(t.Value),body);
    if(b&&[40001,40014,42001].indexOf(Number(b.errcode))>=0){
      var next=token(true);if(next.Error)return next.Error;
      b=request('https://api.weixin.qq.com/cgi-bin/message/template/send?access_token='+encodeURIComponent(next.Value),body);
    }
    if(b&&Number(b.errcode)===0&&b.msgid!=null)return {State:'Succeeded',Stage:'Send',WeChatError:0,MsgId:String(b.msgid),Msg:'微信已接受模板消息'};
    if(b&&b.errcode!=null&&Number(b.errcode)!==0)return providerError(b,'Send');
    return {State:'Unknown',Stage:'Send',Msg:'微信响应不完整，不自动重发'};
  }catch(e){return {State:'Unknown',Stage:'Send',Msg:'消息请求结果未确认，不自动重发'};}
}
function finish(id,result){
  result.Transport='xjy-iot-fault-wechat';result.FinishedAt=DateNow('yyyy-MM-dd HH:mm:ss');
  var row={Id:id,IsSuccess:result.State==='Succeeded'?1:0,MsgResult:JSON.stringify(result)};
  var r=V8.FormEngine.UptFormData('mic_msg_event_log',row);
  return !!r&&Number(r.Code)===1;
}
function summary(c){
  var counts={Pending:0,Succeeded:0,Failed:0,Unknown:0,WaitingForBinding:0};
  c.Preview.Recipients.forEach(function(u){var l=logFor(c.Preview.EventId,u.Id);if(l&&enabled(l.IsSuccess))counts.Succeeded++;else if(l&&parse(l.MsgResult,{}).State==='Failed')counts.Failed++;else if(l)counts.Unknown++;else if(u.Bound)counts.Pending++;else counts.WaitingForBinding++;});
  counts.FaultId=c.Preview.FaultId;counts.EventId=c.Preview.EventId;counts.State=counts.Pending?'Pending':counts.Failed?'Failed':counts.Unknown?'Unknown':!c.Preview.Recipients.length?'NoRecipients':counts.WaitingForBinding?(counts.Succeeded?'Partial':'WaitingForBinding'):'Succeeded';
  return {Code:1,Data:counts,Msg:'物联网故障微信投递状态已核查'};
}
function dispatch(c){
  if(!c.Preview.Eligible)return {Code:1,Data:{State:'Skipped',FaultId:c.Preview.FaultId},Msg:'历史、恢复或已接单故障不再发送'};
  var pending=c.Bound.filter(function(u){return !logFor(c.Preview.EventId,u.Id);});
  if(!pending.length)return summary(c);
  // 凭据失败不领取消息账本，调度可在配置修复后继续；HTTP 发送一经领取则绝不盲目重试。
  var t=token(false);if(t.Error)return {Code:0,Data:t.Error,Msg:t.Error.Msg};
  for(var i=0;i<pending.length;i++){try{var id=claim(c,pending[i]);if(id)finish(id,send(c,pending[i],t));}catch(e){/* 单个收件人异常保留账本，继续处理另一人；未知结果不能重发。 */}}
  return summary(c);
}

// 调度检查仅补尚未首次发送的人；已领取账本的成功、失败、未知结果均不自动再次发送。
function processOne(){
  var c=context(true),result;
  if(!c.Row.WxNotifyState)return {Code:1,Data:{State:'Skipped'},Msg:'历史记录不补发'};
  if(!c.Preview.Eligible)result={Code:1,Data:{State:'Skipped'}};
  else result=dispatch(c);
  var data=result.Data||{},retry=result.Code!==1||Number(data.Pending)>0||Number(data.WaitingForBinding)>0;
  var labels={Succeeded:'已提交微信',Partial:'部分已发送，待绑定',WaitingForBinding:'等待绑定或权限',Pending:'首次投递待处理',Failed:'部分或全部发送失败',Unknown:'发送结果待核实',Skipped:'已停止通知',NoRecipients:'未配置接收人'};
  checked(V8.FormEngine.UptFormData('diy_xjy_iot_fault',{Id:c.Row.Id,WxNotifyState:labels[data.State]||'配置待检查',WxNextCheckAt:retry?DateAdd(DateNow('yyyy-MM-dd HH:mm:ss'),'m',1,'yyyy-MM-dd HH:mm:ss'):null},V8.DbTrans),'故障微信状态保存失败');
  // 调度状态必须提交；Code=0 会回滚下次检查时间，令异常记录长期占据队头。
  return {Code:1,Data:data,Msg:result.Msg,DataAppend:{DispatchCode:result.Code}};
}
function tick(){
  var cfg=configuration();if(!enabled(cfg.Rule.IsEnable))return {Code:1,Data:{Selected:0,Disabled:true}};
  var due=plain(V8.Db.FromSql('SELECT Id FROM diy_xjy_iot_fault WHERE WxNextCheckAt<=@now AND IFNULL(IsDeleted,0)=0 ORDER BY WxNextCheckAt,Id LIMIT 10').AddInParameter('@now',DateNow('yyyy-MM-dd HH:mm:ss')).ToArray())||[];
  var results=[];
  due.forEach(function(row){try{var r=V8.ApiEngine.Run('xjy-iot-fault-wechat',{Action:'Process',Id:row.Id,_InvokeType:'Server'});results.push({Id:row.Id,Code:r.Code,State:r.Data&&r.Data.State});}catch(e){results.push({Id:row.Id,Code:0});}});
  return {Code:1,Data:{Selected:due.length,Results:results,RepeatingReminder:false}};
}
try{
  if(action==='Probe')return probe();
  if(action==='Preview'){if(!admin())return {Code:0,Msg:'仅管理员可预览'};return {Code:1,Data:context(false).Preview};}
  if(action==='Dispatch')return dispatch(context(true));
  if(action==='Process')return processOne();
  if(action==='Tick')return tick();
  return {Code:0,Msg:'不支持的物联网故障服务号操作'};
}catch(e){return {Code:0,Msg:'物联网故障服务号处理未完成，请核查配置、详情权限及投递账本'};}
