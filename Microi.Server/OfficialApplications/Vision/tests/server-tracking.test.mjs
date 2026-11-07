import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServerTracking,createTrackingCapture,validateTrackingFrame,trackingDisplayRows,supportsServerTracking,supportsTrackingBatch,TRACKING_PROTOCOL,TRACKING_BATCH_PROTOCOL,clearTrackingCanvas,presentTrackingCanvas} from '../src/server-tracking.js';

const SHA='c'.repeat(64),PIXEL='d'.repeat(64),MODEL='registered-person';
const scope={session:'tracking-1',source:'camera-1',generation:1,model:MODEL,modelSha256:SHA};
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();await new Promise(resolve=>setImmediate(resolve));};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function row(kind='person',overrides={}){return {trackId:(kind==='person'?'a':'b').repeat(20),box:{x:.2,y:.2,w:.3,h:.5},evidenceKind:'Detection',anchor:{sequence:1,time:1,pixelSha256:PIXEL,score:.99,model:kind==='person'?SHA:'opencv-yunet-2023mar+face-location-v1'},appearanceCorrelation:1,minimumCellCorrelation:1,...overrides};}
function frame(time=1){return {time,width:320,height:240,image:'fixture-base64',surface:{time},closed:0,close(){this.closed++;}};}
function packet(request,overrides={}){
 const value={protocol:TRACKING_PROTOCOL,action:'TrackCurrentFrame',displayOnly:true,algorithm:'OpenCV-KCF+initial-appearance/1',model:MODEL,modelSha256:SHA,faceModel:'opencv-yunet-2023mar+face-location-v1',owner:'fixture-owner',tenant:'fixture-tenant',session:request.session,source:request.source,generation:request.generation,sequence:request.sequence,time:request.time,imageSha256:SHA,pixelSha256:PIXEL,frameId:'e'.repeat(32),width:320,height:240,valid:true,personCountKnown:true,faceCountKnown:true,elapsedMs:12,people:[row('person',{anchor:{...row().anchor,sequence:request.sequence,time:request.time}})],faces:[],...overrides};
 return {...value,observation:JSON.stringify(value),signature:'A'.repeat(43)+'='};
}
function harness({request=async(_path,options)=>packet(JSON.parse(options.body)),frames=[frame()],timeoutMs=5500,minimumCaptureIntervalMs=200,offerCandidate}={}){
 const calls=[],shown=[],states=[],waits=[],captured=[],clears=[];
 const tracker=createServerTracking({minimumCaptureIntervalMs,offerCandidate,createRequest:()=>async(path,options)=>{calls.push({path,options});return request(path,options);},capture:async()=>{const f=frames.shift()??null;if(f)captured.push(f);return f;},present:(f,p)=>shown.push({frame:f,packet:p,closedAtPresentation:f.closed}),clear:()=>clears.push(true),onState:s=>states.push(s),hash:async()=>SHA,now:()=>0,delay:ms=>{const next=deferred();waits.push({ms,...next});return next.promise;},timeoutMs});
 return {tracker,calls,shown,states,waits,captured,clears,async close(){tracker.close();for(const item of waits)item.resolve();await flush();}};
}

test('capability requires exact direct protocol; old nodes retain their old path',()=>{
 const cap={serverTrackingReady:true,serverTrackingProtocol:TRACKING_PROTOCOL,serverTrackingTransport:'direct'};
 assert(supportsServerTracking(cap,'https://node.example'));assert(!supportsServerTracking(cap,'platform'));
 for(const changed of [{serverTrackingReady:false},{serverTrackingProtocol:'old'},{serverTrackingTransport:'relay'}])assert(!supportsServerTracking({...cap,...changed},'https://node.example'));
});

test('single flight presents the exact submitted surface before releasing it; maximum five starts per second',async()=>{
 const gate=deferred(),h=harness({request:()=>gate.promise,frames:[frame(1),frame(2)]});
 try{
  h.tracker.start(scope);await flush();assert.equal(h.calls.length,1);assert.equal(h.shown.length,0);assert.equal(h.captured[0].closed,0);
  const body=JSON.parse(h.calls[0].options.body);assert.deepEqual(Object.keys(body).sort(),['session','source','generation','sequence','time','image'].sort());
  gate.resolve(packet(body));await flush();assert.equal(h.shown.length,1);assert.equal(h.shown[0].frame,h.captured[0]);assert.equal(h.shown[0].closedAtPresentation,0);assert.equal(h.captured[0].closed,1);
  assert.equal(h.waits[0].ms,200);assert.equal(h.calls.length,1);
 }finally{await h.close();}
});

test('stop and new generation discard a late response and release its bitmap before the next request',async()=>{
 const old=deferred(),h=harness({request:(_p,o)=>JSON.parse(o.body).session==='tracking-1'?old.promise:Promise.resolve(packet(JSON.parse(o.body))),frames:[frame(1),frame(2)]});
 try{
  h.tracker.start(scope);await flush();h.tracker.stop();assert(h.calls[0].options.signal.aborted);assert.equal(h.captured[0].closed,1,'stop releases the bitmap immediately even before the response arrives');
  h.tracker.start({...scope,session:'tracking-2',generation:2});await flush();assert.equal(h.calls.length,1);
  old.resolve(packet(JSON.parse(h.calls[0].options.body)));await flush();assert.equal(h.calls.length,2);assert.equal(h.shown.length,1);assert.equal(h.shown[0].packet.session,'tracking-2');assert.equal(h.captured[0].closed,1);
 }finally{await h.close();}
});

test('connection is captured once; old response cannot be presented after endpoint switch',async()=>{
 let endpoint='node-a';const calls=[],old=deferred(),shown=[];
 const tracker=createServerTracking({createRequest:()=>{const own=endpoint;return async(_p,o)=>{calls.push(own);return own==='node-a'?old.promise:packet(JSON.parse(o.body));};},capture:async()=>frame(),present:(_f,r)=>shown.push(r),clear(){},hash:async()=>SHA,delay:()=>new Promise(()=>{})});
 try{tracker.start(scope);await flush();endpoint='node-b';tracker.start({...scope,session:'tracking-2',generation:2});old.resolve(packet({...scope,sequence:1,time:1}));await flush();assert.deepEqual(calls,['node-a','node-b']);assert.equal(shown.length,1);assert.equal(shown[0].session,'tracking-2');}finally{tracker.close();}
});

test('timeout aborts, clears and releases the image; late success cannot restore boxes',async()=>{
 const late=deferred(),h=harness({request:()=>late.promise,timeoutMs:10});
 try{h.tracker.start(scope);await new Promise(r=>setTimeout(r,30));await flush();assert(h.calls[0].options.signal.aborted);assert.equal(h.captured[0].closed,1);assert.equal(h.states.at(-1).status,'Unavailable');late.resolve(packet(JSON.parse(h.calls[0].options.body)));await flush();assert.equal(h.shown.length,0);}finally{await h.close();}
});

test('delayed event-loop timers cannot admit a response after the original-frame deadline',async()=>{
 let clock=0,shown=0;const value=frame();const tracker=createServerTracking({createRequest:()=>async(_path,options)=>{clock=6000;return packet(JSON.parse(options.body));},capture:async()=>value,present:()=>shown++,clear(){},hash:async()=>SHA,now:()=>clock,delay:()=>new Promise(()=>{})});
 try{tracker.start(scope);await flush();assert.equal(shown,0);assert.equal(value.closed,1);}finally{tracker.close();}
});

test('watchdog revocation wins over a late request even when the sampled clock has not advanced',async()=>{
 // 先注册的原帧看门狗撤销画面，随后同一轮微任务才收到网络结果；固定时钟不能撤销该决定。
 const late=deferred();let request,shown=0;const value=frame();
 const tracker=createServerTracking({createRequest:()=>async(_path,options)=>{request=JSON.parse(options.body);return late.promise;},capture:async()=>value,present:()=>shown++,clear(){},hash:async()=>SHA,now:()=>0,timeoutMs:10,delay:()=>new Promise(()=>{}),onState:state=>{if(state.status==='Unavailable'&&request)late.resolve(packet(request));}});
 try{tracker.start(scope);await new Promise(resolve=>setTimeout(resolve,30));await flush();assert.equal(shown,0);assert.equal(value.closed,1);}finally{tracker.close();}
});

