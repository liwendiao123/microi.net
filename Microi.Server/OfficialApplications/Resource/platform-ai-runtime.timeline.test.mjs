import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createV8AI} from '../../../Microi.Client/src/utils/v8-ai.js';
const source=readFileSync(new URL('./platform-ai-runtime.js',import.meta.url),'utf8');
const run=new(Object.getPrototypeOf(async function(){}).constructor)('V8',source);
function context(Action,payload={},AI={}){const hooks=[];return {hooks,V8:{Param:{Action,...payload},CurrentUser:{Id:'owner'},AI,ApiEngine:{Run:(key,data)=>{hooks.push({key,data});return{Code:1};}}}};}
test('CPU timeline managed boundary forwards only typed native asset identity and numeric trim',async()=>{
 const calls=[],ref={NativeTaskId:'a'.repeat(32),OutputIndex:0,ExpectedSha256:'b'.repeat(64),FilePath:'/etc/passwd',Url:'http://evil',OwnerId:'forged'};
 for(const action of ['GetTimelineExportCapabilities','InspectTimelineSource','QueueTimelineExport','GetTimelineExportTask']){
  const c=context(action,{RequestId:'stable',TaskId:'task',Source:ref,Clips:[{...ref,InMs:0,OutMs:5000}],OsClient:'forged',Endpoint:'http://evil'}, {[action]:async(...args)=>{calls.push({action,args});return{Code:2};}});
  assert.equal((await run(c.V8)).Code,2);
  assert.deepEqual(c.hooks,[{key:'platform-ai-custom-hook',data:{SourceApiEngineKey:'platform-ai-runtime',Stage:'Before',Action:action}}]);
 }
 const safe={NativeTaskId:'a'.repeat(32),OutputIndex:0,ExpectedSha256:'b'.repeat(64)};
 assert.deepEqual(calls,[{action:'GetTimelineExportCapabilities',args:[]},{action:'InspectTimelineSource',args:[{RequestId:'stable',Source:safe}]},
  {action:'QueueTimelineExport',args:[{RequestId:'stable',Preset:'landscape720',Clips:[{...safe,InMs:0,OutMs:5000}],AudioReferences:null,AssetAudioTracks:null}]},{action:'GetTimelineExportTask',args:['task']}]);
});
test('uploaded private music uses saved field identities and inspection receipts with bounded numeric tracks',async()=>{
 const source={FormEngineKey:'asset',FormDataId:'row',FieldId:'field',SysMenuId:'menu',AttachmentId:'attachment',UploadProof:'short-lived-proof'},calls=[];
 const sdkCalls=[],ai=createV8AI({http:{Post:async p=>{sdkCalls.push(p);return{Code:2};}}});
 await ai.InspectPrivateAudioAsset({RequestId:'inspect',ExpectedSha256:'b'.repeat(64),Source:{...source,Path:'/etc/passwd',OwnerId:'other',Url:'http://evil'}});
 assert.deepEqual(sdkCalls[0].PostParam.Source,source);
 const c=context('InspectPrivateAudioAsset',{RequestId:'inspect',ExpectedSha256:'b'.repeat(64),Source:{...source,Path:'/etc/passwd',OwnerId:'other'}},{InspectPrivateAudioAsset:async p=>{calls.push(p);return{Code:2};}});
 assert.equal((await run(c.V8)).Code,2);assert.deepEqual(calls[0],{RequestId:'inspect',ExpectedSha256:'b'.repeat(64),Source:source});
 const ref={NativeTaskId:'a'.repeat(32),OutputIndex:0,ExpectedSha256:'b'.repeat(64)};
 const track={AssetReceiptTaskId:'c'.repeat(32),ExpectedSha256:'d'.repeat(64),StartMs:0,InMs:0,OutMs:15000,GainDb:-18};
 const queue=context('QueueTimelineExport',{RequestId:'mix',Clips:[{...ref,InMs:0,OutMs:5000}],AssetAudioTracks:[{...track,Path:'/etc/passwd',Filter:'unsafe'}]},{QueueTimelineExport:async p=>{calls.push(p);return{Code:2};}});
 assert.equal((await run(queue.V8)).Code,2);assert.deepEqual(calls[1].AssetAudioTracks,[track]);
 for(const invalid of [{...track,GainDb:7},{...track,StartMs:1.5},{...track,AssetReceiptTaskId:'url'},...[]]){
  queue.V8.Param.AssetAudioTracks=[invalid];assert.equal((await run(queue.V8)).Code,0);
 }
 queue.V8.Param.AssetAudioTracks=Array(17).fill(track);assert.equal((await run(queue.V8)).Code,0);assert.equal(calls.length,2);
});
test('anonymous, old runtime, audio, empty RequestId and unbounded clips fail closed',async()=>{
 const ai={QueueTimelineExport:()=>assert.fail('must not queue')};
 const anon=context('QueueTimelineExport',{},ai);anon.V8.CurrentUser={};assert.equal((await run(anon.V8)).Code,1001);assert.equal(anon.hooks.length,0);
 assert.equal((await run(context('QueueTimelineExport').V8)).Data.ReasonCode,'TIMELINE_RUNTIME_UPGRADE_REQUIRED');
 for(const payload of [{RequestId:'stable',AudioReferences:[{}],Clips:[{}]},{RequestId:'stable',AudioReferences:{NativeTaskId:'forged'},Clips:[{}]},{RequestId:'',Clips:[{}]},{RequestId:'stable',Clips:Array(1201).fill({})}])assert.equal((await run(context('QueueTimelineExport',payload,ai).V8)).Code,0);
});
test('frontend CPU helpers use managed POST exactly once and keep original RequestId',async()=>{
 const calls=[];const ai=createV8AI({http:{Post:async p=>{calls.push(p);return JSON.stringify({Code:2,Data:{TaskId:'original'}});}}});
 for(const action of ['GetTimelineExportCapabilities','InspectTimelineSource','QueueTimelineExport','GetTimelineExportTask'])await ai[action]({RequestId:'stable',TaskId:'original',OsClient:'forged'});
 assert.equal(calls.length,4);assert.ok(calls.every(p=>p.Url==='/apiengine/platform-ai-runtime'&&!('OsClient'in p.PostParam)&&p.PostParam.RequestId==='stable'));
 await ai.InspectTimelineSource({RequestId:'inspect',Source:{NativeTaskId:'native',OutputIndex:0,ExpectedSha256:'sha',Url:'http://evil',OwnerId:'forged'}});
 assert.deepEqual(calls.at(-1).PostParam.Source,{NativeTaskId:'native',OutputIndex:0,ExpectedSha256:'sha'});
});

test('per-shot native audio is explicitly projected without URL owner or expression overrides',async()=>{
 const calls=[], ref={NativeTaskId:'a'.repeat(32),OutputIndex:0,ExpectedSha256:'b'.repeat(64)};
 const track={...ref,ClipIndex:0,InMs:0,OutMs:4000,GainDb:-3,Mode:'mix'};
 const c=context('QueueTimelineExport',{RequestId:'audio',Clips:[{...ref,InMs:0,OutMs:5000}],AudioReferences:[{...track,Url:'http://evil',FilePath:'/etc/passwd',OwnerId:'other',Filter:'amix=999'}]},
  {QueueTimelineExport:async value=>{calls.push(value);return{Code:2};}});
 assert.equal((await run(c.V8)).Code,2);assert.deepEqual(calls[0].AudioReferences,[track]);
 for(const value of [{...track,GainDb:13},{...track,Mode:'volume=999'},{...track,InMs:1.5},{...track,ExpectedSha256:''}]){
  c.V8.Param.AudioReferences=[value];assert.equal((await run(c.V8)).Code,0);
 }
 assert.equal(calls.length,1);
});
