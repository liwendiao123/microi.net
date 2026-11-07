import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {FILE_FRAME_PROTOCOL,FILE_FRAME_PIPELINE,FILE_FRAME_PIPELINE_HASH,FILE_FRAME_MODEL_SHA,supportsFileFrameDisplay,validateFileFrameJob,validateFileFrame,presentFileFrameCanvas,clearFileFrameCanvas,fileFrameDisplayRows,createFileFrameDisplay} from '../src/file-frame-display.js';
import {HELMET_PROTOCOL,HELMET_PROFILE,HELMET_MODEL_SHA} from '../src/helmet-candidate.js';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex'),digest='a'.repeat(64),asset='b'.repeat(32),jobId='c'.repeat(32);
const scope={assetId:asset,objectId:'registered-object',sourceSha256:digest,tenant:'itdos',session:'monitor-session',duration:100};
const binding={assetId:asset,session:scope.session,displaySession:'display-session',displayGeneration:1,sequence:1,requestedTime:4,requestId:'frame-request'};
const bytes=Uint8Array.from([255,216,255,224,1,2,255,217]);
const caps={fileFrameDisplayReady:true,fileFrameDisplayTransport:'direct',fileFrameDisplayProtocol:FILE_FRAME_PROTOCOL,fileFrameDisplayPipeline:FILE_FRAME_PIPELINE,fileFrameDisplayPipelineHash:FILE_FRAME_PIPELINE_HASH,fileFrameDisplayModelSha256:FILE_FRAME_MODEL_SHA,fileFrameDisplayAccuracyValidated:false};
const sign=frame=>{frame.observation=JSON.stringify(Object.fromEntries(Object.entries(frame).filter(([key])=>!['jpeg','observation','signature'].includes(key))));return frame;};
function frame(body=binding){return sign({protocol:FILE_FRAME_PROTOCOL,action:'DisplayFileFrame',owner:'owner-user',tenant:'itdos',objectId:scope.objectId,sourceSha256:digest,sourceRole:'RegisteredPlaybackNativeFrame',...body,pts:Math.round(body.requestedTime*25),timeBase:{num:1,den:25},actualTime:body.requestedTime,nativeWidth:1920,nativeHeight:1080,displayWidth:640,displayHeight:360,transform:{scaleX:1/3,scaleY:1/3,offsetX:0,offsetY:0},sourcePixelSha256:'d'.repeat(64),displayJpegSha256:sha(bytes),pipeline:FILE_FRAME_PIPELINE,pipelineHash:FILE_FRAME_PIPELINE_HASH,model:'yolox-s-coco-0.1.1rc0+native1280-v1',modelSha256:FILE_FRAME_MODEL_SHA,nodeVersion:'1.9.9',coverage:'Full',valid:true,faceKnown:true,people:[{box:{x:.2,y:.1,w:.2,h:.8},score:.9}],faces:[{box:{x:.25,y:.15,w:.08,h:.1},score:.96}],faceModel:'opencv-yunet-2023mar+face-location-v1',displayOnly:true,accuracyValidated:false,wallTimeMs:1234,jpeg:Buffer.from(bytes).toString('base64'),signature:'A'.repeat(43)+'='});}
const job=(body=binding,status='Completed')=>({id:jobId,...body,status,error:'',ephemeral:true,displayOnly:true,accuracyValidated:false,nativeDrained:status==='Completed',frame:status==='Completed'?frame(body):null});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const settle=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
const timeout=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<50&&!fn();i++){await settle();await timeout(1);}assert(fn(),'condition not reached');}
function fixture(overrides={}){
 const calls=[],pictures=[],states=[],released=[];let n=0,currentBody=null;
 const api=async(path,options={})=>{calls.push({path,method:options.method||'GET',body:options.body?JSON.parse(options.body):undefined});if(path==='/file-frame-jobs'){currentBody=JSON.parse(options.body);return {...job(currentBody),frame:null};}if(options.method==='DELETE')return {...job(currentBody,'Cancelled'),nativeDrained:true};return job(currentBody);};
 const client=createFileFrameDisplay({createRequest:()=>overrides.request||api,clear:()=>calls.push({clear:true}),hash:async b=>sha(b),decode:async()=>({surface:{},width:640,height:360,close:()=>released.push(true)}),id:()=>`request-${++n}`,delay:async()=>{},...overrides,present:(decoded,packet)=>{pictures.push(packet);overrides.present?.(decoded,packet);},onState:s=>{states.push(s);overrides.onState?.(s);}});
 return {client,calls,pictures,states,released};
}