test('stalled JPEG capture clears the screen on budget and never starts a second capture while unresolved',async()=>{
 const gate=deferred(),states=[];let captures=0,requests=0,clears=0;
 const tracker=createServerTracking({createRequest:()=>async()=>{requests++;},capture:()=>{captures++;return gate.promise;},present:()=>assert.fail('Expired JPEG cannot display'),clear:()=>clears++,onState:s=>states.push(s),timeoutMs:10,delay:()=>new Promise(()=>{})});
 try{tracker.start(scope);await new Promise(r=>setTimeout(r,30));assert.equal(captures,1);assert.equal(requests,0);assert.equal(states.at(-1).status,'Unavailable');assert(clears>=2);const late=frame();gate.resolve(late);await flush();assert.equal(late.closed,1);assert.equal(requests,0);}finally{tracker.close();}
});

test('invalid or mismatched source/generation/image/PTS/model never produces a display packet',()=>{
 const f=frame(),request={...scope,sequence:1,time:1},good=packet(request);
 for(const change of [{source:'other'},{generation:2},{time:2},{imageSha256:'0'.repeat(64)},{model:'wrong'},{pixelSha256:'bad'},{width:640},{displayOnly:false},{personCountKnown:1},{signature:''}])assert.throws(()=>validateTrackingFrame({...good,...change},scope,f,1,SHA));
 const wrongSigned={...good,observation:JSON.stringify({...JSON.parse(good.observation),sequence:99})};assert.throws(()=>validateTrackingFrame(wrongSigned,scope,f,1,SHA));
 assert.throws(()=>validateTrackingFrame(packet(request,{people:[row(),row()]}),scope,f,1,SHA));
 assert.throws(()=>validateTrackingFrame(packet(request,{people:[row('person',{anchor:{...row().anchor,score:.49}})]}),scope,f,1,SHA));
});

test('unusable/empty tracking is unknown; only actual zero-target detection anchors say no person',()=>{
 assert.equal(trackingDisplayRows(null).count,null);
 assert.equal(trackingDisplayRows({valid:false,people:[],faces:[]}).count,null);
 assert.equal(trackingDisplayRows({valid:true,people:[],faces:[],personCountKnown:false,faceCountKnown:false}).count,null);
 assert.equal(trackingDisplayRows({valid:true,people:[],faces:[],personCountKnown:true,faceCountKnown:true}).count,0);
 const value=trackingDisplayRows({valid:true,people:[row()],faces:[],personCountKnown:false,faceCountKnown:false});assert.equal(value.count,1);assert.equal(value.complete,false);
});

test('one unambiguous face is preferred without an extra body; overlapping people never become one identity',()=>{
 const face=row('face',{box:{x:.25,y:.25,w:.06,h:.08}}),person=row();
 let value=trackingDisplayRows({valid:true,people:[person],faces:[face],personCountKnown:true,faceCountKnown:true});assert.deepEqual(value.people[0].displayBox,face.box);assert.equal(value.faces.length,0);assert.equal(value.count,1);assert.equal(value.people[0].trackingOnly,true);
 value=trackingDisplayRows({valid:true,people:[person,{...person,trackId:'f'.repeat(20)}],faces:[face]});assert.equal(value.faces.length,1);assert.deepEqual(value.people[0].displayBox,person.box);assert.equal(value.count,2);
});

test('whitelist strips identity, private vectors and behavior from the display projection',()=>{
 const request={...scope,sequence:1,time:1},privateRow=row('person',{subjectId:'secret',embedding:[1,2],phoneUse:true});
 const result=validateTrackingFrame(packet(request,{people:[privateRow]}),scope,frame(),1,SHA);
 assert(!JSON.stringify(result).includes('subjectId'));assert(!JSON.stringify(result).includes('embedding'));assert(!JSON.stringify(result).includes('phoneUse'));
});

test('capture encodes and decodes the same JPEG, respects portrait/square budgets and never reads pixels',async()=>{
 const draws=[],sizes=[],decoded=[],canvas={width:0,height:0,getContext:()=>({drawImage:(...args)=>draws.push(args),getImageData:()=>{throw Error('Pixel search forbidden');}}),toBlob(callback){sizes.push([this.width,this.height]);callback(new Blob(['JPEG fixture'],{type:'image/jpeg'}));}};
 const capture=createTrackingCapture({longEdge:1280,makeCanvas:()=>canvas,encode:async blob=>{assert.equal(blob.type,'image/jpeg');return 'encoded';},decode:async blob=>{const value={blob,closed:0,surface:{jpeg:true},close(){this.closed++;}};decoded.push(value);return value;}});
 try{
  for(const [w,h,expected] of [[1920,1080,[1280,720]],[1080,1920,[720,1280]],[2048,2048,[960,960]]]){
   const result=await capture.read({paused:false,seeking:false,readyState:4,videoWidth:w,videoHeight:h},()=>7);assert.equal(result.time,7);assert.deepEqual([result.width,result.height],expected);assert.equal(result.image,'encoded');assert.equal(result.surface,decoded.at(-1).surface);result.close();result.close();assert.equal(decoded.at(-1).closed,1);
  }
  assert.equal(draws.length,3);assert.deepEqual(sizes,[[1280,720],[720,1280],[960,960]]);
 }finally{capture.close();assert.equal(canvas.width,0);assert.equal(canvas.height,0);}
});

test('capture cancellation during asynchronous JPEG decode releases the late bitmap',async()=>{
 const gate=deferred(),surface={closeCount:0,close(){this.closeCount++;}},canvas={getContext:()=>({drawImage(){}}),toBlob:fn=>fn(new Blob(['jpeg']))};
 const capture=createTrackingCapture({makeCanvas:()=>canvas,encode:async()=> 'encoded',decode:()=>gate.promise});
 const pending=capture.read({paused:false,readyState:4,videoWidth:320,videoHeight:240},()=>1);await flush();capture.close();gate.resolve({surface,close:()=>surface.close()});assert.equal(await pending,null);assert.equal(surface.closeCount,1);
});

test('paused, seeking or not-ready videos cannot upload a stale canvas',async()=>{
 const capture=createTrackingCapture({encode:async()=>{throw Error('Must not encode');},makeCanvas:()=>{throw Error('Must not allocate');}});
 for(const change of [{paused:true},{seeking:true},{readyState:1},{videoWidth:0}])assert.equal(await capture.read({paused:false,seeking:false,readyState:4,videoWidth:320,videoHeight:240,...change},()=>1),null);
 capture.close();
});

test('mobile Image fallback revokes its object URL on success and decode failure',async()=>{
 const saved={bitmap:globalThis.createImageBitmap,Image:globalThis.Image,create:URL.createObjectURL,revoke:URL.revokeObjectURL};
 const revoked=[];let failure=false;
 globalThis.createImageBitmap=undefined;globalThis.Image=class{set src(value){if(value)queueMicrotask(()=>failure?this.onerror():this.onload());}};
 URL.createObjectURL=()=> 'blob:owned-fixture';URL.revokeObjectURL=value=>revoked.push(value);
 const canvas={getContext:()=>({drawImage(){}}),toBlob:fn=>fn(new Blob(['jpeg']))},capture=createTrackingCapture({makeCanvas:()=>canvas,encode:async()=> 'encoded'});
 try{
  const video={paused:false,readyState:4,videoWidth:320,videoHeight:240};
  const value=await capture.read(video,()=>1);assert.equal(revoked.length,0);value.close();assert.deepEqual(revoked,['blob:owned-fixture']);
  failure=true;await assert.rejects(capture.read(video,()=>2));assert.equal(revoked.length,2);
 }finally{capture.close();globalThis.createImageBitmap=saved.bitmap;globalThis.Image=saved.Image;URL.createObjectURL=saved.create;URL.revokeObjectURL=saved.revoke;}
});

