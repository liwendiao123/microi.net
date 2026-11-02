import fs from 'node:fs'
import crypto from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
const code=fs.readFileSync(new URL('../engines/platform-vision-edge-relay.js',import.meta.url),'utf8'),AsyncFunction=Object.getPrototypeOf(async function(){}).constructor
function runtime(options={}){
 const cache=new Map(),rows=[];const sha=v=>crypto.createHash('sha256').update(v).digest('hex')
 const common={OsClient:'tenant',SysConfig:{ServerPrivateSettings:{'Vision.Edge.SigningKey':'test-key'.repeat(8)}},Cache:{Set(k,v){cache.set(k,v);return true},Get:k=>cache.get(k)},EncryptHelper:{Sha256Hex:sha},Method:{NewGuid:()=>crypto.randomUUID(),HmacSha256Sign:(v,key)=>crypto.createHmac('sha256',key).update(v).digest('base64'),ProtectApiEngineSecret:v=>{assert.ok(v.length<=262144);return Buffer.from(v).toString('base64')},UnprotectApiEngineSecret:v=>Buffer.from(v,'base64').toString()},FormEngine:{
  GetTableData(table,q){if(table==='mci_vision_profile'){assert.deepEqual(q._Where,[['Enabled','=',1],['IsDefault','=',1]]);return {Code:1,Data:structuredClone(options.profiles||[]),DataCount:(options.profiles||[]).length}}let selected=rows.filter(row=>{const conditions=q._Where||[];if(conditions.some(c=>c[0]==='OR'))return row.State==='Free'||row.ExpiresMs<=Date.now();return conditions.every(c=>c[1]==='='?row[c[0]]===c[2]:c[1]==='>'?row[c[0]]>c[2]:c[1]==='<>'?row[c[0]]!==c[2]:true)});return {Code:1,Data:structuredClone(selected.slice(0,q._PageSize||100))}},
  AddFormData(_,v){rows.push({Id:crypto.randomUUID(),...v});return {Code:1}}
 },Db:{FromSql(sql){const p={};return {AddInParameter(k,v){p[k]=v;return this},ExecuteNonQuery(){const row=rows.find(r=>r.Id===p['@id']&&r.Revision===p['@revision']);if(!row||('@now'in p&&row.ExpiresMs<=p['@now']))return 0;for(const m of sql.matchAll(/`(\w+)`=(@p\d+)/g))row[m[1]]=p[m[2]];row.Revision++;return 1}}}},ApiEngine:{Run(){throw Error('Unexpected backend invocation')}}}
 async function run(action,payload={},user={Id:'owner',Level:1}){return new AsyncFunction('V8',code)({...common,CurrentUser:user,Param:{Action:action,...payload}})}
 if(options.backend)common.ApiEngine.Run=options.backend;
 return {run,rows,cache}
}
test('shared example grants come only from one active default profile and never authorize mutation',async()=>{
 const asset='a'.repeat(32),other='b'.repeat(32),node={Id:'node',Level:9999};
 for(const [Method,Path,granted] of [['GET','/assets/'+asset,true],['POST','/assets/'+asset+'/ticket',true],['POST','/detect',true],['GET','/relay-media/'+asset+'/index.m3u8',true],['DELETE','/assets/'+asset,false],['POST','/uploads',false]]){
  const r=runtime({profiles:[{Id:'default',ExampleVideosJson:JSON.stringify([{id:asset,name:'explicit example'}])}]});await r.run('NodeRegister',{},node);
  const submitted=await r.run('Submit',{Method,Path,RequestId:'example-request',Actor:{Id:'admin',ReadOnlyExampleAssetIds:[other]},Payload:{ReadOnlyExampleAssetIds:[other]}},{Id:'viewer',Level:1});assert.equal(submitted.Code,1);
  const claimed=(await r.run('NodeClaim',{},node)).Data.Jobs[0];assert.equal(claimed.Actor.Id,'viewer');assert.deepEqual(claimed.Actor.ReadOnlyExampleAssetIds,granted?[asset]:[]);
 }
 for(const profiles of [[],[{Id:'1',ExampleVideosJson:'not-json'}],[{Id:'1',ExampleVideosJson:'[]'},{Id:'2',ExampleVideosJson:'[]'}],[{Id:'1',ExampleVideosJson:JSON.stringify([{id:asset,name:'ok'},{id:asset,name:'duplicate'}])}]]){
  const r=runtime({profiles});await r.run('NodeRegister',{},node);await r.run('Submit',{Method:'GET',Path:'/assets/'+asset,RequestId:'no-grant-request'});
  assert.deepEqual((await r.run('NodeClaim',{},node)).Data.Jobs[0].Actor.ReadOnlyExampleAssetIds,[]);
 }
});
test('media ticket does not renew a shared example grant after administrator revocation',async()=>{
 const asset='a'.repeat(32),options={profiles:[{Id:'default',ExampleVideosJson:JSON.stringify([{id:asset,name:'example'}])}]},r=runtime(options),node={Id:'node',Level:9999};
 await r.run('NodeRegister',{},node);const started=await r.run('Submit',{Method:'POST',Path:'/assets/'+asset+'/ticket',RequestId:'example-ticket'});
 const job=(await r.run('NodeClaim',{},node)).Data.Jobs[0];await r.run('NodeComplete',{...job,Response:{Status:200,Body:{path:'/playback/'+asset}}},node);
 const response=await r.run('Read',{JobNo:started.Data.JobNo});const Ticket=new URL(response.Data.Response.Body.path,'https://tenant').searchParams.get('Ticket');
 options.profiles[0].ExampleVideosJson='[]';assert.equal((await r.run('MediaSubmit',{Ticket,Resource:'index.m3u8',RequestId:'revoked-example'},{})).Code,1);
 assert.deepEqual((await r.run('NodeClaim',{},node)).Data.Jobs[0].Actor.ReadOnlyExampleAssetIds,[]);
});
test('匿名/普通用户不能领取节点请求，任意代理路径被拒绝',async()=>{const r=runtime();assert.equal((await r.run('Status',{},{})).Code,0);assert.equal((await r.run('NodeRegister')).Code,0);await r.run('NodeRegister',{}, {Id:'node',Level:9999});for(const Path of ['https://evil/','/gateway/guess/camera/index.m3u8','/assets/../../secret','/detect?token=x'])assert.equal((await r.run('Submit',{Method:'GET',Path,RequestId:'request-123'})).Code,0)})
test('请求归属、幂等内容和领取围栏，重复读取保持一致',async()=>{const r=runtime(),node={Id:'node',Level:9999};await r.run('NodeRegister',{},node);const input={Method:'GET',Path:'/assets',RequestId:'request-123'};const first=await r.run('Submit',input);assert.equal(first.Code,1);assert.equal((await r.run('Submit',input)).Data.JobNo,first.Data.JobNo);assert.equal((await r.run('Submit',{...input,Path:'/imports'})).Code,0);assert.equal((await r.run('Read',{JobNo:first.Data.JobNo},{Id:'other'})).Code,0);const claimed=(await r.run('NodeClaim',{},node)).Data.Jobs[0];assert.equal((await r.run('NodeComplete',{JobNo:claimed.JobNo,ClaimNo:'stale',Response:{Status:200}},node)).Code,0);await r.run('NodeComplete',{...claimed,Response:{Status:200,Body:[{id:'private'}]}},node);const a=await r.run('Read',{JobNo:claimed.JobNo});assert.equal(a.Data.Response.Body[0].id,'private');assert.deepEqual(await r.run('Read',{JobNo:claimed.JobNo}),a);assert.equal(r.rows.filter(x=>x.State!=='Free').length,0)})
test('媒体票据不能读取识别任务并绕过人员特征清理',async()=>{const r=runtime(),node={Id:'node',Level:9999};await r.run('NodeRegister',{},node);const detect=await r.run('Submit',{Method:'POST',Path:'/detect',Payload:{identity:true},RequestId:'request-detect'});const t=await r.run('Submit',{Method:'POST',Path:'/assets/'+'a'.repeat(32)+'/ticket',RequestId:'request-ticket'});for(const job of (await r.run('NodeClaim',{},node)).Data.Jobs)if(job.JobNo===t.Data.JobNo)await r.run('NodeComplete',{...job,Response:{Status:200,Body:{path:'/playback/private'}}},node);const ticketResponse=await r.run('Read',{JobNo:t.Data.JobNo}),ticket=new URL(ticketResponse.Data.Response.Body.path,'https://tenant').searchParams.get('Ticket');assert.equal((await r.run('MediaRead',{Ticket:ticket,JobNo:detect.Data.JobNo},{})).Code,0)})
test('大帧加密分片往返，独占通道和过期槽位可回收',async()=>{const r=runtime(),node={Id:'node',Level:9999};await r.run('NodeRegister',{},node);let a=await r.run('Submit',{Method:'POST',Path:'/detect',Payload:{image:'a'.repeat(900000),name:'中文'},RequestId:'large-request'});assert.equal(a.Code,1);assert.equal((await r.run('Submit',{Method:'POST',Path:'/detect',RequestId:'busy-request'})).Code,0);const claim=(await r.run('NodeClaim',{},node)).Data.Jobs[0];assert.equal(claim.Payload.image.length,900000);assert.equal(claim.Payload.name,'中文');r.rows.find(row=>row.JobNo===a.Data.JobNo).ExpiresMs=0;a=await r.run('Submit',{Method:'POST',Path:'/detect',RequestId:'next-request'});assert.equal(a.Code,1)})
test('暂停取消释放独占槽位，跨用户取消和迟到完成均被拒绝',async()=>{const r=runtime(),node={Id:'node',Level:9999};await r.run('NodeRegister',{},node);const job=(await r.run('Submit',{Method:'POST',Path:'/detect',RequestId:'cancel-request'})).Data,claim=(await r.run('NodeClaim',{},node)).Data.Jobs[0];assert.equal((await r.run('Cancel',{JobNo:job.JobNo},{Id:'other'})).Code,0);assert.equal((await r.run('Cancel',{JobNo:job.JobNo})).Code,1);assert.equal((await r.run('Submit',{Method:'POST',Path:'/detect',RequestId:'resume-request'})).Code,1);assert.equal((await r.run('NodeComplete',{...claim,Response:{Status:200,Body:{}}},node)).Code,0);});

