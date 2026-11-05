// 当前图像与服务端跟踪回执一起呈现；不做浏览器纹理搜索，不输出考勤或身份事实。
export const TRACKING_PROTOCOL='VisionTrackingFrame/1';
export const TRACKING_BATCH_PROTOCOL='VisionTrackingBatch/1';
const FACE_MODEL='opencv-yunet-2023mar+face-location-v1';
const LEGACY_ALGORITHM='OpenCV-KCF+initial-appearance/1';
const REGISTERED_ALGORITHMS=Object.freeze([LEGACY_ALGORITHM,'OpenCV-KCF-work640-230400+initial-appearance/2','OpenCV-KCF-face384-82944-rest640-230400+initial-appearance/3','OpenCV-KCF-face384-relative-rest640+initial-appearance/4','OpenCV-KCF-face384-relative-rest640+initial-appearance+fresh-anchor/5']);
// 旧能力字段缺失才兼容v1；显式未知值不得通过回包自行选择算法。
function expectedAlgorithm(value){return value===undefined?LEGACY_ALGORITHM:REGISTERED_ALGORITHMS.includes(value)?value:null;}
export function trackingAlgorithm(capabilities){return expectedAlgorithm(capabilities?.serverTrackingAlgorithm);}
const boxValid=b=>b&&Object.keys(b).length===4&&['x','y','w','h'].every(k=>Number.isFinite(b[k]))&&b.x>=0&&b.y>=0&&b.w>0&&b.h>0&&b.x+b.w<=1.000001&&b.y+b.h<=1.000001;
const hex=(value,length)=>typeof value==='string'&&new RegExp(`^[a-f0-9]{${length}}$`).test(value);
async function sha256(text){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(v=>v.toString(16).padStart(2,'0')).join('');}

export function supportsServerTracking(capabilities,edge){return edge!=='platform'&&!!edge&&capabilities?.serverTrackingReady===true&&capabilities.serverTrackingProtocol===TRACKING_PROTOCOL&&capabilities.serverTrackingTransport==='direct'&&trackingAlgorithm(capabilities)!==null;}
export function supportsTrackingBatch(capabilities){return capabilities?.serverTrackingBatchProtocol===TRACKING_BATCH_PROTOCOL&&capabilities.serverTrackingBatchMaxFrames===5;}

export function validateTrackingFrame(result,scope,frame,sequence,imageSha256){
 if(!result||result.protocol!==TRACKING_PROTOCOL||result.action!=='TrackCurrentFrame'||result.displayOnly!==true||expectedAlgorithm(scope.algorithm)===null||result.algorithm!==expectedAlgorithm(scope.algorithm)||result.model!==scope.model||result.modelSha256!==scope.modelSha256||result.faceModel!==FACE_MODEL||result.session!==scope.session||result.source!==scope.source||result.generation!==scope.generation||result.sequence!==sequence||result.time!==frame.time||result.imageSha256!==imageSha256||result.width!==frame.width||result.height!==frame.height||!hex(result.pixelSha256,64)||!hex(result.frameId,32)||typeof result.valid!=='boolean'||typeof result.personCountKnown!=='boolean'||typeof result.faceCountKnown!=='boolean'||!Number.isFinite(result.elapsedMs)||result.elapsedMs<0)throw Error('服务端跟踪原帧绑定无效');
 // 浏览器没有签名私钥：核对节点回执结构与原帧，不把此显示通道当作后端验签的统计证据。
 if(typeof result.observation!=='string'||result.observation.length>65536||typeof result.signature!=='string'||!/^[A-Za-z0-9+/]{43}=$/.test(result.signature))throw Error('跟踪显示回执无效');
 const signed=JSON.parse(result.observation);
 for(const key of ['protocol','action','displayOnly','algorithm','model','modelSha256','faceModel','owner','tenant','session','source','generation','sequence','time','imageSha256','pixelSha256','frameId','width','height','valid','personCountKnown','faceCountKnown','elapsedMs','people','faces'])if(JSON.stringify(signed?.[key])!==JSON.stringify(result[key]))throw Error('跟踪显示回执不一致');
 const clean=(kind,rows)=>{
  if(!Array.isArray(rows)||rows.length>6)throw Error('跟踪目标数量无效');
  const ids=new Set();
  return rows.map(row=>{
   const a=row?.anchor;
   if(!hex(row?.trackId,20)||ids.has(row.trackId)||!boxValid(row.box)||!['Detection','Tracking'].includes(row.evidenceKind)||!a||a.model!==(kind==='person'?scope.modelSha256:FACE_MODEL)||!Number.isInteger(a.sequence)||a.sequence<1||a.sequence>sequence||!Number.isFinite(a.time)||a.time<0||a.time>frame.time||!hex(a.pixelSha256,64)||!Number.isFinite(a.score)||a.score<(kind==='person'?.5:.9)||a.score>1||!Number.isFinite(row.appearanceCorrelation)||Math.abs(row.appearanceCorrelation)>1||!Number.isFinite(row.minimumCellCorrelation)||Math.abs(row.minimumCellCorrelation)>1)throw Error('跟踪框证据无效');
   if(row.evidenceKind==='Detection'&&(a.sequence!==sequence||a.time!==frame.time||a.pixelSha256!==result.pixelSha256))throw Error('跟踪检测锚点不是原帧');
   if(row.evidenceKind==='Tracking'&&(a.sequence>=sequence||a.time>=frame.time))throw Error('跟踪锚点顺序无效');
   ids.add(row.trackId);return {trackId:row.trackId,box:{...row.box},evidenceKind:row.evidenceKind,anchor:{sequence:a.sequence,time:a.time,score:a.score}};
  });
 };
 const people=clean('person',result.people),faces=clean('face',result.faces);
 if(!result.valid&&(people.length||faces.length||result.personCountKnown||result.faceCountKnown))throw Error('不可用图像不能声明目标');
 return {algorithm:expectedAlgorithm(scope.algorithm),time:frame.time,sequence,imageSha256,pixelSha256:result.pixelSha256,frameId:result.frameId,session:scope.session,source:scope.source,generation:scope.generation,width:frame.width,height:frame.height,valid:result.valid,people,faces,personCountKnown:result.personCountKnown,faceCountKnown:result.faceCountKnown,elapsedMs:result.elapsedMs};
}

