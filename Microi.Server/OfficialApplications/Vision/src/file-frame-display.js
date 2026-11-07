// 录像原生像素由节点检测；浏览器只解码同一份 JPEG 并绘框，绝不据显示结果写考勤或身份。
import {validateHelmetCandidate,decorateHelmetRows} from './helmet-candidate.js';
export const FILE_FRAME_PROTOCOL='VisionFileDisplayFrame/1';
export const FILE_FRAME_PIPELINE='yolox-s-coco-native1280-v1';
export const FILE_FRAME_PIPELINE_HASH='bfeb211d830949b09d1447a8032b82d0b19fa61039a39ca95916649f71b6de97';
export const FILE_FRAME_MODEL_SHA='b043286f955262e16f5a7dbf09f35511bf0cecc9591285ee71cfa1d71a956110';
const FACE_MODEL='opencv-yunet-2023mar+face-location-v1';
const MAX_JPEG=1048576,MAX_PIXELS=8294400;
const text=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);
const hex=(v,n=64)=>typeof v==='string'&&new RegExp(`^[a-f0-9]{${n}}$`).test(v);
const finite=(v,min=0)=>typeof v==='number'&&Number.isFinite(v)&&v>=min;
const boxValid=b=>b&&Object.keys(b).length===4&&['x','y','w','h'].every(k=>finite(b[k]))&&b.w>0&&b.h>0&&b.x+b.w<=1.000001&&b.y+b.h<=1.000001;
const fail=()=>{throw Error('录像原帧回执绑定无效');};
const sameJson=(a,b)=>a===b||!!a&&!!b&&typeof a==='object'&&typeof b==='object'&&Array.isArray(a)===Array.isArray(b)&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(key=>Object.hasOwn(b,key)&&sameJson(a[key],b[key]));
async function hashBytes(bytes){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');}
const freshId=()=>crypto.randomUUID().replaceAll('-','');

export function supportsFileFrameDisplay(caps,edge){return edge!=='platform'&&!!edge&&caps?.fileFrameDisplayReady===true&&caps.fileFrameDisplayTransport==='direct'&&caps.fileFrameDisplayProtocol===FILE_FRAME_PROTOCOL&&caps.fileFrameDisplayPipeline===FILE_FRAME_PIPELINE&&caps.fileFrameDisplayPipelineHash===FILE_FRAME_PIPELINE_HASH&&caps.fileFrameDisplayModelSha256===FILE_FRAME_MODEL_SHA&&caps.fileFrameDisplayAccuracyValidated===false;}

function validateScope(scope){
 if(!scope||!hex(scope.assetId,32)||!text(scope.session)||!hex(scope.sourceSha256)||typeof scope.objectId!=='string'||!scope.objectId||scope.objectId.length>200||typeof scope.tenant!=='string'||!scope.tenant||scope.tenant!==scope.tenant.toLowerCase()||!finite(scope.duration)||scope.duration<=0)fail();
 return Object.fromEntries(['assetId','objectId','sourceSha256','session','tenant','duration'].map(key=>[key,scope[key]]));
}

export function validateFileFrameJob(job,binding,id=undefined){
 if(!job||!hex(job.id,32)||id!==undefined&&job.id!==id||!['Queued','Running','Completed','Failed','Cancelled','Expired'].includes(job.status)||job.ephemeral!==true||job.displayOnly!==true||job.accuracyValidated!==false||typeof job.nativeDrained!=='boolean')fail();
 for(const key of ['assetId','session','displaySession','displayGeneration','sequence','requestedTime','requestId'])if(job[key]!==binding[key])fail();
 return job;
}

export async function validateFileFrame(frame,scope,binding,{hash=hashBytes}={}){
 if(!frame||frame.protocol!==FILE_FRAME_PROTOCOL||frame.action!=='DisplayFileFrame'||frame.sourceRole!=='RegisteredPlaybackNativeFrame'||frame.pipeline!==FILE_FRAME_PIPELINE||frame.pipelineHash!==FILE_FRAME_PIPELINE_HASH||frame.model!=='yolox-s-coco-0.1.1rc0+native1280-v1'||frame.modelSha256!==FILE_FRAME_MODEL_SHA||frame.displayOnly!==true||frame.accuracyValidated!==false||frame.objectId!==scope.objectId||frame.sourceSha256!==scope.sourceSha256||frame.tenant!==scope.tenant||!text(frame.owner)||typeof frame.nodeVersion!=='string'||!frame.nodeVersion||typeof frame.valid!=='boolean'||typeof frame.faceKnown!=='boolean'||!['Full','Unknown'].includes(frame.coverage)||!finite(frame.wallTimeMs))fail();
 for(const key of ['assetId','session','displaySession','displayGeneration','sequence','requestedTime','requestId'])if(frame[key]!==binding[key])fail();
 const base=frame.timeBase;
 if(!Number.isSafeInteger(frame.pts)||frame.pts<0||!Number.isSafeInteger(base?.num)||base.num<1||!Number.isSafeInteger(base?.den)||base.den<1||!finite(frame.actualTime)||Math.abs(frame.actualTime-frame.pts*base.num/base.den)>1e-7||frame.actualTime<binding.requestedTime-1e-7||frame.actualTime-binding.requestedTime>.150001||frame.actualTime>scope.duration+.150001)fail();
 const {nativeWidth:w,nativeHeight:h,displayWidth:dw,displayHeight:dh,transform:t}=frame;
 if(![w,h].every(v=>Number.isSafeInteger(v)&&v>=16)||![dw,dh].every(v=>Number.isSafeInteger(v)&&v>=1)||w*h>MAX_PIXELS||dw*dh>640*640||Math.max(dw,dh)>640||dw>w||dh>h||!t||Object.keys(t).length!==4||!finite(t.scaleX)||!finite(t.scaleY)||Math.abs(t.scaleX-dw/w)>1e-7||Math.abs(t.scaleY-dh/h)>1e-7||t.offsetX!==0||t.offsetY!==0||!hex(frame.sourcePixelSha256)||!hex(frame.displayJpegSha256))fail();
 for(const [kind,threshold] of [['people',.5],['faces',.9]]){
  if(!Array.isArray(frame[kind])||frame[kind].length>30)fail();
  for(const row of frame[kind])if(!boxValid(row?.box)||!finite(row.score)||row.score<threshold||row.score>1)fail();
 }
 if(frame.faceKnown&&frame.faceModel!==FACE_MODEL||!frame.faceKnown&&frame.faces.length||!frame.valid&&(frame.people.length||frame.faces.length||frame.faceKnown)||frame.coverage==='Unknown'&&(frame.people.length||frame.faces.length))fail();
 // HTTPS 节点提供显示可信通道；这里只比对签名正文结构，不声称浏览器持有私钥验签。
 if(typeof frame.observation!=='string'||frame.observation.length>65536||typeof frame.signature!=='string'||!/^[A-Za-z0-9+/]{43}=$/.test(frame.signature))fail();
 let observed;try{observed=JSON.parse(frame.observation);}catch{fail();}
 const keys=Object.keys(frame).filter(k=>!['jpeg','observation','signature'].includes(k));
 if(!observed||Object.keys(observed).length!==keys.length||keys.some(k=>!Object.hasOwn(observed,k)||!sameJson(observed[k],frame[k])))fail();
 const encoded=frame.jpeg;
 if(typeof encoded!=='string'||encoded.length<8||encoded.length>Math.ceil(MAX_JPEG/3)*4||encoded.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))fail();
 let raw;try{raw=atob(encoded);}catch{fail();}
 if(raw.length>MAX_JPEG||raw.charCodeAt(0)!==255||raw.charCodeAt(1)!==216||raw.charCodeAt(2)!==255)fail();
 const bytes=Uint8Array.from(raw,ch=>ch.charCodeAt(0));
 if(await hash(bytes)!==observed.displayJpegSha256)fail();
 // 正文已逐字段相等，使用 JSON 自有快照；异步摘要期间外部对象改动不能换掉待显示框。
 const packet=observed;
 // PPE是独立可选候选：它损坏或绑定不符只降级自身，不能撤销已严格核对的人/脸和原图。
 if(Object.hasOwn(packet,'helmetCandidate')){
  try{packet.helmetCandidate=validateHelmetCandidate(packet.helmetCandidate,packet);}
  catch{packet.helmetCandidate=null;packet.helmetCandidateError='CandidateInvalid';}
 }
 return {packet,bytes};
}

