import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {configureLocalMediaPackages} from './configure-ai-local-media-resource.mjs';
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
  assert.equal(ai.PackageInfo.ServerMinVersion,'9.0.8');assert.equal(saas.PackageInfo.ServerMinVersion,'9.0.8');
  for(const name of names){
    const t=ai.DiyTables.filter(x=>x.Name===name);assert.equal(t.length,1);assert.equal(t[0].ReadPrimary,1);
    assert.ok(ai.DiyFields.filter(x=>x.TableId===t[0].Id).every(x=>x.Readonly===1));
    assert.ok(!ai.SysMenus.some(x=>x.DiyTableId===t[0].Id));assert.ok(!ai.DataSets.some(x=>x.TableName===name));
    assert.ok(ai.DDLStatements.some(x=>x.TableName===name&&/^CREATE UNIQUE INDEX/.test(x.DDL)));
  }
  assert.equal(ai.SysApiEngines.length,4);
  assert.equal(ai.ResourcePolicies.ApiEngines['platform-ai-runtime'].UpgradePolicy,'Managed');
  assert.equal(ai.ResourcePolicies.ApiEngines['platform-ai-custom-hook'].UpgradePolicy,'CreateIfMissing');
  assert.equal(ai.SysApiEngines.find(x=>x.ApiEngineKey==='platform-ai-runtime').ApiV8Code,readFileSync(new URL('./platform-ai-runtime.js',import.meta.url),'utf8'));
  assert.equal(ai.SysApiEngines.find(x=>x.ApiEngineKey==='platform-ai-runtime').Version,'v1.1.6');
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
