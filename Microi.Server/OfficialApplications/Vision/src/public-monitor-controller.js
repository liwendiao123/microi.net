import {publicTrialImageSha256,trialFrameMatches} from './public-trial-client.js';

const abortError=()=>new DOMException('公开试用已暂停','AbortError');
const hex=(value,size)=>typeof value==='string'&&new RegExp(`^[a-f0-9]{${size}}$`).test(value);
const box=b=>b&&['x','y','w','h'].every(k=>Number.isFinite(b[k]))&&b.x>=0&&b.y>=0&&b.w>0&&b.h>0&&b.x+b.w<=1.000001&&b.y+b.h<=1.000001;
function captureBounds(kind){
 if(kind==='Example')return {edge:1280,pixels:921600};
 if(kind==='Camera')return {edge:640,pixels:409600};
 throw Error('TrialSourceInvalid');
}
function wait(ms,signal){return new Promise((resolve,reject)=>{const cancel=()=>{clearTimeout(timer);reject(abortError());};const timer=setTimeout(()=>{signal?.removeEventListener('abort',cancel);resolve();},ms);signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();});}

// 共用MonitorPage只接收核验后的原帧，不接收或保存票据。
// Open/Close按生命周期串行；撤销显示不等于原生任务已排空。
/** @param {any} options */
export function createPublicMonitorController(options){
 const {api,capture,present,clear=()=>{},onState=()=>{},advance=async()=>true,now=()=>Date.now(),sleep=wait,id=()=>crypto.randomUUID().replace(/-/g,''),digest=publicTrialImageSha256}=options;
 let epoch=0,running=false,disposed=false,transition=Promise.resolve(),task=null,abort=null,current=null,draining=null,lastDrainFailed=false,stopPending=null,lastSubmittedAt=-Infinity,lastAcceptedAt=-Infinity,totalFrames=0;
 let state={status:'Idle',running:false,loading:false,nativeDrained:true,framesUsed:0};
 const emit=(status,extra={})=>{state={...state,status,running,loading:['Opening','Renewing'].includes(status),...extra};onState({...state});};
 const alive=own=>own===epoch&&running&&!disposed;
 function clearPicture(){clear();}
 async function drain(){
  if(!current)return true;if(draining)return draining;
  const held=current;emit('Draining',{loading:false,nativeDrained:false});
  draining=(async()=>{
   const deadline=now()+120000;
   while(true){
    if(now()>=deadline)throw Error('TrialNativeDrainPending');
    // 排空使用独立信号，重复停止不能撤销自身的原生排空证明。
    const requestAbort=new AbortController();let timer;
    const expired=new Promise((resolve,reject)=>{timer=setTimeout(()=>{requestAbort.abort();reject(Error('TrialNativeDrainPending'));},Math.max(1,Math.min(15000,deadline-now())));});
    let value;try{value=await Promise.race([api('Close',{Ticket:held.ticket},requestAbort.signal),expired]);}finally{clearTimeout(timer);}
    if(value.closed!==true||typeof value.nativeDrained!=='boolean')throw Error('TrialCloseProofInvalid');
    if(value.nativeDrained){if(current===held)current=null;lastDrainFailed=false;emit(running?'Renewing':'Paused',{nativeDrained:true,framesUsed:0});return true;}
    if(now()>=deadline)throw Error('TrialNativeDrainPending');
    await sleep(Math.min(1100,Math.max(1,deadline-now())));
   }
  })().catch(error=>{lastDrainFailed=true;running=false;emit('DrainPending',{loading:false,nativeDrained:false,errorCode:error?.code||'TrialNativeDrainPending',retryAfterSeconds:Number(error?.retryAfterSeconds)||0,error:error?.code==='TrialRateLimited'?'排空请求遇到试用限额；旧任务仍待确认，请稍后重试。':'旧试用原生任务尚未确认排空，请稍后重试。'});throw error;}).finally(()=>{draining=null;});
  return draining;
 }
 function validateOpen(value,source){
  if(!hex(value?.ticket,64)||!hex(value?.session,32)||value.source!==(source.SourceKind==='Camera'?'camera':source.ExampleId)||!Number.isFinite(value.expiresAtMs)||value.expiresAtMs<=now())throw Error('TrialOpenScopeInvalid');
  return {...value,used:0,sequence:0};
 }
 async function open(source,own){
  emit('Opening',{loading:true,error:'',framesUsed:0});
  // 停止之后迟到的成功Open仍属本组件，必须精确关闭。
  const value=await api('Open',source),opened=validateOpen(value,source);current=opened;
  if(!alive(own)){await drain();return false;}
  emit('Ready',{loading:false,nativeDrained:true});return true;
 }
 function verified(value,binding,frame){
  if(!trialFrameMatches(value,binding)||value.assurance!=='Candidate'||value.accuracyValidated!==false||value.formalBehaviorCount!==0||!value.result||value.result.width!==frame.width||value.result.height!==frame.height||typeof value.result.valid!=='boolean'||!Array.isArray(value.result.people)||value.result.people.length>6)throw Error('TrialFrameBindingInvalid');
  for(const person of value.result.people)if(!box(person.box)||person.faceBox&&!box(person.faceBox)||typeof person.id!=='string'||person.trackId!==undefined&&(!hex(person.trackId,20)||person.id!==person.trackId)||!Number.isFinite(person.score)||person.score<0||person.score>1||![null,true,false].includes(person.phoneUse)||![null,true,false].includes(person.photographing))throw Error('TrialFrameBindingInvalid');
  if(value.result.faces!==undefined&&(!Array.isArray(value.result.faces)||value.result.faces.length>6||value.result.faces.some(face=>!hex(face.trackId,20)||!box(face.box)||!Number.isFinite(face.score)||face.score<0||face.score>1||!['Detection','Tracking'].includes(face.evidenceKind))))throw Error('TrialFrameBindingInvalid');
  if(!value.result.valid&&value.result.people.length)throw Error('TrialFrameBindingInvalid');
 }
 async function loop(source,own,signal){
  let failure=null;
  try{
   const bounds=captureBounds(source.SourceKind);
   while(alive(own)){
    if(!current||current.used>=30||now()>=current.expiresAtMs-5000){
     if(current){emit('Renewing',{message:'短试用已到期或达到30帧，正在排空并续开。'});await drain();}
     if(!alive(own)||!await open(source,own))break;
    }
    // 成功ACK之后至少间隔2秒再提交，消除转发时延抖动；未知POST仍保留发送时预留，不因换票重置。
    const budgetWait=Math.max(0,2000-(now()-Math.max(lastSubmittedAt,lastAcceptedAt)));if(budgetWait)await sleep(budgetWait,signal);
    if(!alive(own))break;
    const frame=await capture(signal,source.SourceKind);if(!frame){await sleep(500,signal);continue;}
    try{
     if(!alive(own))break;
     if(typeof frame.image!=='string'||!frame.image.length||frame.image.length>699052||!Number.isFinite(frame.time)||frame.time<0||!Number.isInteger(frame.width)||!Number.isInteger(frame.height)||Math.max(frame.width,frame.height)>bounds.edge||frame.width*frame.height>bounds.pixels||Math.min(frame.width,frame.height)<1)throw Error('TrialCaptureInvalid');
     const imageSha256=await digest(frame.image);if(!alive(own))break;
     const held=current,sequence=++held.sequence,binding={session:held.session,source:held.source,generation:1,sequence,time:frame.time,imageSha256};
     held.used++;emit('Submitting',{framesUsed:held.used,loading:false,nativeDrained:false});
     lastSubmittedAt=now();let value=await api('Frame',{Ticket:held.ticket,Image:frame.image,Time:frame.time,Sequence:sequence,RequestId:id()},signal);
     lastAcceptedAt=now();
     const deadline=now()+125000;
     while(['Queued','Running'].includes(value.status)&&alive(own)){
      if(now()>=deadline)throw Error('TrialFrameDeadline');
      if(!hex(value.id,32))throw Error('TrialFrameBindingInvalid');
      emit('Reading',{framesUsed:held.used});await sleep(1100,signal);value=await api('Read',{Ticket:held.ticket,JobId:value.id},signal);
     }
     if(!alive(own))break;
     if(value.status!=='Completed')throw Error('TrialFrameNotCompleted');
     verified(value,binding,frame);present(frame,value);totalFrames++;emit('Presented',{framesUsed:held.used,totalFrames,sequence,sourceTime:frame.time,continuity:value.result.tracking?.continuity||'Unknown',nativeDrained:value.nativeDrained===true});
     if(!await advance(frame.time,signal)){running=false;break;}
    }finally{frame.close?.();}
   }
  }catch(error){if(alive(own)&&error?.name!=='AbortError'){failure=error;running=false;clearPicture();emit('Error',{loading:false,errorCode:error?.code||error?.message||'TrialFrameFailed',retryAfterSeconds:Number(error?.retryAfterSeconds)||0,error:error?.code==='TrialRateLimited'?'公开试用已达到请求限额，请稍后重试。':error?.code==='TrialTicketExpired'?'短试用已结束，正在排空，请重试。':'本原帧未完成识别，请重试；未知不表示正常。'});}}
  finally{
   if(current&&!lastDrainFailed)try{await drain();}catch{}
   if(own===epoch){running=false;if(!lastDrainFailed)emit(failure?'Error':'Paused',{loading:false});}
  }
 }
 async function quiesce(){const priorFailure=lastDrainFailed;if(task)await task.catch(()=>{});if(current){if(lastDrainFailed&&!priorFailure)throw Error('TrialNativeDrainPending');lastDrainFailed=false;await drain();}}
 function start(source){
  if(disposed)return Promise.reject(Error('TrialControllerClosed'));
  const kind=source?.SourceKind,exampleId=source?.ExampleId;
  if(!['Camera','Example'].includes(kind)||kind==='Example'&&!hex(exampleId,32))return Promise.reject(Error('TrialSourceInvalid'));
  // 在排队或Open等待之前固定票据来源；采集尺寸不能跟随迟到的UI或调用方对象变化。
  const frozenSource=Object.freeze(kind==='Example'?{SourceKind:kind,ExampleId:exampleId}:{SourceKind:kind});
  const own=++epoch;running=false;abort?.abort();clearPicture();emit('Opening',{loading:true,error:''});
  const work=transition.catch(()=>{}).then(async()=>{
   await quiesce();if(own!==epoch||disposed)return;
   lastDrainFailed=false;running=true;abort=new AbortController();
   if(!await open(frozenSource,own))return;
   if(!alive(own))return;
   task=loop(frozenSource,own,abort.signal);
  }).catch(error=>{if(own===epoch){running=false;if(!lastDrainFailed)emit('Error',{loading:false,errorCode:error?.code||'TrialOpenFailed',retryAfterSeconds:Number(error?.retryAfterSeconds)||0,error:error?.code==='TrialRateLimited'?'公开试用开启次数已达到限额，请稍后重试。':'公开试用连接未完成，请重试。'});}throw error;});
  transition=work;return work;
 }
 function stop(){
  ++epoch;running=false;abort?.abort();clearPicture();emit(current?'Draining':'Paused',{loading:false});
  if(stopPending)return stopPending;
  const work=transition.catch(()=>{}).then(quiesce);stopPending=work.finally(()=>{stopPending=null;});transition=stopPending;return stopPending;
 }
 return {start,stop,close(){disposed=true;return stop();},state(){return {...state};}};
}