export function clearFileFrameCanvas(canvas){
 if(!canvas)return;
 for(const key of ['presentedPts','presentedSequence','presentedFramehash','presentedSourcehash','presentedProtocol'])delete canvas.dataset[key];
 canvas.width=0;canvas.height=0;
}
export function presentFileFrameCanvas(canvas,decoded,packet){
 if(!canvas)throw Error('录像原帧画布不可用');
 clearFileFrameCanvas(canvas);
 try{
  if(decoded.width!==packet.displayWidth||decoded.height!==packet.displayHeight||!hex(packet.displayJpegSha256)||!finite(packet.actualTime))fail();
  const context=canvas.getContext('2d');if(!context)throw Error('录像原帧画布不可用');
  canvas.width=decoded.width;canvas.height=decoded.height;context.drawImage(decoded.surface,0,0,decoded.width,decoded.height);
  // 只有 drawImage 成功才发布实际画布时钟；排队/解码中时刻不能充当已显示时刻。
  canvas.dataset.presentedPts=String(packet.actualTime);canvas.dataset.presentedSequence=String(packet.sequence);canvas.dataset.presentedFramehash=packet.displayJpegSha256;canvas.dataset.presentedSourcehash=packet.sourceSha256;canvas.dataset.presentedProtocol=FILE_FRAME_PROTOCOL;
 }catch(error){clearFileFrameCanvas(canvas);throw error;}
}