// PPE只借用原采样槽：最多一个六秒lease，不另采JPEG，不阻塞body/face的HTTP或呈现。
function createCandidateLeases(offer,now){
 let held=null;
 function tryOffer(frame,tracking,packet,capturedAt,release){
  if(held||typeof offer!=='function'||!packet.valid||now()-capturedAt>=6000)return false;
  let active=true,timer=null,pixels=frame,proof=tracking,view=packet,finishRelease=release;const callbacks=new Set();
  // 源签名两秒门从同节点出签时计算；客户端以回执到达单调时刻限提交，原采样仍六秒到期。
  const lease={capturedAt,receivedAt:now(),expiresAt:capturedAt+6000,get frame(){return active?pixels:null;},get tracking(){return active?proof:null;},get packet(){return active?view:null;},
   isActive(){if(active&&now()>=lease.expiresAt)lease.release('Expired');return active;},
   onRelease(callback){if(typeof callback!=='function')return;if(active)callbacks.add(callback);else callback('Released');},
   release(reason='Released'){
    if(!active)return;active=false;clearTimeout(timer);pixels=null;proof=null;view=null;held=null;
    for(const callback of callbacks){try{callback(reason);}catch{/* 候选旁路失败不能撤销已验收的主画面。 */}}
    callbacks.clear();const finish=finishRelease;finishRelease=null;finish?.(reason);
   }};
  held={frame,lease};timer=setTimeout(()=>lease.release('Expired'),Math.max(0,lease.expiresAt-now()));
  try{if(offer(lease)!==true){lease.release('Declined');return false;}return true;}
  catch{lease.release('Failed');return false;}
 }
 return {tryOffer,owns:frame=>held?.frame===frame,cancel(){held?.lease.release('Cancelled');}};
}

// 呈现属性只描述已经画出的原帧；清屏/失败时与像素一起撤销，不能使用尚在队列的服务端时刻。
export function clearTrackingCanvas(canvas){
 if(!canvas)return;
 for(const key of ['presentedPts','presentedSequence','presentedFramehash'])delete canvas.dataset[key];
 canvas.width=0;canvas.height=0;
}
export function presentTrackingCanvas(canvas,frame,packet){
 if(!canvas)throw Error('同步分析画布不可用');
 clearTrackingCanvas(canvas);
 try{
  if(!Number.isFinite(frame?.time)||frame.time<0||packet?.time!==frame.time||!Number.isInteger(packet.sequence)||packet.sequence<1||!hex(packet.imageSha256,64)||packet.width!==frame.width||packet.height!==frame.height)throw Error('同步画布原帧绑定无效');
  const context=canvas.getContext('2d');if(!context)throw Error('同步分析画布不可用');
  canvas.width=frame.width;canvas.height=frame.height;context.drawImage(frame.surface,0,0,frame.width,frame.height);
  canvas.dataset.presentedPts=String(packet.time);canvas.dataset.presentedSequence=String(packet.sequence);canvas.dataset.presentedFramehash=packet.imageSha256;
 }catch(error){clearTrackingCanvas(canvas);throw error;}
}

