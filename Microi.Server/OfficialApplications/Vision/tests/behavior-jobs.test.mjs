import test from 'node:test';
import assert from 'node:assert/strict';
import {runBehaviorJob} from '../src/behavior-jobs.js';
const id='a'.repeat(32),frame={session:'test-session',sequence:7,time:42.5},payload={observation:JSON.stringify(frame),signature:'fixture'};
const state=(status,extra={})=>({id,status,session:frame.session,sequence:frame.sequence,sourceTime:frame.time,...extra});
const completed=(changes={})=>state('Completed',{result:{observation:JSON.stringify({...frame,action:'Review',behaviorAssurance:'Candidate',validationStatus:'Unvalidated',...changes}),signature:'signed-result'}});
function fixture(states){const calls=[];return {calls,request:async(path,options={})=>{calls.push({path,method:options.method||'GET'});if(options.method==='DELETE')return {status:'Cancelled'};return states.shift()}};}
test('async job transitions preserve original frame time and Candidate result',async()=>{
 const f=fixture([state('Queued'),state('Running'),completed()]),statuses=[];
 const r=await runBehaviorJob(f.request,payload,{pollMs:1,onStatus:s=>statuses.push(s.status)});
 assert.deepEqual(statuses,['Queued','Running','Completed']);assert.equal(JSON.parse(r.observation).time,42.5);assert.equal(f.calls.filter(c=>c.method==='DELETE').length,0);
});
test('cancellation after creation deletes only its own job and never delivers a late result',async()=>{
 const f=fixture([state('Queued'),completed()]),abort=new AbortController();
 await assert.rejects(runBehaviorJob(f.request,payload,{signal:abort.signal,pollMs:1,onStatus:s=>{if(s.status==='Queued')abort.abort()}}),{name:'AbortError'});
 assert.deepEqual(f.calls,[{path:'/behavior-jobs',method:'POST'},{path:'/behavior-jobs/'+id,method:'DELETE'}]);
});
test('invalid id is never interpolated into a cancellation route',async()=>{
 const f=fixture([state('Queued',{id:'../../foreign'})]);await assert.rejects(runBehaviorJob(f.request,payload),/编号无效/);assert.equal(f.calls.length,1);
});
test('changed source identity, terminal failures and a formal result are rejected then cancelled',async()=>{
 for(const bad of [state('Running',{session:'foreign'}),state('Completed',{sequence:99}),state('Failed'),state('Cancelled'),state('Expired'),completed({time:12}),completed({validationStatus:'Validated'}),completed({behaviorAssurance:'Formal'})]){
  const f=fixture([state('Queued'),bad]);await assert.rejects(runBehaviorJob(f.request,payload,{pollMs:1}));assert.equal(f.calls.at(-1).method,'DELETE');assert.equal(f.calls.at(-1).path,'/behavior-jobs/'+id);
 }
});
test('bounded deadline interrupts a pending read, reports timeout, and best-effort deletes',async()=>{
 const calls=[];const request=async(path,options={})=>{calls.push(options.method||'GET');if(options.method==='POST')return state('Queued');if(options.method==='DELETE')return {};return new Promise((resolve,reject)=>{options.signal.addEventListener('abort',()=>reject(new DOMException('cancelled','AbortError')),{once:true})})};
 await assert.rejects(runBehaviorJob(request,payload,{pollMs:1,timeoutMs:20}),/超时/);assert.deepEqual(calls,['POST','GET','DELETE']);
});
