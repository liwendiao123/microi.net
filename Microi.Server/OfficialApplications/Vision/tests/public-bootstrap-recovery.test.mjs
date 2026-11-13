import test from 'node:test'
import assert from 'node:assert/strict'
import {createPublicBootstrapRecovery} from '../src/public-bootstrap-recovery.js'

const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve()}
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
function failure(code,status){return Object.assign(new Error(code||'temporary'),{code,...(status?{status}:{})})}
function clock(){
 let time=0;const timers=new Set(),delays=[]
 return {now:()=>time,delays,timers,
  sleep:(ms,signal)=>new Promise((resolve,reject)=>{
   delays.push(ms);const timer={at:time+ms,done:()=>{timers.delete(timer);signal.removeEventListener('abort',stop);resolve()}}
   const stop=()=>{timers.delete(timer);signal.removeEventListener('abort',stop);reject(new DOMException('cancelled','AbortError'))}
   timers.add(timer);signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop()
  }),
  advance:async ms=>{time+=ms;for(const timer of [...timers])if(timer.at<=time)timer.done();await flush()}
 }
}

test('concurrent callers share one physical request and one returned promise',async()=>{
 const c=clock(),d=deferred(),states=[];let calls=0
 const recovery=createPublicBootstrapRecovery({...c,request:()=>{calls++;return d.promise},onState:s=>states.push(s)})
 const first=recovery.run(),second=recovery.run();assert.equal(first,second)
 await flush();assert.equal(calls,1);d.resolve({examples:['existing']})
 assert.deepEqual(await first,{examples:['existing']});assert.equal(states.at(-1).status,'Ready');recovery.close()
})

test('transient transport and node failures recover with exactly 5s and 15s backoff',async()=>{
 const c=clock(),states=[];let calls=0
 const recovery=createPublicBootstrapRecovery({...c,onState:s=>states.push(s),request:async()=>{
  calls++;if(calls===1)throw new TypeError('network');if(calls===2)throw failure('TrialNodeUnavailable');return {enabled:true}
 }})
 const result=recovery.run();await flush();assert.equal(calls,1);assert.equal(states.at(-1).status,'Retrying')
 await c.advance(4999);assert.equal(calls,1);await c.advance(1);assert.equal(calls,2)
 await c.advance(14999);assert.equal(calls,2);await c.advance(1)
 assert.deepEqual(await result,{enabled:true});assert.equal(calls,3);assert.deepEqual(c.delays,[5000,15000]);recovery.close()
})

test('typed signature policy directory disabled and rate errors never auto-retry, even with 5xx',async()=>{
 for(const code of ['TrialNodeProofRejected','TrialNodeScopeRejected','TrialSigningUnavailable','TrialPolicyUnavailable','TrialExamplesUnavailable','TrialNotEnabled','TrialRateLimited']){
  const c=clock(),error=failure(code,503);let calls=0
  const recovery=createPublicBootstrapRecovery({...c,request:async()=>{calls++;throw error}})
  await assert.rejects(recovery.run(),e=>e===error)
  assert.equal(calls,1,code);assert.deepEqual(c.delays,[],code);assert.equal(recovery.getState().status,'Failed');recovery.close()
 }
})

test('an explicit backend 5xx and an internal request timeout may retry',async()=>{
 for(const firstError of [failure('TrialResponseInvalid',502),failure('TrialRequestFailed',503),new DOMException('deadline','TimeoutError'),new DOMException('internal deadline','AbortError')]){
  const c=clock();let calls=0
  const recovery=createPublicBootstrapRecovery({...c,request:async signal=>{assert.equal(signal.aborted,false);if(++calls===1)throw firstError;return {ready:true}}})
  const result=recovery.run();await flush();assert.equal(calls,1);await c.advance(5000)
  assert.deepEqual(await result,{ready:true});assert.equal(calls,2);recovery.close()
 }
})

test('non-JSON success-status failures and HTTP auth failures stay failed',async()=>{
 for(const error of [failure('TrialResponseInvalid',200),failure('TrialRequestFailed',401),failure('TrialRequestFailed',403),Object.assign(new TypeError('HTTP resource missing'),{status:404})]){
  const c=clock();let calls=0;const recovery=createPublicBootstrapRecovery({...c,request:async()=>{calls++;throw error}})
  await assert.rejects(recovery.run(),e=>e===error);assert.equal(calls,1);assert.deepEqual(c.delays,[]);recovery.close()
 }
})

test('three transient failures stop and preserve the last real failure',async()=>{
 const c=clock(),errors=[1,2,3].map(()=>failure('TrialSharedStateUnavailable'));let calls=0
 const recovery=createPublicBootstrapRecovery({...c,request:async()=>{throw errors[calls++]}})
 const result=recovery.run();const rejected=assert.rejects(result,e=>e===errors[2]);await flush()
 await c.advance(5000);await c.advance(15000);await rejected
 assert.equal(calls,3);assert.equal(recovery.getState().attempt,3);assert.equal(recovery.getState().status,'Failed')
 await c.advance(100000);assert.equal(calls,3,'no permanent reconnect loop');recovery.close()
})

