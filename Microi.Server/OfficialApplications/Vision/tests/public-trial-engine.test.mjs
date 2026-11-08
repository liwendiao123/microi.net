// 纯V8合同夹具：共享cache/DB/节点均假实现，不执行HTTP、模型或远端写入。
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import crypto from 'node:crypto'
const source=fs.readFileSync(new URL('../engines/platform-vision-public-trial.js',import.meta.url),'utf8')
const KEY='fixture-only-public-trial-signing-key'.repeat(2)
const mac=raw=>crypto.createHmac('sha256',KEY).update(raw).digest('base64')
const sha=raw=>crypto.createHash('sha256').update(String(raw)).digest('hex')
function fixture(){
 let now=1794050000000,counter=0,ip='192.0.2.123',enabled=1,badSignature=false,nodeResult=null
 const cache=new Map(),hashes=new Map(),calls=[]
 const row={AssetId:'a'.repeat(32),ObjectId:'public-fixture',StorageBindingHash:'b'.repeat(64),PublicUrl:'https://backup.example.invalid/bucket/public/video.mp4',Bytes:1000,Sha256:'c'.repeat(64),BlockBytes:1048576,BlockHashesJson:JSON.stringify(['c'.repeat(64)]),Duration:30,TimelineStartSeconds:0,Status:'Ready',IsExample:1,UserId:'private-owner-not-for-browser'}
 const seal=()=>mac('VisionMediaRegistry/1\n'+JSON.stringify(['itdos',String(row.UserId),String(row.AssetId),String(row.ObjectId),String(row.StorageBindingHash),String(row.PublicUrl),Number(row.Bytes),String(row.Sha256),Number(row.BlockBytes),String(row.BlockHashesJson),Number(row.Duration),Number(row.TimelineStartSeconds),String(row.Status),Number(row.IsExample)]))
 row.RegistrySeal=seal()
 const V8={OsClient:'iTdos',CurrentUser:{},Param:{},DbTrans:{},SysConfig:{FileServerBak:'https://backup.example.invalid',VisionEdgePublicBase:'https://node.example.invalid/vision-edge',ServerPrivateSettings:{'Vision.Edge.SigningKey':KEY}},
  EncryptHelper:{Sha256Hex:sha},Method:{NewGuid:()=>String(++counter).padStart(32,'0'),HmacSha256Sign:mac,ProtectApiEngineSecret:raw=>'fixture-sealed:'+raw,UnprotectApiEngineSecret:raw=>raw.replace(/^fixture-sealed:/,''),GetClientIP:()=>({Code:1,Data:ip})},
  Cache:{Get:key=>cache.get(key)||'',Set:(key,value)=>{cache.set(key,value);return true},Expire:()=>true,
   HashIncrement:(key,field,amount)=>{const id=key+':'+field,v=Number(hashes.get(id)||0)+amount;hashes.set(id,v);return v},HashGet:(key,field)=>hashes.get(key+':'+field),HashSet:(key,field,value)=>{const k=key+':'+field,old=hashes.has(k);hashes.set(k,value);return !old}},
  FormEngine:{GetTableData:(table,query)=>{assert(query._PageIndex===1);if(table==='mci_vision_profile')return {Code:1,DataCount:1,Data:[{Id:'fixture-profile',Enabled:1,IsDefault:1,EnablePublicTrial:enabled,ExampleVideosJson:JSON.stringify([{id:row.AssetId,name:'已授权公开示例'}])}]};assert.equal(table,'mci_vision_media_object');return {Code:1,Data:[row],DataCount:1}}},
  Http:{PostResponseAsync:async options=>{
   assert.equal(options.Url,'https://node.example.invalid/vision-edge/public-trial')
   const envelope=options.PostParam;assert.equal(envelope.signature,mac('VisionPublicTrialRequest/1\n'+envelope.request))
   const request=JSON.parse(envelope.request);calls.push(request)
   let result=request.action==='Capabilities'?{personLocationsReady:true,anonymousTrial:true}:{id:'d'.repeat(32),status:'Running',session:request.session,source:'camera',generation:1,sequence:1,sourceTime:1,imageSha256:'e'.repeat(64),nativeDrained:false,privatePassword:'must-not-leave'}
   if(request.action==='Close')result={closed:true,nativeDrained:true}
   if(nodeResult)result={...result,...nodeResult}
   const response=JSON.stringify({protocol:'VisionPublicTrialResult/1',tenant:'itdos',session:request.session,requestId:request.requestId,wallTimeMs:now,result})
   return {StatusCode:200,Content:JSON.stringify({response,signature:badSignature?'A'.repeat(43)+'=':mac('VisionPublicTrialResult/1\n'+response)})}
  }}
 }
 return {row,calls,cache,hashes,seal,V8,result:value=>nodeResult=value,enabled:value=>enabled=value,ip:value=>ip=value,badSignature:()=>badSignature=true,tick:ms=>now+=ms,
  run:async p=>{V8.Param=p;return await vm.runInNewContext('(async function(){'+source+'\n})()',{V8,Date:{now:()=>now},console:{log:()=>{}}},{timeout:1000})}}
}
const frame=ticket=>({Action:'Frame',Ticket:ticket,Image:'fixture-encoded-image',Time:1,Sequence:1,RequestId:'f'.repeat(32)})
test('authorized examples have separate bounded opens while camera and aggregate limits remain enforced',async()=>{
 const f=fixture(),openCamera=()=>f.run({Action:'Open',SourceKind:'Camera'}),openExample=()=>f.run({Action:'Open',SourceKind:'Example',ExampleId:f.row.AssetId});
 for(let i=0;i<6;i++)assert.equal((await openCamera()).Code,1);
 for(let i=0;i<6;i++)assert.equal((await openExample()).Code,1);
 assert.equal((await openCamera()).Code,429);assert.equal((await openExample()).Code,429);
 f.row.AssetId='b'.repeat(32);f.row.RegistrySeal=f.seal();
 assert.equal((await openExample()).Code,1);
 assert.equal((await f.run({Action:'Open',SourceKind:'Example',ExampleId:'c'.repeat(32)})).Code,0);
});
test('different authorized catalog sources cannot bypass the aggregate open budget',async()=>{
 const f=fixture();
 for(let source=0;source<10;source++){
  f.row.AssetId=source.toString(16).padStart(32,'0');f.row.RegistrySeal=f.seal();
  for(let i=0;i<6;i++)assert.equal((await f.run({Action:'Open',SourceKind:'Example',ExampleId:f.row.AssetId})).Code,1);
 }
 f.row.AssetId='f'.repeat(32);f.row.RegistrySeal=f.seal();
 assert.equal((await f.run({Action:'Open',SourceKind:'Example',ExampleId:f.row.AssetId})).Code,429);
});
test('realtime lease is a short signed display scope, not a user token or private-media grant',async()=>{
 const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'});
 const result=await f.run({Action:'GrantRealtime',Ticket:open.Data.ticket});assert.equal(result.Code,1);
 const value=result.Data,grant=JSON.parse(value.grant);assert.equal(value.signature,mac('VisionRealtimeGrant/1\n'+value.grant));assert.equal(grant.protocol,'VisionRealtimeGrant/1');assert.equal(grant.tenant,'itdos');assert.equal(grant.session,open.Data.session);assert.equal(grant.source,'camera');assert.equal(grant.expiresAtMs-grant.issuedAtMs,30000);assert.equal(grant.maxFrames,1200);assert.equal(grant.minIntervalMs,200);assert.equal(grant.maxLongEdge,1280);
 assert.equal(f.calls.length,0);assert(!JSON.stringify(value).includes(KEY));assert(!JSON.stringify(value).includes('authorization'));
});
test('realtime renewal rechecks policy and IP and cannot override target, model or source',async()=>{
 const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'}),Ticket=open.Data.ticket;
 for(const change of [{source:'private'},{endpoint:'https://other.example'},{maxFrames:999999},{minIntervalMs:0},{identity:true}])assert.equal((await f.run({Action:'GrantRealtime',Ticket,...change})).Code,0);
 f.enabled(0);assert.equal((await f.run({Action:'GrantRealtime',Ticket})).DataAppend.TrialError,'TrialNotEnabled');f.enabled(1);f.ip('192.0.2.124');assert.equal((await f.run({Action:'GrantRealtime',Ticket})).DataAppend.TrialError,'TrialTicketExpired');assert.equal(f.calls.length,0);
});

