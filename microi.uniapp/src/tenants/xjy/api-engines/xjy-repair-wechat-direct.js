/*
 * V8 ApiEngine
 * ApiEngineKey: xjy-repair-wechat-direct
 * Version: v1.0.6
 * Function:
 * - 仅服务端报修服务号投递：重新核验当前任务权限，以数据库唯一账本抢占发送资格，固定微信端点与加密私密配置，缓存加密令牌，保留成功、失败和未知回执。
 */

var CHANNEL='微信公众号模板消息', RULE_KEY='xjy_repair_wechat';
var MP_ID='db25b413-c13d-4cbd-85b6-6ff7c45f6a13', APP_ID='wx82a711fd5f35953d';
var SECRET_KEY='Integration.WeChat.Mp.'+APP_ID+'.AppSecret';
var CACHE_KEY='Microi:'+V8.OsClient+':RepairWechat:StableToken:'+APP_ID;
var action=String(V8.Param.Action||'');
if(V8.InvokeType==='Client')return {Code:0,Msg:'仅限服务端报修通知调用'};

function plain(v){return v==null?null:JSON.parse(JSON.stringify(v));}
function parse(v,fallback){try{return typeof v==='string'?JSON.parse(v):plain(v)||fallback;}catch(e){return fallback;}}
function checked(r,message){if(!r||Number(r.Code)!==1)throw new Error(message);return r;}
function get(table,p){var r=V8.FormEngine.GetFormData(table,p);if(r&&Number(r.Code)===2)return null;return plain(checked(r,'报修通知关联数据读取失败').Data);}
function enabled(v){return v===true||Number(v)===1;}
function admin(){
  var u=V8.CurrentUser&&V8.CurrentUser.Id?get('sys_user',{Id:V8.CurrentUser.Id,_SelectFields:['Id','State','IsDeleted','Level','RoleIds']}):null;
  if(!u||!enabled(u.State)||enabled(u.IsDeleted)||Number(u.Level)<9999)return false;
  var roleIds=parse(u.RoleIds,[]);if(!Array.isArray(roleIds)||!roleIds.length)return false;
  roleIds=roleIds.map(function(r){return String(r&&(r.Id||r.RoleId)||r||'');}).filter(Boolean);
  if(!roleIds.length)return false;
  var r=V8.FormEngine.GetTableData('sys_role',{_Where:[['Id','In',roleIds],['Level','>=',9999]],_SelectFields:['Id','Level','IsDeleted'],_PageSize:50});
  return r&&Number(r.Code)===1&&(plain(r.Data)||[]).some(function(role){return !enabled(role.IsDeleted)&&Number(role.Level)>=9999;});
}
function configuration(){
  var rule=get('mic_msgset',{_Where:[['Key','=',RULE_KEY]]});
  if(!rule||JSON.stringify(parse(rule.Type,[]))!==JSON.stringify([CHANNEL])||parse(rule.Receivers,[]).length||parse(rule.ReceiversRoles,[]).length)throw new Error('报修微信规则不完整或接收范围配置异常');
  var tpl=get('wx_tpl_msg',{Id:rule.WxTplMsgId});
  if(!tpl||String(tpl.WxMpId)!==MP_ID||!tpl.TemplateId||!tpl.MiniProgramAppId||tpl.MiniProgramPagePath!=='pages/task/detail?id=$TaskId$')throw new Error('报修模板或跳转配置不完整');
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
    return {Code:matched?1:0,Data:{TokenReady:true,TemplateFound:!!found,TemplateTitle:found?String(found.title||''):'',TemplateContent:found?String(found.content||'').slice(0,2000):'',FieldsMatch:matched,RuleEnabled:enabled(cfg.Rule.IsEnable),MiniProgramAppId:cfg.Template.MiniProgramAppId},Msg:matched?'服务号凭据及五个模板字段已验证':'服务号模板或字段与当前报修配置不一致'};
  }catch(e){return {Code:0,Msg:'微信模板列表未确认，未发送消息'};}
}
function context(){
  var cfg=configuration();if(!enabled(cfg.Rule.IsEnable))throw new Error('客户报修微信通知未启用');
  var result=V8.ApiEngine.Run('xjy-repair-notify-runtime',{Action:'WechatPreview',Id:String(V8.Param.Id||''),ReceiverUserId:String(V8.Param.ReceiverUserId||'')});
  var p=plain(checked(result,'报修不在当前可通知范围或接收人无权限').Data);
  if(!p||!p.EventId||!p.TaskId||!Array.isArray(p.Recipients))throw new Error('报修通知预览不完整');
  return {Config:cfg,Preview:p,Bound:p.Recipients.filter(function(u){return u.Bound===true;})};
}
function logFor(eventId,receiver){return get('mic_msg_event_log',{_Where:[['EventId','=',eventId],['ChannelType','=',CHANNEL],['ReceiverUserId','=',receiver]],_SelectFields:['Id','EventId','MsgEventId','ReceiverUserId','ChannelType','MsgResult','MsgContent','Payload','IsSuccess']});}
function link(id){return 'https://saas.jifulii.com/#/shouhoudingdan?FormDataId='+encodeURIComponent(id);}
function claim(c,u){
  var p=c.Preview,old=logFor(p.EventId,u.Id);if(old)return null;
  var id=String(V8.Method.NewUlid()),result=V8.FormEngine.AddFormData('mic_msg_event_log',{Id:id,MsgEventId:c.Config.Rule.Id,EventId:p.EventId,ChannelType:CHANNEL,ReceiverUserId:u.Id,Receivers:JSON.stringify([{Id:u.Id,Name:u.Name||''}]),Title:'客户报修待处理',MsgContent:JSON.stringify(p.TemplateData),LinkUrl:link(p.TaskId),Payload:JSON.stringify({TaskId:p.TaskId,TemplateData:p.TemplateData,PagePath:p.PagePath}),MsgResult:JSON.stringify({State:'Dispatching',Transport:'xjy-repair-wechat-direct'}),IsSuccess:0,IsRead:1,ReadTime:DateNow('yyyy-MM-dd HH:mm:ss')});
  if(result&&Number(result.Code)===1)return id;
  if(logFor(p.EventId,u.Id))return null;
  throw new Error('发送前持久化消息账本失败，本轮未发送');
}
function send(c,u,t){
  // 再读绑定，防止预览与发送之间账号被停用或解绑；地址、模板及数据不接受调用方覆盖。
  var receiver=get('sys_user',{Id:u.Id,_SelectFields:['Id','State','IsDeleted','WxMpId','WxOpenId']});
  if(!receiver||!enabled(receiver.State)||enabled(receiver.IsDeleted)||String(receiver.WxMpId)!==MP_ID||!receiver.WxOpenId)return {State:'Failed',Stage:'Recipient',Msg:'接收账号已停用或服务号绑定已变化'};
  var p=c.Preview,body={touser:String(receiver.WxOpenId),template_id:c.Config.Template.TemplateId,url:link(p.TaskId),miniprogram:{appid:c.Config.Template.MiniProgramAppId,pagepath:p.PagePath},data:p.TemplateData};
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
function finish(id,result,recovery,context){
  result.Transport='xjy-repair-wechat-direct';result.FinishedAt=DateNow('yyyy-MM-dd HH:mm:ss');if(recovery)result.Recovery=recovery;
  var row={Id:id,IsSuccess:result.State==='Succeeded'?1:0,MsgResult:JSON.stringify(result)};
  if(context){var p=context.Preview;row.MsgContent=JSON.stringify(p.TemplateData);row.Payload=JSON.stringify({TaskId:p.TaskId,TemplateData:p.TemplateData,PagePath:p.PagePath});row.LinkUrl=link(p.TaskId);}
  var r=V8.FormEngine.UptFormData('mic_msg_event_log',row);
  return !!r&&Number(r.Code)===1;
}
function summary(c){
  var counts={Succeeded:0,Failed:0,Unknown:0,WaitingForBinding:c.Preview.Recipients.length-c.Bound.length};
  c.Bound.forEach(function(u){var l=logFor(c.Preview.EventId,u.Id);if(l&&enabled(l.IsSuccess))counts.Succeeded++;else if(l&&parse(l.MsgResult,{}).State==='Failed')counts.Failed++;else counts.Unknown++;});
  counts.TaskId=c.Preview.TaskId;counts.EventId=c.Preview.EventId;counts.State=counts.Failed?'Failed':counts.Unknown?'Unknown':!c.Bound.length?'WaitingForBinding':counts.WaitingForBinding?'Partial':'Succeeded';
  return {Code:1,Data:counts,Msg:'报修微信投递状态已核查'};
}
function dispatch(){
  var c=context(),pending=c.Bound.filter(function(u){return !logFor(c.Preview.EventId,u.Id);});
  if(!pending.length)return summary(c);
  // 凭据失败不领取消息账本，调度可在配置修复后继续；HTTP 发送一经领取则绝不盲目重试。
  var t=token(false);if(t.Error)return {Code:0,Data:t.Error,Msg:t.Error.Msg};
  for(var i=0;i<pending.length;i++){var id=claim(c,pending[i]);if(id&&!finish(id,send(c,pending[i],t)))return {Code:1,Data:{State:'Unknown',Unknown:1,TaskId:c.Preview.TaskId,EventId:c.Preview.EventId},Msg:'微信发送后账本更新未确认，请核查原记录'};}
  return summary(c);
}
// 仅恢复已人工核实的历史内核异常：该异常在请求微信之前发生。不是通用失败重发入口。
function recoverKnownIncident(){
  if(!admin())return {Code:0,Msg:'仅管理员可恢复已核实的历史故障'};
  var c=context(),incident={LogId:'01M74VS4YB2BQJ3S8GGN7VRZQH',TaskId:'76477b65-6335-4a69-a5e6-c0af54941da1',EventId:'repairwx-76477b65-6335-4a69-a5e6-c0af54941da1-a1',ReceiverUserId:'01KYKCYZ80AY8WNK9TZFFJ1A83',EvidenceLogId:'01M74VS4ZDZQJB0NYWCW5ZXCA4',TraceId:'4f5961de1cd49f47407086224acb20c7'};
  if(c.Preview.TaskId!==incident.TaskId||c.Preview.EventId!==incident.EventId||c.Bound.length!==1||c.Bound[0].Id!==incident.ReceiverUserId)return {Code:0,Msg:'恢复对象必须与已核实故障及当前责任轮次完全一致'};
  var old=logFor(incident.EventId,incident.ReceiverUserId),previous=old&&parse(old.MsgResult,{});
  if(!old||old.Id!==incident.LogId||enabled(old.IsSuccess)||previous.State!=='Failed'||previous.Code!==0||previous.Msg!=='微信模板消息发送失败，请查看服务端系统日志。'||previous.Transport||previous.Recovery)return summary(c);
  var t=token(false);if(t.Error)return {Code:0,Data:t.Error,Msg:t.Error.Msg};
  var recovery={PreviousResult:previous,PreviousContent:parse(old.MsgContent,{}),PreviousPayload:parse(old.Payload,{}),EvidenceLogId:incident.EvidenceLogId,TraceId:incident.TraceId,Reason:'已确认旧内核 DosIsNullOrWhiteSpace 异常发生在微信请求前',OperatorId:String(V8.CurrentUser.Id),StartedAt:DateNow('yyyy-MM-dd HH:mm:ss')};
  // 独立 Db 会话原子 CAS 先提交领取，不能依赖外层事务提交后才防重。
  var claimed=V8.Db.FromSql('UPDATE mic_msg_event_log SET MsgResult=@next,UpdateTime=@now WHERE Id=@id AND EventId=@event AND ChannelType=@channel AND ReceiverUserId=@receiver AND IsSuccess=0 AND MsgResult=@previous AND IFNULL(IsDeleted,0)=0')
    .AddInParameter('@next',JSON.stringify({State:'Dispatching',Transport:'xjy-repair-wechat-direct',Recovery:recovery})).AddInParameter('@now',DateNow('yyyy-MM-dd HH:mm:ss')).AddInParameter('@id',old.Id).AddInParameter('@event',incident.EventId).AddInParameter('@channel',CHANNEL).AddInParameter('@receiver',incident.ReceiverUserId).AddInParameter('@previous',String(old.MsgResult)).ExecuteNonQuery();
  if(Number(claimed)!==1)return summary(c);
  if(!finish(old.Id,send(c,c.Bound[0],t),recovery,c))return {Code:1,Data:{State:'Unknown',Unknown:1},Msg:'恢复发送后账本未确认，请核查原记录'};
  return summary(c);
}
try{
  if(action==='Probe')return probe();
  if(action==='Dispatch')return dispatch();
  if(action==='RecoverKnownIncident')return recoverKnownIncident();
  return {Code:0,Msg:'不支持的报修服务号操作'};
}catch(e){return {Code:0,Msg:'报修服务号处理未完成，请核查配置、任务权限及投递账本'};}