test('native capability is fixed direct protocol/pipeline/model and remains unvalidated',()=>{
 assert(supportsFileFrameDisplay(caps,'https://node.example.com'));
 for(const change of [{fileFrameDisplayReady:false},{fileFrameDisplayTransport:'relay'},{fileFrameDisplayPipelineHash:'f'.repeat(64)},{fileFrameDisplayModelSha256:'f'.repeat(64)},{fileFrameDisplayAccuracyValidated:true}])assert.equal(supportsFileFrameDisplay({...caps,...change},'https://node.example.com'),false);
 assert.equal(supportsFileFrameDisplay(caps,'platform'),false);
});
test('frame accepts actual JPEG bytes digest and omits JPEG from retained packet',async()=>{const result=await validateFileFrame(frame(),scope,binding,{hash:async b=>sha(b)});assert.deepEqual(result.bytes,bytes);assert.equal(result.packet.jpeg,undefined);assert.equal(result.packet.actualTime,4);assert.notEqual(sha(Buffer.from(frame().jpeg)),result.packet.displayJpegSha256);});
function withHelmet(f=frame()){
 const headBox={x:.25,y:.13,w:.08,h:.1};
 f.helmetCandidate={protocol:HELMET_PROTOCOL,profile:HELMET_PROFILE,modelSha256:HELMET_MODEL_SHA,status:'Candidate',reason:'UniqueHeadAssociation',binding:{pixelSha256:f.sourcePixelSha256,width:f.nativeWidth,height:f.nativeHeight,time:f.actualTime,pts:f.pts,timeBase:f.timeBase},headCandidates:[{state:'Helmet',box:headBox,score:.747}],people:[{personIndex:0,trackId:null,state:'Helmet',reason:'UniqueHeadAssociation',headBox,score:.747}],phone:null,photo:null,displayOnly:true,accuracyValidated:false};return sign(f);
}
test('optional same-PTS helmet candidate decorates only the matching native person at the fixed .6 threshold',async()=>{
 const {packet}=await validateFileFrame(withHelmet(),scope,binding,{hash:async b=>sha(b)}),rows=fileFrameDisplayRows(packet);
 assert.equal(rows.people[0].helmetCandidate.score,.747);assert.equal(rows.people[0].helmetCandidate.state,'Helmet');assert.equal(rows.people[0].helmet,undefined);assert.equal(packet.helmetCandidate.phone,null);assert.equal(packet.helmetCandidate.photo,null);assert.equal(rows.count,1);
});
test('canonical Python observation and differently ordered outer frame objects match by exact JSON values',async()=>{
 const sorted=value=>Array.isArray(value)?value.map(sorted):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sorted(value[key])])):value;
 const f=withHelmet();f.observation=JSON.stringify(sorted(Object.fromEntries(Object.entries(f).filter(([key])=>!['jpeg','observation','signature'].includes(key)))));
 f.helmetCandidate=Object.fromEntries(Object.entries(f.helmetCandidate).reverse());
 const accepted=await validateFileFrame(f,scope,binding,{hash:async b=>sha(b)});assert.equal(accepted.packet.helmetCandidate.people[0].score,.747);assert.equal(accepted.packet.people.length,1);
 f.people[0].box.x=.7;await assert.rejects(validateFileFrame(f,scope,binding,{hash:async b=>sha(b)}));
});
test('malformed optional helmet cannot discard already valid native JPEG/body/face or imply normal PPE',async()=>{
 for(const mutate of [p=>p.binding.pts++,p=>p.modelSha256='e'.repeat(64),p=>p.people[0].score=.6,p=>p.phone=true,p=>p.photo=false,p=>p.extra='invalid']){
  const f=withHelmet();mutate(f.helmetCandidate);sign(f);const {packet,bytes:actual}=await validateFileFrame(f,scope,binding,{hash:async b=>sha(b)});
  assert.equal(packet.helmetCandidate,null);assert.equal(packet.helmetCandidateError,'CandidateInvalid');assert.deepEqual(actual,bytes);assert.equal(fileFrameDisplayRows(packet).people.length,1);assert.equal(fileFrameDisplayRows(packet).people[0].helmetCandidate,undefined);assert.equal(packet.faces.length,1);
 }
});
test('base64 text digest cannot masquerade as actual JPEG byte digest',async()=>{const f=frame();f.displayJpegSha256=sha(Buffer.from(f.jpeg));sign(f);await assert.rejects(validateFileFrame(f,scope,binding,{hash:async b=>sha(b)}));});
for(const [name,change] of Object.entries({wrongSource:{sourceSha256:'e'.repeat(64)},wrongObject:{objectId:'other'},wrongTenant:{tenant:'other'},wrongGeneration:{displayGeneration:2},wrongSequence:{sequence:2},wrongRequest:{requestId:'other'},wrongPipeline:{pipelineHash:'e'.repeat(64)},fakeValidated:{accuracyValidated:true}}))test(`frame rejects ${name} even with consistent signed body`,async()=>{await assert.rejects(validateFileFrame(sign({...frame(),...change}),scope,binding,{hash:async b=>sha(b)}));});
test('signature JSON mismatch or extra unbound key fails before image decode',async()=>{for(const f of [{...frame(),actualTime:4.01},{...frame(),extra:true},{...frame(),observation:'{'},{...frame(),signature:'invalid'}])await assert.rejects(validateFileFrame(f,scope,binding,{hash:async b=>sha(b)}));});
test('rational native PTS and no negative/larger seek offset are enforced',async()=>{
 for(const patch of [{actualTime:4.1},{actualTime:3.96,pts:99},{actualTime:4.2,pts:105},{pts:1.5},{timeBase:{num:1,den:0}}])await assert.rejects(validateFileFrame(sign({...frame(),...patch}),scope,binding,{hash:async b=>sha(b)}));
 const f=sign({...frame(),pts:101,actualTime:4.04});assert.equal((await validateFileFrame(f,scope,binding,{hash:async b=>sha(b)})).packet.actualTime,4.04);
});
test('native size, display transform, bad boxes and weakened thresholds are rejected',async()=>{
 for(const patch of [{nativeWidth:9000},{displayWidth:1280},{transform:{scaleX:.5,scaleY:1/3,offsetX:0,offsetY:0}},{people:[{box:{x:.1,y:.1,w:1,h:.5},score:.9}]},{people:[{box:{x:.1,y:.1,w:.2,h:.5},score:.49}]},{faces:[{box:{x:.1,y:.1,w:.2,h:.1},score:.89}]}])await assert.rejects(validateFileFrame(sign({...frame(),...patch}),scope,binding,{hash:async b=>sha(b)}));
});
test('unknown face capability cannot carry faces or imply empty absence',async()=>{const f=frame();f.faces=[];f.people=[];f.faceKnown=false;f.faceModel=null;sign(f);const accepted=await validateFileFrame(f,scope,binding,{hash:async b=>sha(b)});assert.equal(fileFrameDisplayRows(accepted.packet).count,null);assert.equal(fileFrameDisplayRows(accepted.packet).complete,false);});
test('invalid/unknown image cannot contain person or face claims',async()=>{await assert.rejects(validateFileFrame(sign({...frame(),valid:false}),scope,binding,{hash:async b=>sha(b)}));await assert.rejects(validateFileFrame(sign({...frame(),coverage:'Unknown'}),scope,binding,{hash:async b=>sha(b)}));});
test('one-to-one face overlays replace only matching body; detached face still counts as evidence',()=>{const f=frame(),rows=fileFrameDisplayRows(f);assert.deepEqual(rows.people[0].displayBox,f.faces[0].box);assert.equal(rows.faces.length,0);assert.equal(rows.count,1);f.faces.push({box:{x:.8,y:.1,w:.08,h:.1},score:.96});const detached=fileFrameDisplayRows(f);assert.equal(detached.faces.length,1);assert.equal(detached.count,2);});
test('ambiguous face between two overlapping bodies does not invent a third person',()=>{const f=frame();f.people.push({box:{x:.23,y:.1,w:.2,h:.8},score:.92});const rows=fileFrameDisplayRows(f);assert.equal(rows.count,2);assert.equal(rows.complete,false);assert.equal(rows.faces.length,1);assert(rows.people.every(person=>person.faceBox===undefined));});
test('async JPEG digest cannot replace already validated boxes or scope',async()=>{const f=frame(),gate=deferred(),reading=validateFileFrame(f,scope,binding,{hash:()=>gate.promise});f.people[0].box.x=.7;f.session='other';gate.resolve(sha(bytes));const accepted=await reading;assert.equal(accepted.packet.session,binding.session);assert.equal(accepted.packet.people[0].box.x,.2);});
test('mutating the expected JPEG hash during async verification cannot bless a previously wrong digest',async()=>{const f=sign({...frame(),displayJpegSha256:'f'.repeat(64)}),gate=deferred(),reading=validateFileFrame(f,scope,binding,{hash:()=>gate.promise});f.displayJpegSha256=sha(bytes);gate.resolve(sha(bytes));await assert.rejects(reading);});
test('canvas records only successfully drawn JPEG/PTS and clear revokes all metadata',async()=>{const p=(await validateFileFrame(frame(),scope,binding,{hash:async b=>sha(b)})).packet;let drawn=0;const canvas={dataset:{},getContext:()=>({drawImage(){drawn++;}})};presentFileFrameCanvas(canvas,{surface:{},width:640,height:360},p);assert.equal(drawn,1);assert.equal(canvas.dataset.presentedPts,'4');assert.equal(canvas.dataset.presentedFramehash,sha(bytes));clearFileFrameCanvas(canvas);assert.deepEqual(canvas.dataset,{});assert.equal(canvas.width,0);});
test('draw failure or wrong decoded dimensions clears old pixels and PTS',async()=>{const p=(await validateFileFrame(frame(),scope,binding,{hash:async b=>sha(b)})).packet;const canvas={dataset:{presentedPts:'old'},getContext:()=>({drawImage(){throw Error('draw failed');}})};assert.throws(()=>presentFileFrameCanvas(canvas,{surface:{},width:640,height:360},p),/draw failed/);assert.deepEqual(canvas.dataset,{});assert.throws(()=>presentFileFrameCanvas(canvas,{surface:{},width:360,height:640},p));assert.deepEqual(canvas.dataset,{});});
test('job scope, id and assurance are checked on every poll/cancel response',()=>{assert.equal(validateFileFrameJob(job(),binding).id,jobId);for(const patch of [{id:'bad'},{displayGeneration:2},{displayOnly:false},{accuracyValidated:true},{nativeDrained:undefined},{status:'Accepted'}])assert.throws(()=>validateFileFrameJob({...job(),...patch},binding));assert.throws(()=>validateFileFrameJob(job(),binding,'d'.repeat(32)));});
test('paused single native frame does not POST again and releases decoded bitmap',async()=>{const f=fixture();try{f.client.open(scope,{time:4,playing:false});await until(()=>f.pictures.length===1&&!f.client.diagnostics().active);assert.equal(f.calls.filter(x=>x.method==='POST').length,1);assert.equal(f.calls.filter(x=>x.method==='DELETE').length,1);assert.equal(f.released.length,1);assert.equal(f.client.diagnostics().presentedTime,4);assert(f.calls.every(x=>!x.path||x.path.startsWith('/file-frame-jobs')));}finally{f.client.close();}});
test('Completed POST replay has no image; fresh-authorized GET is required before displaying',async()=>{const f=fixture();try{f.client.open(scope,{time:4,playing:false});await until(()=>f.pictures.length===1&&!f.client.diagnostics().active);assert.deepEqual(f.calls.filter(x=>x.path).map(x=>x.method),['POST','GET','DELETE']);}finally{f.client.close();}});
test('play at the end restarts source zero with a new generation instead of requesting past duration',async()=>{let count=0;const f=fixture({onState:s=>{if(s.status==='Presented'&&++count===2)f.client.pause();}});try{f.client.open({...scope,duration:4.4},{time:4});await until(()=>!f.client.diagnostics().active);assert(f.states.some(s=>s.status==='End'));f.client.play();await until(()=>f.pictures.length===2&&!f.client.diagnostics().active);assert.equal(f.pictures[1].actualTime,0);assert.equal(f.client.diagnostics().presentedTime,0);assert(f.pictures[1].displayGeneration>f.pictures[0].displayGeneration);}finally{f.client.close();}});
test('failed actual canvas presentation releases bitmap/job and cannot advance clock',async()=>{const f=fixture({present:()=>{throw Error('draw failed');}});try{f.client.open(scope,{time:4,playing:false});await until(()=>!f.client.diagnostics().active);assert.equal(f.client.diagnostics().presentedTime,null);assert.equal(f.released.length,1);assert(f.states.some(s=>s.status==='Unavailable'));assert.equal(f.calls.filter(x=>x.method==='DELETE').length,1);}finally{f.client.close();}});
test('old POST arriving after seek is cancelled before new job starts, never presented',async()=>{
 const first=deferred(),calls=[],bodies=[];let post=0;
 const request=async(path,options={})=>{calls.push(options.method||'GET');if(options.method==='POST'){const b=JSON.parse(options.body);bodies.push(b);return ++post===1?first.promise:{...job(b),frame:null};}if(options.method!=='DELETE')return job(bodies[post-1]);return {...job(bodies[post-1],'Cancelled'),nativeDrained:true};};
 const f=fixture({request});try{f.client.open(scope,{time:4,playing:false});await until(()=>post===1);f.client.seek(40,{playing:false});first.resolve(job(bodies[0]));await until(()=>f.pictures.length===1&&!f.client.diagnostics().active);assert.equal(f.pictures[0].actualTime,40);assert.equal(bodies[1].displayGeneration,2);assert(calls.indexOf('DELETE')<calls.lastIndexOf('POST'));}finally{f.client.close();}
});
test('late JPEG decode after pause is closed without draw; pause keeps prior static picture',async()=>{const decoding=deferred();let closed=0;const f=fixture({decode:()=>decoding.promise});try{f.client.open(scope,{time:4});await until(()=>f.states.some(s=>s.status==='Submitting'));await settle();f.client.pause();decoding.resolve({surface:{},width:640,height:360,close:()=>closed++});await until(()=>!f.client.diagnostics().active);assert.equal(f.pictures.length,0);assert.equal(closed,1);assert.equal(f.states.at(-1).status,'Paused');}finally{f.client.close();}});
test('seek waits for nativeDrained instead of treating DELETE200 as release',async()=>{
 const drain=deferred(),bodies=[];let deletes=0,posts=0;
 const request=async(path,options={})=>{if(options.method==='POST'){bodies.push(JSON.parse(options.body));posts++;return {...job(bodies.at(-1)),frame:null};}if(options.method==='DELETE'){deletes++;if(deletes===1)return {...job(bodies[0],'Cancelled'),nativeDrained:false};if(deletes===2){await drain.promise;return {...job(bodies[0],'Cancelled'),nativeDrained:true};}return {...job(bodies.at(-1),'Cancelled'),nativeDrained:true};}return job(bodies.at(-1));};
 const f=fixture({request});try{f.client.open(scope,{time:4,playing:false});await until(()=>deletes===2);f.client.seek(40,{playing:false});await settle();assert.equal(posts,1);drain.resolve();await until(()=>posts===2&&f.pictures.length===2&&!f.client.diagnostics().active);assert.equal(f.pictures[1].actualTime,40);}finally{drain.resolve();f.client.close();}
});
test('Busy429 backs off and retries same source time, not a fake empty frame',async()=>{let n=0,b;const seen=[];const request=async(path,options={})=>{if(options.method==='POST'){b=JSON.parse(options.body);seen.push(b.requestedTime);if(++n===1){const e=Error('busy');e.status=429;throw e;}return {...job(b),frame:null};}return options.method==='DELETE'?{...job(b,'Cancelled'),nativeDrained:true}:job(b);};const f=fixture({request});try{f.client.open(scope,{time:4,playing:false});await until(()=>f.pictures.length===1&&!f.client.diagnostics().active);assert.deepEqual(seen,[4,4]);assert(f.states.some(s=>s.status==='WaitingForNode'));assert.equal(f.client.diagnostics().draining,false);}finally{f.client.close();}});

