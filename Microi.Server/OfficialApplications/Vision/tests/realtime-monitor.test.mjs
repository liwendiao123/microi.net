import {test} from 'node:test';
import assert from 'node:assert/strict';
import {REALTIME_PROTOCOL,REALTIME_ALGORITHM,REALTIME_RF_ALGORITHM,REALTIME_FOV_ALGORITHM,supportsRealtimeMonitor,validateRealtimeFrame,createRealtimeProjection,createRealtimeCapture,createRealtimeMonitor,createPrivateRealtimeApi} from '../src/realtime-monitor.js';
const session='a'.repeat(32),source='b'.repeat(32),imageSha256='c'.repeat(64);
const box={x:.2,y:.2,w:.2,h:.6};
function frame(time=1,sequence=1){return {protocol:REALTIME_PROTOCOL,algorithm:REALTIME_ALGORITHM,session,source,generation:1,sequence,sourceTime:time,imageSha256,width:1280,height:720,valid:true,people:[{id:'d'.repeat(20),box:{...box},score:.9,evidenceKind:'Detection'}],faces:[{id:'f'.repeat(20),box:{x:.25,y:.21,w:.05,h:.07},score:.95,evidenceKind:'Detection'}],modelSha256:'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063',assurance:'Candidate',accuracyValidated:false,formalBehaviorCount:0,reset:false};}
const binding={session,source,generation:1,sequence:1,time:1,imageSha256,width:1280,height:720};

test('FOV motion profile binds all three actual model artifacts without changing legacy nodes',()=>{
 const artifacts={global:frame().modelSha256,refiner:'e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1',discovery:'3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2'};
 const packet={...frame(),algorithm:REALTIME_FOV_ALGORITHM,modelSha256:artifacts.discovery,modelArtifacts:artifacts};
 const caps={realtimeFramesReady:true,realtimeFramesProtocol:REALTIME_PROTOCOL,realtimeFramesAlgorithm:REALTIME_FOV_ALGORITHM,realtimeFramesModelArtifacts:artifacts};
 assert(supportsRealtimeMonitor(caps));assert.equal(validateRealtimeFrame(packet,binding),packet);
 for(const invalid of [undefined,{}, {...artifacts,refiner:'70bc05ff0e51838b259cdb50a3d344ef24d272c5fd7ee53549429dcfe2fa01b7'},{...artifacts,global:'0'.repeat(64)},{...artifacts,unregistered:'extra'}]){
  assert.equal(supportsRealtimeMonitor({...caps,realtimeFramesModelArtifacts:invalid}),false);
  assert.throws(()=>validateRealtimeFrame({...packet,modelArtifacts:invalid},binding),/ModelArtifactsRejected/);
 }
 assert.equal(validateRealtimeFrame(frame(),binding).algorithm,REALTIME_ALGORITHM);
});

test('current detection metadata supports bounded crowds instead of hiding people after six',()=>{
 const packet=frame();packet.people=Array.from({length:30},(_,index)=>({...packet.people[0],id:index.toString(16).padStart(20,'0')}));
 assert.equal(validateRealtimeFrame(packet,binding).people.length,30);
 packet.people.push({...packet.people[0],id:'e'.repeat(20)});
 assert.throws(()=>validateRealtimeFrame(packet,binding),/RealtimeRowsRejected/);
});