function batchPacket(body,change={}){return {protocol:TRACKING_BATCH_PROTOCOL,displayOnly:true,session:body.session,source:body.source,generation:body.generation,frames:body.frames.map(f=>packet({...body,...f})),...change};}
function batchHarness({captureGate=null,timeoutMs=7500,frameFactory=null,minimumCaptureIntervalMs=200,offerCandidate}={}){
 let clock=0,time=0,liveImages=0,peak=0,clears=0;const calls=[],captured=[],shown=[],states=[],captureWaits=[],playWaits=[],retryWaits=[];
 const waitInto=(list,ms)=>{const gate=deferred();list.push({ms,...gate});return gate.promise;};
 const tracker=createServerTracking({minimumCaptureIntervalMs,offerCandidate,createRequest:()=>async(path,options)=>{const gate=deferred();calls.push({path,options,body:JSON.parse(options.body),...gate});return gate.promise;},capture:async()=>{if(captureGate)await captureGate.promise;const f=frameFactory?frameFactory(captured.length):frame(+(time+=minimumCaptureIntervalMs/1000).toFixed(3));if(!f)return null;const close=f.close.bind(f);f.close=()=>{close();liveImages--;};liveImages++;peak=Math.max(peak,liveImages);captured.push(f);return f;},present:(f,p)=>shown.push({frame:f,packet:p,closed:f.closed}),clear(){clears++;},onState:s=>states.push(s),hash:async()=>SHA,now:()=>clock,timeoutMs,captureDelay:ms=>waitInto(captureWaits,ms),playDelay:ms=>waitInto(playWaits,ms),delay:ms=>waitInto(retryWaits,ms)});
 const resolve=(entry)=>{if(!entry||entry.done)return;entry.done=true;entry.resolve();};
 return {tracker,calls,captured,shown,states,captureWaits,playWaits,retryWaits,get clears(){return clears;},get peak(){return peak;},get liveImages(){return liveImages;},advance(ms){clock+=ms;},async captureNext(){clock+=minimumCaptureIntervalMs;resolve(captureWaits.find(x=>!x.done));await flush();},async playNext(){clock+=minimumCaptureIntervalMs;resolve(playWaits.find(x=>!x.done));await flush();},async reply(index,change){const call=calls[index];call.resolve(batchPacket(call.body,change));await flush();},async close(){tracker.close();captureGate?.resolve();for(const x of [...captureWaits,...playWaits,...retryWaits])resolve(x);for(const x of calls)x.resolve(batchPacket(x.body));await flush();}};
}

test('configured cadence rejects invalid floors instead of bypassing the desktop or mobile limits',()=>{
 for(const minimumCaptureIntervalMs of [0,199,501,NaN,'500',200.5])assert.throws(()=>createServerTracking({minimumCaptureIntervalMs}),/采集间隔/);
});

test('legacy single-frame phones keep a 500ms floor after failure, successful recovery and source restart',async()=>{
 let attempts=0;const h=harness({minimumCaptureIntervalMs:500,frames:[frame(1),frame(2),frame(3)],request:async(_p,o)=>{if(++attempts===1)throw Error('offline');return packet(JSON.parse(o.body));}});
 try{
  h.tracker.start(scope);await flush();assert.equal(h.waits[0].ms,500);assert.equal(h.states.at(-1).captureIntervalMs,500);
  h.waits[0].resolve();await flush();assert.equal(h.shown.length,1);assert.equal(h.waits[1].ms,500);assert.equal(h.states.at(-1).captureIntervalMs,500);
  h.tracker.start({...scope,session:'mobile-restart',generation:2});h.waits[1].resolve();await flush();assert.equal(h.waits.at(-1).ms,500);
  assert(h.states.filter(s=>s.captureIntervalMs!==undefined).every(s=>s.captureIntervalMs>=500));
  assert(!JSON.parse(h.calls.at(-1).options.body).minimumCaptureIntervalMs,'The capture policy is not sent as a new server protocol field');
 }finally{await h.close();}
});

test('mobile batch cold start, congestion and repeated fast recovery never sample faster than two per second',async()=>{
 const h=batchHarness({minimumCaptureIntervalMs:500});try{
  h.tracker.start({...scope,batch:true});await flush();assert.equal(h.captureWaits.at(-1).ms,500);
  h.advance(800);await h.reply(0);
  for(let i=1;i<=9;i++){await h.captureNext();h.advance(80);await h.reply(i);await h.playNext();}
  assert(h.states.filter(s=>s.captureIntervalMs!==undefined).every(s=>s.captureIntervalMs===500));
  assert(h.captureWaits.every(wait=>wait.ms===500));assert(h.peak<=10);
  for(let i=0;i<9;i++)await h.captureNext();assert(h.peak<=10);assert.equal(h.captureWaits.at(-1).ms,500);
  h.tracker.start({...scope,batch:true,session:'mobile-new-source',generation:2});await h.reply(10);await h.captureNext();assert.equal(h.captureWaits.at(-1).ms,500);
 }finally{await h.close();assert.equal(h.liveImages,0);}
});

test('mobile batch transport failure retains the 500ms floor for capture and retry',async()=>{
 const h=batchHarness({minimumCaptureIntervalMs:500});try{
  h.tracker.start({...scope,batch:true});await flush();h.calls[0].reject(Error('offline'));await flush();
  assert.equal(h.states.at(-1).captureIntervalMs,500);assert.equal(h.retryWaits.at(-1).ms,500);assert.equal(h.captureWaits.at(-1).ms,500);
  h.retryWaits.at(-1).resolve();await flush();await h.captureNext();await h.reply(1);
  assert(h.states.filter(s=>s.captureIntervalMs!==undefined).every(s=>s.captureIntervalMs>=500));
 }finally{await h.close();assert.equal(h.liveImages,0);}
});

test('mobile slow-history probes retain two-per-second sampling and the original six-second expiry',async()=>{
 const h=batchHarness({minimumCaptureIntervalMs:500});try{
  h.tracker.start({...scope,batch:true});await flush();h.advance(5990);await h.reply(0);await h.captureNext();
  assert.equal(h.states.at(-1).admissionProbe,true);assert.equal(h.states.at(-1).captureIntervalMs,500);assert.equal(h.states.at(-1).continuity,'Unknown');
  const shown=h.shown.length;h.advance(6100);await h.reply(1);assert.equal(h.shown.length,shown);assert.equal(h.liveImages,0);
  assert(h.states.filter(s=>s.captureIntervalMs!==undefined).every(s=>s.captureIntervalMs>=500));
 }finally{await h.close();}
});

test('PPE lease retains exactly the presented original frame without delaying later body frames',async()=>{
 const leases=[];const h=batchHarness({minimumCaptureIntervalMs:500,offerCandidate:lease=>{leases.push(lease);return true;}});
 try{
  h.tracker.start({...scope,batch:true});await flush();await h.reply(0);
  assert.equal(leases.length,1);assert.equal(h.shown.length,1);assert.equal(h.shown[0].frame.closed,0);
  assert.equal(leases[0].frame,h.shown[0].frame);assert.equal(leases[0].tracking.imageSha256,SHA);
  await h.captureNext();await h.reply(1);await h.playNext();
  assert.equal(h.shown.length,2,'The next body frame does not await PPE');assert.equal(leases.length,1);
  for(let i=0;i<12;i++)await h.captureNext();assert(h.peak<=10,'Leased original remains inside the existing ten slots');
  const original=leases[0].frame;leases[0].release();assert.equal(original.closed,1);assert.equal(leases[0].frame,null);assert.equal(leases[0].tracking,null);
 }finally{await h.close();assert.equal(h.liveImages,0);}
});