/** @param {{createRequest:()=>((path:string, options:any)=>Promise<any>),capture:()=>Promise<any>,present:(frame:any,result:any)=>void,clear:()=>void,onState?:(state:any)=>void,hash?:(text:string)=>Promise<string>,now?:()=>number,delay?:(ms:number)=>Promise<any>,timeoutMs?:number}} options */
function createSingleFrameTracking({createRequest,capture,present,clear,onState=(_s)=>{},hash=sha256,now=()=>performance.now(),delay=ms=>new Promise(r=>setTimeout(r,ms)),timeoutMs=5500,minimumCaptureIntervalMs=200,offerCandidate}){
 let desired=null,worker=null,controller=null,activeFrame=null,epoch=0,closed=false;
 const candidates=createCandidateLeases(offerCandidate,now),pendingRelease=new WeakSet();
 const interval=()=>Math.max(minimumCaptureIntervalMs,Math.min(3200,200*2**(desired?.failures||0)));
 const emitState=(status,extra={})=>onState({status,captureIntervalMs:interval(),...extra});
 const released=new WeakSet();
 function release(frame){if(frame&&!released.has(frame)){if(candidates.owns(frame)){pendingRelease.add(frame);return;}released.add(frame);frame.close?.();}}
 function stop(){epoch++;desired=null;controller?.abort();candidates.cancel();release(activeFrame);activeFrame=null;clear();onState({status:'Idle'});}
 function start(scope){
  stop();if(closed)throw Error('跟踪画面已关闭');
  if(!scope||!['session','source'].every(k=>typeof scope[k]==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(scope[k]))||!Number.isInteger(scope.generation)||scope.generation<1||typeof scope.model!=='string'||!scope.model||(!hex(scope.modelSha256,64)||expectedAlgorithm(scope.algorithm)===null))throw Error('跟踪会话绑定无效');
  desired={scope:{...Object.fromEntries(['session','source','generation','model','modelSha256'].map(key=>[key,scope[key]])),algorithm:expectedAlgorithm(scope.algorithm)},epoch,request:createRequest(),sequence:0,lastTime:-1,failures:0};
  if(!worker){worker=pump().finally(()=>{worker=null;if(desired&&!closed)startWorker();});}
 }
 function startWorker(){if(!worker)worker=pump().finally(()=>{worker=null;if(desired&&!closed)startWorker();});}
 async function pump(){
  while(desired&&!closed){
   const state=desired,startAt=now(),live=()=>desired===state&&state.epoch===epoch&&!closed;
   let frame=null,timer,timedOut=false;
   // 即使移动浏览器的JPEG回调挂起，也按时撤销旧画面；不再启动第二次采样堆积图片。
   const watchdog=setTimeout(()=>{timedOut=true;if(live()){controller?.abort();clear();emitState('Unavailable');}},timeoutMs);
   try{
    frame=await capture();if(!live())continue;activeFrame=frame;
    if(timedOut)throw Error('跟踪图像准备超时');
    if(!frame){clear();emitState('Waiting');continue;}
    if(!Number.isFinite(frame.time)||frame.time<0||frame.time<=state.lastTime||typeof frame.image!=='string'||frame.image.length>1024*1024||!Number.isInteger(frame.width)||!Number.isInteger(frame.height)||Math.min(frame.width,frame.height)<16||Math.max(frame.width,frame.height)>1280||frame.width*frame.height>921600)throw Error('跟踪采样帧无效');
    const digest=await hash(frame.image);if(!live())continue;
    if(timedOut)throw Error('跟踪图像准备超时');
    const sequence=++state.sequence;state.lastTime=frame.time;const abort=new AbortController();controller=abort;
    emitState('Running');
    const expired=new Promise((_,reject)=>{timer=setTimeout(()=>{abort.abort();reject(Error('跟踪回执超时'));},timeoutMs);});
    const result=await Promise.race([state.request('/tracking-frames',{method:'POST',signal:abort.signal,body:JSON.stringify({session:state.scope.session,source:state.scope.source,generation:state.scope.generation,sequence,time:frame.time,image:frame.image})}),expired]);
    if(!live())continue;
    if(timedOut||now()-startAt>timeoutMs)throw Error('跟踪回执已超过原帧等待期限');
    const packet=validateTrackingFrame(result,state.scope,frame,sequence,digest);
    const retained=frame;candidates.tryOffer(frame,result,packet,startAt,reason=>{if(pendingRelease.has(retained)||reason==='Expired'||reason==='Cancelled')release(retained);});
    present(frame,packet);state.failures=0;onState({status:'Ready',captureIntervalMs:interval(),elapsedMs:packet.elapsedMs,time:packet.time});
   }catch(error){if(live()){clear();state.failures=Math.min(4,state.failures+1);onState({status:'Unavailable',captureIntervalMs:interval()});}}
   finally{
    clearTimeout(timer);clearTimeout(watchdog);release(frame);if(activeFrame===frame)activeFrame=null;controller=null;
    if(live())await delay(Math.max(0,interval()-(now()-startAt)));
   }
  }
 }
 function close(){closed=true;stop();}
 return {start,stop,close};
}

