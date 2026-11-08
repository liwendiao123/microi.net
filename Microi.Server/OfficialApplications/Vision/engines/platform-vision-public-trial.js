/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 所属官方应用：microi-vision（视觉引擎）。可信官方安装、更新或重装会恢复此Managed官方核心。
 * 个性化扩展使用platform-vision-custom-hook；本匿名敏感通道不调用Hook，不传票据、密钥或原图。
 * 公开试用默认关闭；短作业能力不建立用户、角色或DiyToken身份。
 * 单画面跟随投影与有界关闭排空；版本以以下V8 ApiEngine头为准，参数/结果日志必须关闭。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-vision-public-trial
 * Version: v1.2.2
 * Function:
 * - 公开视觉体验：匿名会话、固定示例视频、受限实时识别与节点能力协商；短签名授权直接送检，禁止访问租户私有图库及人员模板。
 */

var p=JSON.parse(JSON.stringify(V8.Param||{})),tenant=String(V8.OsClient||'').toLowerCase();
var action=String(p.Action||'Bootstrap'),secret=String((V8.SysConfig.ServerPrivateSettings||{})['Vision.Edge.SigningKey']||'');
var PREFIX='VisionPublicTrialV1:',MAX_IMAGE=699052;
function need(value,code){if(!value)throw Error(code);}
function hash(value){return String(V8.EncryptHelper.Sha256Hex(String(value))).toLowerCase();}
function sign(value){need(secret.length>=32,'TrialSigningUnavailable');return String(V8.Method.HmacSha256Sign(value,secret));}
function id(){return String(V8.Method.NewGuid()).replace(/-/g,'').toLowerCase();}
function json(value){try{return JSON.parse(String(value||''));}catch{return null;}}
function keys(value,expected){return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>expected.includes(k));}
function businessParam(value){
 // ApiEngineController.DefaultParam overwrites HTTP metadata; Core adds routing
 // before ApiEngineScriptParameters.Copy. Strip only these exact host fields.
 // Unknown names (including unknown _prefix keys) still reach strict action keys.
 need(value&&typeof value==='object'&&!Array.isArray(value),'TrialPayloadInvalid');
 var engine='platform-vision-public-trial';
 for(var key of ['ApiEngineKey','ApiKey','_RequestApiEngineKey'])if(Object.hasOwn(value,key)){
  need(value[key]===null||value[key]===''||value[key]===engine,'TrialPayloadInvalid');delete value[key];
 }
 if(Object.hasOwn(value,'OsClient')){need(typeof value.OsClient==='string'&&value.OsClient.toLowerCase()===tenant,'TrialPayloadInvalid');delete value.OsClient;}
 if(Object.hasOwn(value,'ApiAddress')){need(value.ApiAddress===null||value.ApiAddress===''||value.ApiAddress==='/apiengine/'+engine,'TrialPayloadInvalid');delete value.ApiAddress;}
 if(Object.hasOwn(value,'_InvokeType')){need(['Client','Server'].includes(value._InvokeType),'TrialPayloadInvalid');delete value._InvokeType;}
 // JObject.FromObject(ApiEngineParam) can contribute these empty defaults on
 // the form-bound route. They cannot carry alternate ids, locks or routes.
 for(var key of ['Id','LockKey','ApiRoutes'])if(Object.hasOwn(value,key)){need(value[key]===null||value[key]==='','TrialPayloadInvalid');delete value[key];}
 for(var key of ['_HttpMethod','_RequestPath','_RequestScheme','_RequestHost','_RequestPathBase','_ContentType','_RawBody','_DeviceId','_Lang'])if(Object.hasOwn(value,key)){
  var limit=key==='_RawBody'?MAX_IMAGE+4096:key==='_DeviceId'?256:2048;
  need(typeof value[key]==='string'&&value[key].length<=limit,'TrialPayloadInvalid');delete value[key];
 }
 for(var key of ['_FilesByteBase64','_RouteValues'])if(Object.hasOwn(value,key)){
  var empty=value[key];if(key==='_FilesByteBase64'&&typeof empty==='string'){empty=json(empty);need(empty!==null,'TrialPayloadInvalid');}
  need(empty===null||(typeof empty==='object'&&!Array.isArray(empty)&&Object.keys(empty).length===0),'TrialPayloadInvalid');delete value[key];
 }
 // Observed legacy debugger field; v8-crud-api permits only <=200-char scalar.
 // Discard immediately: never parse it or use it to select action/ticket/grant.
 if(Object.hasOwn(value,'TestParam1')){
  var debug=value.TestParam1,type=typeof debug;
  need(debug===null||type==='undefined'||type==='boolean'||(type==='number'&&Number.isFinite(debug))||(type==='string'&&debug.length<=200),'TrialPayloadInvalid');delete value.TestParam1;
 }
 return value;
}
function number(value,min,max){return typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;}
function get(key){var value=V8.Cache.Get(PREFIX+key);return value?json(V8.Method.UnprotectApiEngineSecret(String(value))):null;}
function put(key,value,ttl){need(V8.Cache.Set(PREFIX+key,V8.Method.ProtectApiEngineSecret(JSON.stringify(value)),ttl),'TrialSharedStateUnavailable');}
function count(key,field,limit,ttl){
 var key=PREFIX+key,value=Number(V8.Cache.HashIncrement(key,field,1));
 need(Number.isSafeInteger(value)&&value>0,'TrialSharedStateUnavailable');
 if(value===1)need(V8.Cache.Expire(key,ttl),'TrialSharedStateUnavailable');
 need(value<=limit,'TrialRateLimited');return value;
}
function profiles(){
 var result=V8.FormEngine.GetTableData('mci_vision_profile',{_Where:[['Enabled','=',1],['IsDefault','=',1]],_SelectFields:['Id','Enabled','IsDefault','IsDeleted','EnablePublicTrial','ExampleVideosJson'],_PageIndex:1,_PageSize:2,_Cache:0},V8.DbTrans);
 need(result&&Number(result.Code)===1,'TrialPolicyUnavailable');
 var rows=JSON.parse(JSON.stringify(result.Data||[]));
 need(rows.length===1&&Number(result.DataCount||rows.length)===1&&Number(rows[0].IsDeleted||0)!==1&&Number(rows[0].EnablePublicTrial)===1,'TrialNotEnabled');return rows[0];
}
function registrySeal(row){return sign('VisionMediaRegistry/1\n'+JSON.stringify([tenant,String(row.UserId),String(row.AssetId),String(row.ObjectId),String(row.StorageBindingHash),String(row.PublicUrl),Number(row.Bytes),String(row.Sha256),Number(row.BlockBytes),String(row.BlockHashesJson),Number(row.Duration),Number(row.TimelineStartSeconds),String(row.Status),Number(row.IsExample)]));}
function publicExamples(profile){
 var list=json(profile.ExampleVideosJson)||[];
 need(Array.isArray(list)&&list.length<=20,'TrialExamplesUnavailable');
 var ids=list.map(row=>String(row&&row.id||''));need(ids.every(x=>/^[a-f0-9]{32}$/.test(x))&&new Set(ids).size===ids.length,'TrialExamplesUnavailable');
 if(!ids.length)return [];
 var result=V8.FormEngine.GetTableData('mci_vision_media_object',{_Where:[['AssetId','In',ids],['Status','=','Ready'],['IsExample','=',1]],_SelectFields:['AssetId','ObjectId','StorageBindingHash','PublicUrl','Bytes','Sha256','BlockBytes','BlockHashesJson','Duration','TimelineStartSeconds','Status','IsExample','RegistrySeal','UserId','IsDeleted'],_PageIndex:1,_PageSize:20,_Cache:0},V8.DbTrans);
 need(result&&Number(result.Code)===1,'TrialExamplesUnavailable');
 var objectRows=JSON.parse(JSON.stringify(result.Data||[]));need(Array.isArray(objectRows)&&objectRows.length<=20,'TrialExamplesUnavailable');
 // BackupPublic公开地址是部署配置；不把任何客户URL写入可分发应用源码。
 var backup=String(V8.SysConfig.FileServerBak||'').replace(/\/+$/,'');
 need(/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?(?:\/[A-Za-z0-9_.-]+)*$/i.test(backup),'TrialBackupPublicUnavailable');
 return list.map(example=>{
  var matches=objectRows.filter(row=>String(row.AssetId)===example.id),row=matches.length===1?matches[0]:null;
  if(!row||Number(row.IsDeleted||0)===1||row.Status!=='Ready'||Number(row.IsExample)!==1||row.RegistrySeal!==registrySeal(row))return null;
  var url=String(row.PublicUrl||''),relative=url.slice(backup.length);
  if(!url.startsWith(backup+'/')||!/^\/[A-Za-z0-9_./-]+$/.test(relative)||relative.slice(1).split('/').some(x=>!x||x==='.'||x==='..')||!/^[a-f0-9]{64}$/.test(String(row.Sha256)))return null;
  return {id:String(row.AssetId),name:String(example.name||'公开示例').slice(0,180),url,sourceSha256:String(row.Sha256),duration:Number(row.Duration)};
 }).filter(Boolean);
}
async function node(action,payload,session,nodeRequestId){
 var base=V8.SysConfig.VisionEdgePublicBase;if(base===null||typeof base==='undefined')base=(V8.SysConfig.ServerPrivateSettings||{})['Vision.Edge.PublicBase'];
 base=String(base||'').trim().replace(/\/+$/,'');
 need(/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?(?:\/[A-Za-z0-9_.-]+)*$/i.test(base),'TrialNodeUnavailable');
 var requestId=nodeRequestId||id(),now=Date.now(),raw=JSON.stringify({protocol:'VisionPublicTrialRequest/1',action,tenant,session,requestId,issuedAtMs:now,expiresAtMs:now+30000,payload});
 var response=await V8.Http.PostResponseAsync({Url:base+'/public-trial',PostParam:{request:raw,signature:sign('VisionPublicTrialRequest/1\n'+raw)},ParamType:'json',Timeout:12});
 need(response&&Number(response.StatusCode)!==429,'TrialRateLimited');
 need(response&&Number(response.StatusCode)===200,'TrialNodeUnavailable');
 var envelope=json(response.Content);need(envelope&&typeof envelope.response==='string'&&envelope.response.length<=150000&&envelope.signature===sign('VisionPublicTrialResult/1\n'+envelope.response),'TrialNodeProofRejected');
 var value=json(envelope.response);need(value&&value.protocol==='VisionPublicTrialResult/1'&&value.tenant===tenant&&value.session===session&&value.requestId===requestId&&Math.abs(Date.now()-Number(value.wallTimeMs))<=30000,'TrialNodeScopeRejected');
 return value.result;
}
function publicResult(value){
 // 节点结果仍逐字段投影；异常扩展字段不能把原图、姓名或内部地址传给匿名浏览器。
 var allowed=['id','status','session','sequence','source','generation','sourceTime','imageSha256','assurance','accuracyValidated','formalBehaviorCount','nativeDrained','errorCode','closed'];
 var out={};for(var key of allowed)if(Object.hasOwn(value,key))out[key]=value[key];
 if(value.result){
  var r=value.result;out.result={width:r.width,height:r.height,valid:r.valid,personModel:r.personModel,personModelSha256:r.personModelSha256,helmetStatus:r.helmetStatus,phoneStatus:r.phoneStatus,phoneReason:r.phoneReason,people:[]};
  // 跟随证据仍只是显示位置；逐项白名单不泄漏节点owner、私有签名或原生诊断正文。
  if(r.tracking){
   var t=r.tracking;need(typeof t.algorithm==='string'&&t.algorithm.length<=180&&['personCountKnown','faceCountKnown'].every(k=>typeof t[k]==='boolean'),'TrialResultInvalid');
   out.result.tracking={algorithm:t.algorithm,personCountKnown:t.personCountKnown,faceCountKnown:t.faceCountKnown};
   for(var k of ['personReason','faceReason','continuity','labelScope']){need(typeof t[k]==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(t[k]),'TrialResultInvalid');out.result.tracking[k]=t[k];}
  }
  need(Array.isArray(r.people)&&r.people.length<=6,'TrialResultInvalid');
  out.result.people=r.people.map(row=>{
   need(row.box&&['x','y','w','h'].every(k=>number(row.box[k],0,1)),'TrialResultInvalid');
   var person={id:String(row.id),box:{x:row.box.x,y:row.box.y,w:row.box.w,h:row.box.h},score:row.score,helmet:null,phoneUse:typeof row.phoneUse==='boolean'?row.phoneUse:null,photographing:typeof row.photographing==='boolean'?row.photographing:null};
   if(row.trackId!==undefined){need(typeof row.trackId==='string'&&/^[a-f0-9]{20}$/.test(row.trackId)&&row.trackId===person.id,'TrialResultInvalid');person.trackId=row.trackId;}
   if(row.faceBox){need(['x','y','w','h'].every(k=>number(row.faceBox[k],0,1)),'TrialResultInvalid');person.faceBox={x:row.faceBox.x,y:row.faceBox.y,w:row.faceBox.w,h:row.faceBox.h};}
   if(row.helmetCandidate)person.helmetCandidate={state:row.helmetCandidate.state,reason:row.helmetCandidate.reason,score:row.helmetCandidate.score,headBox:row.helmetCandidate.headBox};
   return person;
  });
  if(r.faces){
   need(Array.isArray(r.faces)&&r.faces.length<=6,'TrialResultInvalid');
   out.result.faces=r.faces.map(row=>{
    need(typeof row.trackId==='string'&&/^[a-f0-9]{20}$/.test(row.trackId)&&row.box&&['x','y','w','h'].every(k=>number(row.box[k],0,1))&&number(row.score,0,1)&&['Detection','Tracking'].includes(row.evidenceKind),'TrialResultInvalid');
    return {trackId:row.trackId,box:{x:row.box.x,y:row.box.y,w:row.box.w,h:row.box.h},score:row.score,evidenceKind:row.evidenceKind};
   });
  }
 }
 return out;
}
try{
 p=businessParam(p);
 need(tenant&&['Bootstrap','Open','Frame','Read','Cancel','Close','GrantRealtime'].includes(action),'TrialActionRejected');
 var ipResult=V8.Method.GetClientIP(),ip=String(ipResult&&ipResult.Data||'');need(ip,'TrialClientUnavailable');
 var actor=hash(ip),minute=Math.floor(Date.now()/60000),windowNo=Math.floor(Date.now()/600000);
 // 在读取目录/访问节点之前先限额，匿名Bootstrap不能绕过Open/Frame成本门。
 count('Requests:'+minute+':'+actor,'count',180,90);
 if(action==='Bootstrap'){count('Bootstrap:'+minute+':'+actor,'count',6,90);count('BootstrapGlobal:'+minute,'count',60,90);}
 // 撤销试用或目录故障时仍允许清理本人的原票据，不继续读取候选或申请推理。
 // 只有Close/Cancel跳过目录；受保护票据仍绑定本租户/本接口及客户端IP。
 var cleanupOnly=['Close','Cancel'].includes(action),profile=cleanupOnly?null:profiles(),examples=cleanupOnly?[]:publicExamples(profile),policyId=profile?String(profile.Id):null;
 if(action==='Bootstrap'){
  need(keys(p,['Action']),'TrialPayloadInvalid');var caps=await node('Capabilities',{},id());
  return {Code:1,Data:{enabled:true,examples,capabilities:caps,limits:{ttlSeconds:300,frames:30,minIntervalMs:2000,maxImageBytes:524288,maxLongEdge:640,phoneReviews:1},candidateOnly:true,requiresLoginFor:['upload','privateMedia','personManagement','identity','gallery']}};
 }
 if(action==='Open'){
  need(keys(p,['Action','SourceKind','ExampleId'])&&['Example','Camera'].includes(p.SourceKind),'TrialSourceInvalid');
  var example=p.SourceKind==='Example'?examples.find(row=>row.id===p.ExampleId):null;need(p.SourceKind==='Camera'||example,'TrialExampleRejected');
  // 切换几个已授权示例不能共用6次额度；按可信源分别计6次，并保留总量上限。
  // 相机仍是单独6次；来源必须先经过上面的固定目录校验，不能自造Key绕过额度。
  count('OpenTotal:'+windowNo+':'+actor,'count',60,660);
  count('Open:'+windowNo+':'+actor+':'+(example?example.id:'camera'),'count',6,660);
  var ticket=id()+id(),ticketHash=hash(ticket),session=id(),state={session,actor,policyId,kind:p.SourceKind,source:example?example.id:'camera',created:Date.now(),expires:Date.now()+300000,closed:false};
  // 识别期限仍为5分钟；额外120秒只允许原票据清理，不延长Frame成本或授权。
  put('Ticket:'+ticketHash,state,420);return {Code:1,Data:{ticket,session,source:state.source,expiresAtMs:state.expires,candidateOnly:true}};
 }
 need(typeof p.Ticket==='string'&&/^[a-f0-9]{64}$/.test(p.Ticket),'TrialTicketInvalid');
 var ticketHash=hash(p.Ticket),state=get('Ticket:'+ticketHash),cleanup=['Close','Read','Cancel'].includes(action);
 need(state&&state.actor===actor&&(cleanupOnly||state.policyId===policyId)&&(cleanup?state.expires+120000>Date.now():state.expires>Date.now()&&!state.closed),'TrialTicketExpired');
 // 运行时撤销目录/策略后即时拒绝，已有短票据不延长授权。
 need(cleanupOnly||state.kind==='Camera'||examples.some(row=>row.id===state.source),'TrialExampleRevoked');
 if(action==='GrantRealtime'){
  need(keys(p,['Action','Ticket','MaxLongEdge']),'TrialPayloadInvalid');
  // 老客户端缺省1280；1920仅明确协商的桌面范围，仍不扩大总帧/字节/身份权限。
  var maxEdge=p.MaxLongEdge===null||typeof p.MaxLongEdge==='undefined'?1280:p.MaxLongEdge;
  need(maxEdge===1280||maxEdge===1920,'TrialPayloadInvalid');
  // 与旧的 30 帧逐帧检查协议分离。短租约每次重新检查启用/目录，节点独立限制总帧和零排队。
  count('RealtimeLease:'+ticketHash+':'+Math.floor(Date.now()/10000),'count',2,15);
  var base=V8.SysConfig.VisionEdgePublicBase;if(base===null||typeof base==='undefined')base=(V8.SysConfig.ServerPrivateSettings||{})['Vision.Edge.PublicBase'];
  base=String(base||'').trim().replace(/\/+$/,'');
  need(/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?(?:\/[A-Za-z0-9_.-]+)*$/i.test(base),'TrialNodeUnavailable');
  var now=Date.now(),grant=JSON.stringify({protocol:'VisionRealtimeGrant/1',tenant,session:state.session,source:state.source,actor:state.actor,issuedAtMs:now,expiresAtMs:Math.min(now+30000,state.expires),sessionExpiresAtMs:state.expires,maxFrames:1200,minIntervalMs:200,maxLongEdge:maxEdge,nonce:id()});
  return {Code:1,Data:{endpoint:base,grant,signature:sign('VisionRealtimeGrant/1\n'+grant),session:state.session,source:state.source,maxLongEdge:maxEdge,expiresAtMs:Math.min(now+30000,state.expires),sessionExpiresAtMs:state.expires,candidateOnly:true}};
 }
 if(action==='Frame'){
  need(keys(p,['Action','Ticket','Image','Time','Sequence','RequestId'])&&typeof p.Image==='string'&&p.Image.length>0&&p.Image.length<=MAX_IMAGE&&number(p.Time,0,1e9)&&Number.isSafeInteger(p.Sequence)&&p.Sequence>=1&&p.Sequence<=1000&&typeof p.RequestId==='string'&&/^[a-f0-9]{32}$/.test(p.RequestId),'TrialFrameInvalid');
  var fingerprint=hash(JSON.stringify([p.Image,p.Time,p.Sequence])),requestKey='Request:'+ticketHash+':'+p.RequestId,previous=get(requestKey);
  if(previous){need(previous.fingerprint===fingerprint,'TrialRequestChanged');return {Code:1,Data:previous.value};}
  var elapsed=Date.now()-Number(V8.Cache.HashGet(PREFIX+'TicketBudget:'+ticketHash,'last')||0);need(elapsed>=2000,'TrialRateLimited');
  count('TicketBudget:'+ticketHash,'frames',30,330);count('Global:'+windowNo,'frames',120,660);
  var last=Date.now();V8.Cache.HashSet(PREFIX+'TicketBudget:'+ticketHash,'last',last);
  need(Number(V8.Cache.HashGet(PREFIX+'TicketBudget:'+ticketHash,'last'))===last,'TrialSharedStateUnavailable');
  var value=publicResult(await node('Frame',{sequence:p.Sequence,time:p.Time,source:state.source,generation:1,image:p.Image},state.session,p.RequestId));
  put(requestKey,{fingerprint,value},120);return {Code:1,Data:value};
 }
 if(action==='Close'){
  // Close可重复读取真实排空；第一次撤销发布后仍不得提前新开原生工作。
  need(keys(p,['Action','Ticket']),'TrialPayloadInvalid');var value=publicResult(await node('Close',{},state.session));state.closed=true;put('Ticket:'+ticketHash,state,Math.max(1,Math.ceil((state.expires+120000-Date.now())/1000)));return {Code:1,Data:value};
 }
 need(keys(p,['Action','Ticket','JobId'])&&typeof p.JobId==='string'&&/^[a-f0-9]{32}$/.test(p.JobId),'TrialJobInvalid');
 count('Poll:'+ticketHash+':'+Math.floor(Date.now()/1000),'count',2,3);
 var value=await node(action,{id:p.JobId},state.session);
 if(cleanupOnly)delete value.result;
 return {Code:1,Data:publicResult(value)};
}catch(error){
 var code=String(error&&error.message||'TrialUnavailable');if(!/^Trial[A-Za-z]+$/.test(code))code='TrialUnavailable';
 var limited=code==='TrialRateLimited';return {Code:limited?429:0,Msg:limited?'试用请求较多，请稍后再试。':code==='TrialNotEnabled'?'当前租户尚未开启公开试用。':'公开试用暂不可用，请稍后重试。',DataAppend:{TrialError:code,RetryAfterSeconds:limited?60:0}};
}
