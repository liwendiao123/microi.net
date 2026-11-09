import {test} from 'node:test';
import assert from 'node:assert/strict';
import {REALTIME_PROTOCOL, REALTIME_FAST_FOV_ALGORITHM, REALTIME_FOV_ALGORITHM, supportsRealtimeMonitor, validateRealtimeFrame} from '../src/realtime-monitor.js';
const artifacts={global:'1f86e97430daf8c6f6c3ef7af48b4bcc28bbe897b0e4dab3045ae6b6d7c12159',refiner:'e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1',phone:'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'};
const binding={session:'a'.repeat(32),source:'b'.repeat(32),generation:2,sequence:7,time:12.2,imageSha256:'c'.repeat(64),width:1920,height:1080};
const caps={realtimeFramesReady:true,realtimeFramesProtocol:REALTIME_PROTOCOL,realtimeFramesAlgorithm:REALTIME_FAST_FOV_ALGORITHM,realtimeFramesModelArtifacts:artifacts};
const packet={protocol:REALTIME_PROTOCOL,algorithm:REALTIME_FAST_FOV_ALGORITHM,modelSha256:artifacts.global,modelArtifacts:artifacts,...binding,sourceTime:binding.time,assurance:'Candidate',accuracyValidated:false,formalBehaviorCount:0,valid:true,people:[{id:'d'.repeat(20),box:{x:.79,y:.14,w:.02,h:.07},score:.546,evidenceKind:'AssociatedDetection'}],faces:[]};
test('lightweight public readiness and actual-frame validation accept only its exact three-model profile',()=>{
 assert.equal(supportsRealtimeMonitor(caps),true);assert.equal(validateRealtimeFrame(packet,binding),packet);
 for(const invalid of [undefined,{}, {...artifacts,global:artifacts.phone},{...artifacts,phone:artifacts.global},{...artifacts,discovery:'3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2'}]){
  assert.equal(supportsRealtimeMonitor({...caps,realtimeFramesModelArtifacts:invalid}),false);
  assert.throws(()=>validateRealtimeFrame({...packet,modelArtifacts:invalid},binding),/ModelArtifactsRejected/);
 }
});
test('old FOV artifacts cannot be relabeled as the lightweight profile or replayed under another source',()=>{
 const old={discovery:'3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2',refiner:artifacts.refiner,global:artifacts.phone};
 assert.equal(supportsRealtimeMonitor({...caps,realtimeFramesModelArtifacts:old}),false);
 assert.equal(supportsRealtimeMonitor({...caps,realtimeFramesAlgorithm:REALTIME_FOV_ALGORITHM}),false);
 assert.throws(()=>validateRealtimeFrame({...packet,modelSha256:old.discovery},binding),/BindingRejected/);
 assert.throws(()=>validateRealtimeFrame(packet,{...binding,sequence:8}),/BindingRejected/);
 assert.throws(()=>validateRealtimeFrame({...packet,sourceTime:12.1},binding),/BindingRejected/);
});
