import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {configurePackageModel,packageDefinitions,aiLocalMediaTableNames} from './configure-v8-first-platform-packages.mjs';
import {configureOfficialPackageChangeLogs} from './configure-official-package-changelogs.mjs';
const load=name=>JSON.parse(fs.readFileSync(new URL(name,import.meta.url),'utf8'));
const definition=packageDefinitions.find(row=>row.file==='app.microi.ai-engine.json');
const sha=value=>createHash('sha256').update(value).digest('hex');
const nativeNames=new Set(aiLocalMediaTableNames);
test('official raw export provenance restores both native tables, immutable fields and unique indexes from an older bootstrap',()=>{
  const raw=fs.readFileSync(new URL('./ai-local-media-native-schema.source.json',import.meta.url));
  assert.equal(sha(raw),'1ef2ed3ce9b246996a046b99ebe61113f8a01ec24893eebf4689c8c826926d41');
  const mother=JSON.parse(raw),model=load('./app.microi.ai-engine.json');
  const ids=new Set(model.DiyTables.filter(row=>nativeNames.has(row.Name)).map(row=>row.Id));
  model.DiyTables=model.DiyTables.filter(row=>!nativeNames.has(row.Name));
  model.DiyFields=model.DiyFields.filter(row=>!ids.has(row.TableId));
  model.PhysicalColumns=model.PhysicalColumns.filter(row=>!nativeNames.has(row.TABLE_NAME));
  model.DDLStatements=model.DDLStatements.filter(row=>!nativeNames.has(row.TableName));
  model.PackageInfo.Version='v7.7.9';model.PackageInfo.ServerMinVersion='8.7.0';
  const rebuilt=configurePackageModel(model,definition);
  for(const name of ['DiyTables','DiyFields','PhysicalColumns','DDLStatements']) {
    const selected=row=>nativeNames.has(row.Name)||ids.has(row.TableId)||nativeNames.has(row.TABLE_NAME)||nativeNames.has(row.TableName);
    assert.deepEqual(rebuilt[name].filter(selected),mother[name].filter(selected),name);
  }
  assert.equal(rebuilt.PackageInfo.ServerMinVersion,'9.0.0');
  assert.equal(rebuilt.PackageInfo.Version,'v7.8.0');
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
  assert.equal(runtime.Version,'v1.1.5');
  assert.equal(runtime.ApiV8Code,fs.readFileSync(new URL('./platform-ai-runtime.js',import.meta.url),'utf8'));
  assert.deepEqual(runtime.ApiRoutes,before.SysApiEngines.find(row=>row.ApiEngineKey===runtime.ApiEngineKey).ApiRoutes);
  assert.equal(model.SysApiEngines.find(row=>row.ApiEngineKey==='platform-ai-account').Version,'v1.1.1');
  const supported=runtime.ApiV8Code.match(/var supportedActions = \{([\s\S]*?)\};/)?.[1];
  assert.ok(supported);
  assert.deepEqual([...supported.matchAll(/^\s*([A-Za-z0-9_]+): true/gm)].map(m=>m[1]).sort(),['ListConversationSummaries','GetConversationRecords','UpdateConversationTitle','RecognizeIntent','Chat','NL2SQL','NL2V8EngineSync','ProcessImage','ListModels','GetMediaModels','GenerateMiniMaxImage','GetMiniMaxImageTask','RecoverMiniMaxImageTask','GenerateMiniMaxMusic','GetMiniMaxMusicTask','RecoverMiniMaxMusicTask','GetLocalMediaModels','QueueLocalMedia','GetLocalMediaTask'].sort());
});
test('regenerated Managed runtime still executes its existing history, model, chat and provider media actions',async()=>{
  const runtime=configurePackageModel(load('./app.microi.ai-engine.json'),definition).SysApiEngines.find(row=>row.ApiEngineKey==='platform-ai-runtime');
  const execute=new(Object.getPrototypeOf(async function(){}).constructor)('V8',runtime.ApiV8Code);
  const legacyActions=['ListConversationSummaries','GetConversationRecords','ListModels','UpdateConversationTitle','RecognizeIntent','Chat','NL2SQL','NL2V8EngineSync','GetMediaModels','GenerateMiniMaxImage','GetMiniMaxImageTask','RecoverMiniMaxImageTask','GenerateMiniMaxMusic','GetMiniMaxMusicTask','RecoverMiniMaxMusicTask'];
  for(const action of legacyActions) {
    const calls=[];
    const result=await execute({Param:{Action:action,ConversationId:'owned-conversation',TaskId:'owned-task',Prompt:'safe',Source:'ai-engine-workbench'},CurrentUser:{Id:'owner'},
      ApiEngine:{Run(key,payload){assert.deepEqual(Object.keys(payload).sort(),['Action','SourceApiEngineKey','Stage']);return {Code:1}}},
      AI:new Proxy({},{get:(_,method)=>(...args)=>{calls.push(String(method));return {Code:1,Data:[]}}}),
      FormEngine:{GetTableData(table,params){calls.push(table);if(table==='mic_ai_record')assert.deepEqual(params._Where[0],['UserId','=','owner']);return {Code:1,Data:[],DataCount:0}}}});
    assert.equal(result.Code,1,action);
    assert.deepEqual(calls,[['ListConversationSummaries','GetConversationRecords'].includes(action)?'mic_ai_record':action==='ListModels'?'mic_ai':action==='NL2V8EngineSync'?'NL2V8':action],action);
  }
});
test('newer managed runtime fails closed instead of silently replacing its version or body',()=>{
  const model=load('./app.microi.ai-engine.json');
  const runtime=model.SysApiEngines.find(row=>row.ApiEngineKey==='platform-ai-runtime');
  runtime.Version='v9.0.0';runtime.ApiV8Code='newer runtime';
  assert.throws(()=>configurePackageModel(model,definition),/禁止用旧源码回退/);
  assert.equal(runtime.ApiV8Code,'newer runtime');
  assert.equal(runtime.Version,'v9.0.0');
});
test('AI and SaaS central release logs regenerate exact current package bytes and retain 9.0.0 requirement',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'microi-local-media-regenerate-'));
  try {
    const names=['app.microi.ai-engine.json','app.microi.saas-engine.json'];
    for(const name of names)fs.copyFileSync(new URL(name,import.meta.url),path.join(directory,name));
    for(let i=0;i<2;i++) {
      configureOfficialPackageChangeLogs(directory,{fileNames:names});
      for(const name of names) {
        assert.equal(fs.readFileSync(path.join(directory,name),'utf8'),fs.readFileSync(new URL(name,import.meta.url),'utf8'));
        assert.equal(JSON.parse(fs.readFileSync(path.join(directory,name),'utf8')).PackageInfo.ServerMinVersion,'9.0.0');
      }
    }
  } finally {fs.rmSync(directory,{recursive:true});}
});
