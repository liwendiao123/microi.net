import {createBoxMotion} from './box-motion.js';
// 视频与推理解耦。这里不暂停/seek 主视频、不创建第二个播放器，不在浏览器运行模型。
const abortError=()=>new DOMException('实时识别已撤销','AbortError');
const hex=(v,n)=>typeof v==='string'&&new RegExp(`^[a-f0-9]{${n}}$`).test(v);
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const validBox=b=>b&&['x','y','w','h'].every(k=>finite(b[k],0,1))&&b.w>0&&b.h>0&&b.x+b.w<=1.000001&&b.y+b.h<=1.000001;
const delay=(ms,signal)=>new Promise((resolve,reject)=>{const cancel=()=>{clearTimeout(timer);reject(abortError());};const timer=setTimeout(()=>{signal?.removeEventListener('abort',cancel);resolve();},ms);signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();});
export const REALTIME_PROTOCOL='VisionRealtimeFrame/1';
export const REALTIME_ALGORITHM='YOLOX-S640+ByteTrack-body-face/3';
export const REALTIME_RF_ALGORITHM='RFDETR-N384+YOLOX-S640+ByteTrack-body-face/2';
export const REALTIME_TILED_ALGORITHM='RFDETR-N384-Tiled+YOLOX-S640+ByteTrack-body-face/3';
export const REALTIME_FOV_ALGORITHM='RFDETR-N384+FOVTiny416+YOLOX-S640-MotionROI/1';
export const REALTIME_FAST_FOV_ALGORITHM='FOVTiny832+FOVTiny416-TwoCurrentROI/1';
export const REALTIME_RECT_FOV_ALGORITHM='FOVTiny1088x640+FOVTiny416-TwoCurrentROI/1';
export const REALTIME_HARDPOS_RECT_FOV_ALGORITHM='FOVTiny1088x640+HardPositiveTiny416-TwoCurrentROI/1';
const HARDPOS_RECT_FOV_MODEL_ARTIFACTS=Object.freeze({
 global:'ed1105dc8259c93c5c8358f83fa68f0ff8b661b301fea7ff9195535504504d77',
 refiner:'07b3da7404d6203e959b0d11a3943bacdf1e303f350d30cc9c6cf00d4850624e',
 phone:'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063',
});
const RECT_FOV_MODEL_ARTIFACTS=Object.freeze({
 global:'ed1105dc8259c93c5c8358f83fa68f0ff8b661b301fea7ff9195535504504d77',
 refiner:'e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1',
 phone:'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063',
});
const FAST_FOV_MODEL_ARTIFACTS=Object.freeze({
 global:'1f86e97430daf8c6f6c3ef7af48b4bcc28bbe897b0e4dab3045ae6b6d7c12159',
 refiner:'e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1',
 phone:'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063',
});
const FOV_MODEL_ARTIFACTS=Object.freeze({
 discovery:'3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2',
 refiner:'e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1',
 global:'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063',
});
const PROFILE_ARTIFACTS=Object.freeze({[REALTIME_FOV_ALGORITHM]:FOV_MODEL_ARTIFACTS,[REALTIME_FAST_FOV_ALGORITHM]:FAST_FOV_MODEL_ARTIFACTS,[REALTIME_RECT_FOV_ALGORITHM]:RECT_FOV_MODEL_ARTIFACTS,[REALTIME_HARDPOS_RECT_FOV_ALGORITHM]:HARDPOS_RECT_FOV_MODEL_ARTIFACTS});
const validProfileArtifacts=(profile,value)=>!!(value&&typeof value==='object'&&Object.keys(value).length===3&&Object.entries(PROFILE_ARTIFACTS[profile]).every(([key,digest])=>Object.hasOwn(value,key)&&value[key]===digest));
const MODEL_HASHES={
 'YOLOX-S640+ByteTrack-body-face/1':'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063',
 'RFDETR-N384+YOLOX-S640+ByteTrack-body-face/1':'3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2',
 'YOLOX-S640+ByteTrack-body-face/2':'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063',
 [REALTIME_ALGORITHM]:'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063',
 [REALTIME_RF_ALGORITHM]:'3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2',
 [REALTIME_TILED_ALGORITHM]:'3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2',
 [REALTIME_FOV_ALGORITHM]:FOV_MODEL_ARTIFACTS.discovery,
 [REALTIME_FAST_FOV_ALGORITHM]:FAST_FOV_MODEL_ARTIFACTS.global,
 [REALTIME_RECT_FOV_ALGORITHM]:RECT_FOV_MODEL_ARTIFACTS.global,
 [REALTIME_HARDPOS_RECT_FOV_ALGORITHM]:HARDPOS_RECT_FOV_MODEL_ARTIFACTS.global,
};
export function supportsRealtimeMonitor(capabilities){return capabilities?.realtimeFramesReady===true&&capabilities.realtimeFramesProtocol===REALTIME_PROTOCOL&&Object.hasOwn(MODEL_HASHES,capabilities.realtimeFramesAlgorithm)&&(!Object.hasOwn(PROFILE_ARTIFACTS,capabilities.realtimeFramesAlgorithm)||validProfileArtifacts(capabilities.realtimeFramesAlgorithm,capabilities.realtimeFramesModelArtifacts));}