async function decodeJpeg(bytes){
 const blob=new Blob([bytes],{type:'image/jpeg'});
 if(typeof createImageBitmap==='function'){const bitmap=await createImageBitmap(blob);return {surface:bitmap,width:bitmap.width,height:bitmap.height,close:()=>bitmap.close()};}
 const url=URL.createObjectURL(blob),image=new Image();let closed=false;
 const close=()=>{if(!closed){closed=true;image.src='';URL.revokeObjectURL(url);}};
 try{await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error('录像原帧解码失败'));image.src=url;});return {surface:image,width:image.naturalWidth,height:image.naturalHeight,close};}catch(error){close();throw error;}
}

// 仅匿名渲染 key，不生成跨帧人员 ID；单一几何对应才用脸替代身体框。
export function fileFrameDisplayRows(frame){
 if(!frame?.valid||frame.coverage!=='Full')return {people:[],faces:[],count:null,complete:false};
 const used=new Set();let ambiguous=false;
 const inside=(face,person)=>{const f=face.box,b=person.box;return f.x+f.w/2>=b.x&&f.x+f.w/2<=b.x+b.w&&f.y+f.h/2>=b.y&&f.y+f.h/2<=b.y+b.h*.75;};
 const people=frame.people.map((person,index)=>{
  const candidates=frame.faces.filter(face=>inside(face,person)),face=candidates.length===1?candidates[0]:null;
  const unique=face&&frame.people.filter(body=>inside(face,body)).length===1;
  if(candidates.length&&!unique)ambiguous=true;if(unique)used.add(face);
  return {id:'file-body-'+index,displayBox:{...(unique?face.box:person.box)},...(unique?{faceBox:{...face.box}}:{}),nativeDisplayOnly:true,locationOnly:true};
 });
 const faces=frame.faces.filter(face=>!used.has(face)).map((face,index)=>({id:'file-face-'+index,displayBox:{...face.box},nativeDisplayOnly:true}));
 // 与多个身体重叠的脸仍可画出，但不能再叠加成一个新人员。
 const detached=frame.faces.filter(face=>!frame.people.some(person=>inside(face,person))).length;
 const count=people.length+detached,complete=frame.faceKnown&&!ambiguous;
 return {people:decorateHelmetRows(people,frame.helmetCandidate),faces,count:count||complete?count:null,complete};
}

