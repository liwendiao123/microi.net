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


// 工位统计只累计连续、有效的媒体时间；暂停、跳播和采集故障不制造离岗事实。
function withDefaultMonitoringRules(input={}){
  const defaults={graceSeconds:3,confirmSeconds:1,maxGapSeconds:5,monitorHelmet:true,monitorPhotography:true,...input}
  if(!defaults.zones?.length)defaults.zones=[{id:'whole-frame',name:'全画面工位',kind:'Workstation',automatic:true,points:[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}]}]
  return validateRules(defaults)
}
function validateRules(input) {
  // 不先JSON序列化数值；NaN/Infinity会被序列化成null并错误落入默认值。
  const rules = { ...(input || {}), zones: (input?.zones || []).map(z => ({...z, points:z.points?.map(p=>({...p}))})) };
  rules.graceSeconds = bounded(rules.graceSeconds ?? 3, 0, 120);
  rules.maxGapSeconds = bounded(rules.maxGapSeconds ?? 3, 0.1, 30);
  rules.confirmSeconds = bounded(rules.confirmSeconds ?? 1, 0, 30);
  if(rules.recordedAt && (!/(Z|[+-]\d{2}:\d{2})$/.test(rules.recordedAt)||!Number.isFinite(Date.parse(rules.recordedAt))))throw Error('录像开始时间需要有效的明确时区');
  rules.zones = rules.zones || [];
  if (!Array.isArray(rules.zones) || rules.zones.length > 32) throw Error('区域最多32个');
  const keys = new Set();
  for (const zone of rules.zones) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(zone.id) || keys.has(zone.id)) throw Error('区域编号无效或重复');
    keys.add(zone.id);
    zone.name = String(zone.name || zone.id).slice(0, 60);
    if(zone.personId && !/^[A-Za-z0-9_-]{1,80}$/.test(zone.personId))throw Error('工位绑定人员编号无效');
    if (!['Workstation', 'Restricted', 'NoPhotography', 'Helmet'].includes(zone.kind)) throw Error('区域类型无效');
    if (!Array.isArray(zone.points) || zone.points.length < 3 || zone.points.length > 24) throw Error('区域需要3至24个点');
    zone.points.forEach(p => { bounded(p.x, 0, 1); bounded(p.y, 0, 1); });
    const area = zone.points.reduce((v,p,i) => { const q=zone.points[(i+1)%zone.points.length]; return v+p.x*q.y-q.x*p.y; }, 0);
    if (Math.abs(area) < 0.0002) throw Error('区域面积过小');
  }
  return rules;
}

function bounded(v, min, max) { if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw Error('参数超出有效范围'); return v; }

// 边界点归入区域，避免同一脚点因浮点误差在边缘反复进入/离开。
function contains(points, x, y) {
  let inside = false;
  for (let i=0,j=points.length-1;i<points.length;j=i++) {
    const a=points[i],b=points[j],cross=(x-a.x)*(b.y-a.y)-(y-a.y)*(b.x-a.x);
    if(Math.abs(cross)<1e-8 && x>=Math.min(a.x,b.x)-1e-8 && x<=Math.max(a.x,b.x)+1e-8 && y>=Math.min(a.y,b.y)-1e-8 && y<=Math.max(a.y,b.y)+1e-8) return true;
    if((a.y>y)!==(b.y>y) && x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) inside=!inside;
  }
  return inside;
}

function iou(a,b) {
  const w=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x));
  const h=Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
  const inter=w*h;return inter/Math.max(1e-12,a.w*a.h+b.w*b.h-inter);
}

function initialState() { return { revision:0, lastTime:null, lastSequence:-1, nextTrack:1, tracks:[], zones:{}, events:[], observedSeconds:0, unknownSeconds:0, originTime:null }; }

// 高分检测先关联、低分框只延续已有轨迹；匿名轨迹不被解释为员工身份。
function trackPeople(state, detections, time) {
  const tracks=state.tracks.filter(t=>time>=t.time && time-t.time<=3);
  const used=new Set(),people=[];
  for(const d of detections.filter(x=>x.label==='person' && x.score>=0.12).sort((a,b)=>b.score-a.score)) {
    if(!d.box || !['x','y','w','h'].every(k=>Number.isFinite(d.box[k]))) continue;
    let best=null,bestScore=0.18;
    for(const t of tracks) { if(used.has(t.id)) continue;const score=iou(d.box,t.box);if(score>bestScore){best=t;bestScore=score;} }
    if(!best && d.score<0.35) continue;
    const p={...d,id:best?.id||`T${state.nextTrack++}`,time};
    if(d.subjectId && d.identityQuality==='Qualified')p.identityTime=time;
    else if(d.identityQuality!=='QualifiedUnmatched' && best?.subjectId && time-best.identityTime<=5){p.subjectId=best.subjectId;p.subjectName=best.subjectName;p.identityQuality='Qualified';p.identityTime=best.identityTime;}
    used.add(p.id);people.push(p);
  }
  state.tracks=people.map(p=>({id:p.id,box:p.box,time,...(p.subjectId?{subjectId:p.subjectId,subjectName:p.subjectName||null,identityTime:p.identityTime}:{})}));
  return people;
}

