import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {HELMET_PROTOCOL,HELMET_PROFILE,HELMET_MODEL_SHA,supportsHelmetCandidate,validateHelmetCandidate,validateHelmetResponse,helmetMatchesTracking,helmetCandidateMetric,decorateHelmetRows,createHelmetReviewer} from '../src/helmet-candidate.js';
const sha=text=>createHash('sha256').update(text).digest('hex');
const timely={isActive:()=>true,ageMs:()=>1000,roundTripMs:()=>500};
const clone=v=>JSON.parse(JSON.stringify(v));
const caps={helmetCandidateReady:true,helmetCandidateProtocol:HELMET_PROTOCOL,helmetCandidateProfile:HELMET_PROFILE,helmetCandidateModelSha256:HELMET_MODEL_SHA,helmetCandidateAccuracyValidated:false,helmetCandidateMode:'candidate',helmetCandidateMaxSourceAgeMs:2000,helmetCandidateMaxResultAgeMs:4000};
const body={box:{x:.1,y:.1,w:.4,h:.8},trackId:'1'.repeat(20)};
const head={x:.2,y:.13,w:.1,h:.1};
const source={protocol:'VisionTrackingFrame/1',action:'TrackCurrentFrame',owner:'ordinary-user',tenant:'itdos',session:'camera-session',source:'camera-source',generation:1,sequence:7,time:4.5,frameId:'2'.repeat(32),imageSha256:'3'.repeat(64),pixelSha256:'4'.repeat(64),width:640,height:360,valid:true,people:[body]};
source.observation=JSON.stringify(source);source.signature='A'.repeat(43)+'=';
function candidate(parent=source,{state='Helmet',score=.747,unknown=false}={}){
 const file=parent.action==='DisplayFileFrame';
 return {protocol:HELMET_PROTOCOL,profile:HELMET_PROFILE,modelSha256:HELMET_MODEL_SHA,status:unknown?'Unknown':'Candidate',reason:unknown?'NoHeadEvidence':'UniqueHeadAssociation',
  binding:{pixelSha256:file?parent.sourcePixelSha256:parent.pixelSha256,width:file?parent.nativeWidth:parent.width,height:file?parent.nativeHeight:parent.height,time:file?parent.actualTime:parent.time,pts:file?parent.pts:null,timeBase:file?parent.timeBase:null},
  headCandidates:unknown?[]:[{state,box:{...head},score}],people:parent.people.map((person,personIndex)=>({personIndex,trackId:file?null:person.trackId,state:unknown?'Unknown':state,reason:unknown?'NoHeadEvidence':'UniqueHeadAssociation',headBox:unknown?null:{...head},score:unknown?null:score})),
  phone:null,photo:null,displayOnly:true,accuracyValidated:false};
}
function response(tracking=source,payload=candidate(tracking),time=Date.now()){
 const value={protocol:HELMET_PROTOCOL,action:'LocateHelmetCandidates',...Object.fromEntries(['owner','tenant','session','source','generation','sequence','time','frameId','imageSha256','pixelSha256','width','height'].map(k=>[k,tracking[k]])),sourceObservationSha256:sha(tracking.observation),pts:null,timeBase:null,wallTimeMs:time,expiresAtWallMs:time+4000,nodeVersion:'1.9.10',displayOnly:true,accuracyValidated:false,helmetCandidate:payload};
 return {...value,observation:JSON.stringify(value),signature:'A'.repeat(43)+'='};
}
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;

test('only the exact unvalidated CPU helmet capability is available; it grants no phone or photo capability',()=>{
 assert(supportsHelmetCandidate(caps));
 for(const change of [{helmetCandidateReady:false},{helmetCandidateProfile:'damoyolo-safetyhelmet-native-fp32-ms-013e3f4-v1'},{helmetCandidateModelSha256:'a'.repeat(64)},{helmetCandidateAccuracyValidated:true},{helmetCandidateMode:'validated'},{helmetCandidateMaxSourceAgeMs:2001},{helmetCandidateMaxResultAgeMs:5000}])assert.equal(supportsHelmetCandidate({...caps,...change}),false);
 assert.equal(supportsHelmetCandidate({behaviorModelConfigured:true}),false);
});