test('spatial discovery revision is bound to the unchanged frozen primary model digest',()=>{
 const packet={...frame(),algorithm:'RFDETR-N384-Tiled+YOLOX-S640+ByteTrack-body-face/3',modelSha256:'3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2'};
 assert.equal(validateRealtimeFrame(packet,binding).algorithm,packet.algorithm);
 assert.throws(()=>validateRealtimeFrame({...packet,modelSha256:frame().modelSha256},binding));
});
test('both frozen detector algorithms are supported and their actual model digest must match',()=>{
 assert(supportsRealtimeMonitor({realtimeFramesReady:true,realtimeFramesProtocol:REALTIME_PROTOCOL,realtimeFramesAlgorithm:REALTIME_RF_ALGORITHM}));
 const packet={...frame(),algorithm:REALTIME_RF_ALGORITHM,modelSha256:'3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2'};
 assert.equal(validateRealtimeFrame(packet,binding).algorithm,REALTIME_RF_ALGORITHM);
 assert.throws(()=>validateRealtimeFrame({...packet,modelSha256:frame().modelSha256},binding));
 assert.throws(()=>validateRealtimeFrame({...frame(),modelSha256:'0'.repeat(64)},binding));
});
test('identity names are rejected on anonymous frames and bounded on authorized frames',()=>{
 const packet=frame();Object.assign(packet.faces[0],{subjectId:'person',subjectName:'Fixture',similarity:.8,identitySourceTime:1});
 assert.throws(()=>validateRealtimeFrame(packet,binding),/IdentityRejected/);
 assert.equal(validateRealtimeFrame(packet,{...binding,allowIdentity:true}).faces[0].subjectName,'Fixture');
 packet.faces[0].identitySourceTime=-1;assert.throws(()=>validateRealtimeFrame(packet,{...binding,allowIdentity:true}));
});
test('private adapter retains its authorized source, renews short grants and closes only the owned ticket',async()=>{
 const calls=[],value={ticket:'1'.repeat(64),session,source,expiresAtMs:30000,sessionExpiresAtMs:300000,grant:'private',signature:'signed'};
 const api=createPrivateRealtimeApi({endpoint:()=> 'https://edge.example/vision',identity:()=>true,request:async(path,options)=>{calls.push({path,options});return path.endsWith('/close')?{closed:true,nativeDrained:true,session}:value;}});
 const opened=await api('Open',{SourceKind:'Gateway'});assert.equal(opened.expiresAtMs,300000);
 assert.deepEqual(JSON.parse(calls[0].options.body),{sourceKind:'Gateway',identity:true,consent:true});
 await assert.rejects(api('GrantRealtime',{Ticket:'foreign'}));
 const renewed=await api('GrantRealtime',{Ticket:value.ticket});assert.equal(renewed.endpoint,'https://edge.example/vision');assert.equal(renewed.expiresAtMs,30000);
 assert.deepEqual(JSON.parse(calls[1].options.body),{grant:'private',signature:'signed'});
 await api('Close',{Ticket:value.ticket});assert.equal(calls[2].options.headers['x-vision-grant'],'private');
});
const until=async predicate=>{for(let i=0;i<300;i++){if(predicate())return;await new Promise(r=>setImmediate(r));}throw Error('DidNotSettle');};
test('realtime metadata binds source, epoch, actual bytes, dimensions and candidate scope',()=>{
 assert.equal(validateRealtimeFrame(frame(),binding).sequence,1);
 for(const delta of [{session:'wrong'},{source:'camera'},{generation:2},{sequence:2},{sourceTime:2},{imageSha256:'0'.repeat(64)},{width:640},{assurance:'Validated'},{accuracyValidated:true},{formalBehaviorCount:1},{algorithm:'unknown'}])assert.throws(()=>validateRealtimeFrame({...frame(),...delta},binding));
 assert.throws(()=>validateRealtimeFrame({...frame(),faces:[{...frame().faces[0],box:{x:NaN,y:0,w:1,h:1}}]},binding));
 assert.throws(()=>validateRealtimeFrame({...frame(),valid:false},binding));
});
test('body and face remain separate boxes; only current detected IDs may be projected',()=>{
 let now=0;const p=createRealtimeProjection({now:()=>now});p.offer(frame(1));const second=frame(1.2,2);second.people[0].box.x=.22;p.offer(second);
 let value=p.read(1.3);assert.equal(value.people.length,1);assert.equal(value.faces.length,1);assert(Math.abs(value.people[0].box.x-.23)<1e-10);assert.equal(value.people[0].box.h,.6);assert.equal(value.faces[0].box.h,.07);
 const empty=frame(1.4,3);empty.people=[];empty.faces=[];p.offer(empty);assert.deepEqual(p.read(1.5).people,[]);
});
test('source age, wall age, reverse seek, invalid picture and new generation cannot retain old boxes',()=>{
 let now=0;const p=createRealtimeProjection({now:()=>now});p.offer(frame());assert.equal(p.read(2.001),null);assert.equal(p.read(.9),null);now=801;assert.equal(p.read(1.2),null);
 now=0;p.offer({...frame(),valid:false,people:[],faces:[]});assert.equal(p.read(1.2),null);p.clear();assert.equal(p.read(1),null);
 p.offer(frame(2));p.offer({...frame(2.2,2),generation:2,people:[{...frame().people[0],box:{...box,x:.5}}]});assert.equal(p.read(2.3).people[0].box.x,.5);
});
test('CPU round-trip gaps use bounded display prediction and newer empty detections clear immediately',()=>{
 let now=0;const p=createRealtimeProjection({now:()=>now});p.offer(frame(1));const next=frame(1.3,2);next.people[0].box.x=.23;p.offer(next);
 const predicted=p.read(2.1);assert(predicted);assert(predicted.displayOnly);assert(Math.abs(predicted.people[0].box.x-.295)<1e-10);
 assert.equal(predicted.sourceTime,1.3);assert.equal(predicted.formalBehaviorCount,0);assert.equal(p.read(2.301),null);
 const lost=frame(2.2,3);lost.people=[];lost.faces=[];p.offer(lost);assert.deepEqual(p.read(2.3).people,[]);
});
test('capture preserves raw video dimensions and never calls pause/play/seek or decodes a display JPEG',async()=>{
 let draw,closed=0;const video={readyState:2,videoWidth:1920,videoHeight:1080,seeking:false,pause(){throw Error('MustNotPause');},play(){throw Error('MustNotPlay');}};
 const c=createRealtimeCapture({makeCanvas:()=>({width:0,height:0,getContext:()=>({drawImage(...args){draw=args;}}),toBlob(done,mime,quality){assert.equal(mime,'image/jpeg');assert.equal(quality,.9);done(new Blob(['actual-bytes'],{type:mime}));}}),hash:async()=>imageSha256});
 const result=await c.read(video,()=>3,new AbortController().signal);assert.equal(result.width,1280);assert.equal(result.height,720);assert.equal(result.time,3);assert.equal(draw[0],video);assert.equal(video.videoWidth,1920);c.close();
});

