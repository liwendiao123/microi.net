/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 【极重要：这是官方应用托管接口，禁止直接承载个性化代码】
 * 所属官方应用：视觉引擎
 * ApiEngineKey：platform-vision-runtime
 * 从可信吾码官方应用源安装、更新或重新安装“视觉引擎”，都会以官方源码恢复此 Managed 接口。
 * 客户业务扩展只能写入 platform-vision-custom-hook；图片、向量、AI 提示词和身份信息不会传给 Hook。
 */

// Microi 官方接口引擎：platform-vision-runtime
// Version: v1.2.1
// EnableLog: 0 — 人脸签名载荷不进入接口参数日志。
// VISION_HISTORY_CORRECTION_ATTRIBUTES_PRICE_V1
var visionParam = V8.Param || {};
var visionAction = text(visionParam.Action || 'Bootstrap').toLowerCase();
var visionUser = V8.CurrentUser || {};

if (!text(visionUser.Id)) return { Code: 1001, Msg: '登录身份已过期。' };

if (['capturefaces','capturesettings','savecapturesettings'].includes(visionAction)) {
  try {
    var captureParam=JSON.parse(JSON.stringify(visionParam));
    if (visionAction === 'capturefaces') return await captureFaceSamples(captureParam);
    if (visionAction === 'savecapturesettings') return saveCaptureSettings(captureParam);
    return { Code: 1, Data: captureSettings() };
  } catch (captureError) {
    if(visionAction==='capturefaces'){
      var operational=captureError&&captureError.captureFailureKind==='Operational';
      return {Code:0,Msg:operational?'人脸归档存储未完成。'+(captureError.captureCleanupPending?' 本次私有临时图片回收未完成，需要管理员处理。':''):'人脸归档授权、签名或请求校验失败。',DataAppend:{CaptureFailure:{Protocol:'VisionCaptureFailure/1',Kind:operational?'Operational':'Rejected'}}};
    }
    return { Code: 0, Msg: text(captureError.message || '人脸归档未完成。') };
  }
}

if (visionAction === 'recognize') return await recognize(visionParam);
if (visionAction === 'enroll') return await enroll(visionParam);
if (visionAction === 'correct') return await correct(visionParam);
if (visionAction === 'result') return getResult(visionParam);
if (visionAction === 'recent') return getRecent(visionParam);
if (visionAction === 'subjects') return getSubjects(visionParam);
if (visionAction === 'dashboard') return getDashboard();
if (visionAction === 'capabilities') return getCapabilities();
if (visionAction === 'bootstrap') return getBootstrap();
return { Code: 0, Msg: '不支持的视觉识别动作。' };

// 采集入口只接受当前租户真实管理员；会话等级与访问密钥不能替代活动账号主库回读。
function captureAdministrator(currentRead) {
  if (visionUser._AccessKeySession === true || visionUser._AccessKeySession === 1 || visionUser._AccessKeySession === 'true') return false;
  if (Number(visionUser.Level) < 9999) return false;
  var current;
  if(currentRead)current=captureCurrentRows('SELECT Id,State,Level,IsDeleted FROM sys_user WHERE Id=@user FOR UPDATE',{'@user':text(visionUser.Id)})[0];
  else{var userResult=V8.FormEngine.GetFormData('sys_user',{Id:text(visionUser.Id),_SelectFields:['Id','State','Level','IsDeleted']},V8.DbTrans);current=userResult&&Number(userResult.Code)===1?userResult.Data:null;}
  return !!current&&text(current.Id)===text(visionUser.Id)&&Number(current.State)===1&&Number(current.Level)>=9999&&Number(current.IsDeleted||0)===0;
}

// 每个租户只有一个活动默认策略；没有安装或配置时安全关闭自动归档。
function captureProfile(currentId) {
  if(currentId)return captureCurrentRows('SELECT Id,AutoCaptureFaces,ExampleVideosJson,CaptureReceiptsJson FROM mci_vision_profile WHERE Id=@profile AND Enabled=1 AND IsDefault=1 AND (IsDeleted IS NULL OR IsDeleted<>1) FOR UPDATE',{'@profile':text(currentId)})[0]||null;
  var response=V8.FormEngine.GetTableData('mci_vision_profile',{_Where:[['Enabled','=',1],['IsDefault','=',1]],_SelectFields:['Id','AutoCaptureFaces','ExampleVideosJson','CaptureReceiptsJson'],_PageSize:2},V8.DbTrans);
  if(response&&[1001,1002].includes(Number(response.Code))){var denied=Error('归档身份已失效。');denied.Code=Number(response.Code);throw denied;}
  if (!response||Number(response.Code)!==1) throw Error('读取视觉采集配置失败。');
  var data=JSON.parse(JSON.stringify(rows(response)));if(data.length!==1||Number(response.DataCount||data.length)!==1)return null;
  return data[0];
}

// 示例只能是管理员明确登记的本租户节点资产编号，绝不由全库录像自动推断。
function captureExamples(value,strict) {
  var examples=typeof value==='string'?parseJson(value,[]):JSON.parse(JSON.stringify(value||[]));
  if(!Array.isArray(examples)||examples.length>20){if(strict)throw Error('示例监控最多20个。');return [];}
  var ids={},out=[];
  for(var example of examples){
    if(!example||!/^[a-f0-9]{32}$/.test(text(example.id))||typeof example.name!=='string'||!example.name.trim()||example.name.length>180||ids[example.id]){if(strict)throw Error('示例监控编号或名称无效。');continue;}
    ids[example.id]=true;out.push({id:example.id,name:example.name.trim()});
  }
  return out;
}

// 公开投影只返回授权状态与示例元信息，不暴露签名、图片或特征。
function captureSettings() {
  var profile=captureProfile(),admin=captureAdministrator(),enabled=!!profile&&Number(profile.AutoCaptureFaces)===1;
  return {CanCaptureFaces:admin&&enabled,CaptureFacesEnabled:enabled,CanManageCaptureSettings:admin,ExampleVideos:captureExamples(profile&&profile.ExampleVideosJson,false),CaptureAuthorization:admin&&enabled?'本租户已授权管理员自动归档合格人脸':'自动归档未授权或未开启'};
}

// 管理员正常配置写入，省略示例参数时保留现有示例；不在官方种子中固化客户素材。
function saveCaptureSettings(param) {
  if(!captureAdministrator())throw Error('只有当前租户管理员可以配置人脸自动归档。');
  if(typeof param.Enabled!=='boolean')throw Error('Enabled 必须是布尔值。');
  var profile=ensureCaptureProfileForSave();
  var values={Id:profile.Id,AutoCaptureFaces:param.Enabled?1:0};
  if(typeof param.ExampleVideos!=='undefined')values.ExampleVideosJson=JSON.stringify(captureExamples(param.ExampleVideos,true));
  var saved=V8.FormEngine.UptFormData('mci_vision_profile',values,V8.DbTrans);if(!saved||Number(saved.Code)!==1)throw Error('保存视觉采集配置失败。');
  return {Code:1,Data:captureSettings()};
}

// 租户策略不作为官方种子分发。只有管理员明确保存时才在真正空库创建安全默认值。
function ensureCaptureProfileForSave(){
  if(text((V8.OsClientModel||{}).DbType||(V8.OsClientModel||{}).OsClientDbType).toLowerCase()!=='mysql'||!V8.DbTrans)throw Error('人脸采集配置当前需要 MySQL 事务保护。');
  // 系统配置行是租户已有的稳定互斥点；不读配置正文、不修改系统设置。
  if(!captureCurrentRows('SELECT Id FROM sys_config ORDER BY Id LIMIT 1 FOR UPDATE',{}).length)throw Error('当前租户缺少系统配置，不能初始化视觉策略。');
  var active=captureCurrentRows('SELECT Id,ProfileKey,Enabled,IsDefault,IsDeleted,AutoCaptureFaces,ExampleVideosJson,CaptureReceiptsJson FROM mci_vision_profile WHERE Enabled=1 AND IsDefault=1 AND (IsDeleted IS NULL OR IsDeleted<>1) ORDER BY Id LIMIT 2 FOR UPDATE',{});
  if(active.length===1)return active[0];
  if(active.length||captureCurrentRows('SELECT Id FROM mci_vision_profile ORDER BY Id LIMIT 1 FOR UPDATE',{}).length)throw Error('已有视觉策略，请管理员先指定唯一启用的默认策略；系统不会覆盖现有配置。');
  var initial=defaultProfile();initial.Id=text(V8.Method.NewUlid());initial.AutoCaptureFaces=0;initial.ExampleVideosJson='[]';initial.CaptureReceiptsJson='[]';
  var created=V8.FormEngine.AddFormData('mci_vision_profile',initial,V8.DbTrans);
  if(!created||Number(created.Code)!==1)throw Error('默认视觉策略创建未完成，请重试；现有配置保持不变。');
  var profile=captureProfile(initial.Id);if(!profile)throw Error('默认视觉策略回读失败。');return profile;
}

// 校验节点签名与完整原帧身份；签名不授予数据库写权限，仍须管理员与策略双重允许。
function capturePacket(param) {
  var observation=param.Observation,secret=text((V8.SysConfig.ServerPrivateSettings||{})['Vision.Edge.SigningKey']);
  if(typeof observation!=='string'||observation.length>240000||System.Text.Encoding.UTF8.GetByteCount(observation)>240000||secret.length<32)throw Error('人脸采集签名配置或数据长度无效。');
  if(!/^[A-Za-z0-9+/]{43}=$/.test(text(param.Signature))||text(V8.Method.HmacSha256Sign(observation,secret))!==text(param.Signature))throw Error('人脸采集签名无效。');
  var packet=JSON.parse(observation);
  if(packet.action!=='CaptureFaces'||packet.model!=='opencv-sface-2021dec'||packet.galleryModel!=='opencv-sface-2021dec-gallery-v1'||packet.valid!==true||packet.consent!==true)throw Error('人脸采集模型、动作或授权无效。');
  if(text(packet.owner)!==text(visionUser.Id)||text(packet.tenant).toLowerCase()!==text(V8.OsClient).toLowerCase())throw Error('人脸采集用户或租户不匹配。');
  if(!Number.isFinite(packet.wallTimeMs)||Math.abs(Date.now()-packet.wallTimeMs)>120000)throw Error('人脸采集帧已过期。');
  if(!/^[A-Za-z0-9_-]{1,80}$/.test(text(packet.session))||!Number.isInteger(packet.sequence)||packet.sequence<0||packet.sequence>2147483647||!Number.isFinite(packet.time)||packet.time<0||packet.time>1e9||!/^[a-f0-9]{32}$/.test(text(packet.frameId))||!/^[a-f0-9]{64}$/.test(text(packet.imageSha256)))throw Error('人脸采集原帧标识无效。');
  if(!Array.isArray(packet.faces)||packet.faces.length>8)throw Error('单帧合格人脸最多8张。');
  var seen={};
  for(var face of packet.faces){
    var q=face&&face.quality,b=face&&face.faceBox;
    if(!face||!Number.isInteger(face.index)||face.index<0||face.index>99||seen[face.index]||!captureVector(face.embedding)||!q||![q.faceScore,q.sharpness,q.width,q.height].every(Number.isFinite)||q.faceScore<.9||q.faceScore>1||q.sharpness<40||q.width<80||q.height<80||!b||!['x','y','w','h'].every(k=>Number.isFinite(b[k]))||b.x<0||b.y<0||b.w<=0||b.h<=0||b.x+b.w>1.001||b.y+b.h>1.001)throw Error('人脸质量或特征格式无效。');
    if(typeof face.cropBase64!=='string'||face.cropBase64.length>21848||!/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(face.cropBase64))throw Error('人脸裁剪图片格式或大小无效。');
    var cropBytes=System.Convert.FromBase64String(face.cropBase64);if(cropBytes.Length>16384||cropBytes.Length<100)throw Error('人脸裁剪图片大小无效。');
    seen[face.index]=true;
  }
  return packet;
}