test('manual retry observes a local cooldown without sending another request',async()=>{
 const c=clock();let calls=0;const error=failure('TrialNotEnabled')
 const recovery=createPublicBootstrapRecovery({...c,request:async()=>{if(++calls===1)throw error;return {ready:true}}})
 await assert.rejects(recovery.run(),e=>e===error)
 await assert.rejects(recovery.run(),e=>e.code==='TrialBootstrapCooldown'&&e.retryAfterSeconds===5)
 assert.equal(calls,1);await c.advance(5000);assert.deepEqual(await recovery.run(),{ready:true});assert.equal(calls,2);recovery.close()
})

test('local rolling minute budget applies across manual rounds and expires at the original timestamp',async()=>{
 const c=clock();let calls=0;const recovery=createPublicBootstrapRecovery({...c,request:async()=>({request:++calls})})
 for(let i=0;i<6;i++){await recovery.run();await c.advance(5000)}
 await assert.rejects(recovery.run(),e=>e.code==='TrialLocalRateLimited'&&e.retryAfterSeconds===30)
 assert.equal(calls,6);await c.advance(29999);assert.equal(recovery.getState().canRetry,false)
 await c.advance(1);assert.equal(recovery.getState().canRetry,true);await recovery.run();assert.equal(calls,7);recovery.close()
})

test('automatic retries also stop at the shared local request budget',async()=>{
 const c=clock();let calls=0;const recovery=createPublicBootstrapRecovery({...c,request:async()=>{if(++calls===6)throw failure('TrialNodeUnavailable');return {ready:true}}})
 for(let i=0;i<5;i++){await recovery.run();await c.advance(5000)}
 const result=recovery.run(),rejected=assert.rejects(result,e=>e.code==='TrialLocalRateLimited');await flush();await c.advance(5000);await rejected
 assert.equal(calls,6);assert.equal(recovery.getState().status,'Failed');recovery.close()
})

test('remote rate-limit retry-after prevents manual retries and does not start an automatic wait',async()=>{
 const c=clock(),error=Object.assign(failure('TrialRateLimited',429),{retryAfterSeconds:17});let calls=0
 const recovery=createPublicBootstrapRecovery({...c,request:async()=>{calls++;throw error}})
 await assert.rejects(recovery.run(),e=>e===error)
 await assert.rejects(recovery.run(),e=>e.retryAfterSeconds===17);assert.equal(calls,1);assert.deepEqual(c.delays,[])
 await c.advance(16999);assert.equal(recovery.getState().canRetry,false);await c.advance(1);assert.equal(recovery.getState().canRetry,true);recovery.close()
})

test('close cancels backoff and no late state or future request reaches the UI',async()=>{
 const c=clock(),states=[];let calls=0
 const recovery=createPublicBootstrapRecovery({...c,onState:s=>states.push(s),request:async()=>{calls++;throw failure('TrialNodeUnavailable')}})
 const result=recovery.run(),rejected=assert.rejects(result,e=>e.name==='AbortError');await flush();assert.equal(c.timers.size,1)
 const before=states.length;recovery.close();await rejected;assert.equal(c.timers.size,0);await c.advance(100000)
 assert.equal(calls,1);assert.equal(states.length,before);assert.equal(recovery.getState().status,'Closed');await assert.rejects(recovery.run(),e=>e.name==='AbortError')
})

test('cancel rejects a late success and drains an abort-ignoring transport before a new generation',async()=>{
 const c=clock(),old=deferred(),states=[];let calls=0
 const recovery=createPublicBootstrapRecovery({...c,onState:s=>states.push(s),request:()=>++calls===1?old.promise:Promise.resolve({fresh:true})})
 const first=recovery.run(),rejected=assert.rejects(first,e=>e.name==='AbortError');await flush();recovery.cancel();await rejected
 await assert.rejects(recovery.run(),e=>e.code==='TrialBootstrapDraining');assert.equal(calls,1)
 old.resolve({stale:true});await flush();assert.equal(states.some(s=>s.status==='Ready'),false)
 assert.deepEqual(await recovery.run(),{fresh:true});assert.equal(calls,2);recovery.close()
})

test('an unknown rejection value cannot be converted into a successful bootstrap',async()=>{
 const c=clock();let accepted=false,rejected=false
 const recovery=createPublicBootstrapRecovery({...c,request:async()=>{throw undefined}})
 await recovery.run().then(()=>{accepted=true},()=>{rejected=true})
 assert.equal(accepted,false);assert.equal(rejected,true);assert.equal(recovery.getState().status,'Failed');recovery.close()
})
