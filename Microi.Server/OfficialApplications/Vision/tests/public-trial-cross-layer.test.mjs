// 实际Python/OpenCV固定探测夹具→生产Managed投影→实际浏览器控制器。
// 无HTTP/ORT，不把此合同回归称为线上模型或独立精度证据。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createPublicMonitorController} from '../src/public-monitor-controller.js';
const engine=fs.readFileSync(new URL('../engines/platform-vision-public-trial.js',import.meta.url),'utf8');
const start=engine.indexOf('function publicResult('),end=engine.indexOf('\ntry{',start);
assert(start>0&&end>start);
const project=vm.runInNewContext('(()=>{function need(v,c){if(!v)throw Error(c)};function number(v,a,b){return typeof v==="number"&&Number.isFinite(v)&&v>=a&&v<=b};'+engine.slice(start,end)+';return publicResult;})()');
const contracts=[['original','public-trial-python-contract.json'],['1280','public-trial-python-contract-1280.json']].map(([name,file])=>[name,JSON.parse(fs.readFileSync(new URL('./fixtures/'+file,import.meta.url),'utf8'))]);
for(const [name,contract] of contracts) test('Python '+name+' body and face evidence reaches single-picture controller with unchanged provenance',async()=>{
 assert.equal(contract.modelInferenceExecuted,false);assert.equal(contract.realOpenCvKcfExecuted,true);
 let index=0,clock=0,closed=0,resolveDone;const frames=[],states=[],done=new Promise(r=>resolveDone=r);
 const first=contract.samples[0].nodeResult;
 const controller=createPublicMonitorController({
  now:()=>clock,sleep:async ms=>{clock+=ms},id:()=>String(index+1).padStart(32,'0'),digest:async()=>contract.samples[index].imageSha256,
  api:async action=>{
   if(action==='Open')return {ticket:'b'.repeat(64),session:first.session,source:first.source,expiresAtMs:300000};
   if(action==='Close'){closed++;return {closed:true,nativeDrained:true}};
   assert.equal(action,'Frame');return project(structuredClone(contract.samples[index].nodeResult));
  },
  capture:async()=>{const sample=contract.samples[index];return {image:'fixture-'+index,time:sample.sourceTime,width:sample.nodeResult.result.width,height:sample.nodeResult.result.height,close(){}}},
  present:(_frame,value)=>frames.push(value),advance:async()=>++index<contract.samples.length,
  onState:value=>{states.push(value);if(value.status==='Paused')resolveDone()},
 });
 await controller.start({SourceKind:'Example',ExampleId:first.source});await done;
 assert.equal(frames.length,contract.samples.length,states.find(x=>x.status==='Error')?.errorCode);
 assert.equal(closed,1);assert(!states.some(x=>x.status==='Error'));
 for(let i=0;i<frames.length;i++){
  const actual=frames[i].result,source=contract.samples[i].nodeResult.result;
  assert.equal(actual.width,source.width);assert.equal(actual.height,source.height);
  assert.equal(actual.tracking.continuity,source.tracking.continuity);
  assert.equal(actual.faces.length,source.faces.length);
  for(let j=0;j<source.faces.length;j++)assert.equal(actual.faces[j].evidenceKind,source.faces[j].evidenceKind);
 }
 await controller.close();
});