// 服务能力仍为五帧；客户端用慢帧和真实往返裕量决定一至三帧，四秒仅是调度目标，不改服务安全期限。
function createBatchBudget(){
 let limit=1,successes=0;const frameCosts=[],overheads=[];
 return {get limit(){return limit;},forecast(count){return frameCosts.length?Math.max(250,...frameCosts)*1.25*count+Math.max(0,...overheads)+400:4000;},reset(){limit=1;successes=0;},accept(packets,roundTripMs){
  const costs=packets.map(packet=>packet.elapsedMs);frameCosts.push(...costs);frameCosts.splice(0,Math.max(0,frameCosts.length-8));
  overheads.push(Math.max(0,roundTripMs-costs.reduce((sum,value)=>sum+value,0)));if(overheads.length>8)overheads.shift();
  const slow=Math.max(250,...frameCosts)*1.25,margin=Math.max(0,...overheads)+400;
  const affordable=Math.max(1,Math.min(3,Math.floor((4000-margin)/slow)));
  if(affordable<limit){limit=affordable;successes=0;return;}
  // 连续成功后才逐级升批；换源创建新预算，失效清屏则冷回一帧，不能用旧节点的快回执冒进。
  if(++successes>=2){limit=Math.min(limit+1,affordable,3);successes=0;}
 }};
}

// 处理吞吐与图像采样分别限速；只保存四次数字耗时，不缓存图片或把慢回执算成有效历史。
function createCaptureCadence(minimumCaptureIntervalMs){
 let interval=minimumCaptureIntervalMs,fastSuccesses=0,httpPerFrameMs=null,captureWorkMs=0,capturePtsGapMs=null;
 const costs=[];
 const congestion=(slots,ready)=>slots>=8||ready>=4?500:slots>=6||ready>=3?400:200;
 return {
  read(){return {captureIntervalMs:interval,httpPerFrameMs,captureWorkMs,capturePtsGapMs,continuity:httpPerFrameMs>500||capturePtsGapMs>600?'Unknown':'NotEvaluated'};},
  capture(workMs,ptsGapMs,slots,ready){captureWorkMs=Math.max(0,workMs);capturePtsGapMs=ptsGapMs;interval=Math.max(interval,congestion(slots,ready));return interval;},
  failed(){interval=500;fastSuccesses=0;},
  accept(roundTripMs,frames,slots,ready){
   httpPerFrameMs=Math.max(0,roundTripMs)/frames;costs.push(httpPerFrameMs);if(costs.length>4)costs.shift();
   const target=Math.max(minimumCaptureIntervalMs,Math.min(500,Math.ceil(Math.max(...costs)*1.1)),congestion(slots,ready));
   if(target>=interval){interval=target;fastSuccesses=0;}
   else if(slots<=3&&ready<=1&&++fastSuccesses>=3){interval=Math.max(target,interval-50);fastSuccesses=0;}
   else if(slots>3||ready>1)fastSuccesses=0;
  }
 };
}