// 受控Promise只模拟网络等待，不模拟取消已成功：每次DELETE都要明确收到nativeDrained才准入下一源。
function heldCancellationFixture(options={}){
 const bodies=[],waiters=[],cancellations=[];let fakeNow=0;
 const freshScope={...scope,session:'fresh-monitor-session'},freshId='d'.repeat(32);
 const view=(body,id,status)=>({...job(body,status),id});
 const request=async(path,init={})=>{
  if(init.method==='POST'){
   const body=JSON.parse(init.body);bodies.push(body);return {...view(body,bodies.length===1?jobId:freshId,bodies.length===1?'Running':'Completed'),frame:null};
  }
  if(init.method==='DELETE'&&path.endsWith(jobId)){
   const pending=deferred(),record={signal:init.signal,ack:nativeDrained=>pending.resolve({...view(bodies[0],jobId,'Cancelled'),nativeDrained})};cancellations.push(record);
   const abort=()=>{const error=Error('bounded request aborted');error.name='AbortError';pending.reject(error);};
   if(init.signal.aborted)abort();else init.signal.addEventListener('abort',abort,{once:true});
   return pending.promise;
  }
  const body=bodies.at(-1);return init.method==='DELETE'?{...view(body,freshId,'Cancelled'),nativeDrained:true}:view(body,freshId,'Completed');
 };
 const f=fixture({request,now:()=>fakeNow,delay:ms=>new Promise(resolve=>waiters.push({ms,resolve})),...options});
 async function enterCancellation(){f.client.open(scope,{time:4,playing:false});await until(()=>waiters.length===1);f.client.stop();waiters.shift().resolve();await until(()=>cancellations.length===1);}
 async function finish(){for(const pending of cancellations)pending.ack(true);for(const waiter of waiters.splice(0))waiter.resolve();f.client.close();await settle();}
 return {...f,bodies,waiters,cancellations,freshScope,enterCancellation,finish,setNow:value=>{fakeNow=value;}};
}