test('PPE source-age expiry, stop and source replacement release bitmap and encoded-frame access',async()=>{
 const leases=[],released=[];const h=batchHarness({minimumCaptureIntervalMs:500,offerCandidate:lease=>{leases.push(lease);lease.onRelease(reason=>released.push(reason));return true;}});
 try{
  h.tracker.start({...scope,batch:true});await flush();await h.reply(0);const first=leases[0];
  h.advance(6001);assert.equal(first.isActive(),false);assert.equal(first.frame,null);assert.equal(first.packet,null);assert(released.includes('Expired'));
  h.tracker.start({...scope,batch:true,session:'lease-new-source',generation:2});await h.captureNext();await h.reply(1);
  const next=leases.at(-1);assert.notEqual(next,first);h.tracker.stop();assert.equal(next.isActive(),false);assert.equal(next.frame,null);
 }finally{await h.close();assert.equal(h.liveImages,0);}
});

test('PPE uses receipt-local time after slow body inference and keeps the original six-second frame deadline',async()=>{
 const leases=[];const h=batchHarness({offerCandidate:lease=>{leases.push(lease);return true;}});
 try{h.tracker.start({...scope,batch:true});await flush();h.advance(2100);await h.reply(0);assert.equal(leases.length,1);assert.equal(leases[0].receivedAt,2100);assert.equal(leases[0].capturedAt,0);assert.equal(leases[0].expiresAt,6000);assert.equal(h.shown.length,1);}
 finally{await h.close();}
});

test('legacy single-frame PPE borrows one original and releases on stop with the mobile floor unchanged',async()=>{
 const leases=[];const h=harness({minimumCaptureIntervalMs:500,frames:[frame(1),frame(2)],offerCandidate:lease=>{leases.push(lease);return true;}});
 try{
  h.tracker.start(scope);await flush();assert.equal(h.shown.length,1);assert.equal(h.shown[0].frame.closed,0);assert.equal(h.waits[0].ms,500);
  h.waits[0].resolve();await flush();assert.equal(h.shown.length,2);assert.equal(leases.length,1);
  h.tracker.stop();assert.equal(leases[0].frame,null);assert.equal(h.shown[0].frame.closed,1);
 }finally{await h.close();}
});

test('batch mode requires exact protocol and maxFrames; legacy capability cannot silently switch transport',()=>{
 assert(supportsTrackingBatch({serverTrackingBatchProtocol:TRACKING_BATCH_PROTOCOL,serverTrackingBatchMaxFrames:5}));
 for(const cap of [{},{serverTrackingBatchProtocol:TRACKING_BATCH_PROTOCOL,serverTrackingBatchMaxFrames:6},{serverTrackingBatchProtocol:'old',serverTrackingBatchMaxFrames:5}])assert(!supportsTrackingBatch(cap));
});

test('batch scope rejects malformed models and source fields before capture or HTTP',async()=>{
 const h=batchHarness();try{for(const change of [{model:{}},{source:'unsafe/source'},{generation:0},{session:''},{modelSha256:'wrong'}])assert.throws(()=>h.tracker.start({...scope,batch:true,...change}));await flush();assert.equal(h.captured.length,0);assert.equal(h.calls.length,0);}finally{await h.close();}
});

test('batch capture continues during one HTTP flight, ten slots include pending/flight/playout, overflow marks discontinuity',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();assert.equal(h.calls.length,1);assert.equal(h.calls[0].path,'/tracking-batches');
  for(let i=0;i<12;i++)await h.captureNext();assert.equal(h.calls.length,1);assert.equal(h.captured.length,10);assert.equal(h.peak,10);assert(h.states.some(x=>x.droppedFrames>0));
  await h.reply(0);assert.equal(h.calls.length,2);assert.equal(h.calls[1].body.frames.length,1);assert.equal(h.calls[1].body.discontinuity,false);assert.equal(h.shown[0].closed,0);
  await h.captureNext();await h.captureNext();assert(h.peak<=10);await h.reply(1);assert(h.liveImages<=10);assert(h.calls.length<=3,'No simultaneous second HTTP while the previous one is unresolved');
 }finally{await h.close();assert.equal(h.liveImages,0);assert(h.captured.every(x=>x.closed===1));}
});

test('batch result order and each JPEG/PTS binding are checked before any frame of that batch can display',async()=>{
 const h=batchHarness();try{h.tracker.start({...scope,batch:true});await flush();for(let i=0;i<5;i++)await h.captureNext();await h.reply(0);await h.reply(1);const before=h.shown.length,body=h.calls[2].body;assert.equal(body.frames.length,2);await h.reply(2,{frames:batchPacket(body).frames.reverse()});assert.equal(h.shown.length,before);assert(h.states.some(x=>x.status==='Unavailable'));assert.equal(h.liveImages,0);}finally{await h.close();}
});

test('batch playout preserves actual capture PTS and original bitmap, with no reused display frame',async()=>{
 const h=batchHarness();try{h.tracker.start({...scope,batch:true});await flush();for(let i=0;i<3;i++)await h.captureNext();await h.reply(0);await h.reply(1);await h.reply(2);await h.playNext();await h.playNext();await h.playNext();assert.deepEqual(h.shown.map(x=>x.packet.time),[.2,.4,.6,.8]);assert.deepEqual(h.shown.map(x=>x.frame),h.captured.slice(0,4));assert(h.shown.every(x=>x.closed===0));assert(h.playWaits.every(x=>x.ms>=0&&x.ms<=201));}finally{await h.close();}
});

test('batch stop clears all queues immediately and a late successful batch cannot restore them',async()=>{
 const h=batchHarness();try{h.tracker.start({...scope,batch:true});await flush();for(let i=0;i<4;i++)await h.captureNext();h.tracker.stop();assert(h.calls[0].options.signal.aborted);assert.equal(h.liveImages,0);await h.reply(0);assert.equal(h.shown.length,0);}finally{await h.close();}
});

test('batch new source/generation waits for the old request to drain and rejects its late result',async()=>{
 const h=batchHarness();try{h.tracker.start({...scope,batch:true});await flush();h.tracker.start({...scope,batch:true,session:'new-session',source:'new-source',generation:2});await h.captureNext();assert.equal(h.calls.length,1);await h.reply(0);assert.equal(h.shown.length,0);assert.equal(h.calls.length,2);assert.equal(h.calls[1].body.generation,2);await h.reply(1);assert.equal(h.shown[0].packet.session,'new-session');}finally{await h.close();}
});

test('batch timeout releases every bitmap and never treats an unknown batch as zero people',async()=>{
 const h=batchHarness({timeoutMs:10});try{h.tracker.start({...scope,batch:true});await flush();await h.captureNext();await new Promise(resolve=>setTimeout(resolve,30));assert.equal(h.liveImages,0);assert(h.calls[0].options.signal.aborted);assert.equal(h.shown.length,0);assert(h.states.some(x=>x.status==='Unavailable'));await h.reply(0);assert.equal(h.shown.length,0);}finally{await h.close();}
});

test('capture in progress reserves one of the ten slots and releases a late bitmap after stop',async()=>{
 const gate=deferred(),h=batchHarness({captureGate:gate});try{h.tracker.start({...scope,batch:true});await flush();assert.equal(h.calls.length,0);h.tracker.stop();gate.resolve();await flush();assert.equal(h.liveImages,0);assert.equal(h.captured[0].closed,1);}finally{await h.close();}
});

test('near-limit JPEGs are split before JSON overhead can exceed the five MiB batch body',async()=>{
 const h=batchHarness({frameFactory:i=>({...frame((i+1)/5),image:'A'.repeat(1024*1024)})});
 try{h.tracker.start({...scope,batch:true});await flush();for(let i=0;i<8;i++)await h.captureNext();for(let i=0;i<4;i++)await h.reply(i);assert.equal(h.calls[4].body.frames.length,3);assert(h.calls.every(x=>x.body.frames.length<=3&&Buffer.byteLength(x.options.body)<=5*1024*1024));await h.reply(4);}finally{await h.close();}
});