// 十个槽覆盖采集中、待发、在途与待显示；不能把三个队列各自限十张而实际持有三十张。
function createBatchTracking({createRequest,capture,present,clear,onState=(_s)=>{},hash=sha256,now=()=>performance.now(),delay=ms=>new Promise(r=>setTimeout(r,ms)),timeoutMs=7500,captureDelay=delay,playDelay=delay,minimumCaptureIntervalMs=200,offerCandidate}){
 let desired=null,closed=false,captureWorker=null,requestWorker=null,playWorker=null;
 const candidates=createCandidateLeases(offerCandidate,now);
 const waits=new Set(),notify=()=>{for(const resolve of waits)resolve();waits.clear();},wait=()=>new Promise(resolve=>waits.add(resolve));
 const live=(s,revision=s.revision)=>desired===s&&!closed&&revision===s.revision;
 function state(s,status,extra={}){if(live(s)){s.status=status;onState({status,bufferedFrames:s.slots.size,queuedFrames:s.queue.length,readyFrames:s.ready.length,droppedFrames:s.dropped,...s.cadence.read(),admissionReserveMs:s.admissionReserveMs,deadlineDroppedFrames:s.deadlineDropped,admissionProbe:s.admissionProbe,...(s.admissionProbe?{continuity:'Unknown'}:{}),...extra});}}
 function release(s,entry){if(entry.released)return;if(candidates.owns(entry.frame)){entry.releasePending=true;return;}entry.released=true;entry.frame?.close?.();s.slots.delete(entry);notify();}
 function flush(s){s.queue.length=0;s.ready.length=0;for(const entry of [...s.slots])release(s,entry);}
 // 显示过期不等于另一批推理失败；局部清屏与释放不能撤销尚有效的原帧。
 function resetPlayout(s){clearTimeout(s.paintTimer);s.paintTimer=null;s.paintVersion++;s.lastPlayed=null;clear();state(s,'Waiting');}
 function discardExpiredReady(s){let dropped=false;const fresh=[];for(const entry of s.ready){if(now()-entry.capturedAt>6000){release(s,entry);dropped=true;}else fresh.push(entry);}s.ready=fresh;if(dropped)resetPlayout(s);}
 function dropQueuedHead(s){const entry=s.queue.shift();release(s,entry);s.dropped++;s.deadlineDropped++;s.discontinuity=true;state(s,s.status);}
 function discardExpiredQueued(s){while(s.queue.length&&now()-s.queue[0].capturedAt>6000)dropQueuedHead(s);}
 // 只预测数值时基；已有待播原帧可能在HTTP期间显示，不为准入而清空或取消它们。
 function projectedPaintTimes(s,batch,roundTripMs){
  const at=now();let cursor=s.lastPaintAt-at,last=s.lastPlayed;
  const step=(entry,reset=false)=>{const gap=last===null?0:reset||entry.resetPlayout||entry.discontinuity||entry.frame.time<=last||entry.frame.time-last>.6?200:Math.max(200,(entry.frame.time-last)*1000);cursor=Math.max(0,cursor+gap);last=entry.frame.time;};
  for(const entry of [s.playingEntry,...s.ready])if(entry&&!entry.released&&at-entry.capturedAt<=6000)step(entry);
  return batch.map((entry,index)=>{step(entry,index===0&&s.discontinuity);cursor=Math.max(roundTripMs,cursor);return cursor;});
 }
 function admitQueued(s){
  discardExpiredQueued(s);
  while(s.queue.length){
   const candidate=[];let imageBytes=0;
   for(const next of s.queue){if(candidate.length>=s.budget.limit)break;if(candidate.length&&(next.discontinuity||next.sequence!==candidate.at(-1).sequence+1||next.frame.time-candidate.at(-1).frame.time>.6||imageBytes+next.frame.image.length>5*1024*1024-4096))break;candidate.push(next);imageBytes+=next.frame.image.length;}
   while(candidate.length){
    const reserve=s.budget.forecast(candidate.length),paintTimes=projectedPaintTimes(s,candidate,reserve),at=now();s.admissionReserveMs=paintTimes[0];
    if(candidate.every((entry,index)=>at-entry.capturedAt+paintTimes[index]<=6000)){s.admissionProbe=false;for(const entry of candidate)entry.admissionProbe=false;return s.queue.splice(0,candidate.length);}
    if(candidate.length>1){candidate.pop();continue;}
    // 极慢历史不能永久封死恢复：仅无待播/在途时，允许最新≤500ms单帧探测；寿命和未知判断仍原样执行。
    const entry=candidate[0];
    if(s.queue.length===1&&entry.sequence===s.sequence&&at-entry.capturedAt<=500&&!s.abort&&!s.playingEntry&&!s.ready.length){s.admissionProbe=true;entry.admissionProbe=true;return s.queue.splice(0,1);}
    dropQueuedHead(s);break;
   }
  }
  return [];
 }
 function fail(s,status='Unavailable'){if(!live(s))return;s.revision++;s.abort?.abort();candidates.cancel();flush(s);s.discontinuity=true;s.pendingCaptureGap=false;clearTimeout(s.paintTimer);s.paintTimer=null;s.paintVersion++;s.lastPlayed=null;s.budget.reset();s.cadence.failed();if(status==='Unavailable')s.failures=Math.min(4,s.failures+1);clear();state(s,status);notify();}
 function stop(){const old=desired;desired=null;candidates.cancel();if(old){old.revision++;old.abort?.abort();clearTimeout(old.paintTimer);old.paintTimer=null;old.paintVersion++;flush(old);}clear();onState({status:'Idle'});notify();}
 function start(scope){
  stop();if(closed)throw Error('跟踪画面已关闭');
  if(!scope||!['session','source'].every(k=>typeof scope[k]==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(scope[k]))||!Number.isInteger(scope.generation)||scope.generation<1||typeof scope.model!=='string'||!scope.model||(!hex(scope.modelSha256,64)||expectedAlgorithm(scope.algorithm)===null))throw Error('跟踪会话绑定无效');
  desired={scope:{...Object.fromEntries(['session','source','generation','model','modelSha256'].map(k=>[k,scope[k]])),algorithm:expectedAlgorithm(scope.algorithm)},request:createRequest(),revision:0,sequence:0,lastCaptured:-1,lastSent:-1,lastSentSequence:0,lastPlayed:null,lastPaintAt:0,paintTimer:null,paintVersion:0,playingEntry:null,slots:new Set(),queue:[],ready:[],discontinuity:true,pendingCaptureGap:false,dropped:0,deadlineDropped:0,admissionReserveMs:null,admissionProbe:false,failures:0,abort:null,budget:createBatchBudget(),cadence:createCaptureCadence(minimumCaptureIntervalMs),status:'Waiting'};
  launch();notify();
 }
 function launch(){
  if(!captureWorker)captureWorker=captureLoop().finally(()=>{captureWorker=null;if(desired&&!closed)launch();});
  if(!requestWorker)requestWorker=requestLoop().finally(()=>{requestWorker=null;if(desired&&!closed)launch();});
  if(!playWorker)playWorker=playLoop().finally(()=>{playWorker=null;if(desired&&!closed)launch();});
 }
 async function captureLoop(){
  while(desired&&!closed){
   const s=desired,revision=s.revision,started=now();let entry=null,frame=null,timer,ptsGapMs=null;
   try{
    if(s.slots.size>=10){s.dropped++;s.pendingCaptureGap=true;state(s,'Buffering');}
    else{
     entry={frame:null,released:false,capturedAt:started,revision};s.slots.add(entry);
     // JPEG挂起仍只占一个保留槽，不能另外并发取帧或继续保留过期画面。
     timer=setTimeout(()=>{if(live(s,revision))fail(s);},6000);
     frame=await capture();
     if(!live(s,revision)||entry.released){frame?.close?.();frame=null;continue;}
     // 视频缓冲没有可读像素时不会产生HTTP超时，必须主动撤销上一画面而非无限保留旧框。
     if(!frame){fail(s,'Waiting');continue;}entry.frame=frame;
     if(!Number.isFinite(frame.time)||frame.time<0||typeof frame.image!=='string'||frame.image.length>1024*1024||!Number.isInteger(frame.width)||!Number.isInteger(frame.height)||Math.min(frame.width,frame.height)<16||Math.max(frame.width,frame.height)>1280||frame.width*frame.height>921600)throw Error('批跟踪采样帧无效');
     if(frame.time<=s.lastCaptured)continue;
     entry.digest=await hash(frame.image);if(!live(s,revision)||entry.released)continue;
     // 丢弃的是尚未采集的新输入；缺口属于随后首个入队原帧，不能提前清掉队列中连续旧像素的状态。
     entry.discontinuity=s.pendingCaptureGap;s.pendingCaptureGap=false;
     ptsGapMs=s.lastCaptured>=0?(frame.time-s.lastCaptured)*1000:null;
     entry.sequence=++s.sequence;s.lastCaptured=frame.time;s.queue.push(entry);entry=null;notify();
    }
   }catch{if(live(s,revision))fail(s);}
   finally{clearTimeout(timer);if(entry)release(s,entry);if(live(s)){const workMs=Math.max(0,now()-started),interval=s.cadence.capture(workMs,ptsGapMs,s.slots.size,s.ready.length);state(s,s.status);await captureDelay(Math.max(0,interval-workMs));}}
  }
 }
 async function requestLoop(){
  while(desired&&!closed){
   const s=desired,batch=admitQueued(s);if(!batch.length){await wait();continue;}
   const revision=s.revision;
   const discontinuity=s.discontinuity||batch[0].discontinuity||batch[0].sequence!==s.lastSentSequence+1||(s.lastSent>=0&&batch[0].frame.time-s.lastSent>.6);s.discontinuity=false;s.lastSent=batch.at(-1).frame.time;s.lastSentSequence=batch.at(-1).sequence;
   const controller=new AbortController();s.abort=controller;let timer,requestPromise=null,timedOut=false,accepted=false;const started=now();
   try{
    const body={session:s.scope.session,source:s.scope.source,generation:s.scope.generation,discontinuity,frames:batch.map(entry=>({sequence:entry.sequence,time:entry.frame.time,image:entry.frame.image}))};
    const expires=new Promise((_,reject)=>{timer=setTimeout(()=>{timedOut=true;controller.abort();reject(Error('批跟踪回执超时'));},timeoutMs);});
    requestPromise=Promise.resolve().then(()=>s.request('/tracking-batches',{method:'POST',signal:controller.signal,body:JSON.stringify(body)}));
    state(s,'Running');const result=await Promise.race([requestPromise,expires]);
    if(!live(s,revision))continue;
    if(timedOut||now()-started>timeoutMs||result?.protocol!==TRACKING_BATCH_PROTOCOL||result.displayOnly!==true||result.session!==s.scope.session||result.source!==s.scope.source||result.generation!==s.scope.generation||!Array.isArray(result.frames)||result.frames.length!==batch.length)throw Error('批跟踪回执绑定无效');
    // 先完整验证整批，再允许一帧进入显示队列；部分正确不能掩盖后续错帧。
    const packets=result.frames.map((packet,index)=>validateTrackingFrame(packet,s.scope,batch[index].frame,batch[index].sequence,batch[index].digest));
    // 优先借用最新未过六秒的原帧，收到签名后的两秒提交门由PPE旁路核对；body/face不等待。
    for(let index=batch.length-1;index>=0;index--){const entry=batch[index];if(candidates.tryOffer(entry.frame,result.frames[index],packets[index],entry.capturedAt,reason=>{if(entry.releasePending||reason==='Expired'||reason==='Cancelled')release(s,entry);}))break;}
    batch.forEach((entry,index)=>{entry.packet=packets[index];entry.resetPlayout=index===0&&discontinuity;s.ready.push(entry);});accepted=true;s.failures=0;const roundTripMs=Math.max(0,now()-started);s.budget.accept(packets,roundTripMs);s.cadence.accept(roundTripMs,batch.length,s.slots.size,s.ready.length);notify();
   }catch{if(live(s,revision)){fail(s);await delay(Math.max(minimumCaptureIntervalMs,Math.min(3200,200*2**s.failures)));}}
   finally{
    clearTimeout(timer);if(s.abort===controller)s.abort=null;if(!accepted)for(const entry of batch)release(s,entry);
    // AbortSignal只是取消请求；底层尚未settle时不准入下一HTTP，画面和bitmap已先行释放。
    if(requestPromise)await requestPromise.catch(()=>{});
   }
  }
 }
 async function playLoop(){
  while(desired&&!closed){
   const s=desired;discardExpiredReady(s);if(!s.ready.length){await wait();continue;}
   const revision=s.revision,entry=s.ready.shift();s.playingEntry=entry;
   try{
    // 按实际采集PTS间隔播放，不把帧序号/5伪装成录像发生时刻。
    if(s.lastPlayed!==null){const ptsGap=entry.frame.time-s.lastPlayed,reset=entry.resetPlayout||ptsGap<=0||ptsGap>.6;if(reset)resetPlayout(s);await playDelay(Math.max(0,(reset?200:Math.max(200,ptsGap*1000))-(now()-s.lastPaintAt)));}
    if(!live(s,revision)||entry.released)continue;
    if(now()-entry.capturedAt>6000){resetPlayout(s);discardExpiredReady(s);continue;}
    present(entry.frame,entry.packet);s.lastPlayed=entry.frame.time;s.lastPaintAt=now();
    // 已画到canvas的帧也遵守原采集时刻起六秒寿命；只持有数字版本，不额外占有bitmap槽。
    clearTimeout(s.paintTimer);const paintVersion=++s.paintVersion;
    s.paintTimer=setTimeout(()=>{if(live(s,revision)&&s.paintVersion===paintVersion)resetPlayout(s);},Math.max(0,6000-(now()-entry.capturedAt)));
    state(s,'Ready',{elapsedMs:entry.packet.elapsedMs,time:entry.frame.time,...(entry.admissionProbe?{admissionProbe:true,continuity:'Unknown'}:{})});
   }catch{if(live(s,revision))fail(s);}
   finally{if(s.playingEntry===entry)s.playingEntry=null;release(s,entry);}
  }
 }
 function close(){closed=true;stop();}
 return {start,stop,close};
}