// 只接受当前模型的归一化128维数值向量，不对其它流水线特征尝试解码/比较。
function captureVector(vector) {if(!Array.isArray(vector)||vector.length!==128)return false;var norm=0;for(var v of vector){if(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1.001)return false;norm+=v*v;}return norm>=.98&&norm<=1.02;}
function captureCosine(a,b){var sum=0,aa=0,bb=0;for(var i=0;i<128;i++){sum+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];}return sum/Math.sqrt(aa*bb);}
function captureDigest(value){return text(V8.EncryptHelper.Sha256Hex(value)).toLowerCase();}
// MySQL 当前读绕开 RepeatableRead 已建立的旧快照；SQL表/列固定，所有业务值参数化。
function captureCurrentRows(sql,parameters){var query=V8.DbTrans.FromSql(sql);for(var key of Object.keys(parameters||{}))query=query.AddInParameter(key,parameters[key]);return JSON.parse(JSON.stringify(query.ToArray()||[]));}
function captureSubjects(ids){if(!ids.length)return [];if(ids.length>1000)throw Error('人脸对象查询超限。');var parameters={},names=ids.slice().sort().map((id,index)=>{var key='@s'+index;parameters[key]=id;return key;});return captureCurrentRows('SELECT Id,Name,Enabled,RecognitionMode,CategoryId,CategoryName FROM mci_vision_subject WHERE Id IN ('+names.join(',')+') AND Enabled=1 AND RecognitionMode=\'Face\' AND (IsDeleted IS NULL OR IsDeleted<>1) ORDER BY Id FOR UPDATE',parameters);}

// 只有已进入明确数据库/私有存储步骤的故障可降级；签名、权限及未知逻辑异常始终拒绝。
// Code!=1 仍由原生接口引擎回滚；不把异常正文、存储地址或凭据写入公开响应。
function captureOperationalError(){var error=Error('人脸归档存储未完成。');error.captureFailureKind='Operational';return error;}
function captureStorageCall(work){try{return work();}catch(error){if(error&&[1001,1002].includes(Number(error.Code)))throw error;throw captureOperationalError();}}
function captureStorageResult(result){if(result&&[1001,1002].includes(Number(result.Code)))throw Error('归档身份已失效。');if(!result||Number(result.Code)!==1)throw captureOperationalError();return result;}
function capturePrivateImage(image,key){
  var files={};files[safeKey(key,80)+'-'+safeFileName(image.FileName)]=image.Base64;
  var result=captureStorageResult(captureStorageCall(()=>V8.Method.Upload({FilesByteBase64:files,Limit:true,Preview:false,Multiple:false,Path:'/vision/samples/face-auto/'+DateNow('yyyyMMdd'),OsClient:V8.OsClient})));
  var uploaded=firstRow(result.Data)||result.Data,path=text(uploaded&&(uploaded.FullPath||uploaded.Path||uploaded.FilePath||uploaded.FilePathName));
  if(!path)throw captureOperationalError();return path;
}

// 单帧最多新增一张，按序号轮转候选；其它人会在后续帧继续处理。
// 同一策略行的事务写锁覆盖查重与建档，阻止多标签/节点同时创建重复对象。
async function captureFaceSamples(param) {
  var provider=text((V8.OsClientModel||{}).DbType||(V8.OsClientModel||{}).OsClientDbType).toLowerCase();
  if(provider!=='mysql')throw Error('人脸自动归档当前需要 MySQL 事务提供商。');
  if(!V8.DbTrans)throw Error('人脸归档需要事务保护。');
  if(!captureAdministrator(true))throw Error('当前用户没有自动人脸归档权限。');
  var packet=capturePacket(param),profile=captureStorageCall(()=>captureProfile());
  if(!profile||Number(profile.AutoCaptureFaces)!==1)throw Error('本租户未开启人脸自动归档。');
  var activeSessions=captureStorageCall(()=>captureCurrentRows('SELECT Id FROM mci_vision_monitor_session WHERE SessionNo=@session AND UserId=@user AND Status=\'Active\' AND (IsDeleted IS NULL OR IsDeleted<>1) FOR UPDATE',{'@session':packet.session,'@user':text(visionUser.Id)}));
  if(activeSessions.length!==1)throw Error('采集会话不存在、已结束或不属于当前用户。');
  captureStorageCall(()=>V8.DbTrans.FromSql('UPDATE mci_vision_profile SET AutoCaptureFaces=AutoCaptureFaces WHERE Id=@profile AND Enabled=1 AND IsDefault=1').AddInParameter('@profile',text(profile.Id)).ExecuteNonQuery());
  profile=captureStorageCall(()=>captureProfile(profile.Id));if(!profile||Number(profile.AutoCaptureFaces)!==1)throw Error('自动归档已关闭。');
  var receipts=[];try{receipts=text(profile.CaptureReceiptsJson)?JSON.parse(text(profile.CaptureReceiptsJson)):[];}catch{throw captureOperationalError();}if(!Array.isArray(receipts)||receipts.length>256)throw captureOperationalError();
  receipts=receipts.filter(r=>Number(r.expiresAt)>Date.now());
  var frameKey=captureDigest([packet.tenant,packet.owner,packet.session,packet.sequence,packet.frameId].join('|')),fingerprint=captureDigest(param.Observation),receipt=receipts.find(r=>r.key===frameKey);
  if(receipt){
    if(receipt.fingerprint!==fingerprint)throw Error('同一采集帧的内容发生变化。');
    var replayMatches=[],replayIds=[...new Set((receipt.matches||[]).map(m=>text(m.gallerySubjectId)))];
    if(replayIds.length){var replayMap={};for(var r of captureStorageCall(()=>captureSubjects(replayIds)))replayMap[text(r.Id)]=text(r.Name);for(var m of receipt.matches)if(replayMap[m.gallerySubjectId])replayMatches.push({index:m.index,gallerySubjectId:m.gallerySubjectId,gallerySubjectName:replayMap[m.gallerySubjectId]});}
    return {Code:1,Data:{Matches:replayMatches,samplesAdded:0,pendingCount:Math.max(0,packet.faces.length-replayMatches.length),galleryModel:packet.galleryModel,replayed:true}};
  }
  if(receipts.length>=256)throw captureOperationalError();
  var model='opencv-sface-2021dec-gallery-v1';
  var samples=captureStorageCall(()=>captureCurrentRows('SELECT Id,SubjectId,EmbeddingBase64,EmbeddingFormat,EmbeddingDimensions,SourceRequestId,QualityScore,EnrolledAt FROM mci_vision_sample WHERE Mode=\'Face\' AND ModelKey=@model AND Status=\'Ready\' AND (IsDeleted IS NULL OR IsDeleted<>1) ORDER BY Id LIMIT 1001 FOR UPDATE',{'@model':model}));if(samples.length>1000)throw captureOperationalError();
  var subjectIds=[...new Set(samples.map(s=>text(s.SubjectId)).filter(Boolean))],subjects={};
  for(var subject of captureStorageCall(()=>captureSubjects(subjectIds)))subjects[text(subject.Id)]=subject;
  var vectors=[],byRequest={},subjectCounts={},subjectLatest={};
  for(var sample of samples){
    var subjectId=text(sample.SubjectId);if(!subjects[subjectId])continue;
    subjectCounts[subjectId]=(subjectCounts[subjectId]||0)+1;subjectLatest[subjectId]=Math.max(subjectLatest[subjectId]||0,Date.parse(text(sample.EnrolledAt))||0);
    if(sample.SourceRequestId)byRequest[text(sample.SourceRequestId)]=sample;
    if(sample.EmbeddingFormat!=='opencv-sface-json-v1'||Number(sample.EmbeddingDimensions)!==128)continue;
    var vector=parseJson(unprotectEmbedding(sample.EmbeddingBase64),null);if(captureVector(vector))vectors.push({subjectId:subjectId,vector:vector,quality:Number(sample.QualityScore||0)});
  }
  var matches=[],pending=[],sampleCandidates=[],now=Date.now();
  for(var face of packet.faces){
    var requestId='vf-'+captureDigest([packet.tenant,packet.owner,packet.session,packet.sequence,packet.frameId,packet.imageSha256,face.index].join('|'));
    var prior=byRequest[requestId],scores={};
    if(prior){matches.push({index:face.index,gallerySubjectId:text(prior.SubjectId),gallerySubjectName:text(subjects[text(prior.SubjectId)].Name)});continue;}
    // 有界向量检索是本模型的核心计算；关联表已一次批量取回，不逐脸查询数据库。
    for(var candidate of vectors){var score=captureCosine(face.embedding,candidate.vector);scores[candidate.subjectId]=Math.max(scores[candidate.subjectId]??-1,score);}
    var ranked=Object.keys(scores).map(id=>({id:id,score:scores[id]})).sort((a,b)=>b.score-a.score),best=ranked[0],runner=ranked[1];
    if(best&&best.score>=.6&&(!runner||best.score-runner.score>=.08)){
      matches.push({index:face.index,gallerySubjectId:best.id,gallerySubjectName:text(subjects[best.id].Name)});
      // 匹配者无需重复建样本，仅30秒以上、明显不同但可信的新姿态可补充，最多3张。
      if((subjectCounts[best.id]||0)<3&&now-(subjectLatest[best.id]||0)>=30000&&best.score<.9)sampleCandidates.push({face:face,requestId:requestId,subject:subjects[best.id],score:best.score});
    }else if(best&&best.score>=.45){pending.push({index:face.index,reason:'相似候选未能可靠区分，暂不建档'});}
    else sampleCandidates.push({face:face,requestId:requestId,subject:null});
  }
  // 优先新目标，随后按帧序号轮转，防止固定索引的人一直占据单帧写入额度。
  sampleCandidates.sort((a,b)=>Number(!!a.subject)-Number(!!b.subject)||a.face.index-b.face.index);
  var fresh=sampleCandidates.filter(c=>!c.subject),pool=fresh.length?fresh:sampleCandidates,chosen=pool.length?pool[packet.sequence%pool.length]:null,added=0;
  var uploadedCapturePath='';
  try {
  if(chosen){
    if(samples.length>=1000)throw captureOperationalError();
    var category=null;
    if(!chosen.subject){var categories=captureStorageCall(()=>captureCurrentRows('SELECT Id,Name,Scope FROM mci_vision_category WHERE Enabled=1 AND Scope IN (\'Face\',\'All\') AND (IsDeleted IS NULL OR IsDeleted<>1) ORDER BY Id LIMIT 100 FOR UPDATE',{}));category=categories.find(c=>c.Scope==='Face')||categories[0];if(!category)throw captureOperationalError();}
    var protectedVector=protectEmbedding(JSON.stringify(chosen.face.embedding));if(!protectedVector)throw Error('人脸特征保护失败，未写入样本。');
    var uploaded={Path:capturePrivateImage({Base64:chosen.face.cropBase64,FileName:'face.jpg'},chosen.requestId)};
    uploadedCapturePath=uploaded.Path;
    var target=chosen.subject;
    if(!target){
      var newId=text(V8.Method.NewUlid()),newName='未命名人员 '+newId.slice(-6);
      var created=captureStorageResult(captureStorageCall(()=>V8.FormEngine.AddFormData('mci_vision_subject',{Id:newId,Name:newName,CategoryId:category.Id,CategoryName:category.Name,ObjectType:'Person',RecognitionMode:'Face',ReviewRequired:1,Enabled:1,Description:'管理员授权的监控合格人脸自动归档；名称待确认，不代表员工或访客准入身份。',CoverImage:uploaded.Path},V8.DbTrans)));
      target={Id:text(created.Data&&created.Data.Id)||newId,Name:newName,CategoryId:category.Id,CategoryName:category.Name};matches.push({index:chosen.face.index,gallerySubjectId:target.Id,gallerySubjectName:newName});
    }
    var metadata={session:packet.session,sequence:packet.sequence,time:packet.time,frameId:packet.frameId,imageSha256:packet.imageSha256,model:packet.model,galleryModel:model,owner:packet.owner,tenant:packet.tenant,wallTimeMs:packet.wallTimeMs,faceIndex:chosen.face.index,quality:chosen.face.quality};
    captureStorageResult(captureStorageCall(()=>V8.FormEngine.AddFormData('mci_vision_sample',{SubjectId:text(target.Id),SubjectName:text(target.Name),CategoryId:text(target.CategoryId),CategoryName:text(target.CategoryName),Mode:'Face',ImagePath:uploaded.Path,OriginalFileName:'face.jpg',EmbeddingBase64:protectedVector,EmbeddingFormat:'opencv-sface-json-v1',EmbeddingDimensions:128,ModelKey:model,ModelVersion:'2021dec',QualityScore:chosen.face.quality.faceScore,Status:'Ready',Source:'VideoAuto',SourceRequestId:chosen.requestId,CaptureMetadataJson:JSON.stringify(metadata),EnrolledAt:DateNow('yyyy-MM-dd HH:mm:ss')},V8.DbTrans)));added=1;
  }
  receipts.push({key:frameKey,fingerprint:fingerprint,expiresAt:packet.wallTimeMs+120001,matches:matches.map(m=>({index:m.index,gallerySubjectId:m.gallerySubjectId}))});
  captureStorageResult(captureStorageCall(()=>V8.FormEngine.UptFormData('mci_vision_profile',{Id:profile.Id,CaptureReceiptsJson:JSON.stringify(receipts)},V8.DbTrans)));
  return {Code:1,Data:{Matches:matches,samplesAdded:added,pendingCount:Math.max(0,packet.faces.length-matches.length),galleryModel:model}};
  } catch (writeError) {
    // 数据库回滚不会撤销对象存储：只回收本次成功上传的私有裁剪，不接收客户端删除路径。
    if(uploadedCapturePath){
      try{var removed=await V8.HDFS.DeleteObject({FilePathName:uploadedCapturePath,Limit:true});if(!removed||Number(removed.Code)!==1)throw Error('cleanup failed');}
      catch(cleanupError){writeError.captureCleanupPending=true;throw writeError;}
    }
    throw writeError;
  }
}

