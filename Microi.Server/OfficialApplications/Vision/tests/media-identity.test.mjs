import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,detection,reviewOf} from './media-engine.test.mjs';
import {withDefaultMonitoringRules} from '../src/monitoring-rules.js';

const read={Action:'ReadWindow',SessionNo:'session-one',Generation:1,FromTime:0,ToTime:10};
const qualified={...detection,subjectId:'employee-1',identityQuality:'Qualified',similarity:.82,gallerySubjectId:'gallery-1'};
function enabled({recordedAt='2026-10-31T08:00:00+08:00',capture=true,identity=true,zones}={}){
 const f=fixture();f.setCapture(capture);
 f.db.mci_vision_monitor_session[0].RulesJson=JSON.stringify(withDefaultMonitoringRules({captureFaces:capture,enableIdentity:identity,identityConsent:identity,recordedAt,zones}));
 f.db.mci_vision_person.push({Id:'employee-1',Name:'原员工姓名',Enabled:1,Kind:'Employee',ValidFrom:'2026-10-31T07:00:00+08:00',ValidUntil:'2026-10-31T18:00:00+08:00',ZoneIds:'[]',FaceModel:'opencv-sface-2021dec',ConsentAt:'2026-10-30'});
 f.db.mci_vision_subject.push({Id:'gallery-1',Name:'原对象姓名',Enabled:1,RecognitionMode:'Face'});
 return f;
}
function privateFrame(f,changes={}){return f.frame({identityModel:'opencv-sface-2021dec',galleryModel:'opencv-sface-2021dec-gallery-v1',captureStatus:'Completed',samplesAdded:1,detections:[qualified],...changes});}
const restricted=[{id:'workshop',name:'车间',kind:'Restricted',automatic:true,points:[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}]}];

test('grant face policies come from current runtime authorization and explicit session consent',async()=>{
 const f=enabled();let g=JSON.parse((await f.grant()).Data.grant);assert.deepEqual(g.capturePolicy,{enabled:true});assert.deepEqual(g.identityPolicy,{enabled:true});
 const a=fixture();a.setCapture(true);a.db.mci_vision_monitor_session[0].RulesJson=JSON.stringify(withDefaultMonitoringRules({captureFaces:false,enableIdentity:true}));g=JSON.parse((await a.grant()).Data.grant);assert.deepEqual(g.capturePolicy,{enabled:false});assert.deepEqual(g.identityPolicy,{enabled:false});
 const b=enabled();b.setCapture(false);g=JSON.parse((await b.grant()).Data.grant);assert.deepEqual(g.capturePolicy,{enabled:false});
 const c=enabled();c.setCapture(true,0);assert.equal((await c.grant()).Code,0);
});

test('signed face fields require exact granted models and bounded same-frame metadata',async()=>{
 const invalid=[{frameId:'X'.repeat(32)},{frameId:undefined},{identityModel:'other'},{galleryModel:'other'},{captureStatus:'Succeeded'},{samplesAdded:2},{samplesAdded:true},{valid:false},{detections:[{...qualified,similarity:.59}]},{detections:[{...qualified,identityQuality:'Unknown'}]},{detections:[{...qualified,subjectId:'../employee'}]},{detections:[{...qualified,gallerySubjectId:'bad/path'}]}];
 for(const change of invalid){const f=enabled();await f.grant();const r=await f.run(privateFrame(f,change));assert.equal(r.Code,0,JSON.stringify(change));assert.equal(f.db.mci_vision_monitor_frame.length,0);}
 const off=fixture();await off.grant();assert.equal((await off.run(privateFrame(off))).Code,0);
 const revoked=enabled();await revoked.grant();revoked.setCapture(false);assert.equal((await revoked.run(privateFrame(revoked))).Code,0);
});