test('explicit desktop lease preserves native 1080 pixels without granting a larger arbitrary scope',async()=>{
 const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'}),Ticket=open.Data.ticket;
 const result=await f.run({Action:'GrantRealtime',Ticket,MaxLongEdge:1920});assert.equal(result.Code,1);
 assert.equal(JSON.parse(result.Data.grant).maxLongEdge,1920);assert.equal(result.Data.maxLongEdge,1920);
 for(const MaxLongEdge of [640,4096,'1920',true])assert.equal((await f.run({Action:'GrantRealtime',Ticket,MaxLongEdge})).Code,0);
});
test('realtime lease expires with its original ticket and cannot renew after Close',async()=>{
 const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'}),Ticket=open.Data.ticket;
 f.tick(290001);const result=await f.run({Action:'GrantRealtime',Ticket});assert.equal(result.Code,1);const grant=JSON.parse(result.Data.grant);assert.equal(grant.expiresAtMs,open.Data.expiresAtMs);
 await f.run({Action:'Close',Ticket});assert.equal((await f.run({Action:'GrantRealtime',Ticket})).Code,0);
});
// Exact DefaultParam/Core projection, not an invented identity or a real HTTP run.
// ApiEngineScriptParameters.Copy removes _CurrentUser/_McpDebug*, but keeps these.
const httpParam=payload=>({...payload,ApiEngineKey:'platform-vision-public-trial',ApiAddress:'/apiengine/platform-vision-public-trial',OsClient:'iTdos',_InvokeType:'Client',_HttpMethod:'POST',_RequestPath:'/apiengine/platform-vision-public-trial',_RequestScheme:'https',_RequestHost:'api.example.invalid',_RequestPathBase:'',_ContentType:'application/json',_RawBody:JSON.stringify(payload)})