export async function imageBytesSha256(blob){const bytes=await blob.arrayBuffer();return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');}

export function validateRealtimeFrame(packet,binding){
 if(!packet||packet.protocol!==REALTIME_PROTOCOL||!Object.hasOwn(MODEL_HASHES,packet.algorithm)||packet.modelSha256!==MODEL_HASHES[packet.algorithm]||packet.session!==binding.session||packet.source!==binding.source||packet.generation!==binding.generation||packet.sequence!==binding.sequence||packet.sourceTime!==binding.time||packet.imageSha256!==binding.imageSha256||packet.width!==binding.width||packet.height!==binding.height||packet.assurance!=='Candidate'||packet.accuracyValidated!==false||packet.formalBehaviorCount!==0||typeof packet.valid!=='boolean'||!hex(packet.modelSha256,64))throw Error('RealtimeBindingRejected');
 if(Object.hasOwn(PROFILE_ARTIFACTS,packet.algorithm)&&!validProfileArtifacts(packet.algorithm,packet.modelArtifacts))throw Error('RealtimeModelArtifactsRejected');
 for(const kind of ['people','faces']){
  // 与节点有界30目标保持一致，专项复核的6人预算不能静默截断实际人体/人脸显示。
  const rows=packet[kind];if(!Array.isArray(rows)||rows.length>30||new Set(rows.map(row=>row.id)).size!==rows.length)throw Error('RealtimeRowsRejected');
  for(const row of rows)if(!hex(row.id,20)||!validBox(row.box)||!finite(row.score,0,1)||!['Detection','AssociatedDetection'].includes(row.evidenceKind))throw Error('RealtimeRowsRejected');
  for(const row of rows)if(row.helmetCandidate){const hat=row.helmetCandidate;if(!['Helmet','NoHelmet','Unknown'].includes(hat.state)||typeof hat.reason!=='string'||hat.reason.length>80||!finite(hat.sourceTime,0,packet.sourceTime)||packet.sourceTime-hat.sourceTime>2.5||hat.state!=='Unknown'&&!finite(hat.score,0,1))throw Error('RealtimeHelmetRejected');}
  for(const row of rows)if(row.subjectId!==undefined||row.subjectName!==undefined){if(!binding.allowIdentity||typeof row.subjectId!=='string'||!row.subjectId.length||row.subjectId.length>200||typeof row.subjectName!=='string'||!row.subjectName.length||row.subjectName.length>200||!finite(row.similarity,.6,1)||!finite(row.identitySourceTime,0,packet.sourceTime)||packet.sourceTime-row.identitySourceTime>5)throw Error('RealtimeIdentityRejected');}
  for(const row of rows)if(row.phoneCandidate){const p=row.phoneCandidate;if(p.state!=='PhoneVisible'||!finite(p.score,.3,1)||p.sourceTime!==packet.sourceTime)throw Error('RealtimePhoneRejected');}
 }
 if(packet.phoneReview){const p=packet.phoneReview;if(!['Running','Reviewed','Unknown'].includes(p.status)||!hex(p.id,20)||p.generation!==packet.generation||!finite(p.sourceTime,0,packet.sourceTime)||p.reason!==undefined&&(typeof p.reason!=='string'||p.reason.length>80))throw Error('RealtimePhoneRejected');for(const k of ['phoneUse','photographing'])if(p[k]!==undefined&&(typeof p[k]!=='boolean'||!finite(p.score,.8,1)))throw Error('RealtimePhoneRejected');}
 if(!packet.valid&&(packet.people.length||packet.faces.length))throw Error('RealtimeRowsRejected');
 return packet;
}

// 仅短期显示投影；每条轨迹必须来自最新真实检测，已丢失的人不会靠预测长期留屏。
// 硬验收门仍为媒体年龄1000ms/收包墙钟800ms；显示提前50ms清除，为帧排程与Vue提交留余量。
// 固定内部显示预算不接受请求配置；外推仍最多650ms，不能据此保证长任务停顿或覆盖率。
const REALTIME_SOURCE_DISPLAY_SECONDS=.95,REALTIME_RECEIVE_DISPLAY_MS=750;
// 最新检测删除ID即清屏；显示预测不回写人数、身份或考勤。
/** @param {{now?:()=>number,reducedMotion?:()=>boolean}} [options] */
export function createRealtimeProjection({now=()=>performance.now(),reducedMotion=()=>false}={}){
 let previous=null,current=null,receivedAt=0;
 const motion=createBoxMotion();
 return {
  clear(){previous=current=null;receivedAt=0;motion.clear();},
  offer(packet){previous=current?.session===packet.session&&current.source===packet.source&&current.generation===packet.generation&&!packet.reset?current:null;current=packet;receivedAt=now();motion.offer(packet);},
  read(time){
   const at=now();
   if(!current||!current.valid||at-receivedAt>=REALTIME_RECEIVE_DISPLAY_MS||!finite(time,0,1e9)||time-current.sourceTime<-.08||time-current.sourceTime>=REALTIME_SOURCE_DISPLAY_SECONDS){motion.clear();return null;}
   const age=Math.min(.65,Math.max(0,time-current.sourceTime)),dt=previous?current.sourceTime-previous.sourceTime:0;
   const project=kind=>current[kind].map(row=>{
    let box={...row.box};const old=previous?.[kind]?.find(p=>p.id===row.id);
    if(old&&dt>=.1&&dt<=1){const dx=(box.x-old.box.x)/dt*age,dy=(box.y-old.box.y)/dt*age;if(Math.abs(dx)<.12&&Math.abs(dy)<.12){box.x=Math.max(0,Math.min(1-box.w,box.x+dx));box.y=Math.max(0,Math.min(1-box.h,box.y+dy));}}
    return {...row,box,displayBox:box,displayOnly:true,locationOnly:true,trackingOnly:true};
   });
   const display=motion.sample({people:project('people'),faces:project('faces')},{time,at,reducedMotion:reducedMotion()});
   return {...current,...display,projectedTime:time,displayOnly:true};
  }
 };
}

/** @param {any} options */
/** @param {any} options */
export function createRealtimeCapture({longEdge=1280,makeCanvas=()=>document.createElement('canvas'),hash=imageBytesSha256}={}){
 if(typeof longEdge!=='function'&&![640,1280,1920].includes(longEdge))throw Error('RealtimeCaptureSizeInvalid');
 let canvas=null,epoch=0,qualityScope=null,qualityMemory=null;
 const same=(a,b)=>a&&b&&Object.keys(a).every(key=>a[key]===b[key]);
 const clearQuality=()=>{qualityScope=qualityMemory=null;};
 return {
  async read(video,readTime,signal,grantedLongEdge=1920,captureScope=null){
   if(video?.seeking)clearQuality();
   if(!video||video.seeking||video.readyState<2||!video.videoWidth||signal?.aborted)return null;
   const desired=typeof longEdge==='function'?longEdge():longEdge;
   if(![640,1280,1920].includes(desired)||![1280,1920].includes(grantedLongEdge))throw Error('RealtimeCaptureSizeInvalid');
   const own=epoch;canvas??=makeCanvas();let width,height,time;
   const draw=edge=>{
    const pixels=edge===1920?2073600:921600,scale=Math.min(1,edge/Math.max(video.videoWidth,video.videoHeight),Math.sqrt(pixels/(video.videoWidth*video.videoHeight)));
    width=Math.max(16,Math.round(video.videoWidth*scale));height=Math.max(16,Math.round(video.videoHeight*scale));
    if(canvas.width!==width)canvas.width=width;if(canvas.height!==height)canvas.height=height;
    time=readTime();canvas.getContext('2d').drawImage(video,0,0,width,height);
   };
   const encode=quality=>new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
   draw(Math.min(desired,grantedLongEdge));
   // Cache only a scoped fact that .9 exceeded512KiB. Never store pixels, Blob or PTS.
   const scoped=captureScope&&Number.isInteger(captureScope.generation)&&typeof captureScope.session==='string'&&typeof captureScope.source==='string'
    &&captureScope.grant&&typeof captureScope.grant==='object'&&desired===1920&&grantedLongEdge===1920;
   const nextScope=scoped?{video,sourceURL:video.currentSrc||video.src||'',srcObject:video.srcObject||null,videoWidth:video.videoWidth,videoHeight:video.videoHeight,
    width,height,desired,grantedLongEdge,session:captureScope.session,source:captureScope.source,generation:captureScope.generation,grant:captureScope.grant,signal}:null;
   if(!same(qualityScope,nextScope)){qualityScope=nextScope;qualityMemory=null;}
   const ownScope=qualityScope,hit=ownScope&&qualityMemory?.scope===ownScope&&qualityMemory.remaining>0?qualityMemory:null;
   const live=()=>own===epoch&&!signal?.aborted&&qualityScope===ownScope&&(!ownScope||!video.seeking&&video.videoWidth===ownScope.videoWidth&&video.videoHeight===ownScope.videoHeight&&(video.currentSrc||video.src||'')===ownScope.sourceURL&&(video.srcObject||null)===ownScope.srcObject);
   const firstQuality=hit ? .82 : .9;let blob=await encode(firstQuality);
   if(!live())return null;
   const provedHighOversize=firstQuality===.9&&blob?.size>512*1024&&scoped;
   // One new draw per sample; only the existing1280 fallback may draw again with a fresh PTS.
   if(firstQuality===.9&&blob?.size>512*1024&&desired===1920&&grantedLongEdge===1920)blob=await encode(.82);
   if(!live())return null;
   if(blob?.size>512*1024&&width>1280){draw(1280);blob=await encode(.9);}
   if(!live())return null;
   if(!blob||blob.size>512*1024){qualityMemory=null;throw Error('RealtimeCaptureInvalid');}
   const imageSha256=await hash(blob);if(!live())return null;
   if(provedHighOversize)qualityMemory={scope:ownScope,remaining:29};
   else if(hit&&qualityMemory===hit)qualityMemory={scope:ownScope,remaining:hit.remaining-1};
   else qualityMemory=null;
   return {blob,time,width,height,imageSha256};
  },
  close(){epoch++;clearQuality();if(canvas){canvas.width=canvas.height=1;canvas=null;}}
 };
}

/** @param {any} options */
export function createRealtimeMonitor({api,capture,present,clear=()=>{},onState=()=>{},fetcher=globalThis.fetch,minimumIntervalMs=200,sourceKinds=['Camera','Example'],allowIdentity=false,maxLongEdge=()=>1280,now=()=>Date.now(),sleep=delay}={}){
 // 必须早于短租约的7秒续租窗口排空续开；末次授权被会话期限截短后不能逐帧重复续租。
 const sessionRolloverLeadMs=10000;
 let epoch=0,generation=1,sequence=0,running=false,visible=true,disposed=false,current=null,lease=null,abort=null,worker=null,transition=Promise.resolve(),total=0;
 const emit=(status,extra={})=>onState({status,running,loading:status==='Opening',totalFrames:total,...extra});
 const live=own=>own===epoch&&running&&!disposed;
 function checkedLease(value){
  if(!value||!current||value.session!==current.session||value.source!==current.source||typeof value.grant!=='string'||value.grant.length>4096||typeof value.signature!=='string'||!finite(value.expiresAtMs,now()+1,now()+35000))throw Error('RealtimeGrantRejected');
  const url=new URL(value.endpoint);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('RealtimeEndpointRejected');
  const edge=value.maxLongEdge??1280;if(![1280,1920].includes(edge))throw Error('RealtimeGrantRejected');
  return {...value,maxLongEdge:edge,endpoint:url.href.replace(/\/$/,'')};
 }
 async function request(path,metadata,blob,signal){
  const held=lease;if(!held)throw Error('RealtimeGrantMissing');const controller=new AbortController(),cancel=()=>controller.abort();signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
  const timer=setTimeout(cancel,path==='close'?4000:2500);
  try{const response=await fetcher(held.endpoint+'/realtime/'+path,{method:'POST',credentials:'omit',redirect:'error',signal:controller.signal,headers:{'Content-Type':blob?'image/jpeg':'application/json','x-vision-grant':held.grant,'x-vision-signature':held.signature,...(metadata?{'x-vision-frame':JSON.stringify(metadata)}:{})},body:blob||'{}'});const value=await response.json();if(!response.ok){const error=Error('RealtimeRequestFailed');error.status=response.status;error.code=typeof value.detail==='string'&&/^Realtime[A-Za-z]+$/.test(value.detail)?value.detail:'RealtimeRequestFailed';throw error;}return value;}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}
 }
 async function drain(){
  if(!current)return;
  const held=current;emit('Draining');
  if(lease){const end=now()+120000;while(true){const value=await request('close');if(value.closed!==true||value.session!==held.session||typeof value.nativeDrained!=='boolean')throw Error('RealtimeDrainProofInvalid');if(value.nativeDrained)break;if(now()>=end)throw Error('RealtimeDrainPending');await sleep(500);}}
  const value=await api('Close',{Ticket:held.ticket});if(value.closed!==true||value.nativeDrained!==true)throw Error('RealtimeLegacyDrainPending');
  if(current===held){current=lease=null;}emit('Paused',{nativeDrained:true});
 }
 async function pump(source,own,signal){
  let failure=0,lastTime=-1;
  try{
   while(live(own)){
    if(!visible){await sleep(250,signal);continue;}
    if(!current||now()>=current.expiresAtMs-sessionRolloverLeadMs||sequence>=1190){
     if(current)await drain();if(!live(own))break;
     current=await api('Open',source);if(!hex(current?.ticket,64)||!hex(current?.session,32))throw Error('RealtimeOpenRejected');
     sequence=0;generation++;lastTime=-1;lease=null;if(!live(own))break;
    }
    if(!lease||now()>=lease.expiresAtMs-7000){const edge=maxLongEdge();lease=checkedLease(await api('GrantRealtime',{Ticket:current.ticket,...(edge===1920?{MaxLongEdge:1920}:{})}));if(!live(own))break;}
    const started=now(),ownGeneration=generation;
    try{
     const frame=await capture(signal,lease.maxLongEdge,{session:current.session,source:current.source,generation:ownGeneration,grant:lease});if(!frame){await sleep(150,signal);continue;}
     if(!live(own)||!visible||ownGeneration!==generation)continue;
     if(frame.time===lastTime){await sleep(100,signal);continue;}lastTime=frame.time;
     const metadata={generation:ownGeneration,sequence:++sequence,time:frame.time,imageSha256:frame.imageSha256};
     const packet=await request('frames',metadata,frame.blob,signal);
     validateRealtimeFrame(packet,{...metadata,...frame,session:current.session,source:current.source,allowIdentity});
     if(!live(own)||!visible||ownGeneration!==generation)continue;
     present(packet);total++;failure=0;emit('Presented',{sourceTime:packet.sourceTime,sequence:packet.sequence,elapsedMs:packet.elapsedMs,people:packet.people.length});
    }catch(error){
     if(!live(own)||signal.aborted)break;clear();failure++;emit('Recovering',{errorCode:error?.code||'RealtimeFrameUnavailable'});
     if(error?.status===403){lease=null;if(now()>=current.expiresAtMs-sessionRolloverLeadMs)continue;}
     // 结果未知的 POST 不重放；下一次只采新图。节点锁在实际 native 排空前不会释放。
     await sleep(Math.min(3000,250*2**Math.min(failure,3)),signal);
    }
    if(live(own))await sleep(Math.max(0,Math.max(200,minimumIntervalMs)-(now()-started)),signal);
   }
  }catch(error){if(live(own)&&error?.name!=='AbortError'){running=false;clear();emit('Error',{errorCode:error?.code||'RealtimeUnavailable',error:'实时定位暂不可用，视频继续播放；可重新开启识别。'});}}
  finally{if(current)try{await drain();}catch{running=false;emit('DrainPending',{nativeDrained:false,error:'旧识别任务尚未确认排空，请稍后重试。'});}if(own===epoch){running=false;emit('Paused');}}
 }
 function start(source){
  if(disposed)return Promise.reject(Error('RealtimeControllerClosed'));
  if(!source||!sourceKinds.includes(source.SourceKind)||source.SourceKind==='Example'&&!hex(source.ExampleId,32))return Promise.reject(Error('RealtimeSourceInvalid'));
  const own=++epoch;running=false;abort?.abort();clear();emit('Opening');
  const work=transition.catch(()=>{}).then(async()=>{if(worker)await worker;if(current)await drain();if(own!==epoch||disposed)return;running=true;abort=new AbortController();worker=pump({...source},own,abort.signal);emit('Running');});transition=work;return work;
 }
 function stop(){epoch++;running=false;abort?.abort();clear();const work=transition.catch(()=>{}).then(async()=>{if(worker)await worker;if(current)await drain();});transition=work;return work;}
 return {start,stop,invalidate(){generation++;clear();},setVisible(value){visible=!!value;generation++;clear();},close(){disposed=true;return stop();}};
}

// 登录通道复用既有 DiyToken/节点登记；短授权只负责当前显示，不开放匿名身份或媒体权限。
export function createPrivateRealtimeApi({request,endpoint,identity=()=>false}){
 let held=null,ticket=null;
 const lease=value=>({...value,endpoint:endpoint()});
 return async(action,payload={})=>{
  if(action==='Open'){
   const value=await request('/realtime/private-open',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceKind:payload.SourceKind,identity:identity(),consent:identity()})});
   held=value;ticket=value.ticket;return {...value,expiresAtMs:value.sessionExpiresAtMs};
  }
  if(!held||payload.Ticket!==ticket)throw Error('RealtimePrivateTicketRejected');
  if(action==='GrantRealtime'){
   held=await request('/realtime/private-renew',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({grant:held.grant,signature:held.signature})});return lease(held);
  }
  if(action==='Close')return request('/realtime/close',{method:'POST',headers:{'Content-Type':'application/json','x-vision-grant':held.grant,'x-vision-signature':held.signature},body:'{}'});
  throw Error('RealtimePrivateActionRejected');
 };
}