test('same-JPEG identity and separate gallery are sealed without template or node supplied names',async()=>{
 const f=enabled();await f.grant();const r=await f.run(privateFrame(f,{detections:[{...qualified,subjectName:'伪造员工',gallerySubjectName:'伪造对象',embedding:[.2],cropBase64:'private-jpeg',__backend:{secret:'hidden'}}]}));
 assert.equal(r.Code,1,r.Msg);const p=r.Data.result.people[0];assert.equal(p.subjectName,'原员工姓名');assert.equal(p.gallerySubjectName,'原对象姓名');assert.equal(p.subjectId,'employee-1');assert.equal(p.gallerySubjectId,'gallery-1');
 assert.equal(r.Data.captureStatus,'Completed');assert.equal(r.Data.samplesAdded,1);assert.equal(r.Data.frameId,'e'.repeat(32));
 for(const text of ['伪造员工','伪造对象','embedding','cropBase64','private-jpeg','__backend','FaceCipher'])assert.ok(!JSON.stringify(f.db.mci_vision_monitor_frame).includes(text),text);
});

test('rename overlays current authoritative names after seal verification without rewriting historical facts',async()=>{
 const f=enabled();await f.grant();const packet=privateFrame(f);assert.equal((await f.run(packet)).Code,1);const sealed=JSON.stringify(f.db.mci_vision_monitor_frame[0]);
 f.db.mci_vision_person[0].Name='新员工姓名';f.db.mci_vision_subject[0].Name='新对象姓名';
 for(const request of [read,packet]){const r=await f.run(request);assert.equal(r.Code,1,r.Msg);const p=(r.Data.frames?.[0]||r.Data).result.people[0];assert.equal(p.subjectName,'新员工姓名');assert.equal(p.gallerySubjectName,'新对象姓名');}
 assert.equal(JSON.stringify(f.db.mci_vision_monitor_frame[0]),sealed);
});

test('current disabled or deleted catalog records never supply names or inherited employee authorization',async()=>{
 const f=enabled({zones:restricted});await f.grant();await f.run(privateFrame(f));f.db.mci_vision_person[0].Enabled=0;f.db.mci_vision_subject[0].IsDeleted=1;
 const r=await f.run(read);assert.equal(r.Code,1);assert.equal(r.Data.frames[0].result.people[0].subjectName,undefined);assert.equal(r.Data.frames[0].result.people[0].gallerySubjectName,undefined);
 const next=await f.run(privateFrame(f,{sequence:2,time:2.04,requestedTime:2,samplesAdded:0,detections:[{...detection,identityQuality:'Unknown'}]}));assert.equal(next.Code,1,next.Msg);assert.equal(next.Data.result.people[0].subjectId,undefined);assert.equal(next.Data.result.people[0].identityQuality,'Unknown');assert.ok(next.Data.result.zones[0].events.some(x=>x.kind==='IdentityUnknown'));
});

test('employee and invitation windows and allowed zones are authoritative at recorded time',async()=>{
 for(const [changes,event] of [[{},null],[{Kind:'Invitation',ZoneIds:'["workshop"]'},null],[{Kind:'Invitation',ZoneIds:'["elsewhere"]'},'UnauthorizedEntry'],[{ValidUntil:'2026-10-31T08:00:01+08:00'},'UnauthorizedEntry'],[{ValidFrom:'2026-10-31T09:00:00+08:00'},'UnauthorizedEntry'],[{Kind:'Unknown'},'UnauthorizedEntry']]){
  const f=enabled({zones:restricted});Object.assign(f.db.mci_vision_person[0],changes);await f.grant();const r=await f.run(privateFrame(f));assert.equal(r.Code,1,r.Msg);assert.deepEqual(r.Data.result.zones[0].events.map(x=>x.kind),event?[event]:[]);
 }
});

test('missing historical start time continues real person detection but access remains unknown',async()=>{
 const f=enabled({recordedAt:'',zones:restricted});await f.grant();const r=await f.run(privateFrame(f));assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.result.people.length,1);assert.deepEqual(r.Data.result.zones[0].events.map(x=>x.kind),['IdentityUnknown']);
});

test('gallery-only person remains separate from employee access and face-only cannot prove a specified station',async()=>{
 const f=enabled({identity:false,zones:[{...restricted[0],kind:'Workstation',automatic:false,personId:'employee-1'}]});await f.grant();const r=await f.run(privateFrame(f,{identityModel:undefined,detections:[{...detection,evidenceKind:'face',gallerySubjectId:'gallery-1'}]}));assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.result.people[0].subjectId,undefined);assert.equal(r.Data.result.people[0].gallerySubjectName,'原对象姓名');assert.equal(r.Data.result.zones[0].status,'Unknown');
});