test('1080p capture is negotiated and cannot exceed an older 1280 lease',async()=>{
 const video={readyState:2,videoWidth:1920,videoHeight:1080,seeking:false};
 const c=createRealtimeCapture({longEdge:()=>1920,makeCanvas:()=>({width:0,height:0,getContext:()=>({drawImage(){}}),toBlob(done,mime){done(new Blob(['pixels'],{type:mime}));}}),hash:async()=>imageSha256});
 assert.equal((await c.read(video,()=>1,null,1920)).width,1920);
 const old=await c.read(video,()=>1,null,1280);assert.equal(old.width,1280);assert.equal(old.height,720);c.close();
});

test('native desktop JPEG stays within the byte budget using bounded quality retries',async()=>{
 const sizes=[530000,500000],qualities=[],draws=[];
 const c=createRealtimeCapture({longEdge:1920,makeCanvas:()=>({width:0,height:0,getContext:()=>({drawImage(...args){draws.push(args);}}),toBlob(done,mime,q){qualities.push(q);done(new Blob([new Uint8Array(sizes.shift())],{type:mime}));}}),hash:async()=>imageSha256});
 const value=await c.read({readyState:2,videoWidth:1920,videoHeight:1080},()=>5,null,1920);
 assert.equal(value.width,1920);assert.equal(value.height,1080);assert.equal(value.blob.size,500000);
 assert.deepEqual(qualities,[.9,.82]);assert.equal(draws.length,1);c.close();
});