test('blue helmet score .747 remains a candidate without the unrelated legacy .8 gate',()=>{
 const value=validateHelmetCandidate(candidate(),source),metric=helmetCandidateMetric(value);
 assert.equal(value.people[0].state,'Helmet');assert.equal(metric.value,'疑似已戴');assert.match(metric.detail,/已判断1人 \/ 待判断0人.*候选需复核/);assert(!metric.detail.includes('%'));assert.equal(metric.count,0);
 assert.equal(value.phone,null);assert.equal(value.photo,null);assert.equal(value.accuracyValidated,false);
 const rows=decorateHelmetRows([{id:'person',box:body.box}],value);assert.equal(rows[0].helmetCandidate.state,'Helmet');assert.equal(rows[0].helmet,undefined);
});

test('bare head and no head are different; missing evidence cannot become normal',()=>{
 const missing=validateHelmetCandidate(candidate(source,{state:'NoHelmet',score:.889}),source);assert.equal(helmetCandidateMetric(missing).value,'1人疑似未戴');
 const unknown=validateHelmetCandidate(candidate(source,{unknown:true}),source);assert.equal(unknown.people[0].score,null);assert.equal(helmetCandidateMetric(unknown).value,'待判断');
 assert.equal(decorateHelmetRows([{id:'unknown'}],unknown)[0].helmetCandidate,undefined);
});

function mixedCandidate(partial=false){
 const parent={...source,people:[body,{trackId:'6'.repeat(20),box:{x:.6,y:.1,w:.3,h:.8}},...(partial?[{trackId:'7'.repeat(20),box:{x:.1,y:.6,w:.3,h:.3}}]:[])]};
 const value=candidate(parent,{score:.99}),other={x:.65,y:.13,w:.08,h:.1};
 value.headCandidates.push({state:'NoHelmet',box:other,score:.65});value.people[1]={personIndex:1,trackId:parent.people[1].trackId,state:'NoHelmet',reason:'UniqueHeadAssociation',headBox:other,score:.65};
 if(partial)value.people[2]={personIndex:2,trackId:parent.people[2].trackId,state:'Unknown',reason:'NoHeadEvidence',headBox:null,score:null};
 return validateHelmetCandidate(value,parent);
}

test('mixed Helmet .99 and NoHelmet .65 summary never pastes another class score onto suspected missing-helmet count',()=>{
 const value=mixedCandidate(),metric=helmetCandidateMetric(value),rows=decorateHelmetRows([{},{}],value);
 assert.equal(metric.value,'1人疑似未戴');assert.equal(metric.detail,'已判断2人 / 待判断0人 · 候选需复核');assert.equal(metric.count,1);assert(!/%|99|65/.test(metric.detail));
 assert.equal(rows[0].helmetCandidate.score,.99);assert.equal(rows[1].helmetCandidate.score,.65);assert.equal(rows[0].helmet,undefined);assert.equal(rows[1].helmet,undefined);
});

test('partial Unknown remains in the aggregate and raw mixed head summary has no unassigned percentage',()=>{
 const value=mixedCandidate(true),metric=helmetCandidateMetric(value),rows=decorateHelmetRows([{},{},{}],value);
 assert.equal(metric.value,'1人疑似未戴');assert.equal(metric.detail,'已判断2人 / 待判断1人 · 候选需复核');assert.equal(metric.count,1);assert.equal(rows[2].helmetCandidate,undefined);assert.equal(value.people[2].score,null);assert(!metric.detail.includes('%'));
 const raw=helmetCandidateMetric({...value,people:[],status:'Unknown'});assert.equal(raw.value,'头部候选');assert.equal(raw.count,0);assert.match(raw.detail,/疑似戴帽 1处 \/ 疑似裸头 1处/);assert.match(raw.detail,/人员关联待确认/);assert(!raw.detail.includes('%'));
});