test('capture PTS gaps split batches and explicitly reanchor rather than extending the tracker gap',async()=>{
 const times=[.2,.4,1.2,1.4],h=batchHarness({frameFactory:i=>frame(times[i])});
 try{h.tracker.start({...scope,batch:true});await flush();for(let i=0;i<3;i++)await h.captureNext();await h.reply(0);assert.deepEqual(h.calls[1].body.frames.map(x=>x.time),[.4]);assert.equal(h.calls[1].body.discontinuity,false);await h.reply(1);assert.deepEqual(h.calls[2].body.frames.map(x=>x.time),[1.2,1.4]);assert.equal(h.calls[2].body.discontinuity,true);assert.deepEqual(h.calls.flatMap(x=>x.body.frames.map(f=>f.sequence)),[1,2,3,4]);}finally{await h.close();}
});

test('playout timing uses unequal PTS deltas instead of assuming every frame is exactly one fifth second',async()=>{
 const times=[.2,.5,.9],h=batchHarness({frameFactory:i=>frame(times[i])});
 try{h.tracker.start({...scope,batch:true});await flush();await h.captureNext();await h.captureNext();await h.reply(0);await h.reply(1);await h.reply(2);assert.equal(h.playWaits[0].ms,300);await h.playNext();assert(Math.abs(h.playWaits[1].ms-400)<.001);}finally{await h.close();}
});

test('a capture failure revokes ready and queued images instead of retaining the last known boxes',async()=>{
 const h=batchHarness({frameFactory:i=>{if(i===2)throw Error('Camera disconnected');return frame((i+1)/5);}});
 try{h.tracker.start({...scope,batch:true});await flush();await h.captureNext();await h.captureNext();assert.equal(h.liveImages,0);assert(h.calls[0].options.signal.aborted);assert(h.states.some(x=>x.status==='Unavailable'));await h.reply(0);assert.equal(h.shown.length,0);}finally{await h.close();}
});

test('buffering/null capture revokes displayed and queued frames even when no later HTTP can time out',async()=>{
 let noFrame=false;const h=batchHarness({frameFactory:i=>noFrame?null:frame((i+1)/5)});
 try{h.tracker.start({...scope,batch:true});await flush();await h.reply(0);assert.equal(h.shown.length,1);const cleared=h.clears;noFrame=true;await h.captureNext();assert(h.clears>cleared);assert.equal(h.calls.length,1);assert.equal(h.liveImages,0);assert.equal(h.states.at(-1).status,'Waiting');noFrame=false;await h.captureNext();assert.equal(h.calls[1].body.discontinuity,true);}finally{await h.close();}
});

test('timeout waits for the aborted underlying request to settle before another batch HTTP is admitted',async()=>{
 const h=batchHarness({timeoutMs:10});try{
  h.tracker.start({...scope,batch:true});await flush();await new Promise(resolve=>setTimeout(resolve,25));assert.equal(h.calls.length,1);assert(h.calls[0].options.signal.aborted);
  const backoff=h.retryWaits[0];backoff.done=true;backoff.resolve();await h.captureNext();await h.captureNext();assert.equal(h.calls.length,1,'AbortSignal alone is not proof of request completion');
  await h.reply(0);assert.equal(h.shown.length,0);assert.equal(h.calls.length,2);
 }finally{await h.close();}
});

test('adaptive batching starts at one, warms gradually and never sends more than three frames',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();for(let i=0;i<8;i++)await h.captureNext();
  for(let i=0;i<5;i++)await h.reply(i);
  assert.deepEqual(h.calls.slice(0,5).map(x=>x.body.frames.length),[1,1,2,2,3]);
  assert(h.calls.every(x=>x.body.frames.length<=3));assert(h.peak<=10);
 }finally{await h.close();}
});

test('slow completed frame lowers the next batch before another request and a new source starts cold',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();for(let i=0;i<8;i++)await h.captureNext();
  await h.reply(0);await h.reply(1);assert.equal(h.calls[2].body.frames.length,2);
  const body=h.calls[2].body;await h.reply(2,{frames:body.frames.map(f=>packet({...body,...f},{elapsedMs:2500}))});
  assert.equal(h.calls[3].body.frames.length,1);
  h.tracker.start({...scope,batch:true,session:'new-session',source:'new-source',generation:2});await h.captureNext();await h.reply(3);
  assert.equal(h.calls.at(-1).body.frames.length,1);assert.equal(h.calls.at(-1).body.generation,2);
 }finally{await h.close();}
});

test('a 504 clears buffers and restarts at one without extending deadlines or reusing old frames',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();for(let i=0;i<7;i++)await h.captureNext();await h.reply(0);await h.reply(1);
  assert.equal(h.calls[2].body.frames.length,2);const cleared=h.clears;h.calls[2].reject(Object.assign(Error('Timeout'),{status:504}));await flush();
  assert(h.clears>cleared);assert.equal(h.liveImages,0);const backoff=h.retryWaits.at(-1);backoff.done=true;backoff.resolve();await flush();await h.captureNext();
  assert.equal(h.calls[3].body.frames.length,1);assert.equal(h.calls[3].body.discontinuity,true);assert(h.calls[3].body.frames[0].sequence>h.calls[2].body.frames.at(-1).sequence);
 }finally{await h.close();}
});

test('dropping new pixels marks their first later admitted frame, not already queued contiguous images',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();for(let i=0;i<12;i++)await h.captureNext();assert.equal(h.captured.length,10);
  await h.reply(0);assert.equal(h.calls[1].body.frames[0].sequence,2);assert.equal(h.calls[1].body.discontinuity,false,'Future dropped pixels cannot reset existing continuous pixels');
  await h.captureNext();assert.equal(h.captured.length,11);
  for(let i=1;i<8&&!h.calls.some(c=>c.body.frames[0].sequence===11);i++)await h.reply(i);
  const afterGap=h.calls.find(c=>c.body.frames[0].sequence===11);assert(afterGap,'The first newly admitted post-drop frame must be sent');assert.equal(afterGap.body.discontinuity,true);
  for(const call of h.calls.slice(1).filter(c=>c.body.frames[0].sequence<11)){assert.equal(call.body.discontinuity,false);assert(call.body.frames.every(f=>f.sequence<11),'No batch may cross the marked gap');}
 }finally{await h.close();}
});