async function recognize(param) {
  var mode = normalizeMode(param.Mode);
  if (!mode) return { Code: 0, Msg: 'Mode 只支持 General 或 Face。' };
  var image = readImage(param);
  if (!image) return { Code: 0, Msg: '请提交 JPEG、PNG 或 WebP 图片。' };
  var requestNo = safeKey(param.RequestId || param.RequestNo, 80) || text(V8.Method.NewUlid());
  var existing = getRequest(requestNo);
  if (existing) return { Code: 1, Data: publicRequest(existing), Msg: '已返回相同 RequestId 的识别结果。' };

  var profile = getProfile(param.ProfileKey);
  var modelKey = mode === 'Face' ? text(profile.FaceModelKey) : text(profile.GeneralModelKey);
  if (!modelKey) modelKey = 'builtin-visual-fingerprint-v1';
  var frameId = safeKey(param.FrameId, 100);
  var streamSessionId = safeKey(param.StreamSessionId, 80);
  var frameSequence = clampInteger(param.FrameSequence, 0, 2147483647, 0);
  var before = runHook('Before', 'Recognize', {
    RequestId: requestNo,
    Mode: mode,
    FrameId: frameId
  });
  if (!before || Number(before.Code) !== 1) return before || { Code: 0, Msg: '视觉识别 Hook 未返回结果。' };

  var started = new Date().getTime();
  var analyzed = await analyzeVision({
    FileByteBase64: image.Base64,
    FileName: image.FileName,
    ModelKey: modelKey,
    PipelineKey: modelKey,
    Mode: mode,
    FrameId: frameId,
    StreamSessionId: streamSessionId,
    FrameSequence: frameSequence,
    ResetStream: flag(param.ResetStream, false)
  });
  if (!analyzed || Number(analyzed.Code) !== 1 || !analyzed.Data) {
    return analyzed || { Code: 0, Msg: '视觉流水线没有返回结果。' };
  }

  var pipeline = analyzed.Data;
  var rawDetections = rowsFromValue(pipeline.Detections);
  var vector = {
    ModelKey: text(pipeline.PipelineKey || modelKey),
    ModelVersion: text(pipeline.PipelineVersion),
    QualityScore: Number(pipeline.QualityScore || 0),
    ImageWidth: Number(pipeline.ImageWidth || 0),
    ImageHeight: Number(pipeline.ImageHeight || 0)
  };
  var minimumQuality = clampNumber(profile.MinQualityScore, 0, 1, 0.05);
  if (Number(vector.QualityScore || 0) < minimumQuality) {
    var lowQuality = addRequest(attachAnalysis({
      RequestNo: requestNo,
      FrameId: frameId,
      Mode: mode,
      Status: 'LowQuality',
      MatchSource: 'None',
      ProfileKey: text(profile.ProfileKey),
      ModelKey: text(vector.ModelKey),
      ModelVersion: text(vector.ModelVersion),
      InputFileName: image.FileName,
      InputSha256: text(V8.EncryptHelper.Sha256Hex(image.Base64)).toLowerCase(),
      ImageWidth: Number(vector.ImageWidth || 0),
      ImageHeight: Number(vector.ImageHeight || 0),
      QualityScore: Number(vector.QualityScore || 0),
      RequestedAt: DateNow('yyyy-MM-dd HH:mm:ss'),
      CompletedAt: DateNow('yyyy-MM-dd HH:mm:ss'),
      ElapsedMs: new Date().getTime() - started,
      ErrorMessage: '图片清晰度不足，请稳定摄像头或补充光照后重试。'
    }, {
      StreamSessionId: streamSessionId,
      FrameSequence: frameSequence,
      Detections: publicRawDetections(rawDetections),
      Stability: null
    }));
    if (!lowQuality || Number(lowQuality.Code) !== 1) return lowQuality;
    return { Code: 1, Data: publicRequest(getRequest(requestNo) || lowQuality), Msg: '图片清晰度不足，未进入身份或商品判断。' };
  }

  var candidatesResult = V8.FormEngine.GetTableData('mci_vision_sample', {
    _Where: [
      ['Status', '=', 'Ready'],
      ['Mode', '=', mode],
      ['ModelKey', '=', text(vector.ModelKey)]
    ],
    _SelectFields: [
      'Id', 'SampleNo', 'SubjectId', 'SubjectName', 'CategoryId', 'CategoryName',
      'EmbeddingBase64', 'ModelKey', 'ModelVersion', 'QualityScore', 'FrozenState',
      'FreshnessPercent', 'EstimatedPriceMin', 'EstimatedPriceMax', 'PriceUnit', 'Currency'
    ],
    _OrderBy: 'QualityScore',
    _OrderByType: 'DESC',
    _PageIndex: 1,
    _PageSize: clampInteger(profile.CandidateLimit, 1, 2000, 1000)
  });
  if (candidatesResult && Number(candidatesResult.Code) !== 1 && Number(candidatesResult.Code) !== 2) {
    return candidatesResult;
  }
  var sampleRows = rows(candidatesResult);
  var candidates = [];
  var sampleById = {};
  for (var i = 0; i < sampleRows.length; i++) {
    var sample = sampleRows[i];
    if (!text(sample.Id) || !text(sample.EmbeddingBase64)) continue;
    var sampleEmbedding = unprotectEmbedding(sample.EmbeddingBase64);
    if (!sampleEmbedding) continue;
    sampleById[text(sample.Id)] = sample;
    candidates.push({
      Key: text(sample.Id),
      Name: text(sample.SubjectName),
      EmbeddingBase64: sampleEmbedding
    });
  }

  var profileThreshold = mode === 'Face'
    ? clampNumber(profile.FaceThreshold, 0, 1, 0.86)
    : clampNumber(profile.GeneralThreshold, 0, 1, 0.82);
  var detectedItems = [];
  var bestItem = null;
  for (var detectionIndex = 0; detectionIndex < rawDetections.length; detectionIndex++) {
    var detection = rawDetections[detectionIndex] || {};
    var top = null;
    var topMatches = [];
    if (candidates.length > 0 && text(detection.EmbeddingBase64)) {
      var searched = await searchVision({
        QueryEmbeddingBase64: text(detection.EmbeddingBase64),
        Candidates: candidates,
        Threshold: 0,
        TopK: clampInteger(profile.TopK, 1, 20, 5),
        EfSearch: clampInteger(profile.HnswEfSearch, 10, 1000, 80),
        IndexKey: safeKey('samples-' + mode + '-' + text(vector.ModelKey), 80)
      });
      if (!searched || Number(searched.Code) !== 1 || !searched.Data) return searched;
      topMatches = rowsFromValue(searched.Data.Matches);
      if (topMatches.length > 0) top = topMatches[0];
    }
    var sample = top ? sampleById[text(top.Key)] : null;
    var subject = sample ? getSubject(text(sample.SubjectId)) : null;
    var threshold = subject && text(subject.ThresholdOverride)
      ? clampNumber(subject.ThresholdOverride, 0, 1, profileThreshold)
      : profileThreshold;
    var similarity = top ? Number(top.Similarity || 0) : 0;
    var matched = !!sample && !!subject && Number(subject.Enabled || 0) === 1 && similarity >= threshold;
    var item = {
      DetectionIndex: Number(detection.Index === undefined ? detectionIndex : detection.Index),
      TrackId: safeKey(detection.TrackId, 80),
      Label: text(detection.Label),
      DetectionConfidence: round6(detection.Confidence),
      Box: publicBox(detection.Box),
      SampleId: sample ? text(sample.Id) : '',
      SubjectId: subject ? text(subject.Id) : '',
      SubjectName: subject ? text(subject.Name) : '',
      CategoryId: subject ? text(subject.CategoryId || sample.CategoryId) : '',
      CategoryName: subject ? text(subject.CategoryName || sample.CategoryName) : '',
      Similarity: round6(similarity),
      Threshold: round6(threshold),
      Matched: matched,
      Candidates: publicMatches(topMatches, sampleById, 3)
    };
    detectedItems.push(item);
    if (!bestItem || (matched && !bestItem.Matched)
        || (matched === bestItem.Matched && similarity > Number(bestItem.Similarity || 0))) bestItem = item;
  }
  if (!bestItem) {
    bestItem = {
      DetectionIndex: -1, TrackId: '', Label: '', DetectionConfidence: 0, Box: null,
      SampleId: '', SubjectId: '', SubjectName: '', CategoryId: '', CategoryName: '',
      Similarity: 0, Threshold: profileThreshold, Matched: false, Candidates: []
    };
  }
  var matchedSample = text(bestItem.SampleId) ? sampleById[text(bestItem.SampleId)] : null;
  var matchedSubject = text(bestItem.SubjectId) ? getSubject(text(bestItem.SubjectId)) : null;
  var similarity = Number(bestItem.Similarity || 0);
  var isMatched = bestItem.Matched === true;
  var stability = await stabilizeContinuousFrame(param, profile, streamSessionId, frameId, bestItem);
  if (stability && stability.Stable) {
    if (text(stability.Key) === '__unmatched__') {
      isMatched = false;
      matchedSubject = null;
      matchedSample = null;
    } else {
      var stableSubject = getSubject(text(stability.Key));
      if (stableSubject && Number(stableSubject.Enabled || 0) === 1) {
        matchedSubject = stableSubject;
        isMatched = true;
        bestItem.SubjectId = text(stableSubject.Id);
        bestItem.SubjectName = text(stableSubject.Name);
        bestItem.CategoryId = text(stableSubject.CategoryId);
        bestItem.CategoryName = text(stableSubject.CategoryName);
        bestItem.Matched = true;
      }
    }
  }
  var analysisMeta = {
    StreamSessionId: streamSessionId,
    FrameSequence: frameSequence,
    Detections: detectedItems,
    Stability: stability
  };

  if (flag(param.Continuous, false) && (!stability || !stability.Stable)) {
    var observingRow = attachAnalysis({
      RequestNo: requestNo,
      FrameId: frameId,
      Mode: mode,
      Status: 'Received',
      MatchSource: 'None',
      LocalSimilarity: round6(similarity),
      ProfileKey: text(profile.ProfileKey),
      ModelKey: text(vector.ModelKey),
      ModelVersion: text(vector.ModelVersion),
      InputFileName: image.FileName,
      InputSha256: text(V8.EncryptHelper.Sha256Hex(image.Base64)).toLowerCase(),
      ImageWidth: Number(vector.ImageWidth || 0),
      ImageHeight: Number(vector.ImageHeight || 0),
      QualityScore: Number(vector.QualityScore || 0),
      RequestedAt: DateNow('yyyy-MM-dd HH:mm:ss'),
      CompletedAt: DateNow('yyyy-MM-dd HH:mm:ss'),
      ElapsedMs: new Date().getTime() - started
    }, analysisMeta);
    var observingAdded = addRequest(observingRow);
    if (!observingAdded || Number(observingAdded.Code) !== 1) return observingAdded;
    return {
      Code: 1,
      Data: publicRequest(getRequest(requestNo) || observingRow),
      Msg: '正在进行连续帧投票，尚未形成稳定结论。'
    };
  }

  if (isMatched) {
    var retainedUpload = shouldRetainInput(profile, mode)
      ? uploadPrivateImage(image, requestNo, 'requests')
      : { Ok: true, Path: '' };
    var retainedPath = retainedUpload.Ok ? retainedUpload.Path : '';
    var localFacts = factsFromDatabase(matchedSample, matchedSubject);
    var localRow = attachAnalysis({
      RequestNo: requestNo,
      FrameId: frameId,
      Mode: mode,
      Status: 'LocalMatched',
      MatchSource: 'Database',
      SubjectId: text(matchedSubject.Id),
      SubjectName: text(matchedSubject.Name),
      CategoryId: text(matchedSubject.CategoryId || bestItem.CategoryId),
      CategoryName: text(matchedSubject.CategoryName || bestItem.CategoryName),
      LocalSimilarity: round6(similarity),
      Confidence: round6(similarity),
      FrozenState: localFacts.FrozenState,
      FreshnessPercent: localFacts.FreshnessPercent,
      AttributeSource: localFacts.AttributeSource,
      EstimatedPriceMin: localFacts.EstimatedPriceMin,
      EstimatedPriceMax: localFacts.EstimatedPriceMax,
      PriceUnit: localFacts.PriceUnit,
      Currency: localFacts.Currency,
      PriceSource: localFacts.PriceSource,
      ProfileKey: text(profile.ProfileKey),
      ModelKey: text(vector.ModelKey),
      ModelVersion: text(vector.ModelVersion),
      InputFileName: image.FileName,
      InputFilePath: retainedPath,
      InputSha256: text(V8.EncryptHelper.Sha256Hex(image.Base64)).toLowerCase(),
      ImageWidth: Number(vector.ImageWidth || 0),
      ImageHeight: Number(vector.ImageHeight || 0),
      QualityScore: Number(vector.QualityScore || 0),
      RequestedAt: DateNow('yyyy-MM-dd HH:mm:ss'),
      CompletedAt: DateNow('yyyy-MM-dd HH:mm:ss'),
      ElapsedMs: new Date().getTime() - started,
      ErrorMessage: retainedUpload.Ok ? '' : retainedUpload.Message
    }, analysisMeta);
    var localAdded = addRequest(localRow);
    if (!localAdded || Number(localAdded.Code) !== 1) return localAdded;
    var localSaved = getRequest(requestNo) || localRow;
    runHook('After', 'Recognize', {
      RequestId: requestNo,
      Mode: mode,
      Status: 'LocalMatched',
      MatchSource: 'Database',
      SubjectId: text(localRow.SubjectId)
    });
    return {
      Code: 1,
      Data: publicRequest(localSaved),
      Msg: '已匹配租户样本库。'
    };
  }

  var aiEnabled = Number(profile.AiFallbackEnabled || 0) === 1;
  if (mode === 'Face') {
    aiEnabled = aiEnabled
      && Number(profile.FaceAiFallbackEnabled || 0) === 1
      && flag(param.ConsentConfirmed, false);
  }
  if (!aiEnabled) {
    var unmatchedUpload = shouldRetainInput(profile, mode)
      ? uploadPrivateImage(image, requestNo, 'requests')
      : { Ok: true, Path: '' };
    var unmatchedRow = attachAnalysis({
      RequestNo: requestNo,
      FrameId: frameId,
      Mode: mode,
      Status: 'Unmatched',
      MatchSource: 'None',
      LocalSimilarity: round6(similarity),
      ProfileKey: text(profile.ProfileKey),
      ModelKey: text(vector.ModelKey),
      ModelVersion: text(vector.ModelVersion),
      InputFileName: image.FileName,
      InputFilePath: unmatchedUpload.Ok ? unmatchedUpload.Path : '',
      InputSha256: text(V8.EncryptHelper.Sha256Hex(image.Base64)).toLowerCase(),
      ImageWidth: Number(vector.ImageWidth || 0),
      ImageHeight: Number(vector.ImageHeight || 0),
      QualityScore: Number(vector.QualityScore || 0),
      RequestedAt: DateNow('yyyy-MM-dd HH:mm:ss'),
      CompletedAt: DateNow('yyyy-MM-dd HH:mm:ss'),
      ElapsedMs: new Date().getTime() - started,
      ErrorMessage: !unmatchedUpload.Ok ? unmatchedUpload.Message : mode === 'Face' && !flag(param.ConsentConfirmed, false)
        ? '人脸 AI 回退需要本次明确知情同意。'
        : ''
    }, analysisMeta);
    var unmatchedAdded = addRequest(unmatchedRow);
    if (!unmatchedAdded || Number(unmatchedAdded.Code) !== 1) return unmatchedAdded;
    runHook('After', 'Recognize', {
      RequestId: requestNo,
      Mode: mode,
      Status: 'Unmatched',
      MatchSource: 'None'
    });
    return {
      Code: 1,
      Data: publicRequest(getRequest(requestNo) || unmatchedRow),
      Msg: unmatchedRow.ErrorMessage || '样本库未匹配，AI 回退已关闭。'
    };
  }

  var pendingUpload = uploadPrivateImage(image, requestNo, 'pending');
  if (!pendingUpload.Ok) {
    return {
      Code: 0,
      Msg: pendingUpload.Message,
      Data: {
        ErrorCode: pendingUpload.ErrorCode,
        Retryable: true,
        Stage: 'PrivateImageUpload'
      }
    };
  }
  var pendingPath = pendingUpload.Path;
  var pendingRow = attachAnalysis({
    RequestNo: requestNo,
    FrameId: frameId,
    Mode: mode,
    Status: 'AiPending',
    MatchSource: 'None',
    LocalSimilarity: round6(similarity),
    ProfileKey: text(profile.ProfileKey),
    ModelKey: text(vector.ModelKey),
    ModelVersion: text(vector.ModelVersion),
    InputFileName: image.FileName,
    InputFilePath: pendingPath,
    InputSha256: text(V8.EncryptHelper.Sha256Hex(image.Base64)).toLowerCase(),
    ImageWidth: Number(vector.ImageWidth || 0),
    ImageHeight: Number(vector.ImageHeight || 0),
    QualityScore: Number(vector.QualityScore || 0),
    RequestedAt: DateNow('yyyy-MM-dd HH:mm:ss'),
    ElapsedMs: new Date().getTime() - started
  }, analysisMeta);
  var pendingAdded = addRequest(pendingRow);
  if (!pendingAdded || Number(pendingAdded.Code) !== 1) return pendingAdded;
  var savedPending = getRequest(requestNo) || pendingRow;
  var queued = V8.Method.ManageBackgroundTask({
    Action: 'RunApiEngine',
    TargetApiEngineKey: 'platform-vision-ai-worker',
    Param: { RequestId: requestNo },
    Title: 'AI 识别：' + requestNo,
    Options: {
      IdempotencyKey: 'vision-ai:' + requestNo,
      ConcurrencyKey: 'vision-ai:' + V8.OsClient,
      MaxAttempts: 3,
      RetryOnFailure: true
    }
  });
  if (!queued || Number(queued.Code) !== 1) {
    V8.FormEngine.UptFormData('mci_vision_request', {
      Id: text(savedPending.Id),
      Status: 'Failed',
      ErrorMessage: text(queued && queued.Msg) || 'AI 后台任务提交失败。',
      CompletedAt: DateNow('yyyy-MM-dd HH:mm:ss')
    });
    return queued || { Code: 0, Msg: 'AI 后台任务提交失败。' };
  }
  var backgroundId = text(queued.Data && (queued.Data.Id || queued.Data.TaskId));
  if (text(savedPending.Id) && backgroundId) {
    V8.FormEngine.UptFormData('mci_vision_request', {
      Id: text(savedPending.Id),
      BackgroundTaskId: backgroundId
    });
    savedPending.BackgroundTaskId = backgroundId;
  }
  runHook('After', 'Recognize', {
    RequestId: requestNo,
    Mode: mode,
    Status: 'AiPending',
    MatchSource: 'None'
  });
  return {
    Code: 1,
    Data: publicRequest(savedPending),
    Msg: '样本库未匹配，AI 模型正在异步识别。'
  };
}