/** 原单帧协议继续兼容；只有能力明确声明的节点才进入有界批通道。 */
export function createServerTracking(options){
 const minimumCaptureIntervalMs=options.minimumCaptureIntervalMs??200;
 if(!Number.isInteger(minimumCaptureIntervalMs)||minimumCaptureIntervalMs<200||minimumCaptureIntervalMs>500)throw Error('跟踪采集间隔无效');
 const configured={...options,minimumCaptureIntervalMs},single=createSingleFrameTracking(configured),batch=createBatchTracking(configured);let active=single;
 return {start(scope){active.stop();active=scope?.batch===true?batch:single;active.start(scope);},stop(){active.stop();},close(){single.close();batch.close();}};
}

async function decodeJpeg(blob){
 if(typeof globalThis.createImageBitmap==='function'){
  const bitmap=await globalThis.createImageBitmap(blob);return {surface:bitmap,close:()=>bitmap.close()};
 }
 const url=URL.createObjectURL(blob),image=new Image();
 try{await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error('跟踪图像解码失败'));image.src=url;});return {surface:image,close:()=>{image.src='';URL.revokeObjectURL(url);}};}
 catch(error){image.src='';URL.revokeObjectURL(url);throw error;}
}

/** @param {{encode:(blob:Blob)=>Promise<string>,longEdge?:number,makeCanvas?:()=>HTMLCanvasElement,decode?:(blob:Blob)=>Promise<any>}} options */
export function createTrackingCapture({encode,longEdge=640,makeCanvas=()=>document.createElement('canvas'),decode=decodeJpeg}){
 if(!Number.isInteger(longEdge)||longEdge<16||longEdge>1280)throw Error('跟踪采样长边无效');
 let canvas=null,epoch=0;
 return {
  async read(video,clock){
   if(!video||video.paused||video.seeking||video.readyState<2||!video.videoWidth||!video.videoHeight)return null;
   const own=epoch,scale=Math.min(1,longEdge/Math.max(video.videoWidth,video.videoHeight),Math.sqrt((longEdge*longEdge*9/16)/(video.videoWidth*video.videoHeight)));
   canvas??=makeCanvas();const width=Math.floor(video.videoWidth*scale),height=Math.floor(video.videoHeight*scale);canvas.width=width;canvas.height=height;
   const time=clock();canvas.getContext('2d').drawImage(video,0,0,width,height);
   const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('跟踪图像压缩失败')),'image/jpeg',.78));
   if(own!==epoch)return null;if(blob.size>786432)throw Error('跟踪图像超过压缩帧上限');
   const image=await encode(blob);if(own!==epoch)return null;
   const decoded=await decode(blob);if(own!==epoch){decoded.close();return null;}
   let released=false;
   return {image,time,width,height,surface:decoded.surface,close(){if(!released){released=true;decoded.close();}}};
  },
  close(){epoch++;if(canvas){canvas.width=0;canvas.height=0;}canvas=null;}
 };
}