const V1='OpenCV-KCF+initial-appearance/1',V2='OpenCV-KCF-work640-230400+initial-appearance/2';
test('registered algorithm capability accepts v1/v2 and only missing capability falls back to v1',()=>{
 const cap={serverTrackingReady:true,serverTrackingProtocol:TRACKING_PROTOCOL,serverTrackingTransport:'direct'};
 for(const algorithm of [V1,V2])assert(supportsServerTracking({...cap,serverTrackingAlgorithm:algorithm},'https://node.example'));
 for(const algorithm of [null,'','unknown',{},'OpenCV-KCF-work640-230400+initial-appearance/3'])assert.equal(supportsServerTracking({...cap,serverTrackingAlgorithm:algorithm},'https://node.example'),false);
 assert(supportsServerTracking(cap,'https://node.example'));
});
test('frame algorithm must match the registered scope, never chosen from response metadata',()=>{
 const request={...scope,sequence:1,time:1};
 for(const algorithm of [V1,V2]){
  const selected={...scope,algorithm};assert.equal(validateTrackingFrame(packet(request,{algorithm}),selected,frame(),1,SHA).algorithm,algorithm);
  assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:algorithm===V1?V2:V1}),selected,frame(),1,SHA));
 }
 assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:V2}),scope,frame(),1,SHA));
 assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:'unknown'}),{...scope,algorithm:'unknown'},frame(),1,SHA));
 assert.throws(()=>validateTrackingFrame(packet(request),{...scope,algorithm:null},frame(),1,SHA));
});
test('single request snapshots registered algorithm but never sends it as an API body field',async()=>{
 const late=deferred(),selected={...scope,algorithm:V2},h=harness({request:()=>late.promise});
 try{h.tracker.start(selected);await flush();selected.algorithm=V1;const body=JSON.parse(h.calls[0].options.body);
  assert.deepEqual(Object.keys(body).sort(),['session','source','generation','sequence','time','image'].sort());
  late.resolve(packet(body,{algorithm:V2}));await flush();assert.equal(h.shown.length,1);assert.equal(h.shown[0].packet.algorithm,V2);
 }finally{await h.close()}
});
test('batch snapshots registered algorithm, rejects mismatched signed frames and unknown start before HTTP',async()=>{
 const selected={...scope,batch:true,algorithm:V2},h=batchHarness();
 try{assert.throws(()=>h.tracker.start({...scope,batch:true,algorithm:'unknown'}));await flush();assert.equal(h.calls.length,0);
  h.tracker.start(selected);await flush();selected.algorithm=V1;assert.deepEqual(Object.keys(h.calls[0].body).sort(),['session','source','generation','discontinuity','frames'].sort());
  const first=h.calls[0].body;await h.reply(0,{frames:first.frames.map(f=>packet({...first,...f},{algorithm:V2}))});assert.equal(h.shown.length,1);assert.equal(h.shown[0].packet.algorithm,V2);
  await h.captureNext();await h.reply(1);assert.equal(h.shown.length,1);assert(h.states.some(x=>x.status==='Unavailable'));
 }finally{await h.close()}
});

const V3="OpenCV-KCF-face384-82944-rest640-230400+initial-appearance/3";
const V6='OpenCV-KCF+validated-LK-face384-relative-rest640+initial-appearance+fresh-anchor/6';
const V7='OpenCV-KCF+validated-LK-face384-relative-rest640+validated-pixel-NN-reanchor/7';
test('verified pixel NN reanchor v7 is exact, signed and isolated from all older algorithms',()=>{
 const cap={serverTrackingReady:true,serverTrackingProtocol:TRACKING_PROTOCOL,serverTrackingTransport:'direct',serverTrackingAlgorithm:V7};
 assert(supportsServerTracking(cap,'https://node.example'));
 for(const algorithm of [V7+'-unregistered',V7.replace('/7','/8')])assert.equal(supportsServerTracking({...cap,serverTrackingAlgorithm:algorithm},'https://node.example'),false);
 const request={...scope,sequence:1,time:1};
 assert.equal(validateTrackingFrame(packet(request,{algorithm:V7}),{...scope,algorithm:V7},frame(),1,SHA).algorithm,V7);
 for(const older of [V1,V2,V3,V6,'OpenCV-KCF-face384-relative-rest640+initial-appearance/4','OpenCV-KCF-face384-relative-rest640+initial-appearance+fresh-anchor/5']){
  assert(supportsServerTracking({...cap,serverTrackingAlgorithm:older},'https://node.example'));
  assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:older}),{...scope,algorithm:V7},frame(),1,SHA));
  assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:V7}),{...scope,algorithm:older},frame(),1,SHA));
 }
});
test('validated LK v6 is registered exactly and cannot replace a different signed algorithm',()=>{
 const cap={serverTrackingReady:true,serverTrackingProtocol:TRACKING_PROTOCOL,serverTrackingTransport:'direct',serverTrackingAlgorithm:V6};
 assert(supportsServerTracking(cap,'https://node.example'));
 for(const algorithm of [V6+'-unregistered',V6.replace('/6','/7')])assert.equal(supportsServerTracking({...cap,serverTrackingAlgorithm:algorithm},'https://node.example'),false);
 const request={...scope,sequence:1,time:1};
 assert.equal(validateTrackingFrame(packet(request,{algorithm:V6}),{...scope,algorithm:V6},frame(),1,SHA).algorithm,V6);
 for(const older of [V1,V2,V3,'OpenCV-KCF-face384-relative-rest640+initial-appearance+fresh-anchor/5']){
  assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:older}),{...scope,algorithm:V6},frame(),1,SHA));
  assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:V6}),{...scope,algorithm:older},frame(),1,SHA));
 }
});
test('v3 capability is registered exactly and signed responses cannot switch the fixed scope',()=>{
 const cap={serverTrackingReady:true,serverTrackingProtocol:TRACKING_PROTOCOL,serverTrackingTransport:'direct',serverTrackingAlgorithm:V3};
 assert(supportsServerTracking(cap,'https://node.example'));
 assert.equal(supportsServerTracking({...cap,serverTrackingAlgorithm:V3+'-unregistered'},'https://node.example'),false);
 const request={...scope,sequence:1,time:1};
 assert.equal(validateTrackingFrame(packet(request,{algorithm:V3}),{...scope,algorithm:V3},frame(),1,SHA).algorithm,V3);
 for(const older of [V1,V2]){
  assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:older}),{...scope,algorithm:V3},frame(),1,SHA));
  assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:V3}),{...scope,algorithm:older},frame(),1,SHA));
 }
});
test('v3 single and batch snapshot scope and keep algorithm out of strict request bodies',async()=>{
 const late=deferred(),selected={...scope,algorithm:V3},single=harness({request:()=>late.promise});
 try{
  single.tracker.start(selected);await flush();selected.algorithm=V2;
  const body=JSON.parse(single.calls[0].options.body);assert.deepEqual(Object.keys(body).sort(),['session','source','generation','sequence','time','image'].sort());
  late.resolve(packet(body,{algorithm:V3}));await flush();assert.equal(single.shown.length,1);assert.equal(single.shown[0].packet.algorithm,V3);
 }finally{await single.close();}
 const selectedBatch={...scope,batch:true,algorithm:V3},batch=batchHarness();
 try{
  batch.tracker.start(selectedBatch);await flush();selectedBatch.algorithm=V1;
  const body=batch.calls[0].body;assert.deepEqual(Object.keys(body).sort(),['session','source','generation','discontinuity','frames'].sort());
  assert(body.frames.every(f=>!Object.hasOwn(f,'algorithm')));
  await batch.reply(0,{frames:body.frames.map(f=>packet({...body,...f},{algorithm:V3}))});
  assert.equal(batch.shown.length,1);assert.equal(batch.shown[0].packet.algorithm,V3);
 }finally{await batch.close();}
});

