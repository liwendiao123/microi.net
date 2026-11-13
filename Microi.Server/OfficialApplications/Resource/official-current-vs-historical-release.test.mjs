import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {configurePackageModel,packageDefinitions,aiLocalMediaMigrationFloor,configureSysUserAiApiKey,configureSysUserHomeUsageStats} from './configure-v8-first-platform-packages.mjs';
import {officialPackageChangeLogDefinitions as releases} from './configure-official-package-changelogs.mjs';
const load=name=>JSON.parse(fs.readFileSync(new URL(name,import.meta.url),'utf8'));
const ai=()=>load('./app.microi.ai-engine.json');
const definition=packageDefinitions.find(x=>x.file==='app.microi.ai-engine.json');

test('web creator905, published CPU904 and historical two-table903 have distinct exact dependencies and counts',()=>{
 const x=ai();assert.equal(releases['app.microi.ai-engine.json'].version,'v9.0.5');assert.equal(releases['app.microi.ai-engine.json'].serverMinVersion,'9.0.8');
 assert.equal(aiLocalMediaMigrationFloor.version,'v9.0.3');assert.equal(aiLocalMediaMigrationFloor.serverMinVersion,'9.0.2');
 assert.equal(x.PackageInfo.Version,'v9.0.5');assert.equal(x.PackageInfo.TableCount,22);assert.equal(x.PackageInfo.FieldCount,306);assert.equal(x.PackageInfo.DDLCount,29);assert.equal(x.PackageInfo.PhysicalColumnCount,599);
 const table=x.DiyTables.find(t=>t.Name==='mci_ai_timeline_receipt');assert.ok(table);assert.equal(x.DiyFields.filter(f=>f.TableId===table.Id).length,11);
 assert.ok(x.DiyFields.filter(f=>f.TableId===table.Id).every(f=>f.Readonly===1));
 assert.equal(x.DDLStatements.filter(d=>d.TableName===table.Name&&/^CREATE UNIQUE INDEX/.test(d.DDL)).length,1);
 assert.ok(!x.SysMenus.some(m=>m.DiyTableId===table.Id));assert.ok(!x.DataSets.some(d=>d.TableName===table.Name));
});
test('unchanged capability semantics retain the exact authenticated array including unknown independent capabilities',()=>{
 const source=ai();source.PackageInfo.RequiredPlatformCapabilities.splice(8,0,'ServerFeature:IndependentReviewedV1');
 const expected=structuredClone(source);for(let n=0;n<3;n++)assert.deepEqual(configurePackageModel(structuredClone(source),definition),expected);
});
test('a missing known capability is appended once and duplicates cannot hide a missing required capability',()=>{
 const source=ai(),required='V8.AI.QueueLocalMedia';assert.ok(source.PackageInfo.RequiredPlatformCapabilities.includes(required));
 source.PackageInfo.RequiredPlatformCapabilities=source.PackageInfo.RequiredPlatformCapabilities.filter(x=>x!==required);
 const once=configurePackageModel(structuredClone(source),definition);assert.equal(once.PackageInfo.RequiredPlatformCapabilities.filter(x=>x===required).length,1);
 assert.deepEqual(configurePackageModel(structuredClone(once),definition),once);
 const duplicate=ai();duplicate.PackageInfo.RequiredPlatformCapabilities=duplicate.PackageInfo.RequiredPlatformCapabilities.map(x=>x===required?duplicate.PackageInfo.RequiredPlatformCapabilities[0]:x);
 const repaired=configurePackageModel(duplicate,definition);assert.equal(repaired.PackageInfo.RequiredPlatformCapabilities.filter(x=>x===required).length,1);assert.equal(new Set(repaired.PackageInfo.RequiredPlatformCapabilities).size,repaired.PackageInfo.RequiredPlatformCapabilities.length);
});
for(const [name,configure] of [['AiApiKey',configureSysUserAiApiKey],['HomeUsageStats',configureSysUserHomeUsageStats]]){
 test(name+' generation retains only approved Sort/Tab and still regenerates its security schema',()=>{
  const source=load('./app.microi.sys_user.json'),original=source.DiyFields.find(f=>f.TableName==='sys_user'&&f.Name===name);
  assert.equal(original.Sort,name==='AiApiKey'?5900:6000);assert.equal(original.Tab,'972f1aec-d4a4-4a67-94be-0711b0a73391');
  original.Visible=1;original.Readonly=0;original.Type='varchar(1)';configure(source);
  const actual=source.DiyFields.find(f=>f.TableName==='sys_user'&&f.Name===name);
  assert.equal(actual.Sort,original.Sort);assert.equal(actual.Tab,original.Tab);assert.equal(actual.Visible,0);assert.equal(actual.Readonly,1);assert.notEqual(actual.Type,'varchar(1)');
 });
 test(name+' duplicated layout identity fails instead of selecting an arbitrary layout',()=>{
  const source=load('./app.microi.sys_user.json'),original=source.DiyFields.find(f=>f.TableName==='sys_user'&&f.Name===name);source.DiyFields.push({...original,Id:'duplicate-fixture'});
  assert.throws(()=>configure(source),/Duplicate reviewed sys_user layout/);
 });
}
for(const [name,key,version] of [['sys_user','platform-first-password-change','v8.7.18'],['module-engine','platform-left-tree-scope','v8.4.12']])test(name+' owns exactly one new905 Managed entry without changing normal anonymous boundaries',()=>{
 const model=load('./app.microi.'+name+'.json'),entry=model.SysApiEngines.filter(e=>e.ApiEngineKey===key);assert.equal(model.PackageInfo.Version,version);assert.equal(model.PackageInfo.ServerMinVersion,'9.0.5');assert.equal(releases['app.microi.'+name+'.json'].version,version);assert.equal(entry.length,1);assert.equal(entry[0].Version,'v1.0.0');assert.equal(entry[0].EnableLog,0);assert.equal(entry[0].StopHttp,0);assert.equal(entry[0].AllowAnonymous,name==='sys_user'?1:0);assert.deepEqual(model.ResourcePolicies.ApiEngines[key],{Ownership:'Platform',UpgradePolicy:'Managed'});
});