async function enroll(param) {
  var subjectId = safeKey(param.SubjectId, 80);
  if (!subjectId) return { Code: 0, Msg: 'SubjectId 不能为空。' };
  var subject = getSubject(subjectId);
  if (!subject || Number(subject.Enabled || 0) !== 1) return { Code: 0, Msg: '识别对象不存在或已停用。' };
  var subjectMode = normalizeMode(subject.RecognitionMode);
  var requestedMode = normalizeMode(param.Mode);
  if (!subjectMode) return { Code: 0, Msg: '识别对象没有有效的识别模式。' };
  if (requestedMode && requestedMode !== subjectMode) {
    return { Code: 0, Msg: '样本模式必须与识别对象的识别模式一致。' };
  }
  var mode = subjectMode;
  if (mode === 'Face' && !flag(param.ConsentConfirmed, false)) {
    return { Code: 0, Msg: '录入人脸样本前必须确认已取得本人或合法授权。' };
  }
  var image = readImage(param);
  if (!image) return { Code: 0, Msg: '请提交 JPEG、PNG 或 WebP 样本图片。' };
  var profile = getProfile(param.ProfileKey);
  var modelKey = mode === 'Face' ? text(profile.FaceModelKey) : text(profile.GeneralModelKey);
  if (!modelKey) modelKey = 'builtin-visual-fingerprint-v1';
  var sampleNo = safeKey(param.SampleNo, 80) || text(V8.Method.NewUlid());
  var before = runHook('Before', 'Enroll', {
    SampleNo: sampleNo,
    SubjectId: subjectId,
    Mode: mode
  });
  if (!before || Number(before.Code) !== 1) return before || { Code: 0, Msg: '视觉样本 Hook 未返回结果。' };

  var analyzed = await analyzeVision({
    FileByteBase64: image.Base64,
    FileName: image.FileName,
    ModelKey: modelKey,
    PipelineKey: modelKey,
    Mode: mode,
    FrameId: sampleNo
  });
  if (!analyzed || Number(analyzed.Code) !== 1 || !analyzed.Data) return analyzed;
  var pipeline = analyzed.Data;
  var enrollmentDetections = rowsFromValue(pipeline.Detections);
  if (enrollmentDetections.length === 0) {
    return { Code: 0, Msg: mode === 'Face' ? '样本图片未检测到可用人脸。' : '样本图片未检测到可用目标。' };
  }
  var selectedDetection = selectEnrollmentDetection(enrollmentDetections, param.DetectionIndex);
  if (!selectedDetection || !text(selectedDetection.EmbeddingBase64)) {
    return { Code: 0, Msg: '样本目标没有生成有效视觉特征。' };
  }
  var vector = {
    EmbeddingBase64: text(selectedDetection.EmbeddingBase64),
    EmbeddingFormat: text(pipeline.EmbeddingFormat || 'microi-f32-le-v1'),
    EmbeddingDimensions: Number(selectedDetection.EmbeddingDimensions || 0),
    ModelKey: text(pipeline.PipelineKey || modelKey),
    ModelVersion: text(pipeline.PipelineVersion),
    QualityScore: Number(pipeline.QualityScore || 0),
    Warnings: pipeline.Warnings || []
  };
  var protectedEmbedding = protectEmbedding(vector.EmbeddingBase64);
  if (!protectedEmbedding) return { Code: 0, Msg: '视觉特征向量保护失败，样本未写入。' };
  var privateUpload = uploadPrivateImage(image, sampleNo, 'samples/' + mode.toLowerCase());
  if (!privateUpload.Ok) {
    return {
      Code: 0,
      Msg: privateUpload.Message,
      Data: {
        ErrorCode: privateUpload.ErrorCode,
        Retryable: true,
        Stage: 'PrivateSampleUpload'
      }
    };
  }
  var privatePath = privateUpload.Path;
  var samplePrice = priceSnapshot(param, subject);
  var added = V8.FormEngine.AddFormData('mci_vision_sample', {
    SampleNo: sampleNo,
    SubjectId: text(subject.Id),
    SubjectName: text(subject.Name),
    CategoryId: text(subject.CategoryId),
    CategoryName: text(subject.CategoryName),
    Mode: mode,
    ImagePath: privatePath,
    OriginalFileName: image.FileName,
    EmbeddingBase64: protectedEmbedding,
    EmbeddingFormat: text(vector.EmbeddingFormat),
    EmbeddingDimensions: Number(vector.EmbeddingDimensions || 0),
    ModelKey: text(vector.ModelKey),
    ModelVersion: text(vector.ModelVersion),
    QualityScore: Number(vector.QualityScore || 0),
    Status: 'Ready',
    Source: text(param.Source || 'Manual'),
    FrozenState: normalizeFrozenState(param.FrozenState),
    FreshnessPercent: nullableNumber(param.FreshnessPercent, 0, 100),
    EstimatedPriceMin: samplePrice.EstimatedPriceMin,
    EstimatedPriceMax: samplePrice.EstimatedPriceMax,
    PriceUnit: samplePrice.PriceUnit,
    Currency: samplePrice.Currency,
    SourceRequestId: safeKey(param.SourceRequestId, 80),
    EnrolledAt: DateNow('yyyy-MM-dd HH:mm:ss')
  });
  if (!added || Number(added.Code) !== 1) return added;
  // SampleNo 是平台自动编号字段，AddFormData 会用最终编号覆盖调用方提供的
  // 幂等/帧标识。必须以实际持久化返回值为准，避免返回空 Id 或不存在的编号。
  var saved = added.Data || {};
  var persistedSampleNo = text(saved.SampleNo) || sampleNo;
  if (!text(saved.Id)) saved = getSample(persistedSampleNo) || saved;
  runHook('After', 'Enroll', {
    SampleNo: persistedSampleNo,
    SampleId: text(saved.Id),
    SubjectId: subjectId,
    Mode: mode,
    Status: 'Ready'
  });
  return {
    Code: 1,
    Data: {
      Id: text(saved.Id),
      SampleNo: persistedSampleNo,
      SubjectId: text(subject.Id),
      SubjectName: text(subject.Name),
      CategoryName: text(subject.CategoryName),
      Mode: mode,
      ModelKey: text(vector.ModelKey),
      ModelVersion: text(vector.ModelVersion),
      QualityScore: Number(vector.QualityScore || 0),
      Status: 'Ready',
      FrozenState: normalizeFrozenState(param.FrozenState),
      FreshnessPercent: nullableNumber(param.FreshnessPercent, 0, 100),
      EstimatedPriceMin: samplePrice.EstimatedPriceMin,
      EstimatedPriceMax: samplePrice.EstimatedPriceMax,
      PriceUnit: samplePrice.PriceUnit,
      Currency: samplePrice.Currency,
      DetectionIndex: Number(selectedDetection.Index || 0),
      DetectionCount: enrollmentDetections.length,
      Warnings: vector.Warnings || []
    },
    Msg: '视觉样本录入成功。'
  };
}