test('DefaultParam HTTP metadata does not become unknown Bootstrap business input',async()=>{
 const f=fixture(),param=httpParam({Action:'Bootstrap'}),before=JSON.stringify(param),value=await f.run(param)
 assert.equal(value.Code,1);assert.equal(f.calls.length,1);assert.equal(JSON.stringify(param),before)
 assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0].payload)),{})
})

test('all six actions accept exact HTTP routing metadata without forwarding it to node',async()=>{
 const f=fixture(),run=p=>f.run({...httpParam(p),_DeviceId:'fixture-did',_RouteValues:{},_RequestApiEngineKey:'platform-vision-public-trial'})
 assert.equal((await run({Action:'Bootstrap'})).Code,1)
 const open=await run({Action:'Open',SourceKind:'Camera'});assert.equal(open.Code,1)
 const request=frame(open.Data.ticket);assert.equal((await run(request)).Code,1)
 for(const Action of ['Read','Cancel'])assert.equal((await run({Action,Ticket:open.Data.ticket,JobId:'d'.repeat(32)})).Code,1)
 assert.equal((await run({Action:'Close',Ticket:open.Data.ticket})).Code,1)
 for(const request of f.calls)for(const key of ['ApiEngineKey','OsClient','_RawBody','_DeviceId','_InvokeType'])assert(!Object.hasOwn(request.payload,key))
})

test('ApiEngineParam empty defaults and direct MCP core routing are explicitly bounded',async()=>{
 const f=fixture(),value=await f.run({Action:'Bootstrap',ApiEngineKey:'platform-vision-public-trial',OsClient:'iTdos',_InvokeType:'Server',Id:null,LockKey:null,ApiRoutes:null,ApiKey:null,ApiAddress:null,_Lang:'cn',_FilesByteBase64:{}})
 assert.equal(value.Code,1);assert.equal(f.calls.length,1)
})

