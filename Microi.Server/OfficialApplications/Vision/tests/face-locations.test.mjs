import test from 'node:test';
import assert from 'node:assert/strict';
import {createFaceLocator,createFaceFrameCapture} from '../src/face-locations.js';
const face={box:{x:.1,y:.1,w:.2,h:.3},score:.98};
const response=body=>({protocol:'VisionFaceLocations/1',model:'opencv-yunet-2023mar+face-location-v1',session:body.session,sequence:body.sequence,time:body.time,imageSha256:'h',valid:true,faces:[face]});
const flush=()=>new Promise(r=>setImmediate(r));

test('快定位严格绑定同源同帧，只有脸框，不升级人数或身份',async()=>{
 const results=[],states=[];let body,release;const locator=createFaceLocator({hash:async()=> 'h',capture:async()=>({time:1,image:'image'}),createRequest:()=>async(path,options)=>{assert.equal(path,'/face-locations');body=JSON.parse(options.body);return response(body);},onResult:r=>results.push(r),onState:s=>states.push(s),delay:()=>new Promise(r=>release=r)});
 locator.start('s');await flush();assert.equal(states[0].status,'Ready');assert.deepEqual(results.at(-1),{time:1,sequence:1,valid:true,faces:[face]});assert.deepEqual(Object.keys(body).sort(),['image','sequence','session','time']);
 locator.stop();release();
});
test('连接快照、取消和迟到回执隔离；不会向新节点排旧帧',async()=>{
 let connection='old',release;const results=[],calls=[];const locator=createFaceLocator({hash:async()=> 'h',capture:async()=>({time:1,image:'image'}),createRequest:()=>{const target=connection;return async(path,options)=>{calls.push(target);return new Promise(r=>release=()=>r(response(JSON.parse(options.body))));};},onResult:r=>results.push(r)});
 locator.start('s');await flush();connection='new';locator.stop();release();await flush();assert.deepEqual(calls,['old']);assert.equal(results.filter(Boolean).length,0);
});
test('错图/错时刻/错序号/附加身份均拒绝，空脸回执不产生presence',async()=>{
 for(const mutate of [r=>r.imageSha256='wrong',r=>r.time=2,r=>r.sequence=9,r=>r.faces[0]={...face,subjectId:'employee'},r=>r.faces=[]]){
  const results=[],states=[];let release;const locator=createFaceLocator({hash:async()=> 'h',capture:async()=>({time:1,image:'image'}),createRequest:()=>async(path,o)=>{const r=response(JSON.parse(o.body));mutate(r);return r;},onResult:r=>results.push(r),onState:s=>states.push(s),delay:()=>new Promise(r=>release=r)});
  locator.start('s');await flush();const value=results.at(-1);if(value){assert.deepEqual(value.faces,[]);assert(!('presence'in value));}else assert.equal(states[0].status,'Unavailable');locator.stop();release();
 }
});
test('快脸采样长边640、单canvas同帧快照先于异步JPEG；暂停不取图',async()=>{
 const calls=[],canvas={width:0,height:0,getContext:()=>({drawImage:()=>calls.push('draw')}),toBlob:callback=>{calls.push('jpeg');callback({size:10})}};
 const sampler=createFaceFrameCapture(()=>canvas),video={paused:false,readyState:2,videoWidth:1920,videoHeight:1080};
 const value=await sampler.read(video,()=>4,(surface,time)=>{calls.push('snapshot');assert.equal(time,4);assert.equal(surface.width,640);});
 assert.equal(canvas.height,360);assert.equal(value.time,4);assert.deepEqual(calls,['draw','snapshot','jpeg']);video.paused=true;assert.equal(await sampler.read(video,()=>5),null);sampler.close();assert.equal(canvas.width,0);
});