test('cadence follows actual completed HTTP cost without calling slow throughput continuous or valid history',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();h.advance(900);await h.reply(0);
  assert.equal(h.states.at(-1).captureIntervalMs,500);assert.equal(h.states.at(-1).continuity,'Unknown');assert.equal(h.states.at(-1).httpPerFrameMs,900);
  assert.equal(h.shown.length,1,'A real current frame remains a current-frame fact');assert(!Object.hasOwn(h.states.at(-1),'framevalid'));
  await h.captureNext();assert.equal(h.captureWaits.at(-1).ms,500);assert.equal(h.calls.length,2);assert(h.peak<=10);
 }finally{await h.close();}
});
test('capture congestion slows within 500ms; a new source resets its own measurements',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();for(let i=0;i<8;i++)await h.captureNext();
  assert.equal(h.captureWaits.at(-1).ms,500);assert.equal(h.calls.length,1);assert(h.peak<=10);
  h.tracker.start({...scope,batch:true,session:'fresh',generation:2});await h.reply(0);await h.captureNext();
  assert.equal(h.captureWaits.at(-1).ms,200);assert.equal(h.states.at(-1).httpPerFrameMs,null);
 }finally{await h.close();}
});
test('cadence recovery requires repeated fast success and steps down rather than jumping to 5Hz',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();h.advance(800);await h.reply(0);
  const intervals=[h.states.at(-1).captureIntervalMs];
  for(let i=1;i<=9;i++){await h.captureNext();h.advance(80);await h.reply(i);await h.playNext();intervals.push(h.states.at(-1).captureIntervalMs);}
  assert.equal(intervals[0],500);assert(intervals.slice(1,3).every(v=>v===500));assert(intervals.at(-1)<500);
  for(let i=1;i<intervals.length;i++)assert(intervals[i]>=200&&intervals[i]<=500&&intervals[i-1]-intervals[i]<=50);
 }finally{await h.close();}
});
test('a discontinuous playout frame clears old display and waits only remaining minimum cadence, never the missing PTS duration',async()=>{
 const times=[4.268,10.527],h=batchHarness({frameFactory:i=>frame(times[i])});
 try{
  h.tracker.start({...scope,batch:true});await flush();await h.captureNext();await h.reply(0);const before=h.clears;
  await h.reply(1);assert(h.clears>before);assert.equal(h.shown.length,1);assert.equal(h.playWaits.at(-1).ms,200);
  await h.playNext();assert.deepEqual(h.shown.map(x=>x.packet.time),times);assert(h.playWaits.every(x=>x.ms<=200));
 }finally{await h.close();}
});
test('default640 capture uses the same JPEG at landscape portrait and square sizes, while invalid configuration fails closed',async()=>{
 const encoded=[],decoded=[],canvas={width:0,height:0,getContext:()=>({drawImage(){},getImageData(){throw Error('No browser pixel tracking');}}),toBlob(fn){fn(new Blob(['same-jpeg']));}};
 const capture=createTrackingCapture({makeCanvas:()=>canvas,encode:async blob=>{encoded.push(blob);return 'same';},decode:async blob=>{decoded.push(blob);return {surface:{jpeg:blob},close(){}};}});
 try{for(const [w,h,expect] of [[1920,1080,[640,360]],[1080,1920,[360,640]],[2048,2048,[480,480]]]){
  const value=await capture.read({paused:false,readyState:4,videoWidth:w,videoHeight:h},()=>4.25);assert.deepEqual([value.width,value.height],expect);assert.equal(value.time,4.25);assert.equal(encoded.at(-1),decoded.at(-1));value.close();
 }}finally{capture.close();}
 for(const longEdge of [0,NaN,1281,1.5])assert.throws(()=>createTrackingCapture({longEdge,encode:async()=>''}));
});
test('640 and1280 portrait receipts preserve normalized original-image boxes and reject mixed frame dimensions or JPEG hashes',()=>{
 for(const [width,height] of [[360,640],[720,1280]]){
  const f={...frame(4.25),width,height},request={...scope,sequence:1,time:f.time};
  const good=packet(request,{width,height,faces:[row('face',{box:{x:.1,y:.2,w:.5,h:.3},anchor:{...row('face').anchor,time:f.time}})]});
  const validated=validateTrackingFrame(good,scope,f,1,SHA);assert.deepEqual(validated.faces[0].box,{x:.1,y:.2,w:.5,h:.3});
  assert.throws(()=>validateTrackingFrame(good,scope,{...f,width:width/2},1,SHA));assert.throws(()=>validateTrackingFrame(good,scope,f,1,'f'.repeat(64)));
 }
});

const V4="OpenCV-KCF-face384-relative-rest640+initial-appearance/4";
test('v4 relative face tier is registered exactly and cannot be chosen from a response',()=>{
 const cap={serverTrackingReady:true,serverTrackingProtocol:TRACKING_PROTOCOL,serverTrackingTransport:'direct',serverTrackingAlgorithm:V4};
 assert(supportsServerTracking(cap,'https://node.example'));assert(!supportsServerTracking({...cap,serverTrackingAlgorithm:V4+'-other'},'https://node.example'));
 const request={...scope,sequence:1,time:1};assert.equal(validateTrackingFrame(packet(request,{algorithm:V4}),{...scope,algorithm:V4},frame(),1,SHA).algorithm,V4);
 for(const previous of [V1,V2,V3]){assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:previous}),{...scope,algorithm:V4},frame(),1,SHA));assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:V4}),{...scope,algorithm:previous},frame(),1,SHA));}
});
test('v4 batch freezes capability algorithm and keeps it outside strict upload fields',async()=>{
 const chosen={...scope,batch:true,algorithm:V4},h=batchHarness();try{
  h.tracker.start(chosen);await flush();chosen.algorithm=V3;const body=h.calls[0].body;assert.deepEqual(Object.keys(body).sort(),['session','source','generation','discontinuity','frames'].sort());assert(body.frames.every(f=>!Object.hasOwn(f,'algorithm')));
  await h.reply(0,{frames:body.frames.map(f=>packet({...body,...f},{algorithm:V4}))});assert.equal(h.shown.length,1);assert.equal(h.shown[0].packet.algorithm,V4);
 }finally{await h.close();}
});

const V5='OpenCV-KCF-face384-relative-rest640+initial-appearance+fresh-anchor/5';
test('v5 fresh-anchor is exact capability state, never selected from a response or sent in the body',async()=>{
 const cap={serverTrackingReady:true,serverTrackingProtocol:TRACKING_PROTOCOL,serverTrackingTransport:'direct',serverTrackingAlgorithm:V5};
 assert(supportsServerTracking(cap,'https://node.example'));assert(!supportsServerTracking({...cap,serverTrackingAlgorithm:V5+'-other'},'https://node.example'));
 const request={...scope,sequence:1,time:1};assert.equal(validateTrackingFrame(packet(request,{algorithm:V5}),{...scope,algorithm:V5},frame(),1,SHA).algorithm,V5);
 for(const old of [V1,V2,V3,V4]){assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:old}),{...scope,algorithm:V5},frame(),1,SHA));assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:V5}),{...scope,algorithm:old},frame(),1,SHA));}
 const chosen={...scope,batch:true,algorithm:V5},h=batchHarness();try{h.tracker.start(chosen);await flush();chosen.algorithm=V4;const body=h.calls[0].body;assert(!Object.hasOwn(body,'algorithm'));assert(body.frames.every(f=>!Object.hasOwn(f,'algorithm')));await h.reply(0,{frames:body.frames.map(f=>packet({...body,...f},{algorithm:V5}))});assert.equal(h.shown[0].packet.algorithm,V5);}finally{await h.close();}
});
test('expired ready frames release only their own slots without aborting a younger HTTP batch',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();for(let i=0;i<4;i++)await h.captureNext();
  await h.reply(0);await h.reply(1);await h.reply(2);assert.equal(h.calls.length,4);const flight=h.calls[3];assert.deepEqual(flight.body.frames.map(f=>f.sequence),[5]);
  h.advance(5700);const before=h.clears;await h.playNext();assert(h.clears>before);assert.equal(flight.options.signal.aborted,false,'A stale display frame must not cancel unrelated valid inference');
  assert(h.captured.slice(1,4).every(f=>f.closed===1));assert.equal(h.captured[4].closed,0);assert.equal(h.liveImages,1);
  await h.reply(3);assert.deepEqual(h.shown.map(x=>x.packet.time),[.2,1]);assert.equal(h.shown.at(-1).frame,h.captured[4]);assert(h.peak<=10);
 }finally{await h.close();assert.equal(h.liveImages,0);assert(h.captured.every(x=>x.closed===1));}
});
test('expired unsent queue entries are never uploaded; the next actual sequence carries discontinuity',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();await h.captureNext();await h.captureNext();h.advance(5900);await h.reply(0);
  // 第三帧仅剩100ms，也无法完成真实往返；必须释放，不能因尚未到6秒就继续上传。
  assert.equal(h.calls.length,1);assert(h.captured.every(f=>f.closed===1));assert.equal(h.shown.length,0);
  await h.captureNext();assert.equal(h.calls.length,2);assert.deepEqual(h.calls[1].body.frames.map(f=>({sequence:f.sequence,time:f.time})),[{sequence:4,time:.8}]);assert.equal(h.calls[1].body.discontinuity,true);
  await h.reply(1);assert.equal(h.shown[0].packet.time,.8);assert.equal(h.shown[0].frame,h.captured[3]);
 }finally{await h.close();assert.equal(h.liveImages,0);}
});
test('dropping every expired unsent frame preserves the discontinuity for a later newly captured frame',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();await h.captureNext();h.advance(6200);await h.reply(0);assert.equal(h.calls.length,1);assert.equal(h.liveImages,0);
  await h.captureNext();assert.equal(h.calls.length,2);assert.equal(h.calls[1].body.frames[0].sequence,3);assert.equal(h.calls[1].body.discontinuity,true);await h.reply(1);assert.equal(h.shown[0].packet.time,.6);
 }finally{await h.close();}
});
test('a presented frame is cleared at its original six-second lifetime without cancelling a younger request',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();h.advance(5990);await h.reply(0);assert.equal(h.shown.length,1);await h.captureNext();const flight=h.calls[1],before=h.clears;
  await new Promise(r=>setTimeout(r,25));assert(h.clears>before);assert.equal(flight.options.signal.aborted,false);assert.equal(h.captured[1].closed,0);
  await h.reply(1);assert.equal(h.shown.at(-1).packet.time,.4);
 }finally{await h.close();}
});
test('real HTTP timeout still aborts and clears all slots after a local stale-frame discard',async()=>{
 const h=batchHarness({timeoutMs:500});try{
  h.tracker.start({...scope,batch:true});await flush();await h.captureNext();await h.reply(0);await h.captureNext();await h.reply(1);h.advance(5700);await h.playNext();
  assert.equal(h.calls[2].options.signal.aborted,false);await new Promise(r=>setTimeout(r,550));assert.equal(h.calls[2].options.signal.aborted,true);assert.equal(h.liveImages,0);assert(h.states.some(x=>x.status==='Unavailable'));
 }finally{await h.close();}
});

