import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {configurePackageModel,packageDefinitions,aiLocalMediaTableNames} from './configure-v8-first-platform-packages.mjs';
import {configureOfficialPackageChangeLogs,officialPackageChangeLogDefinitions} from './configure-official-package-changelogs.mjs';
import {historicalAiModel} from './fixtures/ai-trial-models.mjs';
const load=name=>JSON.parse(fs.readFileSync(new URL(name,import.meta.url),'utf8'));
const definition=packageDefinitions.find(row=>row.file==='app.microi.ai-engine.json');
const sha=value=>createHash('sha256').update(value).digest('hex');
const nativeNames=new Set(aiLocalMediaTableNames);
const legacyRuntimeActions=['ListConversationSummaries','GetConversationRecords','UpdateConversationTitle','RecognizeIntent','Chat','NL2SQL','NL2V8EngineSync','ProcessImage','ListModels','GetMediaModels','GetLocalMediaModels','QueueLocalMedia','GetLocalMediaTask','GenerateMiniMaxImage','GetMiniMaxImageTask','RecoverMiniMaxImageTask','GenerateMiniMaxMusic','GetMiniMaxMusicTask','RecoverMiniMaxMusicTask'];
const timelineRuntimeActions=['GetTimelineExportCapabilities','InspectTimelineSource','InspectPrivateAudioAsset','QueueTimelineExport','GetTimelineExportTask'];
test('official raw export provenance restores both native tables, immutable fields and unique indexes from an older bootstrap',()=>{
  const raw=fs.readFileSync(new URL('./ai-local-media-native-schema.source.json',import.meta.url));
  assert.equal(sha(raw),'1ef2ed3ce9b246996a046b99ebe61113f8a01ec24893eebf4689c8c826926d41');
  // 真正的旧 bootstrap 不含后来的试用发放扩展；不能只降版本号而保留新匿名能力。
  // 从锁定历史正文的六接口夹具重建，避免用当前技能和 MCP 运行时伪造旧版。
  const mother=JSON.parse(raw),model=historicalAiModel();
  const ids=new Set(model.DiyTables.filter(row=>nativeNames.has(row.Name)).map(row=>row.Id));
  model.DiyTables=model.DiyTables.filter(row=>!nativeNames.has(row.Name));
  model.DiyFields=model.DiyFields.filter(row=>!ids.has(row.TableId));
  model.PhysicalColumns=model.PhysicalColumns.filter(row=>!nativeNames.has(row.TABLE_NAME));
  model.DDLStatements=model.DDLStatements.filter(row=>!nativeNames.has(row.TableName));
  // This historical bootstrap predates the separate CPU904 standard export.
  const cpuIds=new Set(model.DiyTables.filter(row=>row.Name==='mci_ai_timeline_receipt').map(row=>row.Id));
  model.DiyTables=model.DiyTables.filter(row=>!cpuIds.has(row.Id));model.DiyFields=model.DiyFields.filter(row=>!cpuIds.has(row.TableId));
  model.PhysicalColumns=model.PhysicalColumns.filter(row=>row.TABLE_NAME!=='mci_ai_timeline_receipt');model.DDLStatements=model.DDLStatements.filter(row=>row.TableName!=='mci_ai_timeline_receipt');
  model.PackageInfo.RequiredPlatformCapabilities=model.PackageInfo.RequiredPlatformCapabilities.filter(x=>!['Table:mci_ai_timeline_receipt','ServerField:sys_osclients.AiTimelineExportRuntime'].includes(x));
  model.PackageInfo.Version='v7.7.9';model.PackageInfo.ServerMinVersion='8.7.0';
  const rebuilt=configurePackageModel(model,definition);
  for(const name of ['DiyTables','DiyFields','PhysicalColumns','DDLStatements']) {
    const selected=row=>nativeNames.has(row.Name)||ids.has(row.TableId)||nativeNames.has(row.TABLE_NAME)||nativeNames.has(row.TableName);
    assert.deepEqual(rebuilt[name].filter(selected),mother[name].filter(selected),name);
  }
  assert.equal(rebuilt.PackageInfo.ServerMinVersion,'9.1.11');
  assert.equal(rebuilt.PackageInfo.Version,'v9.0.3');
  assert.ok(!rebuilt.DataSets.some(row=>nativeNames.has(row.TableName)));
  assert.ok(!rebuilt.SysMenus.some(row=>ids.has(row.DiyTableId)));
  assert.ok(rebuilt.DiyFields.filter(row=>ids.has(row.TableId)).every(row=>row.Readonly===1));
  assert.equal(rebuilt.DDLStatements.filter(row=>nativeNames.has(row.TableName)&&/^CREATE UNIQUE INDEX/.test(row.DDL)).length,2);
});
test('repeated complete regeneration preserves current official package bytes, engine body and all legacy routes',()=>{
  const raw=fs.readFileSync(new URL('./app.microi.ai-engine.json',import.meta.url),'utf8'),before=JSON.parse(raw);
  let model=before;
  for(let i=0;i<3;i++) {
    model=configurePackageModel(structuredClone(model),definition);
    assert.equal(JSON.stringify(model,null,2)+'\n',raw,'all resource array orders, capabilities and original mother metadata must be stable');
  }
  const runtime=model.SysApiEngines.find(row=>row.ApiEngineKey==='platform-ai-runtime');
  assert.equal(runtime.Version,'v1.1.9');
  assert.ok(model.PackageInfo.RequiredPlatformCapabilities.includes('V8.AI.AssistantExtensions'));
  assert.equal(runtime.ApiV8Code,fs.readFileSync(new URL('./platform-ai-runtime.js',import.meta.url),'utf8'));
  assert.deepEqual(runtime.ApiRoutes,before.SysApiEngines.find(row=>row.ApiEngineKey===runtime.ApiEngineKey).ApiRoutes);
  assert.equal(model.SysApiEngines.find(row=>row.ApiEngineKey==='platform-ai-account').Version,'v1.1.1');
  const supported=runtime.ApiV8Code.match(/var supportedActions = \{([\s\S]*?)\};/)?.[1];
  assert.ok(supported);
  const extensions = ['ListAssistantExtensions', 'ReadAssistantSkill', 'ListAssistantTools', 'CallAssistantTool'];
  assert.deepEqual([...supported.matchAll(/^\s*([A-Za-z0-9_]+): true/gm)].map(m=>m[1]).sort(),
    [...legacyRuntimeActions, ...timelineRuntimeActions, ...extensions].sort());
  for(const action of timelineRuntimeActions)assert.ok(model.PackageInfo.RequiredPlatformCapabilities.includes('V8.AI.'+action),action);
});
test('regenerated Managed runtime still executes its existing history, model, chat and provider media actions',async()=>{
  const runtime=configurePackageModel(load('./app.microi.ai-engine.json'),definition).SysApiEngines.find(row=>row.ApiEngineKey==='platform-ai-runtime');
  const execute=new(Object.getPrototypeOf(async function(){}).constructor)('V8',runtime.ApiV8Code);
  for(const action of legacyRuntimeActions) {
    const calls=[];
    const result=await execute({Param:{Action:action,ConversationId:'owned-conversation',BusinessId:'owned-business',TaskId:'owned-task',Prompt:'safe',Source:'ai-engine-workbench',Operation:'grayscale',Images:[{DataUrl:'data:image/png;base64,AAAA'}]},CurrentUser:{Id:'owner'},OsClient:'fixture',
      ApiEngine:{Run(key,payload){assert.deepEqual(Object.keys(payload).sort(),['Action','SourceApiEngineKey','Stage']);return {Code:1}}},
      AI:new Proxy({},{get:(_,method)=>(...args)=>{calls.push(String(method));return {Code:1,Data:[]}}}),
      FormEngine:{GetTableData(table,params){calls.push(table);if(table==='mic_ai_record')assert.deepEqual(params._Where[0],['UserId','=','owner']);return {Code:1,Data:[],DataCount:0}}},
      Image:{Grayscale(){calls.push('Grayscale');return {Code:1,Data:{FileByteBase64:'AAAA',Format:'png',ContentType:'image/png',Size:3}}}},
      Method:{NewUlid(){return '01LOCALMEDIADATA00000000000'},Upload(){calls.push('Upload');return {Code:1,Data:[{Path:'/fixture/result.png',FullPath:'https://fixture.invalid/result.png'}]}}}});
    assert.equal(result.Code,1,action);
    assert.deepEqual(calls,action==='ProcessImage'?['Grayscale','Upload']:[['ListConversationSummaries','GetConversationRecords'].includes(action)?'mic_ai_record':action==='ListModels'?'mic_ai':action==='NL2V8EngineSync'?'NL2V8':action],action);
  }
});
function timelineRequest(action) {
  const reference={NativeTaskId:'1'.repeat(32),OutputIndex:0,ExpectedSha256:'a'.repeat(64)};
  return {Action:action,RequestId:'stable-request',TaskId:'2'.repeat(32),Preset:'landscape720',
    Source:action==='InspectPrivateAudioAsset'
      ?{FormEngineKey:'nz_asset',FormDataId:'owned-asset',FieldId:'audio-field',SysMenuId:'asset-menu',AttachmentId:'saved-audio',UploadProof:'owned-upload-proof'}
      :reference,
    ExpectedSha256:'a'.repeat(64),Clips:[{...reference,InMs:0,OutMs:5000}],
    OsClient:'forged-tenant',CurrentUserId:'forged-user',OwnerId:'forged-owner',Endpoint:'https://must-not-pass.invalid',
    Path:'/must-not-pass',Command:'must-not-pass'};
}
async function runTimeline(action,{user={Id:'owner'},hookCode=1,hasRuntime=true}={}) {
  const model=configurePackageModel(load('./app.microi.ai-engine.json'),definition);
  const runtime=model.SysApiEngines.find(row=>row.ApiEngineKey==='platform-ai-runtime');
  const execute=new(Object.getPrototypeOf(async function(){}).constructor)('V8',runtime.ApiV8Code);
  const hooks=[],calls=[];
  const ai=hasRuntime?Object.fromEntries(timelineRuntimeActions.map(name=>[name,(...args)=>{calls.push({name,args});return {Code:1,Data:{NativeResult:true}}}])):{};
  const result=await execute({Param:timelineRequest(action),CurrentUser:user,AI:ai,
    ApiEngine:{Run(key,payload){hooks.push({key,payload});return {Code:hookCode,Msg:hookCode===1?'':'HookDenied'}}}});
  return {result,hooks,calls};
}
for(const action of timelineRuntimeActions) {
  test('regenerated '+action+' preserves authenticated gate, exact native method and safe hook',async()=>{
    const execution=await runTimeline(action);
    assert.equal(execution.result.Code,1);assert.deepEqual(execution.calls.map(row=>row.name),[action]);
    assert.deepEqual(execution.hooks,[{key:'platform-ai-custom-hook',payload:{SourceApiEngineKey:'platform-ai-runtime',Stage:'Before',Action:action}}]);
    assert.doesNotMatch(JSON.stringify(execution.calls),/forged-|must-not-pass/);
    assert.doesNotMatch(JSON.stringify(execution.hooks),/owned-upload-proof|saved-audio|owned-asset/);
    if(action==='InspectPrivateAudioAsset')assert.equal(execution.calls[0].args[0].Source.UploadProof,'owned-upload-proof');
    if(action==='GetTimelineExportCapabilities')assert.deepEqual(execution.calls[0].args,[]);
    if(action==='GetTimelineExportTask')assert.deepEqual(execution.calls[0].args,['2'.repeat(32)]);
  });
  test('regenerated '+action+' denies absent trusted user before hook or native work',async()=>{
    const execution=await runTimeline(action,{user:null});assert.equal(execution.result.Code,1001);assert.deepEqual(execution.calls,[]);assert.deepEqual(execution.hooks,[]);
  });
  test('regenerated '+action+' preserves explicit hook rejection without native work',async()=>{
    const execution=await runTimeline(action,{hookCode:0});assert.equal(execution.result.Code,0);assert.deepEqual(execution.calls,[]);assert.equal(execution.hooks.length,1);
  });
  test('regenerated '+action+' fails closed when matching native runtime is absent',async()=>{
    const execution=await runTimeline(action,{hasRuntime:false});assert.equal(execution.result.Code,0);assert.equal(execution.result.Data.ReasonCode,'TIMELINE_RUNTIME_UPGRADE_REQUIRED');assert.deepEqual(execution.calls,[]);
  });
}

