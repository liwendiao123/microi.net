import test from 'node:test';
import assert from 'node:assert/strict';
import {createPersonLocator} from '../src/person-locations.js';
import {createFaceFrameCapture} from '../src/face-locations.js';
const model='person-test',digest='a'.repeat(64),person={box:{x:.1,y:.2,w:.2,h:.5},score:.95};
const response=body=>({protocol:'VisionPersonLocations/1',model,modelSha256:digest,session:body.session,sequence:body.sequence,time:body.time,imageSha256:'h',valid:true,people:[person]});
const flush=()=>new Promise(r=>setImmediate(r));
test('新视频时刻935秒立即定位当前画面，不补从零开始的队列',async()=>{
 const results=[],calls=[];let release;const locator=createPersonLocator({hash:async()=> 'h',capture:async()=>({time:935,image:'image'}),createRequest:()=>async(path,options)=>{assert.equal(path,'/person-locations');const body=JSON.parse(options.body);calls.push(body);return response(body)},onResult:r=>results.push(r),delay:()=>new Promise(r=>release=r)});
 locator.start('session',model,digest);await flush();assert.equal(calls.length,1);assert.equal(calls[0].time,935);assert.equal(results.at(-1).people.length,1);assert.equal(results.at(-1).people[0].locationOnly,true);assert(!('attendance' in results.at(-1)));locator.stop();release();
});
test('旧源迟到回执、错图、错模型、附加身份均不能在新画面画框',async()=>{
 for(const mutate of [r=>r.imageSha256='wrong',r=>r.time=0,r=>r.modelSha256='b'.repeat(64),r=>r.people[0]={...person,subjectName:'other'}]){
  const results=[],states=[];let release;const locator=createPersonLocator({hash:async()=> 'h',capture:async()=>({time:5,image:'image'}),createRequest:()=>async(path,options)=>{const result=response(JSON.parse(options.body));mutate(result);return result},onResult:r=>results.push(r),onState:s=>states.push(s),delay:()=>new Promise(r=>release=r)});
  locator.start('session',model,digest);await flush();assert.equal(results.filter(Boolean).length,0);assert.equal(states[0].status,'Unavailable');locator.stop();release();
 }
 let complete;const results=[];const locator=createPersonLocator({hash:async()=> 'h',capture:async()=>({time:5,image:'image'}),createRequest:()=>async(path,options)=>new Promise(r=>complete=()=>r(response(JSON.parse(options.body)))),onResult:r=>results.push(r)});
 locator.start('old-session',model,digest);await flush();locator.stop();complete();await flush();assert.equal(results.filter(Boolean).length,0);
});
test('未完成的当前请求不叠加新采样；停止会中止网络请求',async()=>{
 let samples=0,signal,finish;const locator=createPersonLocator({hash:async()=> 'h',capture:async()=>({time:++samples,image:'image'}),createRequest:()=>async(path,options)=>{signal=options.signal;return new Promise(r=>finish=()=>r(response(JSON.parse(options.body))))},onResult:()=>{}});
 locator.start('session',model,digest);await flush();await flush();assert.equal(samples,1);locator.stop();assert.equal(signal.aborted,true);finish();await flush();assert.equal(samples,1);
});
test('当前人体采样保留1280长边，仍只压一帧JPEG且不在暂停中取图',async()=>{
 const canvas={width:0,height:0,getContext:()=>({drawImage:()=>{}}),toBlob:callback=>callback({size:10})};const capture=createFaceFrameCapture(()=>canvas,1280);
 const frame=await capture.read({paused:false,readyState:2,videoWidth:1920,videoHeight:1080},()=>10);assert.equal(frame.time,10);assert.equal(canvas.width,1280);assert.equal(canvas.height,720);capture.close();
});
test('行为开启时只传递当前缓存原帧引用，不让浏览器自报检测框',async()=>{
 const results=[],calls=[];let release;const locator=createPersonLocator({behavior:()=>true,hash:async()=> 'b'.repeat(64),capture:async()=>({time:935,image:'image'}),createRequest:()=>async(path,options)=>{const body=JSON.parse(options.body);calls.push(body);return {...response(body),imageSha256:'b'.repeat(64),frameId:'c'.repeat(32),reviewFrameId:'c'.repeat(32)}},onResult:r=>results.push(r),delay:()=>new Promise(r=>release=r)});
 locator.start('session',model,digest);await flush();assert.equal(calls[0].behavior,true);assert.equal(results.at(-1).meta.time,935);assert.equal(results.at(-1).meta.reviewFrameId,'c'.repeat(32));assert(!('image' in results.at(-1).meta));assert(!('people' in results.at(-1).meta));locator.stop();release();
});