test('double stop and reopening a source cannot abort an owned bounded cancellation DELETE',async()=>{
 const f=heldCancellationFixture();
 try{
  await f.enterCancellation();f.client.stop();f.client.open(f.freshScope,{time:40,playing:false});await settle();
  assert.equal(f.cancellations[0].signal.aborted,false,'a second stop must not make the cancellation result unknown');
  assert.equal(f.bodies.length,1,'new source must wait for actual drain acknowledgement');
  f.cancellations[0].ack(true);await until(()=>f.pictures.length===1&&!f.client.diagnostics().active);
  assert.equal(f.bodies.length,2);assert.equal(f.pictures[0].session,f.freshScope.session);assert.equal(f.pictures[0].actualTime,40);assert.equal(f.client.diagnostics().draining,false);
 }finally{await f.finish();}
});

test('closing during native drain preserves the bounded DELETE and never revives or draws the closed source',async()=>{
 const f=heldCancellationFixture();
 try{
  await f.enterCancellation();f.client.close();await settle();
  assert.equal(f.cancellations[0].signal.aborted,false,'close must let the owned cleanup finish within its own deadline');
  assert.equal(f.client.diagnostics().active,true);f.cancellations[0].ack(true);await until(()=>!f.client.diagnostics().active);
  assert.equal(f.bodies.length,1);assert.equal(f.pictures.length,0);assert.equal(f.client.diagnostics().draining,false);
 }finally{await f.finish();}
});