test('file candidate binds actual native pixels and integer PTS, independently of display JPEG size',()=>{
 const parent={action:'DisplayFileFrame',valid:true,nativeWidth:1920,nativeHeight:1080,actualTime:7.04,pts:176,timeBase:{num:1,den:25},sourcePixelSha256:'5'.repeat(64),displayWidth:640,displayHeight:360,people:[{box:body.box}]};
 const good=candidate(parent);good.binding=Object.fromEntries(Object.entries(good.binding).reverse());good.binding.timeBase={den:25,num:1};
 assert.equal(validateHelmetCandidate(good,parent).people[0].trackId,null);
 for(const field of ['pixelSha256','width','time','pts']){const bad=clone(good);bad.binding[field]=field==='pixelSha256'?'a'.repeat(64):0;assert.throws(()=>validateHelmetCandidate(bad,parent));}
});

test('canonical Python-style sorted observation and differently ordered outer JSON are semantically identical',async()=>{
 const original=response(),value=Object.fromEntries(Object.entries(original).reverse());
 // Python json.dumps(sort_keys=True) 对所有嵌套字典排序；外层JSON插入顺序可以不同。
 value.observation=JSON.stringify(canonical(JSON.parse(original.observation)));
 value.helmetCandidate=Object.fromEntries(Object.entries(value.helmetCandidate).reverse());
 const result=await validateHelmetResponse(value,source,{...timely,hash:async text=>sha(text)});
 assert.equal(result.helmetCandidate.people[0].score,.747);assert.equal(result.frameId,source.frameId);
});

test('signed but cross-frame/cross-owner/mixed-image responses are rejected',async()=>{
 for(const change of [{owner:'other-user'},{session:'other-session'},{source:'other-source'},{generation:2},{sequence:8},{time:5},{frameId:'b'.repeat(32)},{imageSha256:'c'.repeat(64)},{pixelSha256:'d'.repeat(64)},{width:1280}]){
  const bad={...response(),...change};bad.observation=JSON.stringify(Object.fromEntries(Object.entries(bad).filter(([k])=>!['observation','signature'].includes(k))));
  await assert.rejects(validateHelmetResponse(bad,source,{...timely,hash:async text=>sha(text)}));
 }
 const bad=response();bad.sourceObservationSha256='a'.repeat(64);bad.observation=JSON.stringify(Object.fromEntries(Object.entries(bad).filter(([k])=>!['observation','signature'].includes(k))));
 await assert.rejects(validateHelmetResponse(bad,source,{...timely,hash:async text=>sha(text)}));
});

test('phone wall-clock skew cannot reject timely same-frame PPE; monotonic age and HTTP lifetime still reject late packets',async t=>{
 const value=response(source,candidate(),10000);
 for(const fakeWall of [1,9999999999999]){
  t.mock.method(Date,'now',()=>fakeWall);
  assert.equal((await validateHelmetResponse(value,source,{...timely,hash:async text=>sha(text)})).helmetCandidate.people[0].state,'Helmet');
  t.mock.restoreAll();
 }
 await assert.rejects(validateHelmetResponse(value,source,{...timely,ageMs:()=>6000,hash:async text=>sha(text)}));
 await assert.rejects(validateHelmetResponse(value,source,{...timely,roundTripMs:()=>4000,hash:async text=>sha(text)}));
 let age=1000;
 await assert.rejects(validateHelmetResponse(value,source,{...timely,ageMs:()=>age,hash:async text=>{age=6001;return sha(text)}}));
 await assert.rejects(validateHelmetResponse(value,source,{...timely,isActive:()=>false,hash:async text=>sha(text)}));
});
test('unknown allows unassociated raw heads, while known rows require unique one-to-one head geometry',()=>{
 const unassociated=candidate(source,{unknown:true});unassociated.headCandidates=[{state:'Helmet',box:{x:.8,y:.1,w:.1,h:.1},score:.8}];assert.equal(validateHelmetCandidate(unassociated,source).people[0].state,'Unknown');
 for(const mutate of [v=>v.people[0].personIndex=1,v=>v.people[0].trackId='9'.repeat(20),v=>v.people[0].score=.6,v=>v.people[0].headBox={x:.8,y:.8,w:.1,h:.1},v=>v.phone=true,v=>v.photo=false,v=>v.accuracyValidated=true,v=>v.people[0].extra='private']){
  const value=candidate();mutate(value);assert.throws(()=>validateHelmetCandidate(value,source));
 }
 const conflict=candidate();conflict.headCandidates.push({state:'NoHelmet',box:{...head},score:.85});assert.throws(()=>validateHelmetCandidate(conflict,source));
 const two={...source,people:[body,{...body,trackId:'8'.repeat(20)}]};assert.throws(()=>validateHelmetCandidate(candidate(two),two));
});