test('presentation metadata follows only a successful draw and is removed by clear or failed replacement',()=>{
 const data={},surface={},frame={surface,time:9.693035,width:360,height:640},packet={time:frame.time,sequence:16,imageSha256:SHA,width:360,height:640};let draws=0,fail=false;
 const canvas={width:0,height:0,dataset:data,getContext:()=>({drawImage:actual=>{assert.equal(actual,surface);assert.deepEqual(data,{});draws++;if(fail)throw Error('DrawFailed');}})};
 assert.deepEqual(data,{});presentTrackingCanvas(canvas,frame,packet);assert.equal(data.presentedPts,'9.693035');assert.equal(data.presentedSequence,'16');assert.equal(data.presentedFramehash,SHA);
 clearTrackingCanvas(canvas);assert.deepEqual(data,{});assert.equal(canvas.width,0);
 presentTrackingCanvas(canvas,frame,packet);fail=true;assert.throws(()=>presentTrackingCanvas(canvas,frame,packet),/DrawFailed/);assert.deepEqual(data,{});assert.equal(canvas.width,0);
 const count=draws;assert.throws(()=>presentTrackingCanvas(canvas,frame,{...packet,time:10}),/绑定无效/);assert.equal(draws,count);assert.deepEqual(data,{});
});

test('deadline admission drops only the unsent unfinishable prefix and preserves already valid ready pixels',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();await h.captureNext();h.advance(3800);await h.captureNext();
  assert.equal(h.calls.length,1);assert.equal(h.calls[0].options.signal.aborted,false);const clears=h.clears;
  await h.reply(0);
  assert.deepEqual(h.calls[1].body.frames.map(x=>({sequence:x.sequence,time:x.time})),[{sequence:3,time:.6}]);
  assert.equal(h.calls[1].body.discontinuity,true);assert.equal(h.captured[1].closed,1);assert.equal(h.captured[2].closed,0);
  assert.equal(h.clears,clears,'Dropping an unsent frame cannot clear a still valid displayed/ready frame');
  assert.equal(h.shown[0].frame,h.captured[0]);assert.equal(h.calls[1].options.signal.aborted,false);assert(h.peak<=10);
 }finally{await h.close();assert.equal(h.liveImages,0);assert(h.captured.every(x=>x.closed===1));}
});

test('deadline admission with no finishable queued frame waits for a genuinely new image and keeps its discontinuity',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();await h.captureNext();h.advance(3800);await h.reply(0);
  assert.equal(h.calls.length,1,'Do not upload a frame that can no longer finish before its original deadline');
  assert.equal(h.captured[1].closed,1);assert.equal(h.liveImages,0);assert.equal(h.shown.length,1);
  await h.captureNext();assert.equal(h.calls.length,2);assert.equal(h.calls[1].body.frames[0].sequence,3);assert.equal(h.calls[1].body.frames[0].time,.6);assert.equal(h.calls[1].body.discontinuity,true);
 }finally{await h.close();assert.equal(h.liveImages,0);}
});

test('slow-history recovery admits only a new single frame with no pending playout and reports Unknown',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();h.advance(5990);await h.reply(0);await h.captureNext();
  assert.equal(h.calls.length,2);assert.deepEqual(h.calls[1].body.frames.map(f=>f.sequence),[2]);
  assert.equal(h.states.at(-1).admissionProbe,true);assert.equal(h.states.at(-1).continuity,'Unknown');assert(h.states.at(-1).admissionReserveMs>6000);
  await h.reply(1);const clears=h.clears;await h.captureNext();
  assert.equal(h.calls.length,2,'A pending valid playout cannot be bypassed by another recovery probe');assert.equal(h.captured[2].closed,1);assert.equal(h.captured[1].closed,0);assert.equal(h.clears,clears);
  await h.playNext();assert.equal(h.shown.at(-1).packet.sequence,2);assert.equal(h.states.at(-1).continuity,'Unknown');
  await h.captureNext();assert.equal(h.calls.length,3);assert.deepEqual(h.calls[2].body.frames.map(f=>f.sequence),[4]);assert.equal(h.calls[2].body.discontinuity,true);assert(h.peak<=10);
 }finally{await h.close();assert.equal(h.liveImages,0);assert(h.captured.every(f=>f.closed===1));}
});

test('a recovery probe cannot display after its original six-second lifetime or count as successful continuity',async()=>{
 const h=batchHarness();try{
  h.tracker.start({...scope,batch:true});await flush();h.advance(5990);await h.reply(0);await h.captureNext();assert.equal(h.states.at(-1).admissionProbe,true);
  const count=h.shown.length;h.advance(6100);await h.reply(1);
  assert.equal(h.shown.length,count);assert.equal(h.captured[1].closed,1);assert.equal(h.liveImages,0);assert.equal(h.states.at(-1).status,'Waiting');assert.equal(h.states.at(-1).continuity,'Unknown');
 }finally{await h.close();}
});


test('bounded local refinement v9 is explicit and signed v7/v9 cannot cross a fixed scope',()=>{
 const V9='OpenCV-KCF+validated-LK-face384-relative-rest640+validated-pixel-NN-reanchor+bounded-local-refinement/9';
 const cap={serverTrackingReady:true,serverTrackingProtocol:TRACKING_PROTOCOL,serverTrackingTransport:'direct',serverTrackingAlgorithm:V9};
 assert(supportsServerTracking(cap,'https://node.example'));
 for(const bad of [V9+'-unregistered',V9.replace('/9','/8'),'OpenCV-KCF+validated-LK-face384-relative-rest640+validated-pixel-NN-reanchor+partial-person/8'])
  assert.equal(supportsServerTracking({...cap,serverTrackingAlgorithm:bad},'https://node.example'),false);
 const request={...scope,sequence:1,time:1};
 assert.equal(validateTrackingFrame(packet(request,{algorithm:V9}),{...scope,algorithm:V9},frame(),1,SHA).algorithm,V9);
 for(const other of [V1,V2,V3,V6,V7]){
  assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:other}),{...scope,algorithm:V9},frame(),1,SHA));
  assert.throws(()=>validateTrackingFrame(packet(request,{algorithm:V9}),{...scope,algorithm:other},frame(),1,SHA));
 }
});