export function trackingDisplayRows(frame){
 if(!frame?.valid)return {people:[],faces:[],count:null,complete:false};
 const used=new Set(),people=frame.people.map(person=>{
  const body=person.box,candidates=frame.faces.filter(face=>{const f=face.box;return f.x+f.w/2>=body.x&&f.x+f.w/2<=body.x+body.w&&f.y+f.h/2>=body.y&&f.y+f.h/2<=body.y+body.h*.75;});
  const face=candidates.length===1?candidates[0]:null;
  // 仅单一几何对应时优先画脸，不把相近的两个身体认作同一员工。
  const unique=face&&!frame.people.some(other=>other!==person&&face.box.x+face.box.w/2>=other.box.x&&face.box.x+face.box.w/2<=other.box.x+other.box.w&&face.box.y+face.box.h/2>=other.box.y&&face.box.y+face.box.h/2<=other.box.y+other.box.h*.75);
  if(unique)used.add(face.trackId);
  return {id:person.trackId,displayBox:{...(unique?face.box:body)},...(unique?{faceBox:{...face.box}}:{}),trackingOnly:true,locationOnly:true};
 });
 const faces=frame.faces.filter(face=>!used.has(face.trackId)).map(face=>({id:face.trackId,displayBox:{...face.box},trackingOnly:true}));
 const complete=frame.personCountKnown&&frame.faceCountKnown,count=Math.max(frame.people.length,frame.faces.length);
 return {people,faces,count:count||complete?count:null,complete};
}