async function correct(param) {
  var requestNo = safeKey(param.RequestId || param.RequestNo, 80);
  var subjectId = safeKey(param.SubjectId, 80);
  if (!requestNo) return { Code: 0, Msg: 'RequestId 不能为空。' };
  if (!subjectId) return { Code: 0, Msg: '请选择修正后的识别对象。' };
  var request = getRequest(requestNo);
  if (!request) return { Code: 2, Msg: '识别记录不存在。' };
  if (text(request.Status) === 'Received' || text(request.Status) === 'AiPending') {
    return { Code: 0, Msg: '识别仍在处理中，请等待结果后再修正。' };
  }
  var subject = getSubject(subjectId);
  if (!subject || Number(subject.Enabled || 0) !== 1) return { Code: 0, Msg: '修正对象不存在或已停用。' };
  if (normalizeMode(subject.RecognitionMode) !== normalizeMode(request.Mode)) {
    return { Code: 0, Msg: '修正对象与本次识别模式不一致。' };
  }
  if (text(request.Mode) === 'Face' && !flag(param.ConsentConfirmed, false)) {
    return { Code: 0, Msg: '修正人脸识别前必须确认已取得本人或其它合法授权。' };
  }
  var saveAsSample = flag(param.SaveAsSample, true);
  if (saveAsSample && !text(request.InputFilePath)) {
    return { Code: 0, Msg: '本次识别画面未保留，无法写入样本；可以取消“同时存入样本”后仅修正记录。' };
  }
  var before = runHook('Before', 'Correct', {
    RequestId: requestNo,
    SubjectId: subjectId,
    Mode: text(request.Mode),
    SaveAsSample: saveAsSample
  });
  if (!before || Number(before.Code) !== 1) return before || { Code: 0, Msg: '视觉纠错 Hook 未返回结果。' };

  var savedSample = null;
  if (saveAsSample) {
    savedSample = getSampleBySourceRequest(requestNo, subjectId);
    if (!savedSample) {
      var bytesResult = await V8.HDFS.GetPrivateFileByte({
        FilePathName: text(request.InputFilePath),
        Limit: true
      });
      if (!bytesResult || Number(bytesResult.Code) !== 1 || !bytesResult.Data) {
        return { Code: 0, Msg: text(bytesResult && bytesResult.Msg) || '读取历史识别画面失败，未写入样本。' };
      }
      var enrolled = await enroll({
        SubjectId: subjectId,
        Mode: text(request.Mode),
        FileName: text(request.InputFileName || 'vision-correction.jpg'),
        FileByteBase64: System.Convert.ToBase64String(bytesResult.Data),
        ConsentConfirmed: text(request.Mode) === 'Face' && flag(param.ConsentConfirmed, false),
        Source: 'Correction',
        SourceRequestId: requestNo,
        FrozenState: param.FrozenState,
        FreshnessPercent: param.FreshnessPercent,
        EstimatedPriceMin: param.EstimatedPriceMin,
        EstimatedPriceMax: param.EstimatedPriceMax,
        PriceUnit: param.PriceUnit,
        Currency: param.Currency
      });
      if (!enrolled || Number(enrolled.Code) !== 1 || !enrolled.Data) return enrolled;
      savedSample = enrolled.Data;
    }
  }

  var frozenState = hasValue(param.FrozenState) ? normalizeFrozenState(param.FrozenState) : normalizeFrozenState(request.FrozenState);
  var freshness = hasValue(param.FreshnessPercent)
    ? nullableNumber(param.FreshnessPercent, 0, 100)
    : nullableNumber(request.FreshnessPercent, 0, 100);
  var manualAttributes = frozenState !== 'Unknown' || freshness !== null;
  var correctedPrice = priceSnapshot(param, subject, request);
  var manualPrice = hasValue(param.EstimatedPriceMin) || hasValue(param.EstimatedPriceMax)
    || hasValue(param.PriceUnit) || hasValue(param.Currency);
  var correctedAt = DateNow('yyyy-MM-dd HH:mm:ss');
  var update = {
    Id: text(request.Id),
    Status: 'Corrected',
    MatchSource: 'Manual',
    OriginalMatchSource: text(request.OriginalMatchSource || request.MatchSource || 'None'),
    SubjectId: text(subject.Id),
    SubjectName: text(subject.Name),
    CategoryId: text(subject.CategoryId),
    CategoryName: text(subject.CategoryName),
    Confidence: 1,
    FrozenState: frozenState,
    FreshnessPercent: freshness,
    AttributeSource: manualAttributes ? 'Manual' : text(request.AttributeSource || 'None'),
    EstimatedPriceMin: correctedPrice.EstimatedPriceMin,
    EstimatedPriceMax: correctedPrice.EstimatedPriceMax,
    PriceUnit: correctedPrice.PriceUnit,
    Currency: correctedPrice.Currency,
    PriceSource: manualPrice ? 'Manual' : correctedPrice.HasPrice ? 'Database' : text(request.PriceSource || 'None'),
    CorrectionStatus: savedSample ? 'Sampled' : 'Corrected',
    CorrectionNote: cleanText(param.CorrectionNote, 500),
    CorrectedAt: correctedAt,
    CorrectedBy: cleanText(visionUser.Name || visionUser.Account || visionUser.Id, 100),
    SavedSampleId: text(savedSample && savedSample.Id),
    CompletedAt: correctedAt,
    ErrorMessage: ''
  };
  var saved = V8.FormEngine.UptFormData('mci_vision_request', update);
  if (!saved || Number(saved.Code) !== 1) return saved;
  runHook('After', 'Correct', {
    RequestId: requestNo,
    SubjectId: subjectId,
    Mode: text(request.Mode),
    SaveAsSample: saveAsSample,
    SampleId: text(savedSample && savedSample.Id)
  });
  var corrected = getRequest(requestNo) || update;
  return {
    Code: 1,
    Data: publicRequest(corrected),
    Msg: savedSample ? '识别结果已修正，并已将当前画面写入样本库。' : '识别结果已修正。'
  };
}