test('review keeps original immutable face identity shape and cannot replace identity, models or frame id',async()=>{
 const f=enabled();await f.grant();const packet=privateFrame(f);assert.equal((await f.run(packet)).Code,1);assert.equal((await f.run(reviewOf(packet))).Code,1);
 f.db.mci_vision_subject[0].Name='复核后名称';const value=await f.run(read);assert.equal(value.Code,1);assert.equal(value.Data.frames[0].behaviorReview.detections[0].gallerySubjectName,'复核后名称');
 for(const change of [{frameId:'a'.repeat(32)},{valid:false},{identityModel:'changed'},{galleryModel:'changed'},{captureStatus:'Unavailable'},{samplesAdded:0},{detections:[{...qualified,subjectId:'other',helmet:null,phoneUse:true,photographing:false,behaviorScore:.9}]}]){
  const a=enabled();await a.grant();const p=privateFrame(a);await a.run(p);assert.equal((await a.run(reviewOf(p,change))).Code,0,JSON.stringify(change));
 }
});

test('bounded catalog batches avoid one query per person or frame and never select private templates',async()=>{
 const f=enabled();await f.grant();for(let i=1;i<=8;i++)assert.equal((await f.run(privateFrame(f,{sequence:i,time:i+.04,requestedTime:i,samplesAdded:0}))).Code,1);
 f.queries.length=0;const r=await f.run(read);assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.frames.length,8);assert.equal(f.queries.filter(x=>x.table==='mci_vision_person').length,1);assert.equal(f.queries.filter(x=>x.table==='mci_vision_subject').length,1);assert.ok(f.queries.every(x=>!x.q._SelectFields.some(k=>/Cipher|Embedding|CoverImage|ImagePath/.test(k))));
});

test('capture Operational unavailability retains genuine localization but never claims samples or matches',async()=>{
 const f=enabled();await f.grant();const r=await f.run(privateFrame(f,{captureStatus:'Unavailable',samplesAdded:0,detections:[{...detection,identityQuality:'Qualified',subjectId:'employee-1',similarity:.82}]}));assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.result.people.length,1);assert.equal(r.Data.captureStatus,'Unavailable');
 const a=enabled();await a.grant();assert.equal((await a.run(privateFrame(a,{captureStatus:'Unavailable'}))).Code,0);
});

test('qualified unmatched stays unregistered and cleared consent cannot silently authorize a prior track',async()=>{
 const f=enabled({zones:restricted});await f.grant();const r=await f.run(privateFrame(f,{captureStatus:'NoEligibleFace',samplesAdded:0,detections:[{...detection,identityQuality:'QualifiedUnmatched'}]}));assert.equal(r.Code,1,r.Msg);assert.deepEqual(r.Data.result.zones[0].events.map(x=>x.kind),['UnregisteredEntry']);
 const a=enabled({zones:restricted});await a.grant();await a.run(privateFrame(a));a.db.mci_vision_person[0].ConsentAt=null;const next=await a.run(privateFrame(a,{sequence:2,time:2.04,requestedTime:2,samplesAdded:0}));assert.equal(next.Code,1,next.Msg);assert.equal(next.Data.result.people[0].subjectId,undefined);assert.equal(next.Data.result.people[0].identityQuality,'Unknown');
});

test('malformed invite region data and invitations without a region never become all-area access',async()=>{
 for(const ZoneIds of ['broken','null','[]','["../workshop"]']){const f=enabled({zones:restricted});Object.assign(f.db.mci_vision_person[0],{Kind:'Invitation',ZoneIds});await f.grant();const r=await f.run(privateFrame(f));assert.equal(r.Code,1,r.Msg);assert.deepEqual(r.Data.result.zones[0].events.map(x=>x.kind),['UnauthorizedEntry']);}
});

test('invalid frames and no eligible face preserve localization quality semantics without archive claims',async()=>{
 const f=enabled();await f.grant();const r=await f.run(privateFrame(f,{valid:false,captureStatus:'NoEligibleFace',samplesAdded:0,detections:[{...detection,identityQuality:'Unknown'}]}));assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.result.people.length,0);assert.equal(r.Data.result.captureStatus,'NoEligibleFace');assert.equal(r.Data.result.samplesAdded,0);
});
