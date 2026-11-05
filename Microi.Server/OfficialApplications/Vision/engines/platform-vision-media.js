/* OFFICIAL_MANAGED_API_ENGINE_NOTICE_V1
 * 所属官方应用：视觉引擎。官方安装、更新、重装会恢复本 Managed 核心。
 */
/*
 * V8 ApiEngine
 * ApiEngineKey: platform-vision-media
 * Version: v1.0.0
 * 功能说明：
 * - 从受控公开上传回执登记录像，按本人会话签发短期对象授权。
 * - 验签并保存原视频时刻的巡检投影；前瞻分析不覆盖当前播放统计。
 */
var p=JSON.parse(JSON.stringify(V8.Param||{})), actor=V8.CurrentUser||{};
if(!actor.Id)return {Code:1001,Msg:'请先登录。'};
var owner=String(actor.Id), tenant=String(V8.OsClient).toLowerCase(), action=String(p.Action||'Describe');
var objects='mci_vision_media_object', sessions='mci_vision_monitor_session', frames='mci_vision_monitor_frame';
var objectFields=['Id','AssetId','ObjectId','StorageBindingHash','PublicUrl','Bytes','Sha256','BlockBytes','BlockHashesJson','Duration','TimelineStartSeconds','Status','IsExample','RegistrySeal','UserId'];
var sessionFields=['Id','SessionNo','SourceKind','AssetId','Status','RulesJson','Revision','TimelineStateJson','UserId'];
var frameFields=['Id','SessionId','SessionNo','Generation','Sequence','AssetId','ObjectId','SourceSha256','Time','RulesSha256','Model','ObservationSha256','OriginalFrameJson','ResultJson','StateJson','ProjectionSeal','ReviewJson','ReviewSeal','ReviewRevision','UserId'];
function need(ok,message){if(!ok)throw Error(message);}
function json(value,fallback){try{return JSON.parse(String(value||''));}catch{return fallback;}}
function hash(value){return String(V8.EncryptHelper.Sha256Hex(String(value))).toLowerCase();}
function integer(value,min,max){return Number.isSafeInteger(value)&&value>=min&&value<=max;}
function finite(value,min,max){return typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;}
function digest(value){return typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);}
function validBlocks(bytes,block,hashes){return [1048576,16777216].includes(block)&&Array.isArray(hashes)&&hashes.length===Math.ceil(bytes/block)&&hashes.every(digest);}
// 每次查询都限定权威当前租户中的 owner/固定对象，避免逐行查库和任意 URL 代理。
function one(table,where,select){
 var r=V8.FormEngine.GetFormData(table,{_Where:where,_SelectFields:select},V8.DbTrans);
 if(Number(r.Code)===2)return null;
 need(Number(r.Code)===1&&r.Data,'读取录像数据失败。');return r.Data;
}
function list(table,where,select,order,count,direction){
 // FormEngine 只有收到有效页码才启用分页；仅传页容量会返回多行，使历史汇总误报无结果。
 var r=V8.FormEngine.GetTableData(table,{_Where:where,_SelectFields:select,_OrderBy:order,_OrderByType:direction==='DESC'?'DESC':'ASC',_PageIndex:1,_PageSize:count},V8.DbTrans);
 need(Number(r.Code)===1,'读取录像列表失败。');return JSON.parse(JSON.stringify(r.Data||[]));
}
function getObject(asset,allowMissing){
 need(typeof asset==='string'&&/^[a-f0-9]{32}$/.test(asset),'媒体编号无效。');
 var row=one(objects,[['AssetId','=',asset]],objectFields);
 if(!row&&allowMissing)return null;
 need(row&&row.Status==='Ready'&&(String(row.UserId)===owner||Number(row.IsExample)===1),'录像不存在或无权访问。');
 need(row.RegistrySeal===objectSeal(row),'录像登记凭证无效。');
 return row;
}
function getSession(no,active){
 need(typeof no==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(no),'巡检会话编号无效。');
 var row=one(sessions,[['SessionNo','=',no],['UserId','=',owner]],sessionFields);
 need(row&&row.SourceKind==='File'&&(!active||row.Status==='Active'),'录像会话不存在或已结束。');return row;
}
// 签名密钥只用于本接口固定协议域，不提供任意正文签名接口。
function sign(text){
 var key=String((V8.SysConfig.ServerPrivateSettings||{})['Vision.Edge.SigningKey']||'');
 need(key.length>=32,'视觉节点签名尚未配置。');return String(V8.Method.HmacSha256Sign(text,key));
}
// 后端固定域封存登记与逐帧事实；隐藏表单字段不是可信边界，直接改行也不能伪造公开对象或检测结果。
function objectSeal(row){return sign('VisionMediaRegistry/1\n'+JSON.stringify([tenant,String(row.UserId),String(row.AssetId),String(row.ObjectId),String(row.StorageBindingHash),String(row.PublicUrl),Number(row.Bytes),String(row.Sha256),Number(row.BlockBytes),String(row.BlockHashesJson),Number(row.Duration),Number(row.TimelineStartSeconds),String(row.Status),Number(row.IsExample)]));}
function frameSeal(row){return sign('VisionMediaProjection/1\n'+JSON.stringify([tenant,String(row.UserId),String(row.SessionId),String(row.SessionNo),Number(row.Generation),Number(row.Sequence),String(row.AssetId),String(row.ObjectId),String(row.SourceSha256),Number(row.Time),String(row.RulesSha256),String(row.Model),String(row.ObservationSha256),String(row.OriginalFrameJson),String(row.ResultJson),String(row.StateJson)]));}
function reviewSeal(row){return sign('VisionMediaReview/1\n'+JSON.stringify([tenant,String(row.UserId),String(row.Id),String(row.ProjectionSeal),Number(row.ReviewRevision),String(row.ReviewJson)]));}
function reviewPolicy(session){var r=json(session.RulesJson,{});return {enabled:r.enableBehavior!==false,helmet:r.monitorHelmet!==false,phoneUse:r.monitorPhoneUse!==false,photographing:r.monitorPhotography!==false};}
// 归档由已有 runtime 权威授权；身份核验须在本会话明确取得同意，不能由节点或浏览器临时抬权。
async function facePolicies(session){
 var r=json(session.RulesJson,{}),allowed=false;
 if(r.captureFaces!==false){var result=await V8.ApiEngine.Run('platform-vision-runtime',{Action:'CaptureSettings'});need(result&&Number(result.Code)===1&&result.Data,'读取人脸归档授权失败。');allowed=result.Data.CanCaptureFaces===true;}
 return {capturePolicy:{enabled:allowed&&r.captureFaces!==false},identityPolicy:{enabled:r.enableIdentity===true&&r.identityConsent===true}};
}
function sameFacePolicies(a,b){return a&&b&&a.capturePolicy&&a.identityPolicy&&a.capturePolicy.enabled===b.capturePolicy.enabled&&a.identityPolicy.enabled===b.identityPolicy.enabled;}
function identityId(value){return typeof value==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(value);}
function faceMetadata(frame,policies){
 need(typeof frame.frameId==='string'&&/^[a-f0-9]{32}$/.test(frame.frameId),'原帧人脸绑定无效。');
 need(['Disabled','NoEligibleFace','Completed','Unavailable'].includes(frame.captureStatus)&&integer(frame.samplesAdded,0,1),'人脸归档状态无效。');
 if(policies.identityPolicy.enabled)need(frame.identityModel==='opencv-sface-2021dec','身份模型不匹配。');else need(frame.identityModel===undefined,'本会话未授权身份核验。');
 if(policies.capturePolicy.enabled){need(frame.galleryModel==='opencv-sface-2021dec-gallery-v1'&&frame.captureStatus!=='Disabled','图库模型或状态不匹配。');}
 else need(frame.galleryModel===undefined&&frame.captureStatus==='Disabled','本会话未授权自动归档。');
 if(frame.captureStatus!=='Completed')need(frame.samplesAdded===0,'未完成归档不能新增样本。');
 if(frame.valid===false)need(frame.captureStatus!=='Completed','无效帧不能宣称归档成功。');
 return {frameId:frame.frameId,captureStatus:frame.captureStatus,samplesAdded:frame.samplesAdded,...(policies.identityPolicy.enabled?{identityModel:frame.identityModel}:{}),...(policies.capturePolicy.enabled?{galleryModel:frame.galleryModel}:{})};
}
// 只按封存帧中有据可查的 Id 批量读取本租户目录，不读人脸模板或私有图片。
function catalogs(detections){
 var personIds=[...new Set(detections.map(d=>d.subjectId).filter(identityId))],galleryIds=[...new Set(detections.map(d=>d.gallerySubjectId).filter(identityId))];
 need(personIds.length<=1000&&galleryIds.length<=1000,'人员目录查询超限。');
 var people={},gallery={};
 if(personIds.length)for(var row of list('mci_vision_person',[['Id','In',personIds],['Enabled','=',1]],['Id','Name','Kind','ValidFrom','ValidUntil','ZoneIds','Enabled','IsDeleted','FaceModel','ConsentAt'],'Id',1000))if(Number(row.IsDeleted)!==1&&identityId(String(row.Id)))people[String(row.Id)]=row;
 if(galleryIds.length)for(var row of list('mci_vision_subject',[['Id','In',galleryIds],['Enabled','=',1],['RecognitionMode','=','Face']],['Id','Name','Enabled','IsDeleted','RecognitionMode'],'Id',1000))if(Number(row.IsDeleted)!==1&&identityId(String(row.Id)))gallery[String(row.Id)]=row;
 return {people,gallery};
}
function currentNames(d,map){
 delete d.subjectName;delete d.gallerySubjectName;
 var person=map.people[d.subjectId],gallery=map.gallery[d.gallerySubjectId];
 if(person)d.subjectName=String(person.Name||'').slice(0,180);
 if(gallery)d.gallerySubjectName=String(gallery.Name||'').slice(0,180);
}
function authorizedIdentity(row){return row&&row.FaceModel==='opencv-sface-2021dec'&&!!row.ConsentAt;}
function prepareIdentity(d,map,enabled){
 currentNames(d,map);
 if(d.subjectId&&(!enabled||!authorizedIdentity(map.people[d.subjectId]))){delete d.subjectId;delete d.subjectName;delete d.similarity;delete d.identityTime;d.identityQuality='Unknown';}
}
function identityGrants(map){return Object.values(map.people).map(row=>{
 var zones=json(row.ZoneIds,null),valid=Array.isArray(zones)&&zones.length<=32&&zones.every(z=>typeof z==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(z));
 return {subjectId:String(row.Id),kind:String(row.Kind),enabled:!!authorizedIdentity(row)&&valid&&(row.Kind!=='Invitation'||zones.length>0),from:Date.parse(row.ValidFrom),until:Date.parse(row.ValidUntil),zoneIds:valid?zones:[]};
});}
// 姓名是显示投影：先验证历史封存，再批量叠加当前姓名；后台改名不修改或破坏历史签名事实。
function overlayNames(values){
 var items=[];for(var value of values){items.push(...(value.result&&value.result.people||[]));items.push(...(value.behaviorReview&&value.behaviorReview.detections||[]));}
 var map=catalogs(items);for(var d of items)currentNames(d,map);return values;
}
function timelineSeal(session,state){var content={...state};delete content.seal;return sign('VisionMediaCursor/1\n'+JSON.stringify([tenant,owner,String(session.Id),content]));}
function readTimeline(session){var state=json(session.TimelineStateJson,null);if(state)need(state.seal===timelineSeal(session,state),'分析状态凭证无效。');return state;}
function signed(raw,signature,prefix,max){
 need(typeof raw==='string'&&raw.length>0&&raw.length<=max,'节点消息长度无效。');
 need(typeof signature==='string'&&/^[A-Za-z0-9+/]{43}=$/.test(signature)&&sign(prefix+raw)===signature,'节点消息签名无效。');
 var value=JSON.parse(raw);
 need(value&&typeof value==='object'&&!Array.isArray(value)&&value.owner===owner&&String(value.tenant).toLowerCase()===tenant,'节点消息身份不匹配。');
 need(finite(value.wallTimeMs,0,1e15)&&Math.abs(Date.now()-value.wallTimeMs)<=120000,'节点消息已过期。');return value;
}
function location(url){
 // URL 仅来自后端已核验公开上传回执；仍限制规范路径以统一平台与节点解析语义。
 var match=/^(https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?)(\/[A-Za-z0-9_./-]+)$/.exec(String(url||''));
 need(match&&!match[2].slice(1).split('/').some(x=>!x||x==='.'||x==='..'),'公开录像地址格式不受支持。');
 return {origin:match[1],path:match[2]};
}
function binding(row,session,generation,sequenceStart,model){return {assetId:String(row.AssetId),objectId:String(row.ObjectId),sourceSha256:String(row.Sha256),session:String(session.SessionNo),generation,sequenceStart,rulesSha256:hash(String(session.RulesJson||'')),model};}
function sameBinding(a,b){return ['assetId','objectId','sourceSha256','session','generation','rulesSha256','model'].every(k=>a&&b&&a[k]===b[k]);}
function publicFrame(row){need(row.ProjectionSeal===frameSeal(row),'已保存帧凭证无效。');var value=json(row.ResultJson,null);need(value&&value.accepted===true,'已保存帧损坏。');if(row.ReviewJson){need(row.ReviewSeal===reviewSeal(row),'行为复核凭证无效。');value.behaviorReview=json(row.ReviewJson,null);need(value.behaviorReview,'行为复核记录损坏。');}return value;}
function checkBox(b){return b&&['x','y','w','h'].every(k=>finite(b[k],0,1))&&b.w>0&&b.h>0&&b.x+b.w<=1.001&&b.y+b.h<=1.001;}
// 检测输出逐字段投影；不把原图、人脸向量、隐藏复核载荷或模型自报授权传给浏览器。
function cleanDetections(input,policies){
 need(Array.isArray(input)&&input.length<=100,'检测对象数量无效。');
 return input.map(d=>{
  need(d&&['person','cell phone'].includes(d.label)&&finite(d.score,0,1)&&checkBox(d.box),'人员检测格式无效。');
  var value={label:d.label,score:d.score,box:{x:d.box.x,y:d.box.y,w:d.box.w,h:d.box.h}};
  if(d.evidenceKind==='face')value.evidenceKind='face';
  if(d.faceBox!==undefined&&d.faceBox!==null){need(checkBox(d.faceBox),'人脸框格式无效。');value.faceBox={x:d.faceBox.x,y:d.faceBox.y,w:d.faceBox.w,h:d.faceBox.h};}
  if(d.faceScore!==undefined){need(finite(d.faceScore,0,1),'人脸置信度无效。');value.faceScore=d.faceScore;}
  if(d.identityQuality!==undefined||d.subjectId!==undefined||d.similarity!==undefined){
   need(d.label==='person'&&policies.identityPolicy.enabled,'本会话未授权检测身份。');
   need(['Unknown','QualifiedUnmatched','Qualified'].includes(d.identityQuality),'身份质量状态无效。');value.identityQuality=d.identityQuality;
   if(d.identityQuality==='Qualified'){need(identityId(d.subjectId)&&finite(d.similarity,.6,1),'已匹配身份无效。');value.subjectId=d.subjectId;value.similarity=d.similarity;}
   else need(d.subjectId===undefined&&d.similarity===undefined,'未知身份不能携带已匹配人员。');
  }else if(d.label==='person'&&policies.identityPolicy.enabled)value.identityQuality='Unknown';
  if(d.gallerySubjectId!==undefined){need(d.label==='person'&&policies.capturePolicy.enabled&&identityId(d.gallerySubjectId),'图库对象未授权或编号无效。');value.gallerySubjectId=d.gallerySubjectId;}
  return value;
 });
}
// 同事务 CAS 保护前瞻游标与插入帧的一致性；不能把 V8.Db 的独立连接误当共享事务。
function saveTimeline(session,state){
 var revision=Number(session.Revision||0);
 state.seal=timelineSeal(session,state);
 var changed=V8.DbTrans.FromSql('UPDATE mci_vision_monitor_session SET TimelineStateJson=@p0, Revision=@p1, UpdateTime=@p2 WHERE Id=@p3 AND UserId=@p4 AND Revision=@p5 AND Status=@p6')
  .AddInParameter('@p0',JSON.stringify(state)).AddInParameter('@p1',revision+1).AddInParameter('@p2',DateNow('yyyy-MM-dd HH:mm:ss'))
  .AddInParameter('@p3',session.Id).AddInParameter('@p4',owner).AddInParameter('@p5',revision).AddInParameter('@p6','Active').ExecuteNonQuery();
 need(Number(changed)===1,'会话已变化，请重新读取后继续。');
}
try {
 if(action==='RegisterObject'){
  need(Number(actor.Level)>=9999,'只有管理员可登记示例录像。');
  need(typeof p.UploadSessionId==='string'&&/^fup1-[a-f0-9]{40}$/.test(p.UploadSessionId),'上传会话编号无效。');
  need(typeof p.AssetId==='string'&&/^[a-f0-9]{32}$/.test(p.AssetId),'媒体编号无效。');
  // 原子从当前管理员本人已完成且已公开的上传回执取值，不接受传入 URL、bucket、SHA 或大小。
  var proofResult=await V8.Method.GetCompletedPublicUploadProof({SessionId:p.UploadSessionId});
  need(proofResult&&Number(proofResult.Code)===1&&proofResult.Data,'公开上传回执未就绪。');
  var proof=JSON.parse(JSON.stringify(proofResult.Data));
  need(proof.PublicReadbackVerified===true&&proof.Status==='Completed'&&digest(proof.Sha256)&&digest(proof.StorageBindingHash)&&integer(proof.Bytes,1,2147483648),'公开对象尚未完成校验。');
  need(typeof proof.ObjectId==='string'&&/^[A-Za-z0-9_-]{16,128}$/.test(proof.ObjectId),'对象回执编号无效。');location(proof.PublicUrl);
  // 分块摘要来自上传协议已验签的私有 manifest；管理员与浏览器均不能自报摘要替代。
  need(validBlocks(proof.Bytes,proof.BlockBytes,proof.BlockHashes),'录像分块摘要无效。');
  need(p.ManifestSourceSha256===proof.Sha256,'分块清单与已上传原文件不匹配。');
  need(finite(p.Duration,0.001,86400)&&p.TimelineStartSeconds===0,'仅支持已规范化零起点录像。');
  need(typeof p.IsExample==='boolean','必须明确是否作为示例。');
  var row={AssetId:p.AssetId,ObjectId:proof.ObjectId,StorageBindingHash:proof.StorageBindingHash,PublicUrl:proof.PublicUrl,Bytes:proof.Bytes,Sha256:proof.Sha256,BlockBytes:proof.BlockBytes,BlockHashesJson:JSON.stringify(proof.BlockHashes),Duration:p.Duration.toFixed(6),TimelineStartSeconds:'0.000000',Status:'Ready',IsExample:p.IsExample?1:0};
  row.RegistrySeal=objectSeal({...row,UserId:owner});
  var previous=one(objects,[['AssetId','=',p.AssetId]],objectFields);
  if(previous){need(String(previous.UserId)===owner&&previous.RegistrySeal===objectSeal(previous)&&previous.RegistrySeal===row.RegistrySeal,'已有录像登记与回执不一致，请使用新媒体编号。');return {Code:1,Data:{Registered:true,AssetId:p.AssetId,Replayed:true}};}
  var saved=V8.FormEngine.AddFormData(objects,row,V8.DbTrans);need(Number(saved.Code)===1,'保存录像登记失败。');return {Code:1,Data:{Registered:true,AssetId:p.AssetId}};
 }
 if(action==='Describe'){
  var object=getObject(String(p.AssetId||''),true);
  if(!object)return {Code:1,Data:{registered:false,assetId:p.AssetId}};
  return {Code:1,Data:{registered:true,assetId:String(object.AssetId),objectId:String(object.ObjectId),sourceSha256:String(object.Sha256),playbackUrl:String(object.PublicUrl),size:Number(object.Bytes),duration:Number(object.Duration),timelineStartSeconds:Number(object.TimelineStartSeconds)}};
 }
 if(action==='GrantDisplayFrame'){
  // 独立只读协议：只给当前授权的登记录像发短期读取凭证，不触碰Timeline游标/统计/身份/图库。
  var request=signed(p.NodeRequest,p.Signature,'VisionFileDisplayGrantRequest/1\n',4096);
  var keys=['assetId','session','displaySession','displayGeneration','sequence','requestedTime','requestId','owner','tenant','wallTimeMs','pipeline','pipelineHash','modelSha256'];
  need(Object.keys(request).length===keys.length&&Object.keys(request).every(k=>keys.includes(k)),'原帧显示参数无效。');
  need(['session','displaySession','requestId'].every(k=>typeof request[k]==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(request[k]))&&integer(request.displayGeneration,1,2147483647)&&integer(request.sequence,1,2147483647),'原帧显示代次无效。');
  // 该固定派生权重为完整80类FP32/1280；不是浏览器可选模型或任意签名接口。准确率仍未验收。
  need(request.pipeline==='yolox-s-coco-native1280-v1'&&request.pipelineHash==='bfeb211d830949b09d1447a8032b82d0b19fa61039a39ca95916649f71b6de97'&&request.modelSha256==='b043286f955262e16f5a7dbf09f35511bf0cecc9591285ee71cfa1d71a956110','原帧显示模型未登记。');
  var session=getSession(request.session,true),object=getObject(request.assetId);
  need(String(session.AssetId)===String(object.AssetId)&&finite(request.requestedTime,0,Number(object.Duration))&&request.requestedTime<Number(object.Duration),'原帧来源或时刻无效。');
  var loc=location(object.PublicUrl),blocks=json(object.BlockHashesJson,null);
  need(validBlocks(Number(object.Bytes),Number(object.BlockBytes),blocks)&&Number(object.TimelineStartSeconds)===0,'录像分块或起点不可用。');
  var next={assetId:String(object.AssetId),objectId:String(object.ObjectId),sourceSha256:String(object.Sha256),sourceRole:'RegisteredPlaybackNativeFrame',session:request.session,displaySession:request.displaySession,displayGeneration:request.displayGeneration,sequence:request.sequence,requestedTime:request.requestedTime,requestId:request.requestId,pipeline:request.pipeline,pipelineHash:request.pipelineHash,modelSha256:request.modelSha256};
  var grant=JSON.stringify({schema:'VisionFileDisplayGrant/1',tenant,owner,assetId:String(object.AssetId),objectId:String(object.ObjectId),storageBindingHash:String(object.StorageBindingHash),expiresAt:Math.floor(Date.now()/1000)+110,binding:next,object:{...loc,size:Number(object.Bytes),sha256:String(object.Sha256),blockBytes:Number(object.BlockBytes),blockHashes:blocks,duration:Number(object.Duration),timelineStartSeconds:0}});
  return {Code:1,Data:{grant,signature:sign('VisionFileDisplayGrant/1\n'+grant),binding:next}};
 }
 if(action==='Grant'){
  var request=signed(p.NodeRequest,p.Signature,'VisionMediaGrant/1\n',4096);
  need(integer(request.Generation,1,2147483647)&&integer(request.SequenceStart,1,2147483640)&&typeof request.Model==='string'&&/^[A-Za-z0-9_.:+@/-]{1,180}$/.test(request.Model),'分析窗口参数无效。');
  var session=getSession(String(request.SessionNo||''),true),object=getObject(String(request.AssetId||''));
  need(String(session.AssetId)===String(object.AssetId),'媒体与会话不匹配。');
  var next=binding(object,session,request.Generation,request.SequenceStart,request.Model),old=readTimeline(session);
  if(old&&old.binding&&request.Generation===old.binding.generation){
   need(sameBinding(old.binding,next)&&request.SequenceStart===Number(old.lastSequence)+1,'分析窗口发生冲突。');
  }else {need((!old||request.Generation>old.binding.generation)&&request.SequenceStart===1,'分析代次已失效。');old={lastSequence:0,lastTime:null};}
  var policies=await facePolicies(session);if(old.facePolicies&&request.Generation===old.binding.generation)need(sameFacePolicies(old.facePolicies,policies),'人脸授权已变化，请开始新的分析代次。');
  var state={...old,facePolicies:policies,binding:next,windowEnd:request.SequenceStart+7,expiresAt:Math.floor(Date.now()/1000)+110};saveTimeline(session,state);
  var loc=location(object.PublicUrl),blocks=json(object.BlockHashesJson,null);
  need(validBlocks(Number(object.Bytes),Number(object.BlockBytes),blocks),'录像分块清单不可用。');
  var grant=JSON.stringify({schema:'VisionRemoteObject/1',tenant,owner,assetId:String(object.AssetId),objectId:String(object.ObjectId),storageBindingHash:String(object.StorageBindingHash),expiresAt:state.expiresAt,binding:next,reviewPolicy:reviewPolicy(session),...policies,object:{...loc,size:Number(object.Bytes),sha256:String(object.Sha256),blockBytes:Number(object.BlockBytes),blockHashes:blocks,duration:Number(object.Duration),timelineStartSeconds:0}});
  return {Code:1,Data:{grant,signature:sign('VisionRemoteObject/1\n'+grant),binding:next}};
 }
 if(action==='AcceptFrame'){
  var frame=signed(p.Observation,p.Signature,'',100000);
  need(frame.action==='TimelineFrame'&&integer(frame.generation,1,2147483647)&&integer(frame.sequence,1,2147483640),'时间轴帧类型无效。');
  var session=getSession(String(frame.session||''),true),object=getObject(String(frame.assetId||'')),state=readTimeline(session);
  var expected=binding(object,session,frame.generation,0,frame.model);
  need(String(session.AssetId)===String(object.AssetId)&&state&&sameBinding(state.binding,expected)&&frame.objectId===expected.objectId&&frame.sourceSha256===expected.sourceSha256&&frame.rulesSha256===expected.rulesSha256,'时间轴帧来源或规则已失效。');
  var observationHash=hash(p.Observation),where=[['SessionId','=',String(session.Id)],['Generation','=',frame.generation],['Sequence','=',frame.sequence],['UserId','=',owner]];
  var existing=one(frames,where,frameFields);
  if(existing){need(existing.ObservationSha256===observationHash,'同一帧序号内容冲突。');return {Code:1,Data:overlayNames([publicFrame(existing)])[0]};}
  need(state.expiresAt>=Date.now()/1000&&frame.sequence===Number(state.lastSequence)+1&&frame.sequence<=state.windowEnd,'分析窗口过期或帧序号不连续。');
  need(finite(frame.requestedTime,0,Number(object.Duration))&&finite(frame.time,frame.requestedTime,Math.min(Number(object.Duration),frame.requestedTime+0.150001))&&(state.lastTime===null||frame.time>state.lastTime),'帧实际时刻无效。');
  // 数据库存储到微秒；投影与封存使用同一精度，避免 decimal 读回后封存值改变。
  frame.time=Number(frame.time.toFixed(6));
  need(typeof frame.valid==='boolean'&&digest(frame.imageSha256),'帧质量状态或图片摘要无效。');
  var policies=await facePolicies(session);need(sameFacePolicies(state.facePolicies,policies),'人脸授权已变化，请重新取得分析授权。');
  var metadata=faceMetadata(frame,policies),detections=cleanDetections(frame.detections,policies),prior=initialState();
  need(frame.captureStatus==='Completed'||!detections.some(d=>d.gallerySubjectId),'未完成归档不能宣称图库匹配。');
  need(frame.valid||!detections.some(d=>d.subjectId),'无效帧不能宣称身份匹配。');
  if(state.lastSequence>0){var priorRow=one(frames,[['SessionId','=',String(session.Id)],['Generation','=',frame.generation],['Sequence','=',state.lastSequence],['UserId','=',owner]],frameFields);need(priorRow&&priorRow.ProjectionSeal===frameSeal(priorRow),'缺少可信前帧。');prior=json(priorRow.StateJson,null);need(prior,'前帧状态损坏。');}
  var rules=withDefaultMonitoringRules(json(session.RulesJson,{}));rules.historicalVideo=true;
  var map=catalogs(detections.concat(prior.tracks||[])),current=JSON.parse(JSON.stringify(detections));
  for(var d of current)prepareIdentity(d,map,policies.identityPolicy.enabled);
  for(var d of prior.tracks||[])prepareIdentity(d,map,policies.identityPolicy.enabled);
  var stepped=stepMonitoring(prior,{time:frame.time,sequence:frame.sequence,valid:frame.valid,detections:current,wallTimeMs:frame.wallTimeMs,videoDuration:Number(object.Duration)},rules,identityGrants(map));
  stepped.result.formalBehaviorCount=0;stepped.result.candidateEvents=[];stepped.result.captureStatus=metadata.captureStatus;stepped.result.samplesAdded=metadata.samplesAdded;
  var projection={accepted:true,...expected,...metadata,sequence:frame.sequence,time:frame.time,valid:frame.valid,result:stepped.result};delete projection.sequenceStart;
  state.lastSequence=frame.sequence;state.lastTime=frame.time;saveTimeline(session,state);
  var originalFrame={...metadata,facePolicies:policies,imageSha256:frame.imageSha256,requestedTime:frame.requestedTime,time:frame.time,sourceCapturedAt:frame.wallTimeMs,valid:frame.valid,detections};
  var savedRow={SessionId:String(session.Id),SessionNo:String(session.SessionNo),Generation:frame.generation,Sequence:frame.sequence,AssetId:expected.assetId,ObjectId:expected.objectId,SourceSha256:expected.sourceSha256,Time:frame.time.toFixed(6),RulesSha256:expected.rulesSha256,Model:expected.model,ObservationSha256:observationHash,OriginalFrameJson:JSON.stringify(originalFrame),ResultJson:JSON.stringify(projection),StateJson:JSON.stringify(stepped.state),ReviewRevision:0};
  savedRow.ProjectionSeal=frameSeal({...savedRow,UserId:owner});
  var saved=V8.FormEngine.AddFormData(frames,savedRow,V8.DbTrans);
  need(Number(saved.Code)===1,'保存原时刻识别结果失败。');return {Code:1,Data:projection};
 }
 if(action==='ReviewTimeline'){
  var review=signed(p.Observation,p.Signature,'',100000);
  need(review.action==='ReviewTimeline'&&integer(review.generation,1,2147483647)&&integer(review.sequence,1,2147483640),'行为复核类型无效。');
  var session=getSession(String(review.session||''),true),object=getObject(String(review.assetId||'')),state=readTimeline(session);
  var expected=binding(object,session,review.generation,0,review.model),policy=reviewPolicy(session);
  need(policy.enabled&&state&&sameBinding(state.binding,expected)&&sameBinding(review,expected),'行为复核来源、规则或代次已失效。');
  var row=one(frames,[['SessionId','=',String(session.Id)],['Generation','=',review.generation],['Sequence','=',review.sequence],['UserId','=',owner]],frameFields);
  need(row&&row.ProjectionSeal===frameSeal(row)&&row.ObservationSha256===review.originalObservationSha256,'行为复核不对应原始帧。');
  var original=json(row.OriginalFrameJson,null);
  need(original&&original.valid===true&&review.valid===true&&review.frameId===original.frameId&&review.imageSha256===original.imageSha256&&review.requestedTime===original.requestedTime&&Math.abs(Number(review.time)-Number(row.Time))<=0.0000005&&review.sourceCapturedAt===original.sourceCapturedAt,'行为复核图片或原时刻不匹配。');
  need(finite(review.completedAt,original.sourceCapturedAt,original.sourceCapturedAt+600000)&&Math.abs(review.completedAt-review.wallTimeMs)<=1000,'行为复核时效无效。');
  need(typeof review.behaviorJobId==='string'&&/^[A-Za-z0-9_-]{8,100}$/.test(review.behaviorJobId)&&typeof review.behaviorModel==='string'&&/^[A-Za-z0-9_.:+@/-]{1,180}$/.test(review.behaviorModel)&&typeof review.behaviorDigest==='string'&&/^(sha256:)?[a-f0-9]{64}$/.test(review.behaviorDigest),'行为模型回执无效。');
  need(review.behaviorAssurance==='Candidate'&&review.validationStatus==='Unvalidated','行为结果不能自报正式验收。');
  var reviewMetadata=faceMetadata(review,original.facePolicies);for(var field of ['frameId','identityModel','galleryModel','captureStatus','samplesAdded'])need(reviewMetadata[field]===original[field],'行为模型不得改动原帧身份来源。');
  var base=cleanDetections(review.detections,original.facePolicies);need(JSON.stringify(base)===JSON.stringify(original.detections),'行为模型不得改动原始人员定位。');
  var candidate=review.detections.map((d,i)=>{
   var result={...base[i]};if(d.label!=='person')return result;
   for(var name of ['helmet','phoneUse','photographing']){need(d[name]===null||typeof d[name]==='boolean','行为标签必须明确或未知。');result[name]=policy[name]?d[name]:null;}
   need(d.behaviorScore===null||finite(d.behaviorScore,0,1),'行为评分无效。');result.behaviorScore=d.behaviorScore;return result;
  });
  var value={assurance:'Candidate',validationStatus:'Unvalidated',reviewRequired:true,formalBehaviorCount:0,originalObservationSha256:row.ObservationSha256,observationSha256:hash(p.Observation),jobId:review.behaviorJobId,sourceTime:Number(row.Time),sequence:review.sequence,generation:review.generation,completedAt:review.completedAt,model:review.behaviorModel,modelDigest:review.behaviorDigest,detections:candidate};
  if(row.ReviewJson){need(row.ReviewSeal===reviewSeal(row),'原行为复核凭证无效。');var previous=json(row.ReviewJson,null);need(previous&&previous.observationSha256===value.observationSha256,'该原帧已有不同复核结果。');return {Code:1,Data:{accepted:true,behaviorReview:overlayNames([{behaviorReview:previous}])[0].behaviorReview,replayed:true}};}
  var revision=Number(row.ReviewRevision||0),next={...row,ReviewRevision:revision+1,ReviewJson:JSON.stringify(value)};next.ReviewSeal=reviewSeal(next);
  saveTimeline(session,state);
  var changed=V8.DbTrans.FromSql('UPDATE mci_vision_monitor_frame SET ReviewJson=@p0, ReviewSeal=@p1, ReviewRevision=@p2, UpdateTime=@p3 WHERE Id=@p4 AND UserId=@p5 AND ReviewRevision=@p6 AND ObservationSha256=@p7 AND ProjectionSeal=@p8')
   .AddInParameter('@p0',next.ReviewJson).AddInParameter('@p1',next.ReviewSeal).AddInParameter('@p2',next.ReviewRevision).AddInParameter('@p3',DateNow('yyyy-MM-dd HH:mm:ss')).AddInParameter('@p4',row.Id).AddInParameter('@p5',owner).AddInParameter('@p6',revision).AddInParameter('@p7',row.ObservationSha256).AddInParameter('@p8',row.ProjectionSeal).ExecuteNonQuery();
  need(Number(changed)===1,'行为复核状态已变化，请重新读取。');return {Code:1,Data:{accepted:true,behaviorReview:overlayNames([{behaviorReview:value}])[0].behaviorReview}};
 }
 if(action==='ReadSummary'){
  var session=getSession(String(p.SessionNo||''),false),object=getObject(String(session.AssetId)),state=readTimeline(session);
  if(state)need(state.binding&&integer(state.binding.generation,1,2147483647),'时间轴分析状态无效。');
  var current=binding(object,session,state?state.binding.generation:null,0,state?state.binding.model:null);if(state)need(sameBinding(state.binding,current),'录像来源或规则已变化。');
  var generation=p.Generation===undefined?(state?state.binding.generation:null):p.Generation,through=p.ThroughTime===undefined?Number(object.Duration):p.ThroughTime;
  need((state?integer(generation,1,state.binding.generation):p.Generation===undefined)&&finite(through,0,Number(object.Duration)),'历史代次或截止时刻无效。');
  // 仅选截止时刻以前已接受的一个封存帧，不把提前算好的未来结果写成当前统计，也不扫描整段录像。
  var rows=state?list(frames,[['SessionId','=',String(session.Id)],['UserId','=',owner],['Generation','=',generation],['ObjectId','=',current.objectId],['SourceSha256','=',current.sourceSha256],['RulesSha256','=',current.rulesSha256],['Time','<=',through]],frameFields,'Time',1,'DESC'):[];
  var summary={hasResult:rows.length===1,sessionNo:String(session.SessionNo),sessionStatus:String(session.Status),generation,assetId:current.assetId,objectId:current.objectId,sourceSha256:current.sourceSha256,rulesSha256:current.rulesSha256,model:state&&generation===state.binding.generation?current.model:null,throughTime:through,videoDuration:Number(object.Duration),lastAnalyzedTime:null,range:null,acceptedFrameCount:0,coverage:null,sourceCoverage:null,observedSeconds:null,unknownSeconds:null,result:null,rules:json(session.RulesJson,{}),reportScope:'AcceptedTimelineThroughTime',behaviorReviewScope:'LatestAcceptedFrameOnly',note:'仅汇总截止时刻前已接受的观测；分析范围不代表全片覆盖，未知时段不计为在岗。行为复核仅含最近原帧。'};
  if(rows.length){
   var row=rows[0],point=overlayNames([publicFrame(row)])[0],savedState=json(row.StateJson,null);
   need(savedState&&finite(savedState.originTime,0,Number(row.Time))&&Number(savedState.lastTime)===Number(row.Time)&&point.time===Number(row.Time)&&point.sequence===Number(row.Sequence),'历史统计范围无效。');
   summary.model=String(row.Model);summary.lastAnalyzedTime=Number(row.Time);summary.range={from:savedState.originTime,to:Number(row.Time)};summary.acceptedFrameCount=Number(row.Sequence);summary.result=point.result;
   summary.coverage=point.result.coverage;summary.sourceCoverage=point.result.sourceCoverage;summary.observedSeconds=point.result.observedSeconds;summary.unknownSeconds=point.result.unknownSeconds;
   if(point.behaviorReview)summary.behaviorReview=point.behaviorReview;
  }
  return {Code:1,Data:summary};
 }
 if(action==='ReadWindow'){
  var session=getSession(String(p.SessionNo||''),false),object=getObject(String(session.AssetId)),state=readTimeline(session);
  need(integer(p.Generation,1,2147483647)&&state&&state.binding.generation===p.Generation,'分析代次已失效。');
  need(finite(p.FromTime,0,Number(object.Duration))&&finite(p.ToTime,p.FromTime,Math.min(Number(object.Duration),p.FromTime+30)),'查询时间范围无效。');
  var expected=binding(object,session,p.Generation,0,state.binding.model);need(sameBinding(state.binding,expected),'录像来源或规则已变化。');
  var rows=list(frames,[['SessionId','=',String(session.Id)],['UserId','=',owner],['Generation','=',p.Generation],['ObjectId','=',expected.objectId],['SourceSha256','=',expected.sourceSha256],['RulesSha256','=',expected.rulesSha256],['Model','=',expected.model],['Time','>=',p.FromTime],['Time','<=',p.ToTime]],frameFields,'Time',8);
  return {Code:1,Data:{frames:overlayNames(rows.map(publicFrame))}};
 }
 return {Code:0,Msg:'不支持的录像动作。'};
}catch(error){return {Code:0,Msg:String(error.message||'录像处理失败。').slice(0,200)};}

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