test('invalid parent pixels cannot have helmet heads or known states',()=>{
 const invalid={...source,valid:false};assert.throws(()=>validateHelmetCandidate(candidate(invalid),invalid));assert.equal(validateHelmetCandidate(candidate(invalid,{unknown:true}),invalid).status,'Unknown');
});

test('face-only raw head candidates stay unassociated, with zero employee/violation claims',()=>{
 const parent={...source,people:[],faces:[{box:head,score:.99}]},value=candidate(parent,{unknown:true});value.headCandidates=[{state:'NoHelmet',box:head,score:.889}];
 const accepted=validateHelmetCandidate(value,parent),metric=helmetCandidateMetric(accepted);
 assert.equal(accepted.status,'Unknown');assert.deepEqual(accepted.people,[]);assert.equal(metric.value,'头部候选');assert.equal(metric.count,0);assert.match(metric.detail,/疑似裸头 1处/);assert.match(metric.detail,/人员关联待确认/);assert.equal(decorateHelmetRows([],accepted).length,0);
});

test('candidate timeout and busy are distinct Unknown states, never normal PPE or fabricated head clarity',()=>{
 for(const [reason,expected] of [['CandidateDeadlineExceeded',/超时/],['ProviderBusy',/节点忙/],['ProviderUnavailable',/未就绪/]]){
  const value=candidate(source,{unknown:true});value.reason=reason;const metric=helmetCandidateMetric(validateHelmetCandidate(value,source));assert.equal(metric.value,'待判断');assert.equal(metric.count,0);assert.match(metric.detail,expected);
 }
});

test('candidate binding follows the actually displayed frame, not a stable track ID',()=>{
 const value=response();assert(helmetMatchesTracking(value,source));
 for(const change of [{sequence:8},{time:5},{imageSha256:'a'.repeat(64)},{pixelSha256:'b'.repeat(64)},{frameId:'c'.repeat(32)},{source:'new-source'},{generation:2}])assert.equal(helmetMatchesTracking(value,{...source,...change}),false);
});

const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject};};
const settle=async()=>{for(let i=0;i<25;i++)await Promise.resolve();};
function reviewerFixture({request,configured=caps}={}){
 let clock=1000;const results=[],states=[],calls=[];
 const reviewer=createHelmetReviewer({capabilities:()=>configured,createRequest:()=>async(path,options)=>{calls.push({path,options});return request?request(path,options):response()},now:()=>clock,hash:async text=>sha(text),onResult:value=>results.push(value),onState:value=>states.push(value)});
 function lease(tracking=source){let active=true,pixels={image:'original-tracking-jpeg'},proof=tracking;const listeners=[];return {capturedAt:clock,receivedAt:clock,expiresAt:clock+6000,get frame(){return active?pixels:null},get tracking(){return active?proof:null},isActive:()=>active,onRelease:fn=>listeners.push(fn),release(){if(!active)return;active=false;pixels=null;proof=null;for(const fn of listeners)fn()}};}
 return {reviewer,lease,results,states,calls,setClock:value=>{clock=value}};
}

