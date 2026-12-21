import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {configureLocalMediaPackages} from './configure-ai-local-media-resource.mjs';
import {withoutMediaTimeouts,withoutReviewedTrial} from './fixtures/ai-trial-models.mjs';
import {validateGeneratorAiTrialPackage} from './ai-trial-generator-contract.mjs';
import {comparePackageVersions} from './package-version-monotonic.mjs';
const read=x=>JSON.parse(readFileSync(new URL(x,import.meta.url),'utf8'));
const ai=read('./app.microi.ai-engine.json'),saas=read('./app.microi.saas-engine.json');
const names=new Set(['mci_ai_gpu_slot','mci_ai_local_media_receipt']);
function exported(){
  const tables=ai.DiyTables.filter(x=>names.has(x.Name)),ids=new Set(tables.map(x=>x.Id));
  return {native:{DiyTables:tables,DiyFields:ai.DiyFields.filter(x=>ids.has(x.TableId)),
    DDLStatements:ai.DDLStatements.filter(x=>names.has(x.TableName)),
    PhysicalColumns:ai.PhysicalColumns.filter(x=>names.has(x.TABLE_NAME)),SysMenus:[],DataSets:[]},
  config:{DiyFields:saas.DiyFields.filter(x=>x.Name==='AiLocalMediaRuntime'),
    PhysicalColumns:saas.PhysicalColumns.filter(x=>x.TABLE_NAME==='sys_osclients'&&x.COLUMN_NAME==='AiLocalMediaRuntime'),
    DDLStatements:saas.DDLStatements.filter(x=>x.TableName==='sys_osclients'),
    SysApiEngines:ai.SysApiEngines.filter(x=>x.ApiEngineKey==='platform-ai-runtime')}};
}
test('official local media package candidates have exact structure, owners and no runtime rows',()=>{
  // 媒体能力有自己的最低版本。共享 SaaS 包还须满足同版其它功能的更高要求。
  assert.equal(ai.PackageInfo.ServerMinVersion,'9.7.0');
  assert.ok(comparePackageVersions(saas.PackageInfo.ServerMinVersion,'9.3.4')>=0);
  for(const name of [...names,'mci_ai_gpu_claim']){

    const t=ai.DiyTables.filter(x=>x.Name===name);assert.equal(t.length,1);assert.equal(t[0].ReadPrimary,1);
    assert.ok(ai.DiyFields.filter(x=>x.TableId===t[0].Id).every(x=>x.Readonly===1));
    assert.ok(!ai.SysMenus.some(x=>x.DiyTableId===t[0].Id));assert.ok(!ai.DataSets.some(x=>x.TableName===name));
    assert.ok(ai.DDLStatements.some(x=>x.TableName===name&&/^CREATE UNIQUE INDEX/.test(x.DDL)));
  }
  assert.equal(withoutReviewedTrial(ai).SysApiEngines.length,6);
  assert.deepEqual(validateGeneratorAiTrialPackage(ai),['platform-ai-trial-apply']);
  assert.equal(ai.ResourcePolicies.ApiEngines['platform-local-media-limits'].UpgradePolicy,'Managed');
  assert.equal(ai.SysApiEngines.find(x=>x.ApiEngineKey==='platform-local-media-limits').AllowAnonymous,0);
  assert.equal(ai.SysApiEngines.find(x=>x.ApiEngineKey==='platform-local-media-limits').ApiV8Code,readFileSync(new URL('./platform-local-media-limits.js',import.meta.url),'utf8'));
  assert.equal(ai.ResourcePolicies.ApiEngines['platform-ai-runtime'].UpgradePolicy,'Managed');
  assert.equal(ai.ResourcePolicies.ApiEngines['platform-ai-custom-hook'].UpgradePolicy,'CreateIfMissing');
  assert.equal(ai.SysApiEngines.find(x=>x.ApiEngineKey==='platform-ai-runtime').ApiV8Code,readFileSync(new URL('./platform-ai-runtime.js',import.meta.url),'utf8'));
  assert.equal(ai.SysApiEngines.find(x=>x.ApiEngineKey==='platform-ai-runtime').Version,'v1.1.9');
  assert.ok(ai.PackageInfo.RequiredPlatformCapabilities.includes('Table:mci_ai_gpu_claim'));
  assert.ok(ai.PackageInfo.RequiredPlatformCapabilities.includes('ServerFeature:AiLocalMediaDurablePoolV2'));
  assert.equal(saas.DiyFields.filter(x=>x.Name==='AiLocalMediaRuntime').length,1);
  assert.ok(!saas.DataSets.some(x=>x.TableName==='sys_osclients'&&x.Rows?.length));
});
test('same official exports are idempotent and incomplete or writable native exports fail closed',()=>{
  const e=exported();assert.deepEqual(configureLocalMediaPackages(ai,saas,e.native,e.config),{ai,saas});
  const bad=structuredClone(e);bad.native.DDLStatements=bad.native.DDLStatements.filter(x=>!/^CREATE UNIQUE INDEX/.test(x.DDL));
  assert.throws(()=>configureLocalMediaPackages(ai,saas,bad.native,bad.config),/physical unique index/);
  const writable=structuredClone(e);writable.native.DiyFields[0].Readonly=0;
  assert.throws(()=>configureLocalMediaPackages(ai,saas,writable.native,writable.config),/readonly/);
  const rows=structuredClone(e);rows.native.DataSets=[{TableName:'mci_ai_gpu_slot',Rows:[{ResourceId:'private-gpu'}]}];
  assert.throws(()=>configureLocalMediaPackages(ai,saas,rows.native,rows.config),/structure-only/);
  const oldRuntime=structuredClone(e);oldRuntime.config.SysApiEngines[0].Version='v1.1.5';
  assert.throws(()=>configureLocalMediaPackages(ai,saas,oldRuntime.native,oldRuntime.config),/Managed engine is not verified/);
});
test('V2 claim structure requires exact fields and indexes and preserves both nonunique indexes',()=>{
  const e=exported();const id='test-claim-table';
  // 从真实当前包剥离V2结构组成历史输入；新旧表Id不同仍不能覆盖已经存在的权威元数据。
  const prior=withoutMediaTimeouts(withoutReviewedTrial(ai)),priorClaim=prior.DiyTables.find(x=>x.Name==='mci_ai_gpu_claim');
  prior.DiyTables=prior.DiyTables.filter(x=>x.Id!==priorClaim.Id);
  prior.DiyFields=prior.DiyFields.filter(x=>x.TableId!==priorClaim.Id);
  prior.PhysicalColumns=prior.PhysicalColumns.filter(x=>x.TABLE_NAME!=='mci_ai_gpu_claim');
  prior.DDLStatements=prior.DDLStatements.filter(x=>x.TableName!=='mci_ai_gpu_claim');
  prior.PackageInfo.Version='v9.0.6';prior.PackageInfo.ServerMinVersion='9.0.8';
  const fields=['ResourceId','WorkerId','WorkerInstanceId','TaskKey','BackgroundTaskId','Fence','PromptId',
    'State','Kind','ProfileKey','ReservedVramMiB','ReservedRamBytes','MeasuredImageConcurrency',
    'MeasuredVideoConcurrency','RuntimeFingerprint','ProfileHash','PolicyRevision','ResultJson',
    'Id','CreateTime','UpdateTime','UserId','UserName','IsDeleted'];
  e.native.DiyTables.push({Id:id,Name:'mci_ai_gpu_claim',ReadPrimary:1});
  e.native.DiyFields.push(...fields.map((Name,i)=>({Id:`claim-${i}`,TableId:id,Name,Readonly:1})));
  e.native.PhysicalColumns.push(...fields.map(COLUMN_NAME=>({TABLE_NAME:'mci_ai_gpu_claim',COLUMN_NAME})));
  e.native.DDLStatements.push({TableName:'mci_ai_gpu_claim',DDL:'CREATE TABLE IF NOT EXISTS `mci_ai_gpu_claim` (`TaskKey` varchar(64));'});
  for(const [name,columns,unique] of [
    ['ux_mci_ai_gpu_claim_task',['TaskKey'],true],
    ['idx_mci_ai_gpu_claim_resource_state',['ResourceId','State'],false],
    ['idx_mci_ai_gpu_claim_worker_state',['ResourceId','WorkerId','State'],false]
  ]) e.native.DDLStatements.push({TableName:'mci_ai_gpu_claim',DDL:`CREATE ${unique?'UNIQUE ':''}INDEX \`${name}\` ON \`mci_ai_gpu_claim\` (${columns.map(x=>`\`${x}\``).join(',')});`});
  const options={releaseTime:'2026-11-17 00:00:00'};
  const result=configureLocalMediaPackages(prior,saas,e.native,e.config,options);
  assert.equal(result.ai.DDLStatements.filter(x=>x.TableName==='mci_ai_gpu_claim').length,4);
  assert.equal(result.ai.DiyFields.filter(x=>x.TableId===id).length,24);
  assert.equal(result.ai.PackageInfo.ServerMinVersion,'9.1.11');
  assert.deepEqual(configureLocalMediaPackages(result.ai,result.saas,e.native,e.config,options),result);
  const bad=structuredClone(e);bad.native.DDLStatements=bad.native.DDLStatements.filter(x=>!x.DDL.includes('idx_mci_ai_gpu_claim_worker_state'));
  assert.throws(()=>configureLocalMediaPackages(prior,saas,bad.native,bad.config,options),/index/);
  const misspelled=structuredClone(e);misspelled.native.DiyFields.find(x=>x.TableId===id).Name='BadField';
  assert.throws(()=>configureLocalMediaPackages(prior,saas,misspelled.native,misspelled.config,options),/Claim field closure/);
});
