import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {initialState,stepMonitoring,withDefaultMonitoringRules} from '../src/monitoring-rules.js';
const entry=fs.readFileSync(new URL('../engines/platform-vision-monitor.entry.js',import.meta.url),'utf8');
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const secret='test-signing-key-for-review-boundaries'.repeat(2);
const person={label:'person',score:.96,box:{x:.2,y:.1,w:.3,h:.8}};
const hmac=s=>crypto.createHmac('sha256',secret).update(s).digest('base64');
function fixture(){
 const rules=withDefaultMonitoringRules();
 let first=stepMonitoring(initialState(),{sequence:1,time:10,valid:true,detections:[person]},rules);
 const row={Id:'row-1',SessionNo:'session-1',UserId:'owner',SourceKind:'File',AssetId:'asset-1',Status:'Active',Revision:1,RulesJson:JSON.stringify(rules),StateJson:JSON.stringify(first.state),ResultJson:JSON.stringify(first.result)};
 async function run(action,extra={},revision=row.Revision){
  const frame={owner:'owner',tenant:'test',session:'session-1',assetId:'asset-1',sequence:1,time:10,wallTimeMs:Date.now(),valid:true,action:'Review',detections:[{...person,phoneUse:true,helmet:false,photographing:true,behaviorScore:.99}],...extra};
  const observation=JSON.stringify(frame);
  const V8={CurrentUser:{Id:'owner',Level:9999},OsClient:'test',Param:{Action:action,SessionNo:'session-1',Observation:observation,Signature:hmac(observation),ExpectedRevision:revision},SysConfig:{ServerPrivateSettings:{'Vision.Edge.SigningKey':secret}},Method:{HmacSha256Sign:hmac},DbTrans:{},FormEngine:{GetFormData(){return{Code:1,Data:{...row}}}},Db:{FromSql(){const p={};return{AddInParameter(k,v){p[k]=v;return this},ExecuteNonQuery(){if(row.Revision!==p['@p6'])return 0;row.StateJson=p['@p0'];row.ResultJson=p['@p1'];row.Revision=p['@p2'];return 1}}}}};
  return new AsyncFunction('V8','DateNow','initialState','stepMonitoring','withDefaultMonitoringRules',entry)(V8,()=>new Date().toISOString(),initialState,stepMonitoring,withDefaultMonitoringRules);
 }
 return {row,run};
}
test('signed behavior remains candidate even if model self-reports validated; replay does not double count',async()=>{
 const f=fixture(),before=JSON.parse(f.row.ResultJson);
 const a=await f.run('Review',{behaviorAssurance:'Validated',validationStatus:'Passed',behaviorDigest:'sha256:test',behaviorModel:'fixed-model',completedAt:Date.now()});
 assert.equal(a.Code,1,a.Msg);assert.equal(a.Data.Result.formalBehaviorCount,0);assert.equal(a.Data.Result.candidateEvents.length,3);
 assert.ok(a.Data.Result.candidateEvents.every(e=>e.assurance==='Candidate'&&e.validationStatus==='Unvalidated'&&e.reviewRequired));
 assert.equal(a.Data.Result.events.length,0);assert.deepEqual(a.Data.Result.zones,before.zones);assert.deepEqual(a.Data.Result.people,before.people);
 const b=await f.run('Review');assert.equal(b.Code,1,b.Msg);assert.equal(b.Data.Result.candidateEvents.length,3);
});
test('review cannot cross media/session/owner, inject future frame or bypass revision',async()=>{
 for(const mutation of [{assetId:'different'},{session:'different'},{owner:'other'},{sequence:2},{wallTimeMs:Date.now()-130000}]){
  const f=fixture();assert.equal((await f.run('Review',mutation)).Code,0);assert.equal(f.row.Revision,1);
 }
 const f=fixture();assert.equal((await f.run('Review',{},0)).Code,0);
});
test('new person frames retain delayed candidates and cannot upgrade behavior labels into formal events',async()=>{
 const f=fixture();await f.run('Review');
 const next=await f.run('Process',{action:undefined,sequence:2,time:11});
 assert.equal(next.Code,1,next.Msg);assert.equal(next.Data.Result.candidateEvents.length,3);assert.equal(next.Data.Result.events.length,0);assert.equal(next.Data.Result.behaviorReview.sourceTime,10);
});