test('known transport names cannot change tenant, target or carry file/route payloads',async()=>{
 for(const change of [{OsClient:'other-tenant'},{ApiEngineKey:'private-engine'},{ApiAddress:'/private-engine'},{_RequestApiEngineKey:'private-engine'},{ApiKey:'private-engine'},{Id:'business-id'},{LockKey:'custom-lock'},{ApiRoutes:'/other'},{_FilesByteBase64:{file:'fixture-image'}},{_FilesByteBase64:'{"file":"fixture-image"}'},{_FilesByteBase64:'malformed-json'},{_FilesByteBase64:'null'},{_RouteValues:{SourceKind:'Private'}},{_InvokeType:'Background'}]){
  const f=fixture(),value=await f.run({...httpParam({Action:'Bootstrap'}),...change});assert.equal(value.Code,0,JSON.stringify(Object.keys(change)));assert.equal(f.calls.length,0)
 }
})

test('unknown business and underscore keys remain rejected with valid HTTP metadata',async()=>{
 for(const change of [{model:'override'},{owner:'other'},{_Anything:'ignored?'},{_TrustedServerInvocation:true},{_CurrentUser:{Id:'forged'}},{osclient:'other'},{apiEngineKey:'private-engine'}]){
  const f=fixture(),value=await f.run({...httpParam({Action:'Bootstrap'}),...change});assert.equal(value.Code,0);assert.equal(f.calls.length,0)
 }
})

test('observed MCP legacy TestParam1 is a bounded discarded scalar, not an action source',async()=>{
 for(const debug of [null,'fixture-legacy-debug','x'.repeat(200),true,false,0,42.5,'{"Action":"Open","SourceKind":"Camera"}']){
  const f=fixture(),value=await f.run({Action:'Bootstrap',OsClient:'iTdos',ApiEngineKey:'platform-vision-public-trial',_InvokeType:'Server',TestParam1:debug})
  assert.equal(value.Code,1);assert.equal(f.calls.length,1);assert.equal(f.calls[0].action,'Capabilities');assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0].payload)),{})
  assert(!JSON.stringify(value).includes('fixture-legacy-debug'))
 }
})

