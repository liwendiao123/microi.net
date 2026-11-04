import test from 'node:test';
import assert from 'node:assert/strict';
import {createCurrentReviewer} from '../src/current-behavior.js';
const meta={reviewFrameId:'a'.repeat(32),frameId:'a'.repeat(32),session:'current-session',sequence:2,time:935,imageSha256:'b'.repeat(64),model:'current-person',modelSha256:'c'.repeat(64)};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function job(){return {id:'d'.repeat(32),kind:'CurrentFrame',session:meta.session,sequence:2,sourceTime:935,sourceModel:meta.model,sourceFrameId:meta.frameId,sourceImageSha256:meta.imageSha256,originalObservationSha256:'e'.repeat(64),status:'Queued'};}
function completed(){return {...job(),status:'Completed',result:{assurance:'Candidate',signature:'synthetic-test-signature',observation:JSON.stringify({...meta,action:'ReviewCurrent',behaviorAssurance:'Candidate',validationStatus:'Unvalidated',originalObservationSha256:'e'.repeat(64),detections:[{label:'person',helmet:false,phoneUse:null,behaviorScore:.9}]})}};}
test('当前935秒自动提交缓存帧，候选回执保留原时刻且不调用平台保存',async()=>{
 const calls=[],values=[],states=[];let clock=1;const reviewer=createCurrentReviewer({now:()=>clock,delay:async()=>{},createRequest:()=>async(path,options)=>{calls.push([path,options]);return path==='/current-behavior-jobs'?job():completed()},onResult:x=>values.push(x),onState:x=>states.push(x)});
 reviewer.offer(meta);reviewer.offer({...meta,sequence:3});await flush();assert.equal(calls.length,2);assert.deepEqual(JSON.parse(calls[0][1].body),{reviewFrameId:meta.reviewFrameId});assert.equal(values[0].time,935);assert.equal(values[0].validationStatus,'Unvalidated');assert(!calls.some(x=>/Process|ReviewTimeline|apiengine/.test(x[0])));reviewer.offer(meta);await flush();assert.equal(calls.length,2);reviewer.cancel();
});
test('看不清时停止本帧复核，结果不能写成正常',async()=>{
 const states=[],values=[];const reviewer=createCurrentReviewer({createRequest:()=>async()=>({kind:'CurrentFrame',status:'DetailInsufficient',session:meta.session,sequence:2,sourceTime:935}),onState:x=>states.push(x),onResult:x=>values.push(x)});reviewer.offer(meta);await flush();assert.equal(states.at(-1).status,'DetailInsufficient');assert.equal(values.length,0);reviewer.cancel();
});
test('错原帧、伪验证状态和错动作拒收并取消原作业',async()=>{
 for(const mutate of [state=>state.sourceTime=0,state=>{const f=JSON.parse(state.result.observation);f.validationStatus='Validated';state.result.observation=JSON.stringify(f)},state=>{const f=JSON.parse(state.result.observation);f.action='Review';state.result.observation=JSON.stringify(f)}]){
  const values=[],states=[],deleted=[];const reviewer=createCurrentReviewer({delay:async()=>{},createRequest:()=>async(path,options)=>{if(options?.method==='DELETE'){deleted.push(path);return {}}if(path==='/current-behavior-jobs')return job();const value=completed();mutate(value);return value},onResult:x=>values.push(x),onState:x=>states.push(x)});reviewer.offer(meta);await flush();assert.equal(values.length,0);assert.equal(states.at(-1).status,'Failed');assert.equal(deleted.length,1);reviewer.cancel();
 }
});
test('切源后迟到的创建回执从旧连接取消，不污染新源',async()=>{
 let finish;const values=[],deleted=[];const reviewer=createCurrentReviewer({createRequest:()=>async(path,options)=>{if(options?.method==='DELETE'){deleted.push(path);return {}}return new Promise(resolve=>finish=resolve)},onResult:x=>values.push(x)});reviewer.offer(meta);await flush();reviewer.cancel();finish(job());await flush();assert.equal(values.filter(Boolean).length,0);assert.deepEqual(deleted,['/behavior-jobs/'+job().id]);
});