function accessDecision(person, grants, zoneId, timeMs) {
  if(person.identityQuality==='QualifiedUnmatched')return 'Unregistered';
  if(!person.subjectId || person.identityQuality !== 'Qualified') return 'Unknown';
  const valid=(grants||[]).some(g=>g.subjectId===person.subjectId && g.enabled===true && ['Employee','Invitation'].includes(g.kind) && (!g.zoneIds?.length || g.zoneIds.includes(zoneId)) && Number.isFinite(g.from) && Number.isFinite(g.until) && g.from<=timeMs && timeMs<g.until);
  return valid?'Authorized':'Unauthorized';
}

function finishAbsence(z, time, interrupted) {
  if(z.awayStart!==null) { z.completedAbsenceCount=(z.completedAbsenceCount??z.absences.length)+1;z.absences.push({start:z.awayStart,end:time,duration:Math.max(0,time-z.awayStart),interrupted});z.absences=z.absences.slice(-500);z.awayStart=null; }
}

function stepMonitoring(previous, frame, rulesInput, grants=[]) {
  const rules=validateRules(rulesInput),state=JSON.parse(JSON.stringify(previous||initialState()));
  bounded(frame.time,0,1e9);bounded(frame.sequence,0,2147483647);
  if(frame.sequence<=state.lastSequence) return {state,result:state.lastResult||null,duplicate:true};
  const rawDelta=state.lastTime===null?0:frame.time-state.lastTime;
  const discontinuity=frame.discontinuity===true || rawDelta<0 || rawDelta>rules.maxGapSeconds || frame.valid===false || state.lastValid===false;
  const delta=discontinuity?0:rawDelta;
  if(typeof frame.videoDuration==='number'&&Number.isFinite(frame.videoDuration)&&frame.videoDuration>0)state.videoDuration=frame.videoDuration;
  if(delta>0){
    const spans=[...(state.observationIntervals||[]),[state.lastTime,frame.time]].sort((a,b)=>a[0]-b[0]),merged=[];
    for(const span of spans){const last=merged[merged.length-1];if(last&&span[0]<=last[1])last[1]=Math.max(last[1],span[1]);else merged.push(span);}
    state.observationIntervals=merged.slice(0,2000);
  }
  if(state.originTime===null)state.originTime=frame.time;
  if(rawDelta>0) { if(discontinuity) state.unknownSeconds+=rawDelta;else state.observedSeconds+=delta; }
  if(discontinuity) { state.tracks=[]; for(const z of Object.values(state.zones)) { finishAbsence(z,state.lastTime ?? frame.time,true);z.current=null;z.candidate=null;z.candidateSince=null;z.seenPresent=false; } }
  const people=frame.valid===false?[]:trackPeople(state,frame.detections||[],frame.time);
  const zones=[];
  for(const rule of rules.zones) {
    const z=state.zones[rule.id] || (state.zones[rule.id]={current:null,candidate:null,candidateSince:null,presentSeconds:0,awaySeconds:0,unknownSeconds:0,seenPresent:false,awayStart:null,absences:[]});
    // 单独的人脸只证明画面有人，不能把脸框下缘假作脚点来确定指定工位。
    const spatialUncertain=!rule.automatic&&people.some(p=>p.evidenceKind==='face');
    const members=people.filter(p=>(p.evidenceKind!=='face'||rule.automatic)&&contains(rule.points,p.box.x+p.box.w/2,p.box.y+p.box.h*0.95));
    const identityUncertain=rule.personId && members.some(p=>!p.subjectId || p.identityQuality!=='Qualified');
    const eligible=rule.personId?members.filter(p=>p.subjectId===rule.personId):members;
    const observed=frame.valid===false||identityUncertain||(!eligible.length&&spatialUncertain)?null:eligible.length>0;
    // 只对本次有连续观测证据的前一区间积分；过渡期在宽限结束后回溯到候选起点。
    if(delta>0 && z.current!==null && observed!==null) { if(z.current)z.presentSeconds+=delta;else z.awaySeconds+=delta; } else if(rawDelta>0)z.unknownSeconds+=rawDelta;
    // 身份不明不是员工离岗；关闭已知区间，恢复后重新确认，不能跨未知时间拼接一次离岗。
    if(observed===null){finishAbsence(z,state.lastTime ?? frame.time,true);z.current=null;z.candidate=null;z.candidateSince=null;z.seenPresent=false;}
    else if(z.current===observed){z.candidate=null;z.candidateSince=null;}
    else {
      if(z.candidate!==observed){z.candidate=observed;z.candidateSince=frame.time;}
      const wait=observed?rules.confirmSeconds:rules.graceSeconds;
      if(frame.time-z.candidateSince>=wait) {
        const started=z.candidateSince;
        if(z.current===true && !observed){z.presentSeconds=Math.max(0,z.presentSeconds-(frame.time-started));z.awaySeconds+=frame.time-started;}
        if(z.current===false && observed){z.awaySeconds=Math.max(0,z.awaySeconds-(frame.time-started));z.presentSeconds+=frame.time-started;}
        if(observed){finishAbsence(z,started,false);z.seenPresent=true;}
        else if(z.seenPresent && rule.kind==='Workstation') z.awayStart=started;
        z.current=observed;z.candidate=null;z.candidateSince=null;
      }
    }
    const events=[];
    for(const person of members) {
      // 历史录像按录像开始时间核验当时的邀请；签名新鲜度仍由独立wallTimeMs校验。
      // 历史录像缺少发生时间时仍可巡检，但访客时段授权只能待核验，不能套用观看时刻。
      const access=rules.historicalVideo&&!rules.recordedAt?'Unknown':accessDecision(person,grants,rule.id,rules.recordedAt?Date.parse(rules.recordedAt)+frame.time*1000:frame.wallTimeMs||0);
      if(rule.kind==='Restricted' && access!=='Authorized')events.push({kind:access==='Unauthorized'?'UnauthorizedEntry':access==='Unregistered'?'UnregisteredEntry':'IdentityUnknown',personId:person.id});
      if(person.phoneUse===true && person.behaviorScore>=0.8)events.push({kind:'PhoneUse',personId:person.id});
      const primaryStation=rules.zones.find(z=>z.kind==='Workstation')?.id===rule.id;
      if((rule.kind==='Helmet'||primaryStation&&rules.monitorHelmet&&!rules.zones.some(z=>z.kind==='Helmet')) && person.helmet===false && person.behaviorScore>=0.8)events.push({kind:'NoHelmet',personId:person.id});
      if((rule.kind==='NoPhotography'||primaryStation&&rules.monitorPhotography&&!rules.zones.some(z=>z.kind==='NoPhotography')) && person.photographing===true && person.behaviorScore>=0.8)events.push({kind:'PossiblePhotography',personId:person.id});
    }
    for(const e of events) {
      const key=`${rule.id}:${e.kind}:${e.personId}`;
      if(!state.events.some(p=>p.key===key && frame.time-p.time<10))state.events.push({...e,key,zoneId:rule.id,zoneName:rule.name,time:frame.time,reviewRequired:true});
    }
    const known=z.presentSeconds+z.awaySeconds;
    zones.push({id:rule.id,name:rule.name,kind:rule.kind,personId:rule.personId||null,metricKind:rule.personId?'EmployeeAttendance':'StationOccupancy',count:members.length,status:z.current===null?'Unknown':z.current?'Present':'Absent',presentSeconds:z.presentSeconds,awaySeconds:z.awaySeconds,unknownSeconds:z.unknownSeconds,attendance:known>0?z.presentSeconds/known:null,absenceCount:(z.completedAbsenceCount??z.absences.length)+(z.awayStart!==null?1:0),absences:z.absences,openAbsence:z.awayStart===null?null:{start:z.awayStart,end:null,duration:frame.time-z.awayStart},events});
  }
  state.events=state.events.slice(-1000);state.lastTime=frame.time;state.lastSequence=frame.sequence;state.lastValid=frame.valid!==false;state.revision++;
  const uniqueObservedSeconds=(state.observationIntervals||[]).reduce((sum,s)=>sum+s[1]-s[0],0);
  const result={time:frame.time,sequence:frame.sequence,people,zones,events:state.events,observedSeconds:state.observedSeconds,unknownSeconds:state.unknownSeconds,videoDuration:state.videoDuration||null,sourceCoverage:state.videoDuration?Math.min(1,uniqueObservedSeconds/state.videoDuration):null,coverage:state.observedSeconds+state.unknownSeconds>0?state.observedSeconds/(state.observedSeconds+state.unknownSeconds):null};
  state.lastResult=result;return {state,result,duplicate:false};
}