test('legacy TestParam1 rejects objects, arrays, oversized strings and unrelated debug names',async()=>{
 for(const change of [{TestParam1:{}},{TestParam1:[]},{TestParam1:'x'.repeat(201)},{TestParam2:'fixture-legacy-debug'},{_TestParam1:'fixture-legacy-debug'}]){
  const f=fixture(),value=await f.run({...httpParam({Action:'Bootstrap'}),...change});assert.equal(value.Code,0);assert.equal(f.calls.length,0)
 }
})
test('trial is opt-in and disabled install cannot touch node or private tables',async()=>{
 const f=fixture();f.enabled(0);const value=await f.run({Action:'Bootstrap'});assert.equal(value.Code,0);assert.equal(value.DataAppend.TrialError,'TrialNotEnabled');assert.equal(f.calls.length,0)
})
test('anonymous Bootstrap only returns explicitly sealed BackupPublic whitelist rows',async()=>{
 const f=fixture(),value=await f.run({Action:'Bootstrap'});assert.equal(value.Code,1);assert.equal(value.Data.examples.length,1);const raw=JSON.stringify(value);assert(!raw.includes(KEY));assert(!raw.includes(f.row.UserId));assert(!raw.includes(f.row.RegistrySeal))
 f.row.PublicUrl='https://primary.example.invalid/private/video.mp4';f.row.RegistrySeal=f.seal();assert.equal((await f.run({Action:'Bootstrap'})).Data.examples.length,0)
})
test('bad seal, private row and nonReady rows do not become public by supplied id',async()=>{
 for(const change of [{RegistrySeal:'tampered'},{IsExample:0},{Status:'Receiving'}]){const f=fixture();Object.assign(f.row,change);const value=await f.run({Action:'Bootstrap'});assert.equal(value.Data.examples.length,0);const open=await f.run({Action:'Open',SourceKind:'Example',ExampleId:f.row.AssetId});assert.equal(open.Code,0)}
})
test('bounded camera ticket is separate from ordinary user and node proof never goes to browser',async()=>{
 const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'});assert.equal(open.Code,1);assert.match(open.Data.ticket,/^[a-f0-9]{64}$/)
 const value=await f.run(frame(open.Data.ticket));assert.equal(value.Code,1);assert.equal(f.calls.at(-1).payload.source,'camera');assert.equal(f.calls.at(-1).requestId,'f'.repeat(32));assert(!JSON.stringify(value).includes('signature'));assert(!JSON.stringify(value).includes('privatePassword'))
})
test('ticket belongs to original source and IP, forged option and source overrides reject',async()=>{
 const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'}),request=frame(open.Data.ticket)
 assert.equal((await f.run({...request,model:'override'})).Code,0)
 assert.equal((await f.run({...request,source:'private'})).Code,0)
 f.ip('192.0.2.124');assert.equal((await f.run(request)).DataAppend.TrialError,'TrialTicketExpired');assert.equal(f.calls.length,0)
})
test('same request is idempotent but changing image cannot reuse original receipt',async()=>{
 const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'}),request=frame(open.Data.ticket)
 const a=await f.run(request),b=await f.run(request);assert.equal(a.Data.id,b.Data.id);assert.equal(f.calls.length,1)
 assert.equal((await f.run({...request,Image:'other-frame'})).DataAppend.TrialError,'TrialRequestChanged')
})
test('HashSet overwrite false is valid and second frame respects wall cadence',async()=>{
 const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'}),request=frame(open.Data.ticket)
 await f.run(request);assert.equal((await f.run({...request,Sequence:2,RequestId:'1'.repeat(32)})).Code,429)
 f.tick(2100);assert.equal((await f.run({...request,Sequence:2,RequestId:'2'.repeat(32)})).Code,1)
})
test('short ticket expiry, Close and opt-in revocation immediately fail closed',async()=>{
 const f=fixture(),a=await f.run({Action:'Open',SourceKind:'Camera'});f.tick(300001);assert.equal((await f.run(frame(a.Data.ticket))).Code,0)
 const b=await f.run({Action:'Open',SourceKind:'Camera'});await f.run({Action:'Close',Ticket:b.Data.ticket});assert.equal((await f.run(frame(b.Data.ticket))).Code,0)
 const c=await f.run({Action:'Open',SourceKind:'Camera'});f.enabled(0);assert.equal((await f.run(frame(c.Data.ticket))).DataAppend.TrialError,'TrialNotEnabled')
})
test('Open window budget and tampered signed node result are rejected',async()=>{
 const f=fixture();for(let i=0;i<6;i++)assert.equal((await f.run({Action:'Open',SourceKind:'Camera'})).Code,1)
 assert.equal((await f.run({Action:'Open',SourceKind:'Camera'})).Code,429)
 const other=fixture();other.badSignature();assert.equal((await other.run({Action:'Bootstrap'})).DataAppend.TrialError,'TrialNodeProofRejected')
})
test('Bootstrap limits apply before catalog DB and node calls',async()=>{
 const f=fixture(),original=f.V8.FormEngine.GetTableData;let reads=0;
 f.V8.FormEngine.GetTableData=(...args)=>{reads++;return original(...args)}
 for(let i=0;i<6;i++)assert.equal((await f.run({Action:'Bootstrap'})).Code,1)
 const prior=reads;assert.equal((await f.run({Action:'Bootstrap'})).Code,429);assert.equal(reads,prior);assert.equal(f.calls.length,6)
})
test('Close remains idempotent until native drain while closed tickets cannot submit frames',async()=>{
 const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'}),Ticket=open.Data.ticket
 f.result({nativeDrained:false});assert.equal((await f.run({Action:'Close',Ticket})).Data.nativeDrained,false)
 assert.equal((await f.run(frame(Ticket))).Code,0)
 f.result({nativeDrained:true});const again=await f.run({Action:'Close',Ticket})
 assert.equal(again.Code,1);assert.equal(again.Data.nativeDrained,true)
})
test('expired ticket has only a bounded cleanup grace without renewed inference or scope changes',async()=>{
 const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'}),Ticket=open.Data.ticket
 f.tick(300001);assert.equal((await f.run(frame(Ticket))).Code,0)
 assert.equal((await f.run({Action:'Close',Ticket})).Code,1)
 f.ip('192.0.2.124');assert.equal((await f.run({Action:'Close',Ticket})).Code,0)
 f.ip('192.0.2.123');f.tick(120000);assert.equal((await f.run({Action:'Close',Ticket})).Code,0)
})
test('signed current-frame tracking projects real ids and face boxes without internal scope or diagnostics',async()=>{
 const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'}),box={x:.1,y:.2,w:.2,h:.3}
 f.result({status:'Completed',result:{width:640,height:360,valid:true,people:[{id:'a'.repeat(20),trackId:'a'.repeat(20),box,faceBox:{x:.12,y:.21,w:.05,h:.05},score:.9}],tracking:{algorithm:'OpenCV/9',personCountKnown:true,faceCountKnown:true,personReason:'Tracking',faceReason:'Tracking',continuity:'Tracked',labelScope:'SessionFrameTracking',owner:'private-owner',observation:'private-signed-body'}}})
 const value=await f.run(frame(open.Data.ticket));assert.equal(value.Code,1)
 assert.equal(value.Data.result.people[0].trackId,'a'.repeat(20));assert.equal(value.Data.result.people[0].faceBox.x,.12)
 assert.equal(value.Data.result.tracking.continuity,'Tracked');assert(!JSON.stringify(value).includes('private-owner'));assert(!JSON.stringify(value).includes('private-signed-body'))
})
test('policy revocation immediately blocks reads but cannot prevent original ticket cleanup',async()=>{
 const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'}),Ticket=open.Data.ticket
 f.enabled(0);assert.equal((await f.run({Action:'Read',Ticket,JobId:'d'.repeat(32)})).DataAppend.TrialError,'TrialNotEnabled')
 f.V8.FormEngine.GetTableData=()=>{throw Error('catalog offline')}
 f.result({result:{people:[],private:'must-not-leave-cleanup'}})
 const cancelled=await f.run({Action:'Cancel',Ticket,JobId:'d'.repeat(32)})
 assert.equal(cancelled.Code,1);assert(!Object.hasOwn(cancelled.Data,'result'))
 assert.equal((await f.run({Action:'Close',Ticket})).Code,1)
 f.ip('192.0.2.124');assert.equal((await f.run({Action:'Close',Ticket})).Code,0)
})
test('actual Python tracking-service outputs survive the Managed projection without invented fields',async()=>{
 const contract=JSON.parse(fs.readFileSync(new URL('./fixtures/public-trial-python-contract.json',import.meta.url),'utf8'))
 assert.equal(contract.modelInferenceExecuted,false);assert.equal(contract.realOpenCvKcfExecuted,true)
 for(const sample of contract.samples){
  const f=fixture(),open=await f.run({Action:'Open',SourceKind:'Camera'});f.result(sample.nodeResult)
  const projected=await f.run(frame(open.Data.ticket));assert.equal(projected.Code,1)
  const a=sample.nodeResult.result,b=projected.Data.result
  assert.equal(b.tracking.continuity,a.tracking.continuity);assert.equal(b.tracking.labelScope,a.tracking.labelScope)
  assert.equal(b.tracking.personCountKnown,a.tracking.personCountKnown);assert.equal(b.tracking.faceCountKnown,a.tracking.faceCountKnown)
  assert.equal(b.people.length,a.people.length);assert.equal(b.faces.length,a.faces.length)
  for(let i=0;i<a.people.length;i++)assert.equal(b.people[i].trackId,a.people[i].trackId)
  for(let i=0;i<a.faces.length;i++)assert.equal(b.faces[i].trackId,a.faces[i].trackId)
  assert(!Object.hasOwn(b.tracking,'elapsedMs'));assert(!Object.hasOwn(b.tracking,'owner'))
 }
})
