import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {initialState,stepMonitoring,withDefaultMonitoringRules} from '../src/monitoring-rules.js';
const entry=fs.readFileSync(new URL('../engines/platform-vision-media.entry.js',import.meta.url),'utf8');
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const key='fixed-test-key-only-do-not-deploy-'.repeat(2),asset='a'.repeat(32),sha='b'.repeat(64),storage='c'.repeat(64),objectId='fup1-'+'d'.repeat(40);
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
const sign=s=>crypto.createHmac('sha256',key).update(s).digest('base64');
const clone=x=>JSON.parse(JSON.stringify(x));
const detection={label:'person',score:.97,box:{x:.1,y:.1,w:.3,h:.8},faceBox:{x:.15,y:.15,w:.1,h:.1},faceScore:.98};
function fixture({example=true}={}){
 const session={Id:'session-row',SessionNo:'session-one',UserId:'user',SourceKind:'File',AssetId:asset,Status:'Active',RulesJson:JSON.stringify(withDefaultMonitoringRules()),Revision:0,ResultJson:'null',TimelineStateJson:null};
 let db={mci_vision_person:[],mci_vision_subject:[],mci_vision_monitor_session:[session],mci_vision_monitor_frame:[],mci_vision_media_object:[{Id:'object-row',UserId:'admin',AssetId:asset,ObjectId:objectId,StorageBindingHash:storage,PublicUrl:'https://store.example:1120/public/objects/a.mp4',Bytes:100,Sha256:sha,BlockBytes:1048576,BlockHashesJson:JSON.stringify([sha]),Duration:100,TimelineStartSeconds:0,Status:'Ready',IsExample:example?1:0}]};
 db.mci_vision_media_object[0].RegistrySeal=sign('VisionMediaRegistry/1\n'+JSON.stringify(['itdos','admin',asset,objectId,storage,'https://store.example:1120/public/objects/a.mp4',100,sha,1048576,JSON.stringify([sha]),100,0,'Ready',example?1:0]));
 let captureAllowed=false,captureSettingsCode=1; const queries=[]; let failInsert=false,failCas=false,proofCalls=0,proof={Status:'Completed',ObjectId:objectId,StorageBindingHash:storage,PublicUrl:'https://store.example:1120/public/objects/a.mp4',Bytes:100,Sha256:sha,PublicReadbackVerified:true,BlockBytes:16777216,BlockHashes:[sha]};
 const matches=(row,where)=>where.every(([key,op,v])=>op==='In'?v.includes(row[key]):op==='='?row[key]===v:op==='>='?row[key]>=v:op==='<='?row[key]<=v:false);
 async function run(param,{user='user',level=1}={}){
  const before=clone(db),V8={CurrentUser:{Id:user,Level:level},OsClient:'itdos',Param:param,ApiEngine:{Run(engine,param){assert.equal(engine,'platform-vision-runtime');assert.deepEqual(param,{Action:'CaptureSettings'});return {Code:captureSettingsCode,Data:{CanCaptureFaces:captureAllowed}};}},SysConfig:{ServerPrivateSettings:{'Vision.Edge.SigningKey':key}},EncryptHelper:{Sha256Hex:digest},Method:{HmacSha256Sign:sign,GetCompletedPublicUploadProof:async()=>{proofCalls++;return {Code:1,Data:clone(proof)};}},FormEngine:{
   GetFormData(table,q){const row=db[table].find(x=>matches(x,q._Where));return row?{Code:1,Data:clone(row)}:{Code:2};},
   GetTableData(table,q){assert.ok(q._SelectFields.length);queries.push({table,q:clone(q)});assert.ok(q._PageSize<=(table==='mci_vision_monitor_frame'?8:1000));return {Code:1,Data:clone(db[table].filter(x=>matches(x,q._Where)).sort((a,b)=>(a[q._OrderBy]-b[q._OrderBy])*(q._OrderByType==='DESC'?-1:1)).slice(0,q._PageSize))};},
   AddFormData(table,row,trans){assert.equal(trans,V8.DbTrans);if(failInsert)return {Code:0};db[table].push({...clone(row),Id:`row-${db[table].length}`,UserId:user});return {Code:1};}
  },Db:{FromSql(){throw Error('Independent transaction forbidden');}},DbTrans:{FromSql(sql){assert.ok(!sql.includes('ResultJson=')&&!sql.includes('StateJson=')||sql.includes('TimelineStateJson='));const args={};return {AddInParameter(k,v){args[k]=v;return this;},ExecuteNonQuery(){
   if(sql.startsWith('UPDATE mci_vision_monitor_frame SET ReviewJson=')){const row=db.mci_vision_monitor_frame.find(x=>x.Id===args['@p4']&&x.UserId===args['@p5']&&x.ReviewRevision===args['@p6']&&x.ObservationSha256===args['@p7']&&x.ProjectionSeal===args['@p8']);if(!row||failInsert)return 0;Object.assign(row,{ReviewJson:args['@p0'],ReviewSeal:args['@p1'],ReviewRevision:args['@p2']});return 1;}
   assert.match(sql,/^UPDATE mci_vision_monitor_session SET TimelineStateJson=/);const row=db.mci_vision_monitor_session.find(x=>x.Id===args['@p3']&&x.UserId===args['@p4']&&x.Revision===args['@p5']&&x.Status===args['@p6']);if(!row||failCas)return 0;row.TimelineStateJson=args['@p0'];row.Revision=args['@p1'];return 1;}};}}};
  const result=await new AsyncFunction('V8','DateNow','initialState','stepMonitoring','withDefaultMonitoringRules',entry)(V8,()=>new Date().toISOString(),initialState,stepMonitoring,withDefaultMonitoringRules);
  if(result.Code!==1)db=before;return result;
 }
 function grant(mutate={}){const r={owner:'user',tenant:'itdos',wallTimeMs:Date.now(),AssetId:asset,SessionNo:'session-one',Generation:1,SequenceStart:1,Model:'rf-detr-small:fixed',...mutate};const raw=JSON.stringify(r);return run({Action:'Grant',NodeRequest:raw,Signature:sign('VisionMediaGrant/1\n'+raw)});}
 function frame(mutate={}){const r={owner:'user',tenant:'itdos',wallTimeMs:Date.now(),action:'TimelineFrame',session:'session-one',assetId:asset,objectId,sourceSha256:sha,generation:1,sequence:1,model:'rf-detr-small:fixed',rulesSha256:digest(db.mci_vision_monitor_session[0].RulesJson),requestedTime:1,time:1.04,valid:true,frameId:'e'.repeat(32),captureStatus:'Disabled',samplesAdded:0,imageSha256:'f'.repeat(64),detections:[detection],...mutate};const raw=JSON.stringify(r);return {Action:'AcceptFrame',Observation:raw,Signature:sign(raw)};}
 return {run,grant,frame,queries,setCapture(v,code=1){captureAllowed=v;captureSettingsCode=code;},get db(){return db;},get proofCalls(){return proofCalls;},setProof(v){proof={...proof,...v};},failInsert(){failInsert=true;},failCas(){failCas=true;}};
}
test('public example metadata needs login and exact authorized object; private object is not shared',async()=>{
 const f=fixture();assert.equal((await f.run({Action:'Describe',AssetId:asset})).Data.playbackUrl,'https://store.example:1120/public/objects/a.mp4');
 assert.equal((await f.run({Action:'Describe',AssetId:asset},{user:''})).Code,1001);
 assert.equal((await fixture({example:false}).run({Action:'Describe',AssetId:asset})).Code,0);
 assert.equal((await f.run({Action:'Describe',AssetId:'x'})).Code,0);
 assert.equal((await f.run({Action:'Describe',AssetId:asset})).Data.registered,true);
 assert.deepEqual(await f.run({Action:'Describe',AssetId:'e'.repeat(32)}),{Code:1,Data:{registered:false,assetId:'e'.repeat(32)}});
 f.db.mci_vision_media_object[0].RegistrySeal='invalid';assert.equal((await f.run({Action:'Describe',AssetId:asset})).Code,0);
});
function displayGrant(f,changes={},domain='VisionFileDisplayGrantRequest/1\n',user='user'){
 const request={assetId:asset,session:'session-one',displaySession:'display-one',displayGeneration:1,sequence:1,requestedTime:1.01,requestId:'request-one',owner:'user',tenant:'itdos',wallTimeMs:Date.now(),pipeline:'yolox-s-coco-native1280-v1',pipelineHash:'bfeb211d830949b09d1447a8032b82d0b19fa61039a39ca95916649f71b6de97',modelSha256:'b043286f955262e16f5a7dbf09f35511bf0cecc9591285ee71cfa1d71a956110',...changes};
 const raw=JSON.stringify(request);return f.run({Action:'GrantDisplayFrame',NodeRequest:raw,Signature:sign(domain+raw)},{user});
}
test('read-only native display grant uses its own domain and never changes business/cursor/capture state',async()=>{
 const f=fixture(),before=clone(f.db);const response=await displayGrant(f);assert.equal(response.Code,1,response.Msg);
 const grant=JSON.parse(response.Data.grant);assert.equal(grant.schema,'VisionFileDisplayGrant/1');
 assert.equal(response.Data.signature,sign('VisionFileDisplayGrant/1\n'+response.Data.grant));
 assert.equal(grant.binding.requestId,'request-one');assert.equal(grant.binding.sourceRole,'RegisteredPlaybackNativeFrame');
 assert.equal(grant.object.sha256,sha);assert.equal(grant.object.origin,'https://store.example:1120');
 assert.deepEqual(f.db,before);assert.equal(f.proofCalls,0);assert.equal(f.queries.length,0);
 assert.ok(!JSON.stringify(response).includes(key));assert.equal(grant.capturePolicy,undefined);assert.equal(grant.identityPolicy,undefined);
 const repeated=await displayGrant(f);assert.equal(repeated.Code,1);assert.deepEqual(f.db,before);
});
test('display grant rejects forged scope, old domains, arbitrary models and inactive/unauthorized objects',async()=>{
 for(const change of [{owner:'other'},{tenant:'other'},{session:'other'},{assetId:'e'.repeat(32)},
  {displayGeneration:true},{displayGeneration:0},{sequence:0},{requestedTime:100},{requestedTime:-1},
  {pipeline:'other'},{pipelineHash:'f'.repeat(64)},{modelSha256:'f'.repeat(64)},{url:'https://evil.example/x'},
  {requestId:'bad\n'},{wallTimeMs:Date.now()-130000}]){
  const f=fixture(),before=clone(f.db);assert.equal((await displayGrant(f,change)).Code,0,JSON.stringify(change));assert.deepEqual(f.db,before);
 }
 for(const prefix of ['VisionMediaGrant/1\n','VisionRemoteObject/1\n',''])assert.equal((await displayGrant(fixture(),{},prefix)).Code,0);
 assert.equal((await displayGrant(fixture(),{},undefined,'')).Code,1001);
 const closed=fixture();closed.db.mci_vision_monitor_session[0].Status='Closed';assert.equal((await displayGrant(closed)).Code,0);
 assert.equal((await displayGrant(fixture({example:false}))).Code,0);
 const bad=fixture();bad.db.mci_vision_media_object[0].RegistrySeal='bad';assert.equal((await displayGrant(bad)).Code,0);
});
test('unsigned browser grant/model and wrong signature never mutate session',async()=>{
 const f=fixture();assert.equal((await f.run({Action:'Grant',AssetId:asset,Model:'invented'})).Code,0);
 assert.equal((await f.grant({owner:'other'})).Code,0);assert.equal((await f.grant({tenant:'other'})).Code,0);
 assert.equal((await f.grant({wallTimeMs:Date.now()-130000})).Code,0);assert.equal(f.db.mci_vision_monitor_session[0].Revision,0);
});
test('grant signs authoritative immutable metadata and rules without exposing signing key',async()=>{
 const f=fixture(),r=await f.grant();assert.equal(r.Code,1,r.Msg);
 const raw=JSON.parse(r.Data.grant);assert.equal(raw.object.sha256,sha);assert.equal(raw.object.size,100);assert.equal(raw.binding.rulesSha256,digest(f.db.mci_vision_monitor_session[0].RulesJson));
 assert.equal(sign('VisionRemoteObject/1\n'+r.Data.grant),r.Data.signature);assert.ok(!JSON.stringify(r).includes(key));
 assert.equal(f.db.mci_vision_monitor_session[0].ResultJson,'null');
});
test('real frame stores original PTS and sanitized projection but does not publish future current statistics',async()=>{
 const f=fixture();await f.grant();const p=f.frame({detections:[{...detection,embedding:[.2],__backend:{secret:'private'},phoneUse:true,helmet:false,behaviorScore:1,subjectName:'unverified'}]});
 const r=await f.run(p);assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.time,1.04);assert.equal(r.Data.result.time,1.04);assert.equal(r.Data.result.formalBehaviorCount,0);assert.equal(r.Data.result.people.length,1);
 assert.ok(!JSON.stringify(r).includes('private'));assert.ok(!JSON.stringify(r).includes('embedding'));assert.ok(!JSON.stringify(r).includes('unverified'));assert.equal(r.Data.result.events.length,0);
 assert.equal(f.db.mci_vision_monitor_session[0].ResultJson,'null');assert.equal(f.db.mci_vision_monitor_frame.length,1);
});
test('same exact signed frame retries read original while conflicting content cannot overwrite',async()=>{
 const f=fixture();await f.grant();const p=f.frame();const a=await f.run(p),b=await f.run(p);assert.deepEqual(b,a);assert.equal(f.db.mci_vision_monitor_frame.length,1);
 assert.equal((await f.run(f.frame({detections:[]}))).Code,0);assert.equal(f.db.mci_vision_monitor_frame.length,1);
});
test('foreign source, owner, tenant, session, model, rules and stale frame are rejected',async()=>{
 for(const change of [{objectId:'other-object-123456'},{sourceSha256:'e'.repeat(64)},{owner:'other'},{tenant:'other'},{session:'other'},{model:'changed'},{rulesSha256:'f'.repeat(64)},{generation:2},{wallTimeMs:Date.now()-130000},{time:1.5},{requestedTime:1.05,time:1.04},{sequence:2},{valid:'true'}]){
  const f=fixture();await f.grant();const r=await f.run(f.frame(change));assert.equal(r.Code,0,JSON.stringify(change));assert.equal(f.db.mci_vision_monitor_frame.length,0);
 }
});
test('new generation invalidates old grant and must restart at sequence one',async()=>{
 const f=fixture();await f.grant();assert.equal((await f.grant({Generation:2,SequenceStart:2})).Code,0);
 assert.equal((await f.grant({Generation:2})).Code,1);assert.equal((await f.run(f.frame())).Code,0);assert.equal((await f.grant()).Code,0);
 assert.equal((await f.run(f.frame({generation:2}))).Code,1);
});
test('frame failure and CAS loss roll back cursor and never leave a partial row',async()=>{
 for(const fail of ['failInsert','failCas']){const f=fixture();await f.grant();const before=clone(f.db);f[fail]();assert.equal((await f.run(f.frame())).Code,0);assert.deepEqual(f.db,before);}
});
test('window reads only same owner/current source/generation and is bounded to 8 rows/30 seconds',async()=>{
 const f=fixture();await f.grant();await f.run(f.frame());
 const p={Action:'ReadWindow',SessionNo:'session-one',Generation:1,FromTime:0,ToTime:10};const r=await f.run(p);assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.frames.length,1);
 assert.equal((await f.run(p,{user:'other'})).Code,0);assert.equal((await f.run({...p,ToTime:31})).Code,0);
 f.db.mci_vision_media_object[0].Sha256='f'.repeat(64);assert.equal((await f.run(p)).Code,0);
});
test('long unobserved gaps cannot manufacture attendance coverage',async()=>{
 const f=fixture();await f.grant();await f.run(f.frame());const r=await f.run(f.frame({sequence:2,requestedTime:20,time:20.04}));assert.equal(r.Code,1,r.Msg);
 assert.equal(r.Data.result.observedSeconds,0);assert.equal(r.Data.result.unknownSeconds,19);assert.equal(r.Data.result.coverage,0);
});
test('registered public object requires backend proof, administrator and matching manifest digest',async()=>{
 const f=fixture();f.db.mci_vision_media_object=[];const p={Action:'RegisterObject',UploadSessionId:objectId,AssetId:asset,ManifestSourceSha256:sha,Duration:100,TimelineStartSeconds:0,IsExample:true,PublicUrl:'https://attacker.example/ignored',BlockHashes:['attacker']};
 assert.equal((await f.run(p)).Code,0);assert.equal(f.proofCalls,0);
 assert.equal((await f.run({...p,ManifestSourceSha256:'0'.repeat(64)},{user:'admin',level:9999})).Code,0);
 f.setProof({PublicReadbackVerified:false});assert.equal((await f.run(p,{user:'admin',level:9999})).Code,0);assert.equal(f.db.mci_vision_media_object.length,0);
 f.setProof({PublicReadbackVerified:true});assert.equal((await f.run(p,{user:'admin',level:9999})).Code,1);assert.equal(f.db.mci_vision_media_object[0].PublicUrl,'https://store.example:1120/public/objects/a.mp4');assert.equal(f.db.mci_vision_media_object[0].BlockBytes,16777216);assert.equal(f.db.mci_vision_media_object[0].BlockHashesJson,JSON.stringify([sha]));
 assert.equal((await f.run(p,{user:'admin',level:9999})).Data.Replayed,true);
 assert.equal((await f.run({...p,Duration:99},{user:'admin',level:9999})).Code,0);
});
test('closed session rejects new frames and grants but permits already saved authorized read',async()=>{
 const f=fixture();await f.grant();await f.run(f.frame());f.db.mci_vision_monitor_session[0].Status='Closed';
 assert.equal((await f.grant({SequenceStart:2})).Code,0);assert.equal((await f.run(f.frame({sequence:2,requestedTime:2,time:2.04}))).Code,0);
 assert.equal((await f.run({Action:'ReadWindow',SessionNo:'session-one',Generation:1,FromTime:0,ToTime:10})).Data.frames.length,1);
});
test('directly edited table rows cannot forge object grants, cursor progress or saved results',async()=>{
 const a=fixture();a.db.mci_vision_media_object[0].PublicUrl='https://attacker.example/a.mp4';assert.equal((await a.grant()).Code,0);
 const b=fixture();await b.grant();let cursor=JSON.parse(b.db.mci_vision_monitor_session[0].TimelineStateJson);cursor.lastSequence=8;b.db.mci_vision_monitor_session[0].TimelineStateJson=JSON.stringify(cursor);assert.equal((await b.grant({SequenceStart:9})).Code,0);
 const c=fixture();await c.grant();await c.run(c.frame());c.db.mci_vision_monitor_frame[0].ResultJson='{"accepted":true,"result":{"people":[]}}';assert.equal((await c.run({Action:'ReadWindow',SessionNo:'session-one',Generation:1,FromTime:0,ToTime:10})).Code,0);assert.equal((await c.run(c.frame({sequence:2,requestedTime:2,time:2.04}))).Code,0);
});
function reviewOf(packet,changes={}){
 const original=JSON.parse(packet.Observation),now=Date.now();
 const frame={...original,action:'ReviewTimeline',sourceCapturedAt:original.wallTimeMs,wallTimeMs:now,completedAt:now,originalObservationSha256:digest(packet.Observation),behaviorJobId:'behavior-fixed-123',behaviorModel:'qwen3-vl:4b-instruct',behaviorDigest:'sha256:'+'1'.repeat(64),behaviorAssurance:'Candidate',validationStatus:'Unvalidated',detections:original.detections.map(d=>({...d,helmet:null,phoneUse:true,photographing:false,behaviorScore:.94})),...changes};
 const raw=JSON.stringify(frame);return {Action:'ReviewTimeline',Observation:raw,Signature:sign(raw)};
}
test('low frequency behavior review binds original JPEG and PTS and never rewrites attendance',async()=>{
 const f=fixture();await f.grant();const packet=f.frame();await f.run(packet);const before=clone(f.db.mci_vision_monitor_frame[0]);
 const r=await f.run(reviewOf(packet));assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.behaviorReview.sourceTime,1.04);assert.equal(r.Data.behaviorReview.assurance,'Candidate');assert.equal(r.Data.behaviorReview.formalBehaviorCount,0);
 const row=f.db.mci_vision_monitor_frame[0];for(const k of ['StateJson','ResultJson','ProjectionSeal','OriginalFrameJson'])assert.equal(row[k],before[k]);assert.equal(f.db.mci_vision_monitor_session[0].ResultJson,'null');
 const read=await f.run({Action:'ReadWindow',SessionNo:'session-one',Generation:1,FromTime:0,ToTime:10});assert.equal(read.Data.frames[0].behaviorReview.detections[0].phoneUse,true);assert.equal(read.Data.frames[0].result.formalBehaviorCount,0);
});
test('review rejects changed identity, source, generation, image, time, original box and fabricated approval',async()=>{
 const changes=[{owner:'other'},{tenant:'other'},{session:'other'},{assetId:'e'.repeat(32)},{objectId:'other'},{sourceSha256:'e'.repeat(64)},{rulesSha256:'e'.repeat(64)},{generation:2},{model:'other'},{imageSha256:'e'.repeat(64)},{originalObservationSha256:'e'.repeat(64)},{time:1.05},{requestedTime:0},{sourceCapturedAt:0},{completedAt:Date.now()+400000},{behaviorAssurance:'Validated'},{validationStatus:'Accepted'},{behaviorJobId:'x'},{behaviorDigest:'invented'},{detections:[{...detection,box:{...detection.box,x:.2},helmet:false,phoneUse:true,photographing:false,behaviorScore:.9}]},{detections:[{...detection,helmet:'false',phoneUse:true,photographing:false,behaviorScore:.9}]}];
 for(const change of changes){const f=fixture();await f.grant();const packet=f.frame();await f.run(packet);const before=clone(f.db);const r=await f.run(reviewOf(packet,change));assert.equal(r.Code,0,JSON.stringify(change));assert.deepEqual(f.db,before);}
});
test('review replay is idempotent, conflicting rerun and direct database edits are rejected',async()=>{
 const f=fixture();await f.grant();const packet=f.frame();await f.run(packet);const request=reviewOf(packet);assert.equal((await f.run(request)).Code,1);const revision=f.db.mci_vision_monitor_session[0].Revision;
 assert.equal((await f.run(request)).Data.replayed,true);assert.equal(f.db.mci_vision_monitor_session[0].Revision,revision);assert.equal((await f.run(reviewOf(packet,{behaviorJobId:'another-job-123'}))).Code,0);
 f.db.mci_vision_monitor_frame[0].ReviewJson='{"assurance":"Validated"}';assert.equal((await f.run({Action:'ReadWindow',SessionNo:'session-one',Generation:1,FromTime:0,ToTime:10})).Code,0);
});
test('disabled rules suppress candidate categories and signature policy is authoritative',async()=>{
 const f=fixture();f.db.mci_vision_monitor_session[0].RulesJson=JSON.stringify(withDefaultMonitoringRules({monitorHelmet:false,monitorPhoneUse:false}));
 const g=await f.grant();assert.deepEqual(JSON.parse(g.Data.grant).reviewPolicy,{enabled:true,helmet:false,phoneUse:false,photographing:true});const packet=f.frame();await f.run(packet);const r=await f.run(reviewOf(packet));assert.equal(r.Code,1,r.Msg);assert.equal(r.Data.behaviorReview.detections[0].phoneUse,null);
 const a=fixture();a.db.mci_vision_monitor_session[0].RulesJson=JSON.stringify(withDefaultMonitoringRules({enableBehavior:false}));const ag=await a.grant();assert.equal(JSON.parse(ag.Data.grant).reviewPolicy.enabled,false);const ap=a.frame();await a.run(ap);assert.equal((await a.run(reviewOf(ap))).Code,0);
});
test('review requires original valid frame and active generation; two CAS updates roll back together',async()=>{
 for(const fail of ['invalid','closed','generation','failCas','failInsert']){const f=fixture();await f.grant();const packet=f.frame({valid:fail!=='invalid'});await f.run(packet);if(fail==='closed')f.db.mci_vision_monitor_session[0].Status='Closed';if(fail==='generation')await f.grant({Generation:2});if(fail.startsWith('fail'))f[fail]();const before=clone(f.db);assert.equal((await f.run(reviewOf(packet))).Code,0,fail);assert.deepEqual(f.db,before);}
});
test('queued candidate may finish inside 600 second TTL, but never after it',async(t)=>{
 const f=fixture();await f.grant();const packet=f.frame();await f.run(packet);const captured=JSON.parse(packet.Observation).wallTimeMs;
 let wall=captured+400000;t.mock.method(Date,'now',()=>wall);assert.equal((await f.run(reviewOf(packet))).Code,1);
 const a=fixture();await a.grant();const original=a.frame();await a.run(original);const source=JSON.parse(original.Observation).wallTimeMs;
 wall=source+600001;const before=clone(a.db);assert.equal((await a.run(reviewOf(original))).Code,0);assert.deepEqual(a.db,before);
});

// 跨语言协议夹具复用同一权威平台模拟，避免另一份签名/封存实现掩盖JSON合同差异。
export {fixture,asset,key,sign,digest,reviewOf,detection};