test('oversized desktop fallback resamples once and binds the new actual source time',async()=>{
 const sizes=[530000,530000,100],qualities=[],draws=[];let time=0;
 const c=createRealtimeCapture({longEdge:1920,makeCanvas:()=>({width:0,height:0,getContext:()=>({drawImage(...args){draws.push(args);}}),toBlob(done,mime,q){qualities.push(q);done(new Blob([new Uint8Array(sizes.shift())],{type:mime}));}}),hash:async()=>imageSha256});
 const value=await c.read({readyState:2,videoWidth:1920,videoHeight:1080},()=>++time,null,1920);
 assert.equal(value.width,1280);assert.equal(value.time,2);assert.equal(draws.length,2);assert.deepEqual(qualities,[.9,.82,.9]);c.close();
});
test('controller sends binary JPEG directly and drains both protocols without touching video playback',async()=>{
 let stamp=1000000,closed=false,controller,done=false;const calls=[],states=[],shown=[];
 const api=async(action,payload)=>{calls.push(action);if(action==='Open')return {ticket:'1'.repeat(64),session,source,expiresAtMs:stamp+300000};if(action==='GrantRealtime')return {session,source,endpoint:'https://edge.example/vision',grant:'signed-grant',signature:'signature',expiresAtMs:stamp+30000,sessionExpiresAtMs:stamp+300000};if(action==='Close')return {closed:true,nativeDrained:true};throw Error('UnexpectedAction');};
 const fetcher=async(url,options)=>{assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert(!url.includes('signed-grant'));if(url.endsWith('/close')){closed=true;return {ok:true,json:async()=>({session,closed:true,nativeDrained:true})};}assert(options.body instanceof Blob);assert.equal(options.headers['Content-Type'],'image/jpeg');const meta=JSON.parse(options.headers['x-vision-frame']);return {ok:true,json:async()=>({...frame(meta.time,meta.sequence),generation:meta.generation})};};
 controller=createRealtimeMonitor({api,fetcher,now:()=>stamp,sleep:async ms=>{stamp+=ms;},capture:async()=>({blob:new Blob(['jpeg']),time:1,width:1280,height:720,imageSha256}),present:p=>{shown.push(p);void controller.stop().then(()=>done=true);},onState:s=>states.push(s)});
 await controller.start({SourceKind:'Example',ExampleId:source});await until(()=>done);assert.equal(shown.length,1);assert(closed);assert.deepEqual(calls,['Open','GrantRealtime','Close']);assert(!JSON.stringify(states).includes('signed-grant'));await controller.close();
});
test('wrong realtime response is never presented and cannot become a formal observation',async()=>{
 let controller,failed=false,presented=0;const api=async action=>action==='Open'?{ticket:'1'.repeat(64),session,source,expiresAtMs:Date.now()+300000}:action==='GrantRealtime'?{session,source,endpoint:'https://edge.example',grant:'grant',signature:'signature',expiresAtMs:Date.now()+30000}:{closed:true,nativeDrained:true};
 controller=createRealtimeMonitor({api,capture:async()=>({blob:new Blob(['jpeg']),time:1,width:1280,height:720,imageSha256}),fetcher:async url=>({ok:true,json:async()=>url.endsWith('close')?{closed:true,nativeDrained:true,session}:{...frame(),source:'wrong'}}),present:()=>presented++,onState:s=>{if(s.status==='Recovering'){failed=true;void controller.stop();}}});
 await controller.start({SourceKind:'Example',ExampleId:source});await until(()=>failed);await controller.close();assert.equal(presented,0);
});

// 虚拟时钟运行真实控制器；模拟服务端原有5分钟/1200帧及每10秒2次授权，
// 不以放宽预算掩盖最后短租约被截断后反复续租的问题。
function rolloverFixture({pendingCloses=0,rejectStale=false,neverDrain=false}={}){
 let stamp=1000000,controller,stopped=false,released=!neverDrain,staleSent=false;
 const started=stamp,sessions=[],events=[],states=[],shown=[],grantWindows=new Map();
 const active=()=>sessions.at(-1),entry=(type,value={})=>events.push({type,at:stamp,...value});
 const api=async(action,payload={})=>{
  if(action==='Open'){
   if(active())assert(active().nativeDrained&&active().legacyClosed,'旧会话排空前不得续开');
   const digit=String(sessions.length+1),row={session:digit.repeat(32),ticket:digit.repeat(64),created:stamp,expires:stamp+300000,grants:[],frames:0,closeCalls:0,nativeDrained:false,legacyClosed:false};
   sessions.push(row);entry('Open',{session:row.session});
   return {ticket:row.ticket,session:row.session,source,expiresAtMs:row.expires};
  }
  const held=sessions.find(row=>row.ticket===payload.Ticket);assert(held,'只操作自己的票据');
  if(action==='GrantRealtime'){
   assert(stamp<held.expires,'不能延长会话5分钟授权');
   const bucket=held.ticket+':'+Math.floor(stamp/10000),count=(grantWindows.get(bucket)||0)+1;grantWindows.set(bucket,count);
   entry('GrantRealtime',{session:held.session,remainingMs:held.expires-stamp,count});
   if(count>2){const error=Error('TrialRateLimited');error.code='TrialRateLimited';throw error;}
   held.grants.push(stamp);
   return {session:held.session,source,endpoint:'https://edge.example/vision',grant:JSON.stringify({session:held.session}),signature:'signed',expiresAtMs:Math.min(stamp+30000,held.expires),sessionExpiresAtMs:held.expires};
  }
  assert.equal(action,'Close');assert(held.nativeDrained,'原生未排空时不得提前证明关闭');held.legacyClosed=true;entry('LegacyClose',{session:held.session});return {closed:true,nativeDrained:true};
 };
 const fetcher=async(url,options)=>{
  const grant=JSON.parse(options.headers['x-vision-grant']),held=sessions.find(row=>row.session===grant.session);assert(held);
  if(url.endsWith('/close')){
   held.closeCalls++;held.nativeDrained=released&&held.closeCalls>pendingCloses;
   entry('NativeClose',{session:held.session,nativeDrained:held.nativeDrained});
   return {ok:true,json:async()=>({closed:true,nativeDrained:held.nativeDrained,session:held.session})};
  }
  assert.equal(url,'https://edge.example/vision/realtime/frames');
  const metadata=JSON.parse(options.headers['x-vision-frame']);
  assert(held.frames++<1200);assert(stamp<held.expires);assert(stamp-(held.lastFrame??-Infinity)>=200);held.lastFrame=stamp;
  const stale=rejectStale&&sessions.length===2&&!staleSent;staleSent=staleSent||stale;
  const packet={...frame(metadata.time,metadata.sequence),session:stale?sessions[0].session:held.session,generation:metadata.generation};
  entry('Frame',{session:held.session,stale});return {ok:true,json:async()=>packet};
 };
 controller=createRealtimeMonitor({api,fetcher,minimumIntervalMs:500,now:()=>stamp,
  sleep:async ms=>{stamp+=ms;assert(stamp-started<700000,'虚拟验收必须有界');},
  capture:async()=>({blob:new Blob(['jpeg']),time:(stamp-started)/1000,width:1280,height:720,imageSha256}),
  present:packet=>{shown.push({session:packet.session,generation:packet.generation,at:stamp});if(stamp-started>=305000&&!stopped){stopped=true;void controller.stop();}},
  onState:value=>{states.push(value);if(value.status==='DrainPending')released=true;},
 });
 return {controller,sessions,events,states,shown,grantWindows,started,get stamp(){return stamp;},get stopped(){return stopped;}};
}