test('newer managed runtime fails closed instead of silently replacing its version or body',()=>{
  const model=load('./app.microi.ai-engine.json');
  const runtime=model.SysApiEngines.find(row=>row.ApiEngineKey==='platform-ai-runtime');
  runtime.Version='v9.0.0';runtime.ApiV8Code='newer runtime';
  assert.throws(()=>configurePackageModel(model,definition),/禁止用旧源码回退/);
  assert.equal(runtime.ApiV8Code,'newer runtime');
  assert.equal(runtime.Version,'v9.0.0');
});
test('AI and SaaS central release logs regenerate exact current package bytes and retain their actual minimum requirements',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'microi-local-media-regenerate-'));
  try {
    const names=['app.microi.ai-engine.json','app.microi.saas-engine.json'];
    for(const name of names)fs.copyFileSync(new URL(name,import.meta.url),path.join(directory,name));
    for(let i=0;i<2;i++) {
      configureOfficialPackageChangeLogs(directory,{fileNames:names});
      for(const name of names) {
        assert.equal(fs.readFileSync(path.join(directory,name),'utf8'),fs.readFileSync(new URL(name,import.meta.url),'utf8'));
        // 当前最低版本由实际发行定义负责，历史媒体包仍由上面的重建用例锁定。
        assert.equal(JSON.parse(fs.readFileSync(path.join(directory,name),'utf8')).PackageInfo.ServerMinVersion,
          officialPackageChangeLogDefinitions[name].serverMinVersion);
      }
    }
  } finally {fs.rmSync(directory,{recursive:true});}
});
