import {loadRuntimeSource} from '../scripts/load-runtime-source.mjs';
import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
const code=loadRuntimeSource(),AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const secret='isolated-gallery-key-'.repeat(3),sha=v=>crypto.createHash('sha256').update(v).digest('hex'),sign=v=>crypto.createHmac('sha256',secret).update(v).digest('base64');
const vector=(axis=0)=>Array.from({length:128},(_,i)=>i===axis?1:0),crop=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(128,7)]).toString('base64');
function face(index=0,axis=0){return {index,embedding:vector(axis),cropBase64:crop,quality:{faceScore:.96,sharpness:150,width:160,height:180},faceBox:{x:.1,y:.1,w:.3,h:.4}};}
function packet(faces=[face()],sequence=1){return {action:'CaptureFaces',model:'opencv-sface-2021dec',galleryModel:'opencv-sface-2021dec-gallery-v1',valid:true,consent:true,owner:'admin',tenant:'tenant',wallTimeMs:Date.now(),session:'session-1',sequence,time:sequence,frameId:sha('frame-'+sequence).slice(0,32),imageSha256:sha('image-'+sequence),faces};}
function fixture(){
 let uid=0,locked=0;const uploads=[],calls=[],deletes=[];
 const tables={sys_config:[{Id:'config'}],sys_user:[{Id:'admin',State:1,Level:9999,IsDeleted:0}],mci_vision_profile:[{Id:'profile',ProfileKey:'default',Enabled:1,IsDefault:1,AutoCaptureFaces:1,ExampleVideosJson:'[]',CaptureReceiptsJson:'[]'}],mci_vision_monitor_session:[{Id:'s1',SessionNo:'session-1',UserId:'admin',Status:'Active'}],mci_vision_category:[{Id:'cat',Name:'人员',Scope:'Face',Enabled:1}],mci_vision_subject:[],mci_vision_sample:[]};
 const flags={uploadFail:false,receiptFail:false,sampleFail:false,cleanupFail:false};
 const match=(row,q)=>!q.Id||row.Id===q.Id;
 const select=(table,q)=>tables[table].filter(r=>match(r,q)&&(q._Where||[]).every(c=>{const f=c.length===4?c[1]:c[0],op=c.length===4?c[2]:c[1],v=c.length===4?c[3]:c[2];return op==='='?r[f]===v:op==='In'?v.includes(r[f]):true}));
 const project=(row,fields)=>fields?Object.fromEntries(fields.filter(k=>k in row).map(k=>[k,row[k]])):row;
 const trans={FromSql(sql){const params={};return {
  AddInParameter(k,v){assert.match(k,/^@(profile|model|user|session|s\d+)$/);params[k]=v;return this},
  ExecuteNonQuery(){assert.match(sql,/^UPDATE mci_vision_profile SET AutoCaptureFaces=AutoCaptureFaces WHERE Id=@profile AND Enabled=1 AND IsDefault=1$/);assert.equal(params['@profile'],'profile');locked++;return 0},
  ToArray(){assert.match(sql,/ FOR UPDATE$/);calls.push(['current-read',sql]);const table=/ FROM ([a-z_]+)/.exec(sql)?.[1];assert.ok(table&&tables[table]);let data=tables[table];
   if(flags.sqlFailureTable===table){const failure=Error('private database endpoint and credential');if(flags.sqlFailureCode)failure.Code=flags.sqlFailureCode;throw failure;}
   if(sql.includes('IsDeleted<>1'))data=data.filter(r=>r.IsDeleted!==1);
   if(table==='sys_config'){data=data.slice(0,1);locked++;}
   if(table==='sys_user')data=data.filter(r=>r.Id===params['@user']);
   if(table==='mci_vision_profile'){if(params['@profile'])data=data.filter(r=>r.Id===params['@profile']);if(sql.includes('Enabled=1'))data=data.filter(r=>r.Enabled===1&&r.IsDefault===1);}
   if(table==='mci_vision_monitor_session')data=data.filter(r=>r.SessionNo===params['@session']&&r.UserId===params['@user']&&r.Status==='Active');
   if(table==='mci_vision_sample')data=data.filter(r=>r.ModelKey===params['@model']&&r.Mode==='Face'&&r.Status==='Ready');
   if(table==='mci_vision_subject')data=data.filter(r=>Object.values(params).includes(r.Id)&&r.Enabled===1&&r.RecognitionMode==='Face');
   if(table==='mci_vision_category')data=data.filter(r=>r.Enabled===1&&['Face','All'].includes(r.Scope));
   const limit=/ LIMIT (\d+)/.exec(sql);if(limit)data=data.slice(0,+limit[1]);const fields=/SELECT (.+) FROM /.exec(sql)[1].split(',');return structuredClone(data.map(r=>project(r,fields)));}
 }}};
 const common={OsClient:'tenant',OsClientModel:{DbType:'MySql'},SysConfig:{ServerPrivateSettings:{'Vision.Edge.SigningKey':secret}},DbTrans:trans,EncryptHelper:{Sha256Hex:sha},Method:{HmacSha256Sign:sign,NewUlid:()=>`id-${++uid}`,ProtectApiEngineSecret:v=>{if(flags.unknownLogic)throw Error('unclassified private detail');return 'runtime-bound:'+Buffer.from(v).toString('base64')},UnprotectApiEngineSecret:v=>{if(!v.startsWith('runtime-bound:'))throw Error('purpose mismatch');return Buffer.from(v.slice(14),'base64').toString()},Upload:p=>{assert.equal(p.Limit,true);assert.equal(p.Preview,false);assert.equal(p.OsClient,'tenant');if(flags.uploadFail)return {Code:flags.uploadCode||0,Msg:'fixture upload failure'};uploads.push(p);return {Code:1,Data:[{Path:'/tenant/vision/private/face-'+uploads.length+'.jpg'}]}}},FormEngine:{
  GetFormData(table,q,t){calls.push(['get',table]);assert.equal(t,trans);const data=select(table,q)[0];return data?{Code:1,Data:structuredClone(project(data,q._SelectFields))}:{Code:2}},
  GetTableData(table,q,t){calls.push(['list',table]);assert.equal(t,trans);assert.ok(q._SelectFields?.length);if(table==='mci_vision_profile'&&flags.profileCode)return {Code:flags.profileCode};const data=select(table,q);return {Code:1,DataCount:data.length,Data:structuredClone(data.slice(0,q._PageSize||100).map(row=>project(row,q._SelectFields)))}},
  AddFormData(table,value,t){calls.push(['add',table]);assert.equal(t,trans);assert.ok(locked>0,'all writes covered by transaction row lock');if(flags.sampleFail&&table==='mci_vision_sample')return {Code:0};if(table==='mci_vision_subject')assert.ok(value.CategoryId);if(table==='mci_vision_sample'){assert.equal(value.ModelKey,'opencv-sface-2021dec-gallery-v1');assert.ok(value.CaptureMetadataJson);assert.ok(value.EmbeddingBase64.startsWith('runtime-bound:'));assert.ok(!tables[table].some(s=>s.SourceRequestId===value.SourceRequestId));}const row={Id:`row-${++uid}`,...value};tables[table].push(row);return {Code:1,Data:structuredClone(row)}},
  UptFormData(table,value,t){calls.push(['update',table]);assert.equal(t,trans);if(flags.receiptFail&&value.CaptureReceiptsJson)return {Code:0};const row=tables[table].find(r=>r.Id===value.Id);if(!row)return {Code:2};Object.assign(row,value);return {Code:1,Data:structuredClone(row)}}
 }};
 common.HDFS={DeleteObject:async p=>{assert.equal(p.Limit,true);assert.equal(p.FilePathName,'/tenant/vision/private/face-'+uploads.length+'.jpg');deletes.push(p);return {Code:flags.cleanupFail?0:1}}};
 const System={Text:{Encoding:{UTF8:{GetByteCount:v=>Buffer.byteLength(v)}}},Convert:{FromBase64String:v=>({Length:Buffer.from(v,'base64').length})}};
 async function run(Action,params={},user={Id:'admin',Level:9999},overrides={}){const before=structuredClone(tables),r=await new AsyncFunction('V8','System','DateNow',code)({...common,...overrides,CurrentUser:user,Param:{Action,...params}},System,()=>new Date().toISOString());if(r.Code!==1)for(const key of Object.keys(tables))tables[key]=before[key];return r;}
 const capture=(p,user,overrides)=>{const Observation=JSON.stringify(p);return run('CaptureFaces',{Observation,Signature:sign(Observation)},user,overrides);};
 return {tables,uploads,deletes,calls,flags,run,capture,get locked(){return locked}};
}
test('disabled profile, ordinary/account-disabled/access-key/foreign tenant are denied before storage',async()=>{
 for(const kind of ['disabled','ordinary','account','access-key','tenant','consent','invalid']){const f=fixture(),p=packet();let user;if(kind==='disabled')f.tables.mci_vision_profile[0].AutoCaptureFaces=0;if(kind==='ordinary')user={Id:'admin',Level:1};if(kind==='account')f.tables.sys_user[0].State=2;if(kind==='access-key')user={Id:'admin',Level:9999,_AccessKeySession:true};if(kind==='tenant')p.tenant='other';if(kind==='consent')p.consent=false;if(kind==='invalid')p.valid=false;assert.equal((await f.capture(p,user)).Code,0,kind);assert.equal(f.uploads.length,0);assert.equal(f.tables.mci_vision_subject.length,0);}
});
test('signature, frame metadata, model, vector, crop and quality are strictly checked',async()=>{
 const mutations=[p=>p.wallTimeMs-=121000,p=>p.frameId='bad',p=>p.imageSha256='',p=>p.sequence=-1,p=>p.faces[0].embedding[1]=1,p=>p.faces[0].quality.faceScore=.89,p=>p.faces[0].quality.width=20,p=>p.faces[0].cropBase64='bad',p=>p.galleryModel='other',p=>p.faces.push({...p.faces[0]})];
 for(const mutate of mutations){const f=fixture(),p=packet();mutate(p);assert.equal((await f.capture(p)).Code,0);assert.equal(f.uploads.length,0);}
 const f=fixture(),Observation=JSON.stringify(packet());assert.equal((await f.run('CaptureFaces',{Observation,Signature:'A'.repeat(43)+'='})).Code,0);
});
test('current reads guard every deduplication/permission row and unsupported providers fail before upload',async()=>{
 const f=fixture();assert.equal((await f.capture(packet())).Code,1);const sql=f.calls.filter(c=>c[0]==='current-read').map(c=>c[1]).join('\n');for(const table of ['sys_user','mci_vision_profile','mci_vision_monitor_session','mci_vision_sample','mci_vision_category'])assert.match(sql,new RegExp('FROM '+table+' '));await f.capture(packet([face()],2));assert.ok(f.calls.some(c=>c[0]==='current-read'&&c[1].includes('FROM mci_vision_subject')));const no=fixture();assert.equal((await no.capture(packet(),undefined,{OsClientModel:{DbType:'SqlServer'}})).Code,0);assert.equal(no.uploads.length,0);
});
test('authorized real-contract capture stores private crop and runtime-bound vector, not employee identity',async()=>{
 const f=fixture(),p=packet(),r=await f.capture(p);assert.equal(r.Code,1,JSON.stringify(r));assert.equal(r.Data.samplesAdded,1);assert.equal(f.tables.mci_vision_subject.length,1);assert.equal(f.tables.mci_vision_sample.length,1);assert.equal(f.tables.mci_vision_subject[0].ReviewRequired,1);assert.equal(f.tables.mci_vision_subject[0].CategoryId,'cat');assert.equal(r.Data.Matches[0].subjectId,undefined);const meta=JSON.parse(f.tables.mci_vision_sample[0].CaptureMetadataJson);assert.equal(meta.frameId,p.frameId);assert.equal(meta.imageSha256,p.imageSha256);assert.ok(!/embedding|cropBase64/i.test(JSON.stringify(r)));assert.ok(f.locked>0);
});
test('multi-face frame replay never adds a second sample and changed content is rejected',async()=>{
 const f=fixture(),p=packet([face(0,0),face(1,1),face(2,2)]);const first=await f.capture(p);assert.equal(first.Data.samplesAdded,1);for(let i=0;i<3;i++){const replay=await f.capture(p);assert.equal(replay.Data.samplesAdded,0);assert.equal(replay.Data.replayed,true);}assert.equal(f.tables.mci_vision_sample.length,1);assert.equal(f.uploads.length,1);p.faces[0].quality.sharpness=160;assert.equal((await f.capture(p)).Code,0);
});
test('zero-add frame has a persistent receipt too and a renamed subject is read from the authoritative row',async()=>{
 const f=fixture();await f.capture(packet());f.tables.mci_vision_subject[0].Name='已命名对象';const p=packet([face()],2),r=await f.capture(p);assert.equal(r.Data.samplesAdded,0);assert.equal(r.Data.Matches[0].gallerySubjectName,'已命名对象');f.tables.mci_vision_subject[0].Name='再次命名';const replay=await f.capture(p);assert.equal(replay.Data.Matches[0].gallerySubjectName,'再次命名');assert.equal(replay.Data.samplesAdded,0);assert.equal(JSON.parse(f.tables.mci_vision_profile[0].CaptureReceiptsJson).length,2);assert.equal(f.uploads.length,1);
});
test('fuzzy similarity is neither merged nor repeatedly enrolled; next frame serves other unknown targets',async()=>{
 const f=fixture();await f.capture(packet());const fuzzy=face();fuzzy.embedding=[.5,Math.sqrt(.75),...Array(126).fill(0)];const r=await f.capture(packet([fuzzy],2));assert.equal(r.Data.Matches.length,0);assert.equal(r.Data.samplesAdded,0);assert.equal(f.tables.mci_vision_subject.length,1);const group=[face(0,0),face(1,1),face(2,2)];for(let sequence=3;sequence<6;sequence++)await f.capture(packet(group,sequence));assert.equal(f.tables.mci_vision_subject.length,3);assert.equal(f.tables.mci_vision_sample.length,3);
});
test('samples are capped at three per subject with 30s gap; near-duplicate pose is not stored',async()=>{
 const f=fixture();await f.capture(packet());const pose=face();pose.embedding=[.8,.6,...Array(126).fill(0)];assert.equal((await f.capture(packet([pose],2))).Data.samplesAdded,0);f.tables.mci_vision_sample[0].EnrolledAt=new Date(Date.now()-31000).toISOString();assert.equal((await f.capture(packet([pose],3))).Data.samplesAdded,1);assert.equal(f.tables.mci_vision_subject.length,1);assert.equal(f.tables.mci_vision_sample.length,2);
});
test('upload or receipt failure rolls back database changes; full/malformed receipt window fails closed',async()=>{
 for(const kind of ['uploadFail','receiptFail','sampleFail']){const f=fixture();f.flags[kind]=true;const r=await f.capture(packet());assert.equal(r.Code,0);assert.equal(f.tables.mci_vision_subject.length,0);assert.equal(f.tables.mci_vision_sample.length,0);assert.equal(JSON.parse(f.tables.mci_vision_profile[0].CaptureReceiptsJson).length,0);assert.equal(f.deletes.length,kind==='uploadFail'?0:1);}
 const failedCleanup=fixture();failedCleanup.flags.sampleFail=true;failedCleanup.flags.cleanupFail=true;assert.match((await failedCleanup.capture(packet())).Msg,/私有临时图片回收未完成/);
 for(const value of ['broken',JSON.stringify(Array.from({length:256},(_,i)=>({key:String(i),expiresAt:Date.now()+120000})))]){const f=fixture();f.tables.mci_vision_profile[0].CaptureReceiptsJson=value;assert.equal((await f.capture(packet())).Code,0);assert.equal(f.uploads.length,0);}
});
test('only classified archive storage faults are Operational; security and unknown failures remain Rejected',async()=>{
 const expected=Kind=>({Protocol:'VisionCaptureFailure/1',Kind});
 for(const setup of [f=>f.flags.uploadFail=true,f=>f.flags.sampleFail=true,f=>f.flags.receiptFail=true,f=>f.flags.sqlFailureTable='mci_vision_sample',f=>f.flags.sqlFailureTable='mci_vision_monitor_session']){
  const f=fixture();setup(f);const r=await f.capture(packet());assert.equal(r.Code,0);assert.deepEqual(r.DataAppend.CaptureFailure,expected('Operational'));assert.equal(f.tables.mci_vision_subject.length,0);assert.equal(f.tables.mci_vision_sample.length,0);assert.ok(!/private database|credential|fixture upload/.test(JSON.stringify(r)));
 }
 for(const mode of ['ordinary','signature','consent','tenant','session','profile','upload-auth','profile-auth','sql-auth','user-read','unknown']){
  const f=fixture(),p=packet();let user,params;
  if(mode==='ordinary')user={Id:'admin',Level:1};if(mode==='consent')p.consent=false;if(mode==='tenant')p.tenant='other';if(mode==='session')p.session='foreign';if(mode==='profile')f.tables.mci_vision_profile[0].AutoCaptureFaces=0;
  if(mode==='upload-auth'){f.flags.uploadFail=true;f.flags.uploadCode=1002;}if(mode==='profile-auth')f.flags.profileCode=1001;
  if(mode==='sql-auth'){f.flags.sqlFailureTable='mci_vision_sample';f.flags.sqlFailureCode=1002;}if(mode==='user-read')f.flags.sqlFailureTable='sys_user';if(mode==='unknown')f.flags.unknownLogic=true;
  if(mode==='signature')params={Observation:JSON.stringify(p),Signature:'A'.repeat(43)+'='};
  const r=params?await f.run('CaptureFaces',params):await f.capture(p,user);assert.equal(r.Code,0,mode);assert.deepEqual(r.DataAppend.CaptureFailure,expected('Rejected'),mode);assert.equal(f.tables.mci_vision_sample.length,0);assert.ok(!/private database|credential|unclassified private/.test(JSON.stringify(r)));
 }
 const missing=await fixture().run('CaptureFaces',{},{});assert.equal(missing.Code,1001);assert.equal(missing.DataAppend,undefined);
});
test('settings expose only explicit examples/authorization, and only a real administrator may save',async()=>{
 const f=fixture();f.tables.mci_vision_profile[0].ExampleVideosJson=JSON.stringify([{id:'a'.repeat(32),name:'指定示例'},{id:'not-valid',name:'不应显示'}]);const r=await f.run('CaptureSettings');assert.equal(r.Data.CanCaptureFaces,true);assert.equal(r.Data.ExampleVideos.length,1);assert.ok(!/SigningKey|ReceiptsJson|Embedding/i.test(JSON.stringify(r)));assert.equal((await f.run('SaveCaptureSettings',{Enabled:false},{Id:'admin',Level:1})).Code,0);assert.equal((await f.run('SaveCaptureSettings',{Enabled:false})).Code,1);assert.equal((await f.run('CaptureSettings')).Data.CanCaptureFaces,false);assert.equal((await f.run('SaveCaptureSettings',{Enabled:true,ExampleVideos:[{id:'bad',name:'bad'}]})).Code,0);
});
test('first explicit administrator save initializes safe defaults; later saves preserve tenant settings',async()=>{
 const f=fixture();f.tables.mci_vision_profile=[];
 assert.equal((await f.run('CaptureSettings')).Data.CanCaptureFaces,false);assert.equal(f.tables.mci_vision_profile.length,0);
 const denied=await f.run('SaveCaptureSettings',{Enabled:true},{Id:'admin',Level:1});assert.equal(denied.Code,0);assert.equal(f.tables.mci_vision_profile.length,0);
 assert.equal((await f.run('SaveCaptureSettings',{Enabled:false})).Code,1);const initial=f.tables.mci_vision_profile[0];assert.equal(initial.ProfileKey,'default');assert.equal(initial.AutoCaptureFaces,0);assert.equal(initial.ExampleVideosJson,'[]');assert.equal(initial.CaptureReceiptsJson,'[]');assert.equal(initial.RetainFaceInput,0);
 initial.AiPrompt='tenant prompt';initial.ExampleVideosJson=JSON.stringify([{id:'a'.repeat(32),name:'tenant video'}]);initial.CaptureReceiptsJson='[{"key":"tenant-receipt"}]';const id=initial.Id;
 for(let i=0;i<2;i++)assert.equal((await f.run('SaveCaptureSettings',{Enabled:true})).Code,1);
 assert.equal(f.tables.mci_vision_profile.length,1);assert.equal(f.tables.mci_vision_profile[0].Id,id);assert.equal(initial.AiPrompt,'tenant prompt');assert.equal(initial.CaptureReceiptsJson,'[{"key":"tenant-receipt"}]');assert.match(initial.ExampleVideosJson,/tenant video/);
});
test('custom, disabled, deleted or ambiguous existing policies are never reset or replaced by defaults',async()=>{
 for(const mode of ['custom','disabled','deleted','ambiguous']){const f=fixture();if(mode==='custom')f.tables.mci_vision_profile[0].IsDefault=0;if(mode==='disabled')f.tables.mci_vision_profile[0].Enabled=0;if(mode==='deleted')f.tables.mci_vision_profile[0].IsDeleted=1;if(mode==='ambiguous')f.tables.mci_vision_profile.push({...f.tables.mci_vision_profile[0],Id:'other',ProfileKey:'other'});const original=structuredClone(f.tables.mci_vision_profile);assert.equal((await f.run('SaveCaptureSettings',{Enabled:true})).Code,0,mode);assert.deepEqual(f.tables.mci_vision_profile,original);}
});