function getBootstrap() {
  var capabilities = V8.Vision.GetCapabilities();
  if (!capabilities || Number(capabilities.Code) !== 1) return capabilities;
  var captureConfig=captureSettings();
  return {
    Code: 1,
    Data: {
      Profile: publicProfile(getProfile()),
      Capabilities: capabilities.Data,
      CanCaptureFaces:captureConfig.CanCaptureFaces,
      CaptureAuthorization:captureConfig.CaptureAuthorization,
      ExampleVideos:captureConfig.ExampleVideos,
      Dashboard: dashboardData(),
      Recent: recentRows(12)
    }
  };
}

function getCapabilities() {
  var result = V8.Vision.GetCapabilities();
  if (!result || Number(result.Code) !== 1) return result;
  return { Code: 1, Data: { Profile: publicProfile(getProfile()), Capabilities: result.Data } };
}

function getDashboard() {
  return { Code: 1, Data: dashboardData() };
}

function getRecent(param) {
  return { Code: 1, Data: recentRows(clampInteger(param.PageSize, 1, 50, 20)) };
}

function getResult(param) {
  var requestNo = safeKey(param.RequestId || param.RequestNo, 80);
  if (!requestNo) return { Code: 0, Msg: 'RequestId 不能为空。' };
  var row = getRequest(requestNo);
  if (!row) return { Code: 2, Msg: '识别请求不存在。' };
  return { Code: 1, Data: publicRequest(row) };
}

function getSubjects(param) {
  var mode = normalizeMode(param.Mode) || '';
  var where = [['Enabled', '=', 1]];
  if (mode) where.push(['AND', 'RecognitionMode', '=', mode]);
  var result = V8.FormEngine.GetTableData('mci_vision_subject', {
    _Where: where,
    _SelectFields: [
      'Id', 'ObjectNo', 'Name', 'CategoryId', 'CategoryName', 'ObjectType', 'RecognitionMode', 'ReviewRequired',
      'DefaultPriceMin', 'DefaultPriceMax', 'PriceUnit', 'Currency'
    ],
    _OrderBy: 'Name',
    _OrderByType: 'ASC',
    _PageIndex: 1,
    _PageSize: 200
  });
  if (!result || Number(result.Code) !== 1) return result;
  return { Code: 1, Data: rows(result) };
}

function dashboardData() {
  return {
    SubjectCount: tableCount('mci_vision_subject', [['Enabled', '=', 1]]),
    SampleCount: tableCount('mci_vision_sample', [['Status', '=', 'Ready']]),
    PendingCount: tableCount('mci_vision_request', [['Status', '=', 'AiPending']]),
    TodayCount: tableCount('mci_vision_request', [['CreateTime', 'StartLike', DateNow('yyyy-MM-dd')]])
  };
}

function recentRows(pageSize) {
  var result = V8.FormEngine.GetTableData('mci_vision_request', {
    _SelectFields: [
      'Id', 'RequestNo', 'FrameId', 'StreamSessionId', 'FrameSequence', 'Mode', 'Status', 'MatchSource', 'SubjectId', 'SubjectName',
      'CategoryId', 'CategoryName', 'LocalSimilarity', 'Confidence', 'AiLabel', 'AiCategory',
      'AiDescription', 'AiCandidates', 'FrozenState', 'FreshnessPercent', 'AttributeSource',
      'EstimatedPriceMin', 'EstimatedPriceMax', 'PriceUnit', 'Currency', 'PriceSource',
      'OriginalMatchSource', 'CorrectionStatus', 'CorrectionNote', 'CorrectedAt', 'CorrectedBy', 'SavedSampleId',
      'ModelKey', 'ModelVersion', 'QualityScore', 'BackgroundTaskId', 'InputFileName', 'InputFilePath',
      'RequestedAt', 'CompletedAt', 'ElapsedMs', 'DetectionsJson', 'StabilityJson', 'ErrorMessage', 'CreateTime'
    ],
    _OrderBy: 'CreateTime',
    _OrderByType: 'DESC',
    _PageIndex: 1,
    _PageSize: pageSize
  });
  if (!result || Number(result.Code) !== 1) return [];
  var data = rows(result);
  var output = [];
  for (var i = 0; i < data.length; i++) output.push(publicRequest(data[i]));
  return output;
}

function getProfile(profileKey) {
  var where = [['Enabled', '=', 1]];
  if (text(profileKey)) where.push(['AND', 'ProfileKey', '=', safeKey(profileKey, 80)]);
  else where.push(['AND', 'IsDefault', '=', 1]);
  var result = V8.FormEngine.GetFormData('mci_vision_profile', {
    _Where: where,
    _SelectFields: [
      'Id', 'ProfileKey', 'Name', 'GeneralModelKey', 'FaceModelKey', 'GeneralThreshold', 'FaceThreshold',
      'TopK', 'CandidateLimit', 'HnswEfSearch', 'FrameIntervalMs', 'MinQualityScore',
      'TemporalWindowSize', 'TemporalMinimumVotes', 'TemporalMinimumConfidence', 'AiFallbackEnabled',
      'FaceAiFallbackEnabled', 'AiModelId', 'AiModelName', 'AiPrompt', 'RetainInputDays',
      'RetainFaceInput', 'IsDefault', 'Enabled'
    ]
  });
  if (result && Number(result.Code) === 1 && result.Data) return result.Data;
  return defaultProfile();
}

function defaultProfile() {
  return {
    ProfileKey: 'default',
    Name: '默认识别策略',
    GeneralModelKey: 'builtin-visual-fingerprint-v1',
    FaceModelKey: 'builtin-visual-fingerprint-v1',
    GeneralThreshold: 0.82,
    FaceThreshold: 0.86,
    TopK: 5,
    CandidateLimit: 1000,
    HnswEfSearch: 80,
    FrameIntervalMs: 1800,
    MinQualityScore: 0.05,
    TemporalWindowSize: 5,
    TemporalMinimumVotes: 3,
    TemporalMinimumConfidence: 0.55,
    AiFallbackEnabled: 1,
    FaceAiFallbackEnabled: 1,
    RetainInputDays: 7,
    RetainFaceInput: 0,
    IsDefault: 1,
    Enabled: 1
  };
}

function publicProfile(profile) {
  return {
    ProfileKey: text(profile.ProfileKey),
    Name: text(profile.Name),
    GeneralModelKey: text(profile.GeneralModelKey),
    FaceModelKey: text(profile.FaceModelKey),
    GeneralThreshold: Number(profile.GeneralThreshold || 0.82),
    FaceThreshold: Number(profile.FaceThreshold || 0.86),
    TopK: Number(profile.TopK || 5),
    CandidateLimit: Number(profile.CandidateLimit || 1000),
    HnswEfSearch: Number(profile.HnswEfSearch || 80),
    FrameIntervalMs: Number(profile.FrameIntervalMs || 1800),
    MinQualityScore: Number(profile.MinQualityScore || 0.05),
    TemporalWindowSize: Number(profile.TemporalWindowSize || 5),
    TemporalMinimumVotes: Number(profile.TemporalMinimumVotes || 3),
    TemporalMinimumConfidence: Number(profile.TemporalMinimumConfidence || 0.55),
    AiFallbackEnabled: Number(profile.AiFallbackEnabled || 0),
    FaceAiFallbackEnabled: Number(profile.FaceAiFallbackEnabled || 0),
    AiModelName: text(profile.AiModelName),
    RetainInputDays: Number(profile.RetainInputDays || 0),
    RetainFaceInput: Number(profile.RetainFaceInput || 0)
  };
}

function getSubject(id) {
  if (!text(id)) return null;
  var result = V8.FormEngine.GetFormData('mci_vision_subject', {
    Id: id,
    _SelectFields: [
      'Id', 'ObjectNo', 'Name', 'CategoryId', 'CategoryName', 'ObjectType', 'RecognitionMode',
      'ThresholdOverride', 'ReviewRequired', 'DefaultPriceMin', 'DefaultPriceMax', 'PriceUnit', 'Currency', 'Enabled'
    ]
  });
  return result && Number(result.Code) === 1 ? result.Data : null;
}

function getSample(sampleNo) {
  var result = V8.FormEngine.GetFormData('mci_vision_sample', {
    _Where: [['SampleNo', '=', sampleNo]],
    _SelectFields: [
      'Id', 'SampleNo', 'SubjectId', 'SubjectName', 'CategoryName', 'Mode', 'ModelKey', 'ModelVersion',
      'QualityScore', 'Status', 'FrozenState', 'FreshnessPercent', 'EstimatedPriceMin', 'EstimatedPriceMax',
      'PriceUnit', 'Currency', 'SourceRequestId'
    ]
  });
  return result && Number(result.Code) === 1 ? result.Data : null;
}

function getSampleBySourceRequest(requestNo, subjectId) {
  var result = V8.FormEngine.GetFormData('mci_vision_sample', {
    _Where: [
      ['SourceRequestId', '=', requestNo],
      ['AND', 'SubjectId', '=', subjectId],
      ['AND', 'Status', '=', 'Ready']
    ],
    _SelectFields: [
      'Id', 'SampleNo', 'SubjectId', 'SubjectName', 'CategoryName', 'Mode', 'ModelKey', 'ModelVersion',
      'QualityScore', 'Status', 'FrozenState', 'FreshnessPercent', 'EstimatedPriceMin', 'EstimatedPriceMax',
      'PriceUnit', 'Currency', 'SourceRequestId'
    ]
  });
  return result && Number(result.Code) === 1 ? result.Data : null;
}

function getRequest(requestNo) {
  var result = V8.FormEngine.GetFormData('mci_vision_request', {
    _Where: [['RequestNo', '=', requestNo]],
    _SelectFields: [
      'Id', 'RequestNo', 'FrameId', 'StreamSessionId', 'FrameSequence', 'Mode', 'Status', 'MatchSource', 'SubjectId', 'SubjectName',
      'CategoryId', 'CategoryName', 'LocalSimilarity', 'Confidence', 'AiLabel', 'AiCategory',
      'AiDescription', 'AiCandidates', 'FrozenState', 'FreshnessPercent', 'AttributeSource',
      'EstimatedPriceMin', 'EstimatedPriceMax', 'PriceUnit', 'Currency', 'PriceSource',
      'OriginalMatchSource', 'CorrectionStatus', 'CorrectionNote', 'CorrectedAt', 'CorrectedBy', 'SavedSampleId',
      'ModelKey', 'ModelVersion', 'QualityScore', 'BackgroundTaskId', 'InputFileName', 'InputFilePath',
      'RequestedAt', 'CompletedAt', 'ElapsedMs', 'DetectionsJson', 'StabilityJson', 'ErrorMessage', 'CreateTime'
    ]
  });
  return result && Number(result.Code) === 1 ? result.Data : null;
}