const sign=v=>crypto.createHmac('sha256','test-key'.repeat(8)).update(v).digest('base64');
test('behavior queue admits exact POST/GET/DELETE routes and rejects malformed or extra paths',async()=>{
 const r=runtime(),node={Id:'node',Level:9999},id='a'.repeat(32);await r.run('NodeRegister',{},node);let index=0;
 for(const [Method,Path] of [['POST','/behavior-jobs'],['GET','/behavior-jobs/'+id],['DELETE','/behavior-jobs/'+id]]){const response=await r.run('Submit',{Method,Path,RequestId:'allowed-job-'+index++});assert.equal(response.Code,1,response.Msg);}
 for(const [Method,Path] of [['GET','/behavior-jobs'],['DELETE','/behavior-jobs'],['POST','/behavior-jobs/'+id],['GET','/behavior-jobs/'+id+'?owner=other'],['GET','/behavior-jobs/../detect'],['GET','/behavior-jobs/123'],['PUT','/behavior-jobs/'+id]])assert.equal((await r.run('Submit',{Method,Path,RequestId:'rejected-job-'+index++})).Code,0);
});
function captureFixture(){
 const payload={session:'s1',sequence:1,time:4,identity:true,captureFaces:true,consent:true};
 const observation={...payload,owner:'owner',tenant:'tenant',valid:true,frameId:'a'.repeat(32),imageSha256:'b'.repeat(64),detections:[{label:'person',box:{x:.1,y:.1,w:.5,h:.8},faceBox:{x:.2,y:.2,w:.2,h:.2}}]};
 const packet={...observation,action:'CaptureFaces',faces:[{index:0,faceBox:{x:.21,y:.2,w:.2,h:.2}}]};delete packet.detections;
 const task=(Action,packet)=>({Action,Observation:JSON.stringify(packet),Signature:sign(JSON.stringify(packet))});
 return {payload,observation,packet,body(){return {observation:JSON.stringify(observation),signature:sign(JSON.stringify(observation)),reviewFrameId:observation.frameId,__backend:[task('MatchFaces',{owner:'owner',tenant:'tenant',action:'MatchFaces',consent:true}),task('CaptureFaces',packet)]}}};
}
async function deliver(r,f,body=f.body()){
 const node={Id:'node',Level:9999};await r.run('NodeRegister',{},node);
 const submitted=await r.run('Submit',{Method:'POST',Path:'/detect',Payload:f.payload,RequestId:'capture-frame'});assert.equal(submitted.Code,1);
 const claim=(await r.run('NodeClaim',{},node)).Data.Jobs[0];await r.run('NodeComplete',{...claim,Response:{Status:200,Body:body}},node);return r.run('Read',{JobNo:claim.JobNo});
}
test('dual private actions keep employee/gallery identities separate and re-sign only public matches',async()=>{
 const calls=[],r=runtime({backend:(engine,p)=>{calls.push(engine);assert.equal(sign(p.Observation),p.Signature);return {Code:1,Data:{Matches:[p.Action==='CaptureFaces'?{index:0,gallerySubjectId:'gallery-1',gallerySubjectName:'命名对象',subjectId:'must-not-overwrite',cropBase64:'private'}:{index:0,subjectId:'employee-1',subjectName:'员工',identityQuality:1,gallerySubjectName:'must-not-overwrite'}],samplesAdded:1}}}}),f=captureFixture();
 const reply=await deliver(r,f);assert.equal(reply.Code,1,reply.Msg);const body=reply.Data.Response.Body,frame=JSON.parse(body.observation);
 assert.deepEqual(calls,['platform-vision-monitor','platform-vision-runtime']);assert.equal(body.signature,sign(body.observation));assert.equal(frame.detections[0].subjectId,'employee-1');assert.equal(frame.detections[0].gallerySubjectName,'命名对象');assert.equal(frame.samplesAdded,1);assert.equal(body.samplesAdded,1);assert.equal(body.__backend,undefined);assert.ok(!JSON.stringify(body).includes('cropBase64'));
});
test('tampered original frame is never re-signed by the relay',async()=>{
 let invoked=0;const r=runtime({backend:()=>{invoked++;return {Code:1,Data:{}}}}),f=captureFixture(),body=f.body();body.signature='bad';const reply=await deliver(r,f,body);assert.equal(reply.Code,0);assert.equal(invoked,0);
});
test('independent archive failure strips private payload and preserves the verified person observation',async()=>{
 const f=captureFixture(),r=runtime({backend:(_,p,...rest)=>{assert.equal(rest.length,0,'archive must never share outer transaction');if(p.Action==='MatchFaces')return {Code:1,Data:{Matches:[]}};return {Code:0,Msg:'private provider details',DataAppend:{CaptureFailure:{Protocol:'VisionCaptureFailure/1',Kind:'Operational'}}}}});const reply=await deliver(r,f);assert.equal(reply.Code,1);const body=reply.Data.Response.Body,frame=JSON.parse(body.observation);assert.equal(body.captureStatus,'Failed');assert.equal(frame.samplesAdded,0);assert.equal(frame.detections.length,1);assert.equal(body.signature,sign(body.observation));assert.equal(body.__backend,undefined);assert.ok(!JSON.stringify(body).includes('private provider details'));
});
test('archive security, unclassified and exception failures are never converted to a successful person frame',async()=>{
 for(const mode of ['unclassified','rejected','protocol','auth','exception']){
  const f=captureFixture(),r=runtime({backend:(_,p)=>{if(p.Action==='MatchFaces')return {Code:1,Data:{Matches:[]}};if(mode==='exception')throw Error('private provider details');return {Code:mode==='auth'?1001:0,Msg:'private provider details',DataAppend:mode==='unclassified'?{}:{CaptureFailure:{Protocol:mode==='protocol'?'other':'VisionCaptureFailure/1',Kind:mode==='rejected'?'Rejected':'Operational'}}}}});
  const reply=await deliver(r,f);assert.equal(reply.Code,0,mode);assert.ok(!JSON.stringify(reply).includes('private provider details'));assert.ok(!JSON.stringify(reply).includes('cropBase64'));
 }
});
test('capture binding rejects changed frame/index/region and accepts a bounded ROI-only face',async()=>{
 for(const change of [f=>f.packet.frameId='c'.repeat(32),f=>f.packet.faces[0].index=3,f=>f.packet.faces[0].faceBox.x=.7,f=>f.packet.faces[0].faceBox.w=-1]){
  const f=captureFixture();change(f);let captures=0;const r=runtime({backend:(_,p)=>{if(p.Action==='CaptureFaces')captures++;return {Code:1,Data:{Matches:[]}}}});assert.equal((await deliver(r,f)).Code,0);assert.equal(captures,0);
 }
 const f=captureFixture();delete f.observation.detections[0].faceBox;const r=runtime({backend:()=>({Code:1,Data:{Matches:[],samplesAdded:0}})});assert.equal((await deliver(r,f)).Code,1);
 const bad=captureFixture();delete bad.observation.detections[0].faceBox;bad.packet.faces[0].faceBox={x:.2,y:.76,w:.2,h:.2};assert.equal((await deliver(runtime({backend:()=>({Code:1,Data:{Matches:[]}})}),bad)).Code,0);
});
