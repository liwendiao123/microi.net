import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {configureLocalMediaPackages} from './configure-ai-local-media-resource.mjs';
import {configureOfficialPackageChangeLogs,localMediaReleaseDefinitions as releases} from './configure-official-package-changelogs.mjs';
import {configurePackageModel,packageDefinitions,aiLocalMediaMigrationFloor} from './configure-v8-first-platform-packages.mjs';
import {compareSemanticVersions} from './application-store-replica-sync.mjs';
import {withoutReviewedTrial} from './fixtures/ai-trial-models.mjs';
import {validateGeneratorAiTrialPackage} from './ai-trial-generator-contract.mjs';
const directory=path.dirname(fileURLToPath(import.meta.url));
const load=name=>JSON.parse(fs.readFileSync(path.join(directory,name),'utf8'));
const ai=load('app.microi.ai-engine.json'),saas=load('app.microi.saas-engine.json');
const definition=packageDefinitions.find(x=>x.file==='app.microi.ai-engine.json');
const nativeNames=new Set(['mci_ai_gpu_slot','mci_ai_local_media_receipt']);
function exportsFor(){
  const tables=ai.DiyTables.filter(x=>nativeNames.has(x.Name)),ids=new Set(tables.map(x=>x.Id));
  return {native:{DiyTables:tables,DiyFields:ai.DiyFields.filter(x=>ids.has(x.TableId)),
    DDLStatements:ai.DDLStatements.filter(x=>nativeNames.has(x.TableName)),PhysicalColumns:ai.PhysicalColumns.filter(x=>nativeNames.has(x.TABLE_NAME)),SysMenus:[],DataSets:[]},
    config:{DiyFields:saas.DiyFields.filter(x=>x.Name==='AiLocalMediaRuntime'),PhysicalColumns:saas.PhysicalColumns.filter(x=>x.TABLE_NAME==='sys_osclients'&&x.COLUMN_NAME==='AiLocalMediaRuntime'),
      DDLStatements:saas.DDLStatements.filter(x=>x.TableName==='sys_osclients'),SysApiEngines:ai.SysApiEngines.filter(x=>x.ApiEngineKey==='platform-ai-runtime')}};
}
function run(aiInput=ai,saasInput=saas,options){const e=exportsFor();return configureLocalMediaPackages(aiInput,saasInput,e.native,e.config,options);}
function higher(input,version='v999.0.0'){
  const x=structuredClone(input),info=x.PackageInfo;
  info.Version=version;info.ChangeLog={Version:version,Title:'future tested metadata',ChangeType:'Fix',Content:'future metadata preserved',ReleaseTime:'2030-01-01 00:00:00'};
  info.ChangeHistory=`2030-01-01 ${version} future metadata preserved\n${info.ChangeHistory}`;
  return x;
}
test('central AI904 and SaaS8825 metadata exactly registers their independently published mother releases',()=>{
  const current=releases['app.microi.ai-engine.json'];
  assert.equal(current.version,'v9.0.4');assert.equal(current.releaseTime,'2026-11-12 13:35:43');assert.equal(current.serverMinVersion,'9.0.3');
  assert.ok(ai.PackageInfo.ChangeHistory.split('\n').includes(current.releaseTime.slice(0,10)+' '+current.version+' '+current.content));
  assert.equal(releases['app.microi.saas-engine.json'].version,'v8.8.25');assert.equal(releases['app.microi.saas-engine.json'].releaseTime,'2026-11-12 17:42:00');
});
test('default regeneration preserves both packages exact canonical bytes three times with distinct own release times',()=>{
  let pair={ai,saas};
  for(let i=0;i<3;i++){
    const e=exportsFor();pair=configureLocalMediaPackages(pair.ai,pair.saas,e.native,e.config);
    for(const [name,model] of [['ai-engine',pair.ai],['saas-engine',pair.saas]])assert.equal(JSON.stringify(model,null,2)+'\n',fs.readFileSync(path.join(directory,`app.microi.${name}.json`),'utf8'));
  }
  assert.equal(pair.ai.PackageInfo.ChangeLog.ReleaseTime,ai.PackageInfo.ChangeLog.ReleaseTime);
  assert.equal(pair.saas.PackageInfo.ChangeLog.ReleaseTime,saas.PackageInfo.ChangeLog.ReleaseTime);
  assert.notEqual(pair.ai.PackageInfo.ChangeLog.ReleaseTime,pair.saas.PackageInfo.ChangeLog.ReleaseTime);
});
test('explicit releaseTime still applies to both current reviewed package logs',()=>{
  // Exercise the release-time override at the CPU projection's own revision.
  // The same override must not rewrite the subsequent full package's log.
  const previous=(input,filename)=>{const copy=filename==='app.microi.ai-engine.json'?withoutReviewedTrial(input):structuredClone(input);copy.PackageInfo.Version=releases[filename].version;return copy;};
  const result=run(previous(ai,'app.microi.ai-engine.json'),previous(saas,'app.microi.saas-engine.json'),{releaseTime:'2026-11-13 08:09:10'});
  for(const x of Object.values(result))assert.equal(x.PackageInfo.ChangeLog.ReleaseTime,'2026-11-13 08:09:10');
  assert.equal(result.ai.PackageInfo.Version,'v9.0.4');assert.equal(result.saas.PackageInfo.Version,'v8.8.25');
  assert.deepEqual(run(ai,saas,{releaseTime:'2026-11-13 08:09:10'}),{ai,saas});
});
for(const target of ['ai','saas'])test('higher '+target+' package retains whole Version/ChangeLog/History instead of downgrade',()=>{
  const input=higher(target==='ai'?ai:saas),before=JSON.stringify(input);
  const result=target==='ai'?run(input,saas):run(ai,input);
  for(const name of ['Version','ChangeLog','ChangeHistory'])assert.deepEqual(result[target].PackageInfo[name],input.PackageInfo[name]);
  assert.equal(JSON.stringify(input),before,'caller input is immutable');
});
test('higher ServerMinVersion is preserved for both packages and older minima advance to the independently reviewed903 requirement',()=>{
  const a=withoutReviewedTrial(ai),s=structuredClone(saas);a.PackageInfo.ServerMinVersion='10.0.0';s.PackageInfo.ServerMinVersion='9.4.0';
  let result=run(a,s);assert.equal(result.ai.PackageInfo.ServerMinVersion,'10.0.0');assert.equal(result.saas.PackageInfo.ServerMinVersion,'9.4.0');
  a.PackageInfo.ServerMinVersion='8.0.0';delete s.PackageInfo.ServerMinVersion;
  result=run(a,s);assert.equal(result.ai.PackageInfo.ServerMinVersion,'9.0.3');assert.equal(result.saas.PackageInfo.ServerMinVersion,'9.0.3');
});
test('a higher Managed runtime rejects the reviewed export export before body downgrade and caller inputs stay exact',()=>{
  const a=structuredClone(ai),e=exportsFor(),engine=a.SysApiEngines.find(x=>x.ApiEngineKey==='platform-ai-runtime');
  engine.Version='v99.0.0';engine.ApiV8Code='future protected runtime body';
  const snapshots=[JSON.stringify(a),JSON.stringify(saas),JSON.stringify(e)];
  assert.throws(()=>configureLocalMediaPackages(a,saas,e.native,e.config),/newer than reviewed export/);
  assert.deepEqual([JSON.stringify(a),JSON.stringify(saas),JSON.stringify(e)],snapshots);
});
test('central release generation still rejects unreviewed future version without overwriting input file',()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'nz903-release-future-'));
  try{
    const file=path.join(temp,'app.microi.ai-engine.json'),raw=JSON.stringify(higher(ai));fs.writeFileSync(file,raw);
    assert.throws(()=>configureOfficialPackageChangeLogs(temp,{fileNames:['app.microi.ai-engine.json']}),/高于日志生成器定义/);
    assert.equal(fs.readFileSync(file,'utf8'),raw);
  }finally{fs.rmSync(temp,{recursive:true});}
});
test('global current-package regeneration remains byte-idempotent and its future preservation algorithm stays active',()=>{
  let model=ai;
  for(let i=0;i<3;i++){model=configurePackageModel(structuredClone(model),definition);assert.deepEqual(model,ai);}
  const future=higher(ai),result=configurePackageModel(structuredClone(future),definition);
  assert.equal(result.PackageInfo.Version,future.PackageInfo.Version);assert.deepEqual(result.PackageInfo.ChangeLog,future.PackageInfo.ChangeLog);
});
test('old634 fixture advances to reviewed903 while current narrow runtime requires9110 and exact6engine closure',()=>{
  const source=fs.readFileSync(path.join(directory,'ai-engine-package-contract.test.mjs'),'utf8');
  const start=source.indexOf('function fixtureEngine('),end=source.indexOf('function configuredFixture(',start);assert.ok(start>=0&&end>start);
  const input=new Function('legacyStoreEngineKeys','aiRemovedDuplicateTableNames',source.slice(start,end)+'\nreturn createV634Fixture();')(definition.removeEngines,definition.removeTables);
  assert.equal(input.PackageInfo.Version,'v6.3.4');
  const result=configurePackageModel(input,definition);assert.equal(result.PackageInfo.Version,'v9.0.3');
  assert.ok(compareSemanticVersions(result.PackageInfo.Version,'v7.8.2')>=0);assert.equal(result.PackageInfo.ServerMinVersion,'9.1.11');assert.equal(result.SysApiEngines.length,6);
  assert.ok(!result.DiyTables.some(x=>x.Name==='mci_ai_timeline_receipt'));
});
test('metadata repair preserves the genuinely published CPU receipt without creating configuration,records or altering policies and schemas',()=>{
  const result=run();
  for(const [name,before] of [['ai',ai],['saas',saas]]){
    for(const key of Object.keys(before).filter(k=>k!=='PackageInfo'))assert.deepEqual(result[name][key],before[key],name+'.'+key);
    assert.deepEqual(result[name].PackageInfo.RequiredPlatformCapabilities,before.PackageInfo.RequiredPlatformCapabilities);
  }
  assert.equal(ai.DiyTables.filter(x=>x.Name==='mci_ai_timeline_receipt').length,1);assert.equal(withoutReviewedTrial(ai).SysApiEngines.length,6);
  assert.deepEqual(validateGeneratorAiTrialPackage(ai),['platform-ai-trial-apply']);
});

test('historical migration floor is named separately from the CPU904 current release',()=>{assert.equal(aiLocalMediaMigrationFloor.version,'v9.0.3');assert.equal(aiLocalMediaMigrationFloor.serverMinVersion,'9.0.2');assert.equal(releases['app.microi.ai-engine.json'].version,'v9.0.4');assert.equal(releases['app.microi.ai-engine.json'].serverMinVersion,'9.0.3');});