function publicRequest(row) {
  row = row || {};
  var status = text(row.Status);
  return {
    Id: text(row.Id),
    RequestId: text(row.RequestNo),
    FrameId: text(row.FrameId),
    StreamSessionId: text(row.StreamSessionId),
    FrameSequence: Number(row.FrameSequence || 0),
    Mode: text(row.Mode),
    Status: status,
    MatchSource: text(row.MatchSource || 'None'),
    DatabaseMatched: text(row.MatchSource) === 'Database',
    AiPending: status === 'AiPending',
    Subject: text(row.SubjectId) ? {
      Id: text(row.SubjectId),
      Name: text(row.SubjectName),
      CategoryId: text(row.CategoryId),
      CategoryName: text(row.CategoryName)
    } : null,
    LocalSimilarity: Number(row.LocalSimilarity || 0),
    Confidence: Number(row.Confidence || 0),
    Ai: text(row.AiLabel) ? {
      Label: text(row.AiLabel),
      Category: text(row.AiCategory),
      Description: text(row.AiDescription),
      Candidates: parseJson(row.AiCandidates, [])
    } : null,
    FrozenState: normalizeFrozenState(row.FrozenState),
    FreshnessPercent: nullableNumber(row.FreshnessPercent, 0, 100),
    AttributeSource: text(row.AttributeSource || 'None'),
    EstimatedPriceMin: nullableNumber(row.EstimatedPriceMin, 0, 100000000),
    EstimatedPriceMax: nullableNumber(row.EstimatedPriceMax, 0, 100000000),
    PriceUnit: text(row.PriceUnit),
    Currency: text(row.Currency || 'CNY'),
    PriceSource: text(row.PriceSource || 'None'),
    OriginalMatchSource: text(row.OriginalMatchSource),
    CorrectionStatus: text(row.CorrectionStatus || 'None'),
    CorrectionNote: text(row.CorrectionNote),
    CorrectedAt: text(row.CorrectedAt),
    CorrectedBy: text(row.CorrectedBy),
    SavedSampleId: text(row.SavedSampleId),
    HasImage: !!text(row.InputFilePath),
    ImageUrl: privateImageUrl(text(row.InputFilePath)),
    ModelKey: text(row.ModelKey),
    ModelVersion: text(row.ModelVersion),
    QualityScore: Number(row.QualityScore || 0),
    BackgroundTaskId: text(row.BackgroundTaskId),
    RequestedAt: text(row.RequestedAt || row.CreateTime),
    CompletedAt: text(row.CompletedAt),
    ElapsedMs: Number(row.ElapsedMs || 0),
    DetectedItems: parseJson(row.DetectionsJson, []),
    Stability: parseJson(row.StabilityJson, null),
    ErrorMessage: text(row.ErrorMessage)
  };
}

function addRequest(row) {
  return V8.FormEngine.AddFormData('mci_vision_request', row);
}

async function stabilizeContinuousFrame(param, profile, streamSessionId, frameId, item) {
  if (!flag(param.Continuous, false) || !streamSessionId) return null;
  var windowSize = clampInteger(profile.TemporalWindowSize, 2, 30, 5);
  var minimumVotes = clampInteger(profile.TemporalMinimumVotes, 1, windowSize, 3);
  var minimumConfidence = clampNumber(profile.TemporalMinimumConfidence, 0, 1, 0.55);
  var trackId = safeKey(item.TrackId, 80) || 'primary';
  var cacheKey = 'Microi:' + V8.OsClient + ':Vision:Vote:' + streamSessionId + ':' + trackId;
  var observations = parseJson(V8.Cache.Get(cacheKey), []);
  if (!observations || typeof observations.length !== 'number') observations = [];
  var matched = item.Matched === true && text(item.SubjectId);
  observations.push({
    FrameId: frameId,
    TrackId: trackId,
    Key: matched ? text(item.SubjectId) : '__unmatched__',
    Name: matched ? text(item.SubjectName) : '未匹配',
    Confidence: round6(matched
      ? clampNumber(item.Similarity, 0, 1, 0)
      : Math.max(minimumConfidence, 1 - clampNumber(item.Similarity, 0, 1, 0))),
    TimestampMilliseconds: new Date().getTime()
  });
  while (observations.length > windowSize) observations.shift();
  V8.Cache.Set(cacheKey, JSON.stringify(observations), 120);
  var voted = await stabilizeVision({
    Observations: observations,
    MinimumVotes: minimumVotes,
    WindowSize: windowSize,
    MinimumAverageConfidence: minimumConfidence
  });
  if (!voted || Number(voted.Code) !== 1 || !voted.Data) {
    throw new Error(text(voted && voted.Msg) || '连续帧投票失败。');
  }
  var data = voted.Data || {};
  var voteCount = clampInteger(
    data.Votes != null ? data.Votes : data.VoteCount,
    0,
    windowSize,
    0);
  var windowCount = clampInteger(
    data.WindowSize != null ? data.WindowSize : data.WindowCount,
    0,
    windowSize,
    observations.length);
  var confidence = round6(clampNumber(
    data.Confidence != null ? data.Confidence : data.AverageConfidence,
    0,
    1,
    0));
  return {
    Stable: flag(data.Stable, false),
    Key: text(data.Key),
    Name: text(data.Name),
    Votes: voteCount,
    RequiredVotes: minimumVotes,
    WindowSize: windowCount,
    Confidence: confidence,
    VoteCount: voteCount,
    WindowCount: windowCount,
    AverageConfidence: confidence
  };
}

// v1.1.0 应用可以先于平台 NuGet 运行时发布。以下三层兼容只在旧宿主缺少新增原子
// 方法时启用；实际推理错误仍原样返回，不会被静默降级。平台升级后自动走完整流水线。
async function analyzeVision(param) {
  if (hasVisionMethod('Analyze')) return await V8.Vision.Analyze(param);
  var extracted = await V8.Vision.Extract({
    FileByteBase64: param.FileByteBase64,
    FileName: param.FileName,
    ModelKey: param.ModelKey,
    Mode: param.Mode,
    FrameId: param.FrameId
  });
  if (!extracted || Number(extracted.Code) !== 1 || !extracted.Data) return extracted;
  var source = extracted.Data;
  var detections = rowsFromValue(source.Detections);
  if (detections.length === 0 && text(source.EmbeddingBase64)) {
    detections = [{
      Index: 0,
      ClassId: -1,
      TrackId: '',
      Label: '',
      Confidence: Number(source.QualityScore || 0),
      Box: { X: 0, Y: 0, Width: 1, Height: 1 },
      Landmarks: [],
      MaskRle: [],
      MaskWidth: 0,
      MaskHeight: 0,
      EmbeddingBase64: text(source.EmbeddingBase64),
      EmbeddingDimensions: Number(source.EmbeddingDimensions || 0)
    }];
  }
  return {
    Code: 1,
    Data: {
      TraceId: text(source.TraceId),
      FrameId: text(source.FrameId || param.FrameId),
      StreamSessionId: text(param.StreamSessionId),
      FrameSequence: Number(param.FrameSequence || 0),
      PipelineKey: text(source.ModelKey || param.ModelKey),
      PipelineVersion: text(source.ModelVersion),
      Provider: text(source.Provider),
      Mode: text(source.Mode || param.Mode),
      EmbeddingFormat: text(source.EmbeddingFormat || 'microi-f32-le-v1'),
      ImageWidth: Number(source.ImageWidth || 0),
      ImageHeight: Number(source.ImageHeight || 0),
      QualityScore: Number(source.QualityScore || 0),
      DetectionMilliseconds: 0,
      EmbeddingMilliseconds: Number(source.ElapsedMilliseconds || 0),
      ElapsedMilliseconds: Number(source.ElapsedMilliseconds || 0),
      Detections: detections,
      Warnings: rowsFromValue(source.Warnings).concat(['HostRuntimeCompatibilityMode'])
    },
    Msg: text(extracted.Msg)
  };
}

async function searchVision(param) {
  if (hasVisionMethod('Search')) return await V8.Vision.Search(param);
  var compared = await V8.Vision.CompareBatch({
    QueryEmbeddingBase64: param.QueryEmbeddingBase64,
    Candidates: param.Candidates,
    Threshold: param.Threshold,
    TopK: param.TopK
  });
  if (!compared || Number(compared.Code) !== 1 || !compared.Data) return compared;
  compared.Data.Algorithm = 'ExactCosineCompatibility';
  compared.Data.CacheHit = false;
  compared.Data.ElapsedMilliseconds = Number(compared.Data.ElapsedMilliseconds || 0);
  return compared;
}

async function stabilizeVision(param) {
  if (hasVisionMethod('Stabilize')) return await V8.Vision.Stabilize(param);
  var observations = rowsFromValue(param.Observations);
  var windowSize = clampInteger(param.WindowSize, 1, 30, 5);
  var minimumVotes = clampInteger(param.MinimumVotes, 1, windowSize, 3);
  var minimumAverage = clampNumber(param.MinimumAverageConfidence, 0, 1, 0.55);
  var first = Math.max(0, observations.length - windowSize);
  var groups = {};
  for (var i = first; i < observations.length; i++) {
    var observation = observations[i] || {};
    var key = text(observation.Key);
    if (!key) continue;
    var group = groups[key] || { Key: key, Name: text(observation.Name), TrackId: text(observation.TrackId), Count: 0, Total: 0 };
    group.Count++;
    group.Total += clampNumber(observation.Confidence, 0, 1, 0);
    groups[key] = group;
  }
  var winner = null;
  for (var groupKey in groups) {
    if (!Object.prototype.hasOwnProperty.call(groups, groupKey)) continue;
    var candidate = groups[groupKey];
    if (!winner || candidate.Count > winner.Count
        || (candidate.Count === winner.Count && candidate.Total > winner.Total)) winner = candidate;
  }
  var windowCount = Math.min(windowSize, observations.length);
  var average = winner && winner.Count ? winner.Total / winner.Count : 0;
  return {
    Code: 1,
    Data: {
      Stable: !!winner && winner.Count >= minimumVotes && average >= minimumAverage,
      TrackId: winner ? winner.TrackId : '',
      Key: winner ? winner.Key : '',
      Name: winner ? winner.Name : '',
      VoteCount: winner ? winner.Count : 0,
      WindowCount: windowCount,
      AverageConfidence: round6(average),
      VoteRatio: windowCount > 0 && winner ? round6(winner.Count / windowCount) : 0
    },
    Msg: '旧宿主兼容模式使用接口引擎连续帧投票。'
  };
}

function hasVisionMethod(name) {
  try {
    return !!V8.Vision && typeof V8.Vision[name] === 'function';
  } catch (e) {
    return false;
  }
}

function attachAnalysis(row, meta) {
  row = row || {};
  meta = meta || {};
  row.StreamSessionId = text(meta.StreamSessionId);
  row.FrameSequence = Number(meta.FrameSequence || 0);
  row.DetectionsJson = JSON.stringify(meta.Detections || []);
  row.StabilityJson = meta.Stability ? JSON.stringify(meta.Stability) : '';
  return row;
}

function factsFromDatabase(sample, subject) {
  sample = sample || {};
  subject = subject || {};
  var frozenState = normalizeFrozenState(sample.FrozenState);
  var freshness = nullableNumber(sample.FreshnessPercent, 0, 100);
  var price = priceSnapshot(sample, subject);
  return {
    FrozenState: frozenState,
    FreshnessPercent: freshness,
    AttributeSource: frozenState !== 'Unknown' || freshness !== null ? 'Database' : 'None',
    EstimatedPriceMin: price.EstimatedPriceMin,
    EstimatedPriceMax: price.EstimatedPriceMax,
    PriceUnit: price.PriceUnit,
    Currency: price.Currency,
    PriceSource: price.HasPrice ? 'Database' : 'None'
  };
}

