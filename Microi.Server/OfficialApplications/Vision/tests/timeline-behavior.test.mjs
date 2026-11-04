import test from 'node:test';
import assert from 'node:assert/strict';
import {createTimelineReviewer} from '../src/timeline-behavior.js';
const initial={id:'a'.repeat(32),status:'Queued',session:'s',sequence:1,sourceTime:2.04,generation:1,assetId:'b'.repeat(32),objectId:'obj',sourceSha256:'c'.repeat(64),rulesSha256:'d'.repeat(64),sourceModel:'person',originalObservationSha256:'e'.repeat(64)};
const reviewed={...initial,action:'ReviewTimeline',time:2.04,behaviorAssurance:'Candidate',validationStatus:'Unvalidated'};
test('candidate polling and cancellation retain the original authorized connection',async()=>{
  let endpoint='old',release;const calls=[];
  const client=createTimelineReviewer({delay:()=>new Promise(r=>release=r),save:async()=>{throw Error('must not save')},createRequest:()=>{const target=endpoint;return async(path,options)=>{calls.push({target,method:options.method});return {};};}});
  client.offer({job:initial});endpoint='new';client.cancel();release();await new Promise(r=>setImmediate(r));
  assert(calls.length>0);assert(calls.every(c=>c.target==='old'&&c.method==='DELETE'));
});
test('timeline candidate is platform accepted separately, retains original time and never appears in the future',async()=>{
  const calls=[],states=[];let done;const finished=new Promise(r=>done=r);
  const client=createTimelineReviewer({delay:async()=>{},request:async(path,options)=>{calls.push([path,options.method]);return {...initial,status:'Completed',result:{observation:JSON.stringify(reviewed),signature:'fixture'}};},
    save:async payload=>{assert.equal(JSON.parse(payload.Observation).action,'ReviewTimeline');return {accepted:true,behaviorReview:{assurance:'Candidate',validationStatus:'Unvalidated',formalBehaviorCount:0,sourceTime:2.04,generation:1,sequence:1,detections:[]}};},onState:s=>states.push(s.status),onResult:()=>done()});
  client.offer({job:initial});await finished;
  assert.equal(client.at(2),null);assert.equal(client.at(2.04).formalBehaviorCount,0);assert.equal(client.at(3).sourceTime,2.04);
  assert.deepEqual(states,['Queued','Completed']);assert.equal(calls.length,1);client.cancel();assert.equal(client.at(3),null);
});
test('cancelled source cannot save late behavior result or paint a new session',async()=>{
  let release,saves=0;const calls=[];
  const client=createTimelineReviewer({delay:()=>new Promise(r=>release=r),request:async(path,options)=>{calls.push(options.method);return {};},save:async()=>{saves++;return {};}});
  client.offer({job:initial});client.cancel();release();await new Promise(r=>setImmediate(r));
  assert.equal(saves,0);assert(calls.every(m=>m==='DELETE'));assert.equal(client.at(3),null);
});