test('five-minute rollover drains before a single new lease and does not storm capped grants or present an old session',async()=>{
 const f=rolloverFixture({pendingCloses:2,rejectStale:true});
 try{
  await f.controller.start({SourceKind:'Example',ExampleId:source});
  await until(()=>f.stopped||f.states.some(value=>value.status==='Error'));
  assert.deepEqual(f.states.filter(value=>value.status==='Error'),[]);
  assert.equal(f.sessions.length,2);assert(f.stamp-f.started>=305000);
  const [old,next]=f.sessions;assert.equal(old.expires-old.created,300000);assert.equal(next.expires-next.created,300000);
  assert(old.nativeDrained&&old.legacyClosed);assert.equal(next.grants.length,1);
  assert([...f.grantWindows.values()].every(count=>count<=2));
  const reopened=f.events.findIndex(value=>value.type==='Open'&&value.session===next.session);
  const closes=f.events.slice(0,reopened).filter(value=>value.type==='NativeClose');
  assert.deepEqual(closes.map(value=>value.nativeDrained),[false,false,true]);
  assert.equal(f.events[reopened-1].type,'LegacyClose');assert.equal(f.events[reopened+1].type,'GrantRealtime');
  assert(f.events.some(value=>value.type==='Frame'&&value.stale));
  assert(f.states.some(value=>value.status==='Recovering'&&value.errorCode==='RealtimeFrameUnavailable'));
  const newPictures=f.shown.filter(value=>value.at>=next.created);assert(newPictures.length>0);
  assert(newPictures.every(value=>value.session===next.session));assert(f.shown.at(-1).generation>f.shown[0].generation);
 }finally{await f.controller.close();}
});

test('pending native close keeps the old session reserved and never opens a new session',async()=>{
 const f=rolloverFixture({neverDrain:true});
 try{
  await f.controller.start({SourceKind:'Example',ExampleId:source});
  await until(()=>f.states.some(value=>value.status==='DrainPending'));
  assert.equal(f.sessions.length,1);assert(!f.sessions[0].nativeDrained);assert(!f.sessions[0].legacyClosed);
  assert(f.events.filter(value=>value.type==='NativeClose').every(value=>value.nativeDrained===false));
  assert(!f.events.some(value=>value.type==='LegacyClose'));
 }finally{await f.controller.close();}
 assert(f.sessions[0].nativeDrained&&f.sessions[0].legacyClosed);
});
