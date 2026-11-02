/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 所属官方应用：视觉引擎。官方安装、更新、重装会恢复本Managed核心。
 * 个性化业务应通过platform-vision-custom-hook扩展，不在本接口保存租户定制代码。
 */

/*
 * V8 ApiEngine
 * ApiEngineKey: platform-vision-monitor
 * Version: v1.1.5
 * EnableLog: 0
 * Function:
 * - 默认全画面视频巡检、工位时序统计与授权人员核验；公开视觉地址从普通系统设置读取，签名密钥独立保密。
 */

var p=JSON.parse(JSON.stringify(V8.Param||{})), user=V8.CurrentUser||{};
if(!user.Id)return {Code:1001,Msg:'请先登录。'};
var owner=String(user.Id),action=String(p.Action||'Bootstrap');
var table='mci_vision_monitor_session';
var selected=['Id','SessionNo','Title','SourceKind','AssetId','RulesJson','StateJson','ResultJson','Revision','Status','CreateTime','UpdateTime','UserId'];
function plain(value,fallback){try{return JSON.parse(String(value||''))}catch{return fallback}}
function readSession(){
 if(!/^[A-Za-z0-9_-]{1,80}$/.test(String(p.SessionNo||'')))return null;
 var r=V8.FormEngine.GetFormData(table,{_Where:[['SessionNo','=',p.SessionNo],['UserId','=',owner]],_SelectFields:selected},V8.DbTrans);
 if(Number(r.Code)===2)return null;if(Number(r.Code)!==1)throw new Error(r.Msg||'读取会话失败');return r.Data;
}
function publicSession(row){return {Id:String(row.Id),SessionNo:String(row.SessionNo),Title:String(row.Title||''),SourceKind:String(row.SourceKind||''),AssetId:String(row.AssetId||''),Rules:plain(row.RulesJson,{}),Result:plain(row.ResultJson,null),Revision:Number(row.Revision||0),Status:String(row.Status||'Active')};}
function administrator(){return Number(user.Level)>=9999;}
function signedPacket(){
 if(typeof p.Observation!=='string'||p.Observation.length>100000)throw new Error('检测帧长度无效。');
 var key=String((V8.SysConfig.ServerPrivateSettings||{})['Vision.Edge.SigningKey']||'');
 if(key.length<32)throw new Error('尚未配置视觉边缘节点签名密钥。');
 var signature=String(V8.Method.HmacSha256Sign(p.Observation,key));
 if(!/^[A-Za-z0-9+/]{43}=$/.test(String(p.Signature||''))||signature!==p.Signature)throw new Error('检测帧签名无效。');
 var packet=JSON.parse(p.Observation);
 if(String(packet.owner)!==owner||String(packet.tenant).toLowerCase()!==String(V8.OsClient).toLowerCase())throw new Error('检测帧用户或租户不匹配。');
 if(Math.abs(new Date().getTime()-Number(packet.wallTimeMs))>120000)throw new Error('检测帧已过期。');
 return packet;
}
function peopleRows(includeCipher){
 var fields=['Id','PersonNo','Name','Kind','ValidFrom','ValidUntil','ZoneIds','Enabled','FaceModel','ConsentAt'];if(includeCipher)fields.push('FaceCipher');
 var r=V8.FormEngine.GetTableData('mci_vision_person',{_SelectFields:fields,_PageSize:2000},V8.DbTrans);
 if(Number(r.Code)!==1)throw new Error(r.Msg||'读取人员失败');if(Number(r.DataCount)>2000)throw new Error('人员超过当前节点匹配上限');return JSON.parse(JSON.stringify(r.Data||[]));
}
function validVector(v){return Array.isArray(v)&&v.length===128&&v.every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1.001);}
function cosine(a,b){var sum=0,aa=0,bb=0;for(var i=0;i<128;i++){sum+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];}return aa>0&&bb>0?sum/Math.sqrt(aa*bb):0;}
try {
 if(['People','SavePerson','ClearFace'].includes(action)){
  if(!administrator())return {Code:0,Msg:'只有当前租户管理员可以维护人员与邀请。'};
  if(action==='People')return {Code:1,Data:{People:peopleRows(false)}};
  if(action==='ClearFace'){
   var removed=V8.FormEngine.UptFormData('mci_vision_person',{Id:String(p.Id||''),FaceCipher:null,FaceModel:null,ConsentAt:null},V8.DbTrans);if(Number(removed.Code)!==1)return removed;return {Code:1,Data:{Cleared:true}};
  }
  var person=p.Person||{};
  if(!String(person.Name||'').trim()||!String(person.PersonNo||'').trim()||!['Employee','Invitation'].includes(person.Kind))return {Code:0,Msg:'请填写人员编号、姓名和准入类型。'};
  var from=String(person.ValidFrom||''),until=String(person.ValidUntil||'');
  if(!Number.isFinite(Date.parse(from))||!Number.isFinite(Date.parse(until))||Date.parse(until)<=Date.parse(from))return {Code:0,Msg:'准入开始与结束时间无效。'};
  var zones=person.ZoneIds||[];if(!Array.isArray(zones)||zones.length>32||zones.some(z=>! /^[A-Za-z0-9_-]{1,64}$/.test(z))||(person.Kind==='Invitation'&&!zones.length))return {Code:0,Msg:'准入区域无效，访客邀请必须指定区域。'};
  var row={PersonNo:String(person.PersonNo).slice(0,80),Name:String(person.Name).slice(0,100),Kind:person.Kind,ValidFrom:from,ValidUntil:until,ZoneIds:JSON.stringify(zones),Enabled:person.Enabled===false?0:1};
  if(person.Id)row.Id=String(person.Id);
  var savedPerson=person.Id?V8.FormEngine.UptFormData('mci_vision_person',row,V8.DbTrans):V8.FormEngine.AddFormData('mci_vision_person',row,V8.DbTrans);
  if(Number(savedPerson.Code)!==1)return savedPerson;return {Code:1,Data:{People:peopleRows(false)}};
 }
 if(action==='EnrollFace'||action==='MatchFaces'){
  var packet=signedPacket();if(packet.action!==action||packet.model!=='opencv-sface-2021dec')return {Code:0,Msg:'人脸模型或动作不匹配。'};
  if(action==='EnrollFace'){
   if(!administrator()||packet.consent!==true)return {Code:0,Msg:'管理员须确认已取得本人人脸录入授权。'};
   if(!validVector(packet.embedding))return {Code:0,Msg:'人脸特征格式无效。'};
   var target=V8.FormEngine.GetFormData('mci_vision_person',{Id:String(packet.personId||''),_SelectFields:['Id','Enabled']},V8.DbTrans);
   if(Number(target.Code)!==1||!target.Data||Number(target.Data.Enabled)!==1)return {Code:0,Msg:'人员未登记或已停用。'};
   var cipher=V8.Method.ProtectApiEngineSecret(JSON.stringify(packet.embedding));
   var enrolled=V8.FormEngine.UptFormData('mci_vision_person',{Id:target.Data.Id,FaceCipher:cipher,FaceModel:packet.model,ConsentAt:DateNow('yyyy-MM-dd HH:mm:ss')},V8.DbTrans);
   if(Number(enrolled.Code)!==1)return enrolled;return {Code:1,Data:{Enrolled:true,PersonId:String(target.Data.Id)}};
  }
  if(packet.consent!==true||!Array.isArray(packet.faces)||packet.faces.length>30)return {Code:0,Msg:'缺少人脸授权确认或人脸数量超限。'};
  var candidates=peopleRows(true).filter(x=>Number(x.Enabled)===1&&x.FaceModel===packet.model&&x.FaceCipher).map(x=>({id:String(x.Id),name:String(x.Name),vector:plain(V8.Method.UnprotectApiEngineSecret(String(x.FaceCipher)),null)})).filter(x=>validVector(x.vector));
  var matched=[];
  for(var face of packet.faces){
   if(!validVector(face.embedding))continue;var scores=candidates.map(x=>({id:x.id,name:x.name,score:cosine(face.embedding,x.vector)})).sort((a,b)=>b.score-a.score);
   if(scores.length&&scores[0].score>=0.6&&(!scores[1]||scores[0].score-scores[1].score>=0.08))matched.push({index:face.index,subjectId:scores[0].id,subjectName:scores[0].name,identityQuality:'Qualified',similarity:scores[0].score});
  }
  return {Code:1,Data:{Matches:matched}};
 }
 if(action==='Bootstrap') {
  var recent=V8.FormEngine.GetTableData(table,{_Where:[['UserId','=',owner]],_SelectFields:['Id','SessionNo','Title','SourceKind','AssetId','Revision','Status','UpdateTime'],_OrderBy:'UpdateTime',_OrderByType:'DESC',_PageSize:20},V8.DbTrans);
  if(Number(recent.Code)!==1)return recent;
  // 公开地址归普通系统设置；只对尚未迁移的新字段缺省保留旧值，显式清空不能被旧地址覆盖。
  var edgePublicBase=V8.SysConfig.VisionEdgePublicBase;
  if(edgePublicBase===null||typeof edgePublicBase==='undefined')edgePublicBase=(V8.SysConfig.ServerPrivateSettings||{})['Vision.Edge.PublicBase'];
  var captureConfig={CanCaptureFaces:false,ExampleVideos:[],CaptureAuthorization:'自动归档未开启'};
  try{var captureRead=V8.ApiEngine.Run('platform-vision-runtime',{Action:'CaptureSettings'},V8.DbTrans);if(captureRead&&Number(captureRead.Code)===1&&captureRead.Data)captureConfig=captureRead.Data;}catch{captureConfig.CaptureAuthorization='采集配置暂不可用，自动归档保持关闭';}
  return {Code:1,Data:{Sessions:recent.Data||[],EdgeSignatureConfigured:!!String((V8.SysConfig.ServerPrivateSettings||{})['Vision.Edge.SigningKey']||''),EdgePublicBase:String(edgePublicBase||'').trim(),CanCaptureFaces:captureConfig.CanCaptureFaces===true,ExampleVideos:captureConfig.ExampleVideos||[],CaptureAuthorization:String(captureConfig.CaptureAuthorization||''),Protocol:'VisionMonitor/1'}};
 }
 if(action==='Create') {
  var found=readSession();if(found)return {Code:1,Data:publicSession(found)};
  if(!/^[A-Za-z0-9_-]{1,80}$/.test(String(p.SessionNo||'')))return {Code:0,Msg:'会话编号无效。'};
  if(!['File','Camera','Gateway'].includes(p.SourceKind))return {Code:0,Msg:'视频来源类型无效。'};
  var rules=withDefaultMonitoringRules(p.Rules);
  var row={SessionNo:p.SessionNo,Title:String(p.Title||'视频巡检').slice(0,120),SourceKind:p.SourceKind,AssetId:String(p.AssetId||'').slice(0,80),RulesJson:JSON.stringify(rules),StateJson:JSON.stringify(initialState()),ResultJson:'null',Revision:0,Status:'Active'};
  var added=V8.FormEngine.AddFormData(table,row,V8.DbTrans);if(Number(added.Code)!==1)return added;
  return {Code:1,Data:publicSession(readSession())};
 }
 var current=readSession();if(!current)return {Code:0,Msg:'会话不存在或无权访问。'};
 if(action==='Read')return {Code:1,Data:publicSession(current)};
 if(action==='Close'){
  var closed=V8.FormEngine.UptFormData(table,{Id:current.Id,Status:'Closed'},V8.DbTrans);if(Number(closed.Code)!==1)return closed;current.Status='Closed';return {Code:1,Data:publicSession(current)};
 }
 if(!['Process','Review'].includes(action))return {Code:0,Msg:'不支持的视频巡检动作。'};
 if(String(current.Status)!=='Active')return {Code:0,Msg:'该会话已结束。'};
 if(typeof p.Observation!=='string'||p.Observation.length>100000)return {Code:0,Msg:'检测帧长度无效。'};
 var frame=signedPacket();
 if(String(frame.owner)!==owner || String(frame.tenant).toLowerCase()!==String(V8.OsClient).toLowerCase() || frame.session!==p.SessionNo)return {Code:0,Msg:'检测帧不属于当前用户、租户或会话。'};
 if(Math.abs(new Date().getTime()-Number(frame.wallTimeMs))>120000)return {Code:0,Msg:'检测帧已过期。'};
 var state=plain(current.StateJson,null);if(!state)return {Code:0,Msg:'会话状态损坏，请创建新会话。'};
 if(current.AssetId&&String(frame.assetId||'')!==String(current.AssetId))return {Code:0,Msg:'检测帧媒体与会话不匹配。'};
 if(action==='Process'&&frame.action)return {Code:0,Msg:'检测帧动作不匹配。'};
 if(action==='Review'&&frame.action!=='Review')return {Code:0,Msg:'行为复核帧动作不匹配。'};
 if(action==='Process'&&Number(frame.sequence)<=Number(state.lastSequence))return {Code:1,Data:publicSession(current),Msg:'已返回原帧结果。'};
 if(action==='Process'&&state.lastTime!==null&&Number(frame.time)<Number(state.lastTime))return {Code:0,Msg:'倒退回放后请创建新巡检会话，避免重复统计同一次离岗。'};
 if(action==='Review'&&Number(frame.sequence)>Number(state.lastSequence))return {Code:0,Msg:'请先保存原始检测帧。'};
 if(Number(p.ExpectedRevision)!==Number(current.Revision||0))return {Code:0,Msg:'会话已被另一窗口推进，请重新读取。'};
 var subjectIds=frame.detections.concat(state.tracks||[]).filter(x=>x.subjectId).map(x=>String(x.subjectId));
 var grants=[];
 if(subjectIds.length){
  var accessRows=V8.FormEngine.GetTableData('mci_vision_person',{_Where:[['Id','In',subjectIds],['Enabled','=',1]],_SelectFields:['Id','Kind','ValidFrom','ValidUntil','ZoneIds','Enabled'],_PageSize:100},V8.DbTrans);
  if(Number(accessRows.Code)!==1)return accessRows;
  grants=JSON.parse(JSON.stringify(accessRows.Data||[])).map(g=>({subjectId:String(g.Id),kind:String(g.Kind),enabled:Number(g.Enabled)===1,from:Date.parse(g.ValidFrom),until:Date.parse(g.ValidUntil),zoneIds:plain(g.ZoneIds,[])}));
 }
 var stepped;
 var effectiveRules=plain(current.RulesJson,{});effectiveRules.historicalVideo=String(current.SourceKind)==='File';
 if(action==='Review'){
  // 节点输出只能成为原媒体时刻的候选复核。模型自报分数或客户端状态均不能证明正式验收。
  // 当前尚无后端核验过的逐模型准确率回执，因此此入口不产生正式违规数。
  var reviewed=stepMonitoring(initialState(),frame,effectiveRules,grants).result;
  state.candidateEvents=Array.isArray(state.candidateEvents)?state.candidateEvents:[];
  var behaviorKinds=['PhoneUse','NoHelmet','PossiblePhotography'];
  var legacyCandidates=(state.events||[]).filter(e=>behaviorKinds.includes(e.kind));
  state.events=(state.events||[]).filter(e=>!behaviorKinds.includes(e.kind));
  for(var legacy of legacyCandidates){
   legacy.assurance='Candidate';legacy.validationStatus='Unvalidated';legacy.reviewRequired=true;
   if(!state.candidateEvents.some(x=>x.key===legacy.key))state.candidateEvents.push(legacy);
  }
  for(var event of reviewed.events.filter(e=>['PhoneUse','NoHelmet','PossiblePhotography'].includes(e.kind))){
   event.key=event.zoneId+':'+event.kind+':review-'+frame.sequence+'-'+event.personId;
   event.box=(reviewed.people.find(x=>x.id===event.personId)||{}).box;
   event.assurance='Candidate';event.validationStatus='Unvalidated';event.reviewRequired=true;
   event.model=String(frame.behaviorModel||'').slice(0,120);event.modelDigest=String(frame.behaviorDigest||'').slice(0,100);
   event.completedAt=Number(frame.completedAt||frame.wallTimeMs);
   if(!state.candidateEvents.some(x=>x.key===event.key))state.candidateEvents.push(event);
  }
  state.candidateEvents=state.candidateEvents.slice(-1000);
  state.events=state.events.slice(-1000);state.lastResult.events=state.events;
  state.lastResult.candidateEvents=state.candidateEvents;
  state.lastResult.formalBehaviorCount=0;
  state.lastResult.behaviorReview={assurance:'Candidate',validationStatus:'Unvalidated',sourceTime:Number(frame.time),sequence:Number(frame.sequence),completedAt:Number(frame.completedAt||frame.wallTimeMs),model:String(frame.behaviorModel||'').slice(0,120),modelDigest:String(frame.behaviorDigest||'').slice(0,100)};
  stepped={state:state,result:state.lastResult};
 }else {
  var previousReview=state.lastResult&&state.lastResult.behaviorReview;
  stepped=stepMonitoring(state,frame,effectiveRules,grants);
  // 连续人员帧继续展示已完成的复核记录，不能重算或丢失异步结果。
  stepped.state.candidateEvents=state.candidateEvents||[];
  stepped.result.candidateEvents=stepped.state.candidateEvents;
  stepped.result.formalBehaviorCount=0;
  if(previousReview)stepped.result.behaviorReview=previousReview;
 }
 // 正式事件集合不接受未经后端独立验收的行为标签，包括旧会话或普通检测帧携带的标签。
 var unvalidatedKinds=['PhoneUse','NoHelmet','PossiblePhotography'];
 stepped.state.events=(stepped.state.events||[]).filter(e=>!unvalidatedKinds.includes(e.kind));
 stepped.result.events=stepped.state.events;
 var update={Id:current.Id,StateJson:JSON.stringify(stepped.state),ResultJson:JSON.stringify(stepped.result),Revision:Number(current.Revision||0)+1};
 // 数据库Revision条件更新是跨API节点的最终并发门禁，不依赖进程内锁或客户端自报结果。
 var changed=V8.Db.FromSql('UPDATE mci_vision_monitor_session SET StateJson=@p0, ResultJson=@p1, Revision=@p2, UpdateTime=@p3 WHERE Id=@p4 AND UserId=@p5 AND Revision=@p6 AND Status=@p7')
  .AddInParameter('@p0',update.StateJson).AddInParameter('@p1',update.ResultJson).AddInParameter('@p2',update.Revision)
  .AddInParameter('@p3',DateNow('yyyy-MM-dd HH:mm:ss')).AddInParameter('@p4',current.Id).AddInParameter('@p5',owner)
  .AddInParameter('@p6',Number(current.Revision||0)).AddInParameter('@p7','Active').ExecuteNonQuery();
 if(Number(changed)!==1)return {Code:0,Msg:'会话并发修改，请重新读取后继续。'};
 current.ResultJson=update.ResultJson;current.Revision=update.Revision;
 return {Code:1,Data:publicSession(current)};
} catch(error){return {Code:0,Msg:String(error.message||error).slice(0,300)}}
