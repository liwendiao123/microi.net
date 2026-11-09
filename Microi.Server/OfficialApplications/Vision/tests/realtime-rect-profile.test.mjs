import {test} from 'node:test';
import assert from 'node:assert/strict';
import {REALTIME_PROTOCOL,REALTIME_RECT_FOV_ALGORITHM,REALTIME_FAST_FOV_ALGORITHM,REALTIME_FOV_ALGORITHM,supportsRealtimeMonitor,validateRealtimeFrame} from '../src/realtime-monitor.js';
const artifacts={global:'ed1105dc8259c93c5c8358f83fa68f0ff8b661b301fea7ff9195535504504d77',refiner:'e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1',phone:'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'};
const oldGlobal='1f86e97430daf8c6f6c3ef7af48b4bcc28bbe897b0e4dab3045ae6b6d7c12159';
const binding={session:'a'.repeat(32),source:'b'.repeat(32),generation:2,sequence:7,time:12.2,imageSha256:'c'.repeat(64),width:1920,height:1080};
const caps={realtimeFramesReady:true,realtimeFramesProtocol:REALTIME_PROTOCOL,realtimeFramesAlgorithm:REALTIME_RECT_FOV_ALGORITHM,realtimeFramesModelArtifacts:artifacts};
const packet={protocol:REALTIME_PROTOCOL,algorithm:REALTIME_RECT_FOV_ALGORITHM,modelSha256:artifacts.global,modelArtifacts:artifacts,...binding,sourceTime:binding.time,assurance:'Candidate',accuracyValidated:false,formalBehaviorCount:0,valid:true,people:[{id:'d'.repeat(20),box:{x:.17,y:.55,w:.06,h:.13},score:.568,evidenceKind:'AssociatedDetection'}],faces:[]};
test('rectangle profile accepts only its exact full three-role artifacts and source binding',()=>{
 assert.equal(supportsRealtimeMonitor(caps),true);assert.equal(validateRealtimeFrame(packet,binding),packet);
 for(const bad of [undefined,{}, {...artifacts,global:oldGlobal},{...artifacts,phone:artifacts.global},{...artifacts,refiner:artifacts.phone},{...artifacts,discovery:'0'.repeat(64)}]){
  assert.equal(supportsRealtimeMonitor({...caps,realtimeFramesModelArtifacts:bad}),false);
  assert.throws(()=>validateRealtimeFrame({...packet,modelArtifacts:bad},binding),/ModelArtifactsRejected/);
 }
 for(const [key,value] of [['generation',3],['sequence',8],['time',12.3],['source','e'.repeat(32)],['imageSha256','f'.repeat(64)]]){
  assert.throws(()=>validateRealtimeFrame(packet,{...binding,[key]:value}),/BindingRejected/);
 }
 assert.throws(()=>validateRealtimeFrame({...packet,modelSha256:oldGlobal},binding),/BindingRejected/);
 assert.throws(()=>validateRealtimeFrame({...packet,accuracyValidated:true},binding),/BindingRejected/);
});
test('rectangle cannot be relabeled as832 or Nano; original832 remains accepted',()=>{
 for(const algorithm of [REALTIME_FAST_FOV_ALGORITHM,REALTIME_FOV_ALGORITHM,REALTIME_RECT_FOV_ALGORITHM+'x']){
  assert.equal(supportsRealtimeMonitor({...caps,realtimeFramesAlgorithm:algorithm}),false);
  assert.throws(()=>validateRealtimeFrame({...packet,algorithm},binding),/Rejected/);
 }
 const fast={...artifacts,global:oldGlobal};
 assert.equal(supportsRealtimeMonitor({...caps,realtimeFramesAlgorithm:REALTIME_FAST_FOV_ALGORITHM,realtimeFramesModelArtifacts:fast}),true);
 assert.doesNotThrow(()=>validateRealtimeFrame({...packet,algorithm:REALTIME_FAST_FOV_ALGORITHM,modelSha256:oldGlobal,modelArtifacts:fast},binding));
});
