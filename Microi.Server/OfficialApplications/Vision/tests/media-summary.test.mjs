import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,detection} from './media-engine.test.mjs';
import {withDefaultMonitoringRules} from '../src/monitoring-rules.js';
const request={Action:'ReadSummary',SessionNo:'session-one'};
async function threeFrames(){const f=fixture();await f.grant();for(let i=1;i<=3;i++){const r=await f.run(f.frame({sequence:i,time:i+.04,requestedTime:i}));assert.equal(r.Code,1,r.Msg);}return f;}

test('never-granted new or closed session has an honest empty summary without inventing a generation',async()=>{
 for(const status of ['Active','Closed']){const f=fixture();f.db.mci_vision_monitor_session[0].Status=status;const r=await f.run(request);assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.hasResult,false);assert.equal(r.Data.generation,null);assert.equal(r.Data.model,null);assert.equal(r.Data.result,null);assert.equal(r.Data.coverage,null);assert.equal((await f.run({...request,Generation:1})).Code,0);assert.equal(f.queries.filter(x=>x.table==='mci_vision_monitor_frame').length,0);}
});

test('summary without accepted frames exposes no manufactured statistics or coverage',async()=>{
 const f=fixture();await f.grant();const r=await f.run(request);assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.hasResult,false);for(const key of ['result','range','lastAnalyzedTime','coverage','sourceCoverage'])assert.equal(r.Data[key],null,key);assert.equal(r.Data.acceptedFrameCount,0);
});

test('summary selects only the latest accepted original frame at or before throughTime',async()=>{
 const f=await threeFrames();const before=JSON.stringify(f.db);const r=await f.run({...request,ThroughTime:2.1});assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.lastAnalyzedTime,2.04);assert.equal(r.Data.result.sequence,2);assert.deepEqual(r.Data.range,{from:1.04,to:2.04});assert.equal(r.Data.throughTime,2.1);assert.equal(r.Data.acceptedFrameCount,2);assert.equal(r.Data.observedSeconds,1);assert.equal(r.Data.sourceCoverage,.01);assert.equal(r.Data.reportScope,'AcceptedTimelineThroughTime');assert.equal(r.Data.behaviorReviewScope,'LatestAcceptedFrameOnly');assert.equal(f.db.mci_vision_monitor_session[0].ResultJson,'null');assert.equal(JSON.stringify(f.db),before);
 const current=await f.run(request);assert.equal(current.Data.lastAnalyzedTime,3.04);assert.equal(current.Data.throughTime,100);
});

test('closed session historical summary remains owner-bound and performs only a bounded descending query',async()=>{
 const f=await threeFrames();f.db.mci_vision_monitor_session[0].Status='Closed';f.queries.length=0;const r=await f.run(request);assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.sessionStatus,'Closed');assert.equal((await f.run(request,{user:'other'})).Code,0);assert.equal((await f.run(request,{user:''})).Code,1001);
 const q=f.queries.find(x=>x.table==='mci_vision_monitor_frame').q;assert.equal(q._PageIndex,1,'真实 FormEngine 需要页码才会应用单帧分页');assert.equal(q._PageSize,1);assert.equal(q._OrderBy,'Time');assert.equal(q._OrderByType,'DESC');assert.ok(q._Where.some(x=>x[0]==='UserId'&&x[2]==='user'));
});

test('explicit earlier generation never borrows a newer frame and future generation is rejected',async()=>{
 const f=await threeFrames();await f.grant({Generation:2});await f.run(f.frame({generation:2,time:20.04,requestedTime:20}));assert.equal((await f.run(request)).Data.lastAnalyzedTime,20.04);assert.equal((await f.run({...request,Generation:1})).Data.lastAnalyzedTime,3.04);assert.equal((await f.run({...request,Generation:3})).Code,0);
 const empty=await f.run({...request,Generation:2,ThroughTime:5});assert.equal(empty.Code,1);assert.equal(empty.Data.hasResult,false);
});

test('summary rejects invalid bounds and altered source rules cursor or stored seals',async()=>{
 for(const change of [{ThroughTime:-1},{ThroughTime:100.1},{ThroughTime:'10'},{ThroughTime:Infinity},{Generation:0},{Generation:'1'}]){const f=await threeFrames();assert.equal((await f.run({...request,...change})).Code,0,JSON.stringify(change));}
 for(const kind of ['source','rules','cursor','frame']){const f=await threeFrames();if(kind==='source')f.db.mci_vision_media_object[0].Sha256='f'.repeat(64);if(kind==='rules')f.db.mci_vision_monitor_session[0].RulesJson+=' ';if(kind==='cursor')f.db.mci_vision_monitor_session[0].TimelineStateJson='{}';if(kind==='frame')f.db.mci_vision_monitor_frame[2].StateJson='{}';assert.equal((await f.run(request)).Code,0,kind);}
});

test('summary reads current names while historical identity and original signatures remain unchanged',async()=>{
 const f=fixture();f.db.mci_vision_monitor_session[0].RulesJson=JSON.stringify(withDefaultMonitoringRules({captureFaces:false,enableIdentity:true,identityConsent:true}));f.db.mci_vision_person.push({Id:'known',Name:'原名称',Enabled:1,Kind:'Employee',FaceModel:'opencv-sface-2021dec',ConsentAt:'2026-10-30',ZoneIds:'[]'});await f.grant();await f.run(f.frame({identityModel:'opencv-sface-2021dec',detections:[{...detection,subjectId:'known',identityQuality:'Qualified',similarity:.8}]}));const before=JSON.stringify(f.db.mci_vision_monitor_frame);f.db.mci_vision_person[0].Name='当前名称';const r=await f.run(request);assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.result.people[0].subjectName,'当前名称');assert.equal(JSON.stringify(f.db.mci_vision_monitor_frame),before);assert.ok(!JSON.stringify(r).includes('FaceCipher'));
});

test('sparse twenty-four-second sampling is unknown coverage rather than full-video attendance',async()=>{
 const f=fixture();await f.grant();await f.run(f.frame());await f.run(f.frame({sequence:2,time:25.04,requestedTime:25}));const r=await f.run(request);assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.observedSeconds,0);assert.equal(r.Data.unknownSeconds,24);assert.equal(r.Data.coverage,0);assert.equal(r.Data.sourceCoverage,0);assert.equal(r.Data.videoDuration,100);assert.deepEqual(r.Data.range,{from:1.04,to:25.04});assert.ok(r.Data.note.includes('不代表全片'));
});