test('reopened source stays serial across a negative nativeDrained response and the next cancellation acknowledgement',async()=>{
 const f=heldCancellationFixture();
 try{
  await f.enterCancellation();f.client.open(f.freshScope,{time:40,playing:false});f.cancellations[0].ack(false);
  await until(()=>f.waiters.length===1);assert.equal(f.bodies.length,1);f.waiters.shift().resolve();await until(()=>f.cancellations.length===2);
  assert.equal(f.bodies.length,1,'DELETE200/nativeDrained=false cannot release serial admission');assert.equal(f.pictures.length,0);
  f.cancellations[1].ack(true);await until(()=>f.pictures.length===1&&!f.client.diagnostics().active);assert.equal(f.bodies.length,2);assert.equal(f.pictures[0].session,f.freshScope.session);
 }finally{await f.finish();}
});

test('an actual bounded DELETE timeout still aborts its HTTP and conservatively blocks new POST for the unchanged 125 second TTL',async()=>{
 // 仅缩短测试HTTP计时器；产品jobTimeoutMs保持默认125000，不能靠第二个stop制造这里的真实超时。
 const f=heldCancellationFixture({httpTimeoutMs:10});
 try{
  await f.enterCancellation();await until(()=>f.cancellations[0].signal.aborted&&f.client.diagnostics().draining);
  f.client.open(f.freshScope,{time:40,playing:false});await until(()=>f.waiters.length===1);assert.equal(f.bodies.length,1);
  f.setNow(124999);f.waiters.shift().resolve();await until(()=>f.waiters.length===1);assert.equal(f.bodies.length,1);assert.equal(f.client.diagnostics().draining,true);
  f.setNow(125000);f.waiters.shift().resolve();await until(()=>f.pictures.length===1&&!f.client.diagnostics().active);assert.equal(f.bodies.length,2);assert.equal(f.pictures[0].session,f.freshScope.session);
 }finally{await f.finish();}
});