// 暂停录像与实时摄像头共用这一有界JPEG采集器。
// 解码实际送检的同一个Blob，确保单画布像素与请求字节一致。
/** @param {any} options */
export function createPublicMonitorCapture({makeCanvas=()=>document.createElement('canvas'),encode,decode=blob=>createImageBitmap(blob)}={}){
 let canvas=null,epoch=0;
 return {
  async read(video,time,signal,sourceKind='Camera'){
   if(!video||video.seeking||video.readyState<2||!video.videoWidth||signal?.aborted)return null;
   // 录像保留更多原始像素；相机仍用640。长边与面积同时有界，向下取整且不放大小图。
   const own=epoch,bounds=captureBounds(sourceKind),scale=Math.min(1,bounds.edge/Math.max(video.videoWidth,video.videoHeight),Math.sqrt(bounds.pixels/(video.videoWidth*video.videoHeight)));
   canvas??=makeCanvas();canvas.width=Math.max(1,Math.floor(video.videoWidth*scale));canvas.height=Math.max(1,Math.floor(video.videoHeight*scale));
   const width=canvas.width,height=canvas.height;canvas.getContext('2d').drawImage(video,0,0,width,height);
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.78));if(!blob||blob.size>512*1024)throw Error('TrialCaptureInvalid');
   if(own!==epoch||signal?.aborted)return null;const image=await encode(blob);if(own!==epoch||signal?.aborted)return null;
   const surface=await decode(blob);if(own!==epoch||signal?.aborted){surface.close?.();return null;}let released=false;
   return {image,time,width,height,surface,close(){if(!released){released=true;surface.close?.();}}};
  },
  close(){epoch++;if(canvas){canvas.width=canvas.height=1;canvas=null;}}
 };
}