/** @param {{createRequest:()=>((path:string, options:any)=>Promise<any>),present:(decoded:any,packet:any)=>void,clear:()=>void,onState?:(state:any)=>void,decode?:(bytes:Uint8Array)=>Promise<any>,hash?:(bytes:Uint8Array)=>Promise<string>,id?:()=>string,now?:()=>number,delay?:(ms:number)=>Promise<any>,pollMs?:number,httpTimeoutMs?:number,jobTimeoutMs?:number,step?:number}} options */
export function createFileFrameDisplay({createRequest,present,clear,onState=(_state)=>{},decode=decodeJpeg,hash=hashBytes,id=freshId,now=()=>performance.now(),delay=ms=>new Promise(r=>setTimeout(r,ms)),pollMs=500,httpTimeoutMs=20000,jobTimeoutMs=125000,step=.4}){
 if(!finite(step)||step<.2||step>1)throw Error('录像原帧步长无效');
 let desired=null,worker=null,epoch=0,closed=false,blockedUntil=0,activeAbort=null;
 const live=(s,version)=>desired===s&&s.epoch===version&&!closed;
 const state=(s,status,extra={})=>{if(desired===s&&!closed)onState({status,...(s.lastTime!==null?{time:s.lastTime}:{}),...extra});};
 async function requestBound(request,path,options={},abortOnStop=true){
  const abort=new AbortController();if(abortOnStop)activeAbort=abort;let timer;
  try{return await Promise.race([request(path,{...options,signal:abort.signal}),new Promise((_,reject)=>{timer=setTimeout(()=>{abort.abort();const error=new Error('录像原帧请求超时');error.name='TimeoutError';reject(error);},httpTimeoutMs);})]);}
  finally{clearTimeout(timer);if(activeAbort===abort)activeAbort=null;}
 }
 async function cancelNative(request,job,binding){
  if(!job)return;
  const started=now();
  while(now()-started<=jobTimeoutMs){
   // 取消确认负责资源回收，不再被连续切源/卸载中止；自身HTTP超时仍中止请求并保留未知TTL保护。
   const stopped=validateFileFrameJob(await requestBound(request,`/file-frame-jobs/${job.id}`,{method:'DELETE'},false),binding,job.id);
   if(stopped.nativeDrained===true)return;
   await delay(pollMs);
  }
  throw Error('录像原帧任务尚未释放');
 }
 function ensureWorker(){if(worker||closed)return;worker=pump().finally(()=>{worker=null;if(desired&&(desired.playing||desired.once)&&!closed)ensureWorker();});}
 async function pump(){
  while(desired&&(desired.playing||desired.once)&&!closed){
   const s=desired,version=s.epoch;
   while(now()<blockedUntil){state(s,'Draining');await delay(pollMs);if(!live(s,version))break;}
   if(!live(s,version))continue;
   const binding={assetId:s.scope.assetId,session:s.scope.session,displaySession:s.displaySession,displayGeneration:s.generation,sequence:++s.sequence,requestedTime:s.position,requestId:id()};
   let job=null,decoded=null,submitted=false,presented=false;const began=now();
   try{
    state(s,'Submitting');submitted=true;
    job=validateFileFrameJob(await requestBound(s.request,'/file-frame-jobs',{method:'POST',body:JSON.stringify(binding)}),binding);
    if(!live(s,version))continue;
    // POST只登记作业，已完成的幂等重放也不带图；必须经GET当前授权重新读取完成帧。
    if(job.status==='Completed')job=validateFileFrameJob(await requestBound(s.request,`/file-frame-jobs/${job.id}`,{}),binding,job.id);
    while(['Queued','Running'].includes(job.status)){
     if(now()-began>jobTimeoutMs)throw Error('录像原帧分析超时');
     state(s,job.status);await delay(pollMs);if(!live(s,version))break;
     job=validateFileFrameJob(await requestBound(s.request,`/file-frame-jobs/${job.id}`,{}),binding,job.id);
    }
    if(!live(s,version))continue;
    if(job.status!=='Completed'||job.nativeDrained!==true)throw Error('录像原帧未完成，结果未知');
    const {packet,bytes}=await validateFileFrame(job.frame,s.scope,binding,{hash});if(!live(s,version))continue;
    if(s.lastTime!==null&&packet.actualTime<=s.lastTime&&s.sequence>1)throw Error('录像原帧时钟未推进');
    decoded=await decode(bytes);if(!live(s,version))continue;
    present(decoded,packet);presented=true;
    s.lastTime=packet.actualTime;s.position=packet.actualTime+step;s.once=false;
    state(s,'Presented',{time:packet.actualTime,sequence:packet.sequence});
    if(s.position>=s.scope.duration){s.playing=false;state(s,'End');}
   }catch(error){
    // 明确的客户端拒绝（含429）不占作业；网关5xx及408/499超时/断开都可能已写入，仍保护原作业TTL。
    const status=error?.status,definitelyRejected=Number.isInteger(status)&&status>=400&&status<500&&status!==408&&status!==499;
    if(submitted&&!job&&!definitelyRejected)blockedUntil=Math.max(blockedUntil,now()+jobTimeoutMs);
    if(live(s,version)){
     if(error?.status===429){state(s,'WaitingForNode');await delay(Math.max(1000,pollMs));}
     else{s.playing=false;s.once=false;clear();state(s,'Unavailable',{error:'原帧分析暂未完成，请稍后继续'});}
    }
   }finally{
    decoded?.close?.();
    try{await cancelNative(s.request,job,binding);}catch{blockedUntil=Math.max(blockedUntil,now()+jobTimeoutMs);if(live(s,version)){s.playing=false;s.once=false;state(s,'Draining',{error:'正在等待节点释放原任务'});}}
   }
   // 快服务器也不能快进媒体时钟；慢CPU只让显示变慢，完成图和作业先释放再等待。
   if(presented&&live(s,version)&&s.playing)await delay(Math.max(0,step*1000-(now()-began)));
  }
 }
 function stop({keepPicture=false}={}){epoch++;desired=null;activeAbort?.abort();if(!keepPicture)clear();onState({status:'Idle'});}
 function open(scope,{time=0,playing=true}={}){
  if(closed)throw Error('录像原帧显示已关闭');
  const clean=validateScope(scope);if(!finite(time)||time>=clean.duration)fail();
  stop();const displaySession=id();if(!text(displaySession))fail();
  desired={scope:clean,request:createRequest(),displaySession,generation:1,sequence:0,epoch,position:time,lastTime:null,playing:!!playing,once:true};ensureWorker();
 }
 function pause(){if(!desired)return;epoch++;desired.epoch=epoch;desired.generation++;desired.sequence=0;desired.playing=false;desired.once=false;state(desired,'Paused');}
 function play(){if(!desired||closed)return;epoch++;desired.epoch=epoch;desired.generation++;desired.sequence=0;if(desired.position>=desired.scope.duration){desired.position=0;desired.lastTime=null;clear();}desired.playing=true;desired.once=true;ensureWorker();}
 function seek(time,{playing=desired?.playing??false}={}){if(!desired||!finite(time)||time>=desired.scope.duration)fail();epoch++;Object.assign(desired,{epoch,generation:desired.generation+1,sequence:0,position:time,lastTime:null,playing:!!playing,once:true});clear();ensureWorker();}
 function close(){closed=true;stop();}
 return {open,play,pause,seek,stop,close,diagnostics:()=>({active:!!worker,playing:!!desired?.playing,generation:desired?.generation??0,sequence:desired?.sequence??0,presentedTime:desired?.lastTime??null,draining:now()<blockedUntil})};
}