async function assertUnknownPostProtectsAdmission(status){
 const bodies=[],waiters=[];let fakeNow=0;
 const request=async(path,options={})=>{if(options.method==='POST'){const b=JSON.parse(options.body);bodies.push(b);if(bodies.length===1){const error=Error('uncertain upstream response');error.status=status;throw error;}return {...job(b),frame:null};}return options.method==='DELETE'?{...job(bodies.at(-1),'Cancelled'),nativeDrained:true}:job(bodies.at(-1));};
 const f=fixture({request,now:()=>fakeNow,delay:ms=>new Promise(resolve=>waiters.push({ms,resolve}))});
 try{
  f.client.open(scope,{time:4,playing:false});await until(()=>!f.client.diagnostics().active);
  f.client.open({...scope,session:'unknown-post-'+status},{time:40,playing:false});await until(()=>f.pictures.length>0||waiters.length===1);
  assert.equal(bodies.length,1,`HTTP${status} may already have created the old job; do not admit a second POST`);assert.equal(f.pictures.length,0);assert.equal(f.client.diagnostics().draining,true);
  fakeNow=124999;waiters.shift().resolve();await until(()=>waiters.length===1);assert.equal(bodies.length,1);
  fakeNow=125000;waiters.shift().resolve();await until(()=>f.pictures.length===1&&!f.client.diagnostics().active);assert.equal(bodies.length,2);assert.equal(f.pictures[0].actualTime,40);
 }finally{f.client.close();for(const waiter of waiters.splice(0))waiter.resolve();await settle();}
}
for(const status of [502,504])test(`gateway HTTP${status} cannot prove POST rejection and retains the full unknown-write TTL`,async()=>{await assertUnknownPostProtectsAdmission(status);});
test('request timeout 408 and client-closed 499 remain unknown even though their status class is 4xx',async()=>{for(const status of [408,499])await assertUnknownPostProtectsAdmission(status);});
test('definite validation 400 and permission 403 rejection do not impose an unknown-write TTL on a fresh source',async()=>{
 for(const status of [400,403]){
  const bodies=[];const request=async(path,options={})=>{if(options.method==='POST'){const b=JSON.parse(options.body);bodies.push(b);if(bodies.length===1){const error=Error('definite rejection');error.status=status;throw error;}return {...job(b),frame:null};}return options.method==='DELETE'?{...job(bodies.at(-1),'Cancelled'),nativeDrained:true}:job(bodies.at(-1));};
  const f=fixture({request,now:()=>0});try{f.client.open(scope,{time:4,playing:false});await until(()=>!f.client.diagnostics().active);assert.equal(f.client.diagnostics().draining,false);f.client.open({...scope,session:'rejected-post-'+status},{time:40,playing:false});await until(()=>f.pictures.length===1&&!f.client.diagnostics().active);assert.equal(bodies.length,2);assert.equal(f.pictures[0].actualTime,40);assert.equal(f.states.some(state=>state.status==='Draining'),false);}finally{f.client.close();}
 }
});