test('PPE side review sends original JPEG and the signed tracking proof, without blocking tracking or adding scope claims',async()=>{
 const d=deferred(),f=reviewerFixture({request:()=>d.promise}),lease=f.lease();
 try{
  assert(f.reviewer.offer(lease));await settle();assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].path,'/helmet-candidates');assert.deepEqual(JSON.parse(f.calls[0].options.body),{image:'original-tracking-jpeg',trackingObservation:source.observation,trackingSignature:source.signature});
  assert.equal(f.results.length,0);assert.equal(f.reviewer.offer(f.lease()),false);
  d.resolve(response());await settle();const result=f.results.at(-1);assert.equal(result.packet.helmetCandidate.people[0].score,.747);assert.equal(result.getImage(),'original-tracking-jpeg');
  assert.equal(helmetMatchesTracking(result.packet,{...source,sequence:8}),false,'late candidate can only become explicitly timed history');
  lease.release();assert.equal(f.results.at(-1).viewable,false);assert.equal(f.results.at(-1).getImage(),null);assert.equal(lease.frame,null);
 }finally{d.resolve(response());f.reviewer.close();}
});

test('expired, cancelled and hidden-source leases abort PPE and cannot publish a late old result',async()=>{
 for(const end of ['release','cancel']){
  const d=deferred(),f=reviewerFixture({request:()=>d.promise}),lease=f.lease();
  try{assert(f.reviewer.offer(lease));await settle();if(end==='cancel')f.reviewer.cancel();else lease.release();assert(f.calls[0].options.signal.aborted);d.resolve(response());await settle();assert.equal(f.results.filter(Boolean).length,0);assert.equal(lease.frame,null);}
  finally{d.resolve(response());f.reviewer.close();}
 }
});

test('one unresolved transport remains the only PPE request even after local cancellation',async()=>{
 const d=deferred(),f=reviewerFixture({request:()=>d.promise}),lease=f.lease();
 try{
  f.reviewer.offer(lease);await settle();f.reviewer.cancel();assert.equal(f.reviewer.offer(f.lease()),false);assert.equal(f.calls.length,1);
  d.resolve(response());await settle();assert(f.reviewer.offer(f.lease()));await settle();assert.equal(f.calls.length,2);
 }finally{d.resolve(response());f.reviewer.close();await settle();}
});

test('unknown capability and tracking receipt held over two seconds never submit a PPE request',async()=>{
 const f=reviewerFixture(),lease=f.lease();try{f.setClock(3001);assert.equal(f.reviewer.offer(lease),false);await settle();assert.equal(f.calls.length,0);}finally{f.reviewer.close();}
 const unconfigured=reviewerFixture({configured:{behaviorModelConfigured:true}});try{assert.equal(unconfigured.reviewer.offer(unconfigured.lease()),false);assert.equal(unconfigured.calls.length,0);}finally{unconfigured.reviewer.close();}
});

test('PPE busy/failure is local Unknown and releases the original lease without any claimed normal state',async()=>{
 const e=Error('busy');e.status=429;const f=reviewerFixture({request:async()=>{throw e}}),lease=f.lease();
 try{f.reviewer.offer(lease);await settle();assert.equal(f.states.at(-1).status,'Busy');assert.equal(f.results.filter(Boolean).length,0);assert.equal(lease.frame,null);}finally{f.reviewer.close();}
});

test('body inference over two seconds can offer a fresh signature without extending the original six-second lease',async()=>{
 const f=reviewerFixture(),lease=f.lease();
 try{f.setClock(3500);lease.receivedAt=3500;assert(f.reviewer.offer(lease));await settle();assert.equal(f.results.at(-1).packet.helmetCandidate.people[0].state,'Helmet');assert.equal(lease.expiresAt,7000);}
 finally{f.reviewer.close();}
 const expired=reviewerFixture(),old=expired.lease();try{expired.setClock(7000);old.receivedAt=7000;assert.equal(expired.reviewer.offer(old),false);assert.equal(expired.calls.length,0);}finally{expired.reviewer.close();}
});

test('same-node source-signature expiry rejection remains local Unknown, never a retried normal result',async()=>{
 const error=Error('SourceExpired');error.status=409;const f=reviewerFixture({request:async()=>{throw error}}),lease=f.lease();
 try{f.reviewer.offer(lease);await settle();assert.equal(f.states.at(-1).status,'Unknown');assert.equal(f.results.filter(Boolean).length,0);assert.equal(f.calls.length,1);assert.equal(lease.frame,null);}finally{f.reviewer.close();}
});