function priceSnapshot(primary, subject, fallback) {
  primary = primary || {};
  subject = subject || {};
  fallback = fallback || {};
  var minimum = hasValue(primary.EstimatedPriceMin)
    ? nullableNumber(primary.EstimatedPriceMin, 0, 100000000)
    : hasValue(subject.DefaultPriceMin)
      ? nullableNumber(subject.DefaultPriceMin, 0, 100000000)
      : nullableNumber(fallback.EstimatedPriceMin, 0, 100000000);
  var maximum = hasValue(primary.EstimatedPriceMax)
    ? nullableNumber(primary.EstimatedPriceMax, 0, 100000000)
    : hasValue(subject.DefaultPriceMax)
      ? nullableNumber(subject.DefaultPriceMax, 0, 100000000)
      : nullableNumber(fallback.EstimatedPriceMax, 0, 100000000);
  if (minimum !== null && maximum !== null && minimum > maximum) {
    var swap = minimum;
    minimum = maximum;
    maximum = swap;
  }
  var unit = cleanText(primary.PriceUnit, 30) || cleanText(subject.PriceUnit, 30) || cleanText(fallback.PriceUnit, 30);
  var currency = cleanText(primary.Currency, 10) || cleanText(subject.Currency, 10) || cleanText(fallback.Currency, 10) || 'CNY';
  return {
    EstimatedPriceMin: minimum,
    EstimatedPriceMax: maximum,
    PriceUnit: unit,
    Currency: currency,
    HasPrice: minimum !== null || maximum !== null
  };
}

function privateImageUrl(path) {
  if (!text(path)) return '';
  try {
    var result = V8.Method.GetPrivateFileUrl({
      OsClient: V8.OsClient,
      FilePathName: path,
      Limit: true
    });
    if (!result || Number(result.Code) !== 1 || !result.Data) return '';
    var data = result.Data;
    return typeof data === 'string'
      ? text(data)
      : text(data.Url || data.url || data.FileUrl || data.Path);
  } catch (e) {
    return '';
  }
}

function publicBox(box) {
  if (!box) return null;
  return {
    X: round6(clampNumber(box.X, 0, 1, 0)),
    Y: round6(clampNumber(box.Y, 0, 1, 0)),
    Width: round6(clampNumber(box.Width, 0, 1, 0)),
    Height: round6(clampNumber(box.Height, 0, 1, 0))
  };
}

function publicRawDetections(value) {
  var source = rowsFromValue(value);
  var result = [];
  for (var i = 0; i < source.length; i++) {
    var item = source[i] || {};
    result.push({
      DetectionIndex: Number(item.Index === undefined ? i : item.Index),
      TrackId: safeKey(item.TrackId, 80),
      Label: text(item.Label),
      DetectionConfidence: round6(item.Confidence),
      Box: publicBox(item.Box),
      SampleId: '', SubjectId: '', SubjectName: '', CategoryId: '', CategoryName: '',
      Similarity: 0, Threshold: 0, Matched: false, Candidates: []
    });
  }
  return result;
}

function publicMatches(matches, sampleById, maximum) {
  var source = rowsFromValue(matches);
  var result = [];
  var limit = Math.min(source.length, maximum || 3);
  for (var i = 0; i < limit; i++) {
    var match = source[i] || {};
    var sample = sampleById[text(match.Key)] || {};
    result.push({
      SampleId: text(sample.Id),
      SubjectId: text(sample.SubjectId),
      SubjectName: text(sample.SubjectName),
      CategoryId: text(sample.CategoryId),
      CategoryName: text(sample.CategoryName),
      Similarity: round6(match.Similarity)
    });
  }
  return result;
}

function selectEnrollmentDetection(detections, requestedIndex) {
  var source = rowsFromValue(detections);
  if (source.length === 0) return null;
  if (requestedIndex !== null && requestedIndex !== undefined && text(requestedIndex) !== '') {
    var exact = Number(requestedIndex);
    for (var i = 0; i < source.length; i++) {
      if (Number(source[i].Index === undefined ? i : source[i].Index) === exact) return source[i];
    }
    return null;
  }
  var best = source[0];
  var bestScore = -1;
  for (var j = 0; j < source.length; j++) {
    var box = source[j].Box || {};
    var area = clampNumber(box.Width, 0, 1, 0) * clampNumber(box.Height, 0, 1, 0);
    var score = clampNumber(source[j].Confidence, 0, 1, 0) * 0.8 + Math.sqrt(area) * 0.2;
    if (score > bestScore) { best = source[j]; bestScore = score; }
  }
  return best;
}

function rowsFromValue(value) {
  if (!value) return [];
  var data = value.List || value;
  return typeof data.length === 'number' ? data : [];
}

function runHook(stage, action, metadata) {
  var payload = {
    SourceApiEngineKey: 'platform-vision-runtime',
    Stage: stage,
    Action: action
  };
  metadata = metadata || {};
  for (var key in metadata) {
    if (Object.prototype.hasOwnProperty.call(metadata, key)) payload[key] = metadata[key];
  }
  var result = V8.ApiEngine.Run('platform-vision-custom-hook', payload);
  // Correct 是 v1.2.0 新增动作；CreateIfMissing 扩展点不会覆盖租户旧代码。
  // 仅兼容旧版默认 Hook 的精确“不支持动作”响应，其它租户拒绝或异常仍按原样生效。
  if (action === 'Correct' && result && Number(result.Code) !== 1
      && text(result.Msg) === '不支持的视觉 Hook 动作。') {
    return { Code: 1, Data: { LegacyHookCompatible: true, Stage: stage, Action: action } };
  }
  return result;
}

function readImage(param) {
  var base64 = text(param.FileByteBase64 || param.ImageBase64 || param.DataUrl);
  var fileName = safeFileName(param.FileName || 'vision-frame.jpg');
  if (!base64 && V8.FilesByteBase64) {
    var keys = Object.keys(V8.FilesByteBase64);
    if (keys.length > 0) {
      fileName = safeFileName(keys[0]);
      base64 = text(V8.FilesByteBase64[keys[0]]);
    }
  }
  var comma = base64.indexOf(',');
  if (base64.toLowerCase().indexOf('data:image/') === 0 && comma > 0) base64 = base64.substring(comma + 1);
  base64 = base64.replace(/\s+/g, '');
  if (!base64 || base64.length > 23000000) return null;
  return { Base64: base64, FileName: fileName };
}

function uploadPrivateImage(image, key, scope) {
  var files = {};
  var fileName = safeKey(key, 80) + '-' + safeFileName(image.FileName);
  files[fileName] = image.Base64;
  var result = null;
  try {
    result = V8.Method.Upload({
      FilesByteBase64: files,
      Limit: true,
      Preview: false,
      Multiple: false,
      Path: '/vision/' + scope + '/' + DateNow('yyyyMMdd'),
      OsClient: V8.OsClient
    });
  } catch (error) {
    return privateUploadFailure(text(error && error.message));
  }
  if (!result || Number(result.Code) !== 1 || !result.Data) {
    return privateUploadFailure(text(result && result.Msg));
  }
  var uploaded = firstRow(result.Data) || result.Data;
  var path = text(uploaded.FullPath || uploaded.Path || uploaded.FilePath || uploaded.FilePathName);
  if (!path) return privateUploadFailure('MissingPath');
  return { Ok: true, Path: path, ErrorCode: '', Message: '' };
}

function privateUploadFailure(rawMessage) {
  var raw = text(rawMessage);
  var lower = raw.toLowerCase();
  if (raw.indexOf('关闭文件上传') >= 0
      || raw.indexOf('停用文件上传') >= 0
      || lower.indexOf('disablefileupload') >= 0
      || lower.indexOf('fileuploadenabled') >= 0) {
    return {
      Ok: false,
      Path: '',
      ErrorCode: 'VISION_PRIVATE_UPLOAD_DISABLED',
      Message: '当前租户已关闭文件上传。请管理员在 SaaS 引擎关闭“关闭文件上传”开关（DisableFileUpload=0），保存并重载租户配置后再次识别。'
    };
  }
  if (raw.indexOf('额度') >= 0 || raw.indexOf('配额') >= 0 || lower.indexOf('quota') >= 0) {
    return {
      Ok: false,
      Path: '',
      ErrorCode: 'VISION_PRIVATE_UPLOAD_QUOTA_EXCEEDED',
      Message: '租户私有文件额度不足，图片未提交 AI。请管理员检查文件上传额度后再次识别。'
    };
  }
  return {
    Ok: false,
    Path: '',
    ErrorCode: 'VISION_PRIVATE_UPLOAD_FAILED',
    Message: '租户私有图片暂存失败，图片未提交 AI。请管理员检查对象存储与文件上传配置后再次识别。'
  };
}

function protectEmbedding(value) {
  var plain = text(value);
  if (!plain) return '';
  return text(V8.Method.ProtectApiEngineSecret(plain));
}

function unprotectEmbedding(value) {
  var cipher = text(value);
  if (!cipher) return '';
  try {
    return text(V8.Method.UnprotectApiEngineSecret(cipher));
  } catch (e) {
    // 不把无法解密或来自其它接口引擎安全域的向量降级成明文使用。
    return '';
  }
}

function shouldRetainInput(profile, mode) {
  if (mode === 'Face') return Number(profile.RetainFaceInput || 0) === 1;
  return Number(profile.RetainInputDays || 0) > 0;
}

function tableCount(table, where) {
  var result = V8.FormEngine.GetTableDataCount(table, { _Where: where || [] });
  if (!result || Number(result.Code) !== 1) return 0;
  if (result.DataCount !== null && result.DataCount !== undefined) return Number(result.DataCount || 0);
  if (typeof result.Data === 'number' || typeof result.Data === 'string') return Number(result.Data || 0);
  if (result.Data && result.Data.Count !== undefined) return Number(result.Data.Count || 0);
  return 0;
}

function rows(result) {
  if (!result || !result.Data) return [];
  var data = result.Data.List || result.Data;
  return typeof data.length === 'number' ? data : [];
}

function firstRow(data) {
  if (!data) return null;
  var value = data.List || data;
  if (typeof value.length === 'number') return value.length > 0 ? value[0] : null;
  return value;
}

function parseJson(value, fallback) {
  if (!text(value)) return fallback;
  try { return JSON.parse(text(value)); } catch (e) { return fallback; }
}

function normalizeMode(value) {
  var mode = text(value || 'General').toLowerCase();
  if (mode === 'general') return 'General';
  if (mode === 'face') return 'Face';
  return '';
}

function safeKey(value, maximum) {
  var result = text(value).replace(/[^a-zA-Z0-9._:-]/g, '');
  return result.substring(0, maximum || 80);
}

function safeFileName(value) {
  var name = text(value || 'vision-frame.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!/\.(jpg|jpeg|png|webp)$/i.test(name)) name += '.jpg';
  return name.substring(0, 120);
}

function clampInteger(value, minimum, maximum, fallback) {
  var parsed = parseInt(value, 10);
  if (!isFinite(parsed)) parsed = fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
}

function clampNumber(value, minimum, maximum, fallback) {
  var parsed = Number(value);
  if (!isFinite(parsed)) parsed = fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
}

function nullableNumber(value, minimum, maximum) {
  if (!hasValue(value)) return null;
  var parsed = Number(value);
  if (!isFinite(parsed)) return null;
  return Math.round(Math.max(minimum, Math.min(maximum, parsed)) * 100) / 100;
}

function normalizeFrozenState(value) {
  var state = text(value).toLowerCase();
  if (state === 'frozen' || state === 'true' || state === '1' || state === '冰冻' || state === '冷冻') return 'Frozen';
  if (state === 'notfrozen' || state === 'false' || state === '0' || state === '非冰冻' || state === '未冰冻' || state === '新鲜') return 'NotFrozen';
  return 'Unknown';
}

function hasValue(value) {
  return value !== null && value !== undefined && text(value) !== '';
}

function cleanText(value, maximum) {
  return text(value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').substring(0, maximum || 500);
}

function round6(value) {
  return Math.round(Number(value || 0) * 1000000) / 1000000;
}

function flag(value, fallback) {
  if (value === true || value === 1 || value === '1' || text(value).toLowerCase() === 'true') return true;
  if (value === false || value === 0 || value === '0' || text(value).toLowerCase() === 'false') return false;
  return fallback === true;
}

function text(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}
