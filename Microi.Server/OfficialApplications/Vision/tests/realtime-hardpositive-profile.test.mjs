import {test} from 'node:test';
import assert from 'node:assert/strict';
import {REALTIME_PROTOCOL,REALTIME_HARDPOS_RECT_FOV_ALGORITHM,REALTIME_RECT_FOV_ALGORITHM,REALTIME_FAST_FOV_ALGORITHM,REALTIME_FOV_ALGORITHM,supportsRealtimeMonitor,validateRealtimeFrame,createRealtimeProjection} from '../src/realtime-monitor.js';
const global='ed1105dc8259c93c5c8358f83fa68f0ff8b661b301fea7ff9195535504504d77',oldRefiner='e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1',newRefiner='07b3da7404d6203e959b0d11a3943bacdf1e303f350d30cc9c6cf00d4850624e',phone='c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063',oldGlobal='1f86e97430daf8c6f6c3ef7af48b4bcc28bbe897b0e4dab3045ae6b6d7c12159';
const artifacts={global,refiner:newRefiner,phone};
const binding={session:'a'.repeat(32),source:'b'.repeat(32),generation:2,sequence:7,time:12.2,imageSha256:'c'.repeat(64),width:1920,height:1080};
const packet={protocol:REALTIME_PROTOCOL,algorithm:REALTIME_HARDPOS_RECT_FOV_ALGORITHM,modelSha256:global,modelArtifacts:artifacts,...binding,sourceTime:binding.time,assurance:'Candidate',accuracyValidated:false,formalBehaviorCount:0,valid:true,people:[{id:'d'.repeat(20),box:{x:.17,y:.55,w:.06,h:.13},score:.568,evidenceKind:'AssociatedDetection'}],faces:[]};
const caps={realtimeFramesReady:true,realtimeFramesProtocol:REALTIME_PROTOCOL,realtimeFramesAlgorithm:REALTIME_HARDPOS_RECT_FOV_ALGORITHM,realtimeFramesModelArtifacts:artifacts,realtimeFramesMaxLongEdge:1920};
test('new result and capabilities require exact ed11/07/c5 and original source binding',()=>{
 assert.equal(supportsRealtimeMonitor(caps),true);assert.equal(validateRealtimeFrame(packet,binding),packet);
 for(const bad of [undefined,{}, {...artifacts,refiner:oldRefiner},{...artifacts,global:oldGlobal},{...artifacts,phone:newRefiner},{...artifacts,extra:'0'.repeat(64)}]){
  assert.equal(supportsRealtimeMonitor({...caps,realtimeFramesModelArtifacts:bad}),false);assert.throws(()=>validateRealtimeFrame({...packet,modelArtifacts:bad},binding),/Rejected/);
 }
 for(const[key,value]of[['generation',3],['sequence',8],['time',12.3],['source','e'.repeat(32)],['imageSha256','f'.repeat(64)]])assert.throws(()=>validateRealtimeFrame(packet,{...binding,[key]:value}),/BindingRejected/);
 assert.throws(()=>validateRealtimeFrame({...packet,modelSha256:oldGlobal},binding),/BindingRejected/);assert.throws(()=>validateRealtimeFrame({...packet,accuracyValidated:true},binding),/BindingRejected/);
});
test('new07 cannot be relabeled E5 or832/Nano; old exact profiles remain accepted',()=>{
 for(const algorithm of[REALTIME_RECT_FOV_ALGORITHM,REALTIME_FAST_FOV_ALGORITHM,REALTIME_FOV_ALGORITHM,REALTIME_HARDPOS_RECT_FOV_ALGORITHM+'x']){
  assert.equal(supportsRealtimeMonitor({...caps,realtimeFramesAlgorithm:algorithm}),false);assert.throws(()=>validateRealtimeFrame({...packet,algorithm},binding),/Rejected/);
 }
 for(const[algorithm,a]of[[REALTIME_RECT_FOV_ALGORITHM,{global,refiner:oldRefiner,phone}],[REALTIME_FAST_FOV_ALGORITHM,{global:oldGlobal,refiner:oldRefiner,phone}]]){
  assert.equal(supportsRealtimeMonitor({...caps,realtimeFramesAlgorithm:algorithm,realtimeFramesModelArtifacts:a}),true);assert.doesNotThrow(()=>validateRealtimeFrame({...packet,algorithm,modelSha256:a.global,modelArtifacts:a},binding));
 }
});
test('new profile keeps hard media/wall upper bounds with early display retirement and deletes current missing person',()=>{
 let now=0;const p=createRealtimeProjection({now:()=>now});p.offer(packet);assert(p.read(13.149));assert.equal(p.read(13.1501),null);assert.equal(p.read(13.2),null);assert.equal(p.read(13.2001),null);now=801;assert.equal(p.read(12.3),null);now=0;
 p.offer({...packet,sequence:8,sourceTime:12.5,people:[]});assert.deepEqual(p.read(12.6).people,[]);
});
