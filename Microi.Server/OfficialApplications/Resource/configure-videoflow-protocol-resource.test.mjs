import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {mergeVideoFlowMother} from './configure-videoflow-protocol-resource.mjs';
const directory=new URL('./',import.meta.url),read=name=>JSON.parse(fs.readFileSync(new URL(name,directory),'utf8'));
const ai=read('app.microi.ai-engine.json'),saas=read('app.microi.saas-engine.json');
function selected(model,names){const tables=model.DiyTables.filter(x=>names.includes(x.Name)),ids=tables.map(x=>x.Id);return structuredClone({DiyTables:tables,DiyFields:model.DiyFields.filter(x=>ids.includes(x.TableId)),PhysicalColumns:model.PhysicalColumns.filter(x=>names.includes(x.TABLE_NAME)),DDLStatements:model.DDLStatements.filter(x=>names.includes(x.TableName)),DataSets:[]});}
// 仅测试夹具：正式包须先从已创建并回读的官方母版导出，不改写已发行包冒充母版。
function catalogMother(){
 const mother=selected(saas,['sys_osclients']),table=mother.DiyTables[0];
 if(!mother.DiyFields.some(row=>row.Name==='AiVideoFlowModels')){
  const template=mother.DiyFields.find(row=>row.Name==='AiVideoFlowAllowedOrigins');
  mother.DiyFields.push({...template,Id:'test-videoflow-models',Name:'AiVideoFlowModels',Label:'网页导演模型目录',Readonly:0,InTableEdit:1});
  const column=mother.PhysicalColumns.find(row=>row.COLUMN_NAME==='AiVideoFlowAllowedOrigins');
  mother.PhysicalColumns.push({...column,COLUMN_NAME:'AiVideoFlowModels',COLUMN_COMMENT:'网页导演模型目录'});
  const ddl=mother.DDLStatements.find(row=>row.TableName===table.Name&&/CREATE\s+TABLE/i.test(row.DDL));
  ddl.DDL=ddl.DDL.replace(/(\s*`AiVideoFlowModelId`)/,'\n  `AiVideoFlowModels` mediumtext NULL COMMENT \'网页导演模型目录\',$1');
 }
 return mother;
}
const saasOptions={kind:'saas',version:'v8.8.33',releaseTime:'2026-11-16 10:00:00',serverMinVersion:'9.1.5'};
function cpuMother(){
 const mother=catalogMother(),name='AiVideoFlowCpuConcurrency',table=mother.DiyTables[0];
 // 测试专用完整母版夹具；实际发行必须使用正式MCP创建并回读的字段，不凭夹具写应用包。
 const template=mother.DiyFields.find(row=>row.Name==='AiVideoFlowTimeoutSeconds');
 mother.DiyFields.push({...template,Id:'test-cpu-concurrency',Name:name,Label:'CPU导演并发上限',Type:'int',
  Component:'NumberText',DefaultValue:'1',Readonly:0,InTableEdit:1});
 const physical=mother.PhysicalColumns.find(row=>row.COLUMN_NAME==='AiVideoFlowTimeoutSeconds');
 mother.PhysicalColumns.push({...physical,COLUMN_NAME:name,DATA_TYPE:'int',COLUMN_TYPE:'int',IS_NULLABLE:'YES',COLUMN_DEFAULT:'1'});
 const ddl=mother.DDLStatements.find(row=>row.TableName===table.Name&&/CREATE\s+TABLE/i.test(row.DDL));
 ddl.DDL=ddl.DDL.replace(/(\s*`AiVideoFlowModelId`)/,`\n  \`${name}\` int NULL DEFAULT 1 COMMENT 'CPU导演并发上限',$1`);
 return mother;
}
test('CPU bounded concurrency requires official metadata physical default and DDL closure plus compatible runtime',()=>{
 const options={...saasOptions,version:'v8.8.42',serverMinVersion:'9.1.13'};
 const mother=cpuMother(),next=mergeVideoFlowMother(saas,mother,options);
 const field=next.DiyFields.find(row=>row.Name==='AiVideoFlowCpuConcurrency');
 assert.equal(field.Readonly,1);assert.equal(field.InTableEdit,0);assert.equal(field.DefaultValue,'1');
 assert.deepEqual(next.DataSets,saas.DataSets);assert.deepEqual(next.SysApiEngines,saas.SysApiEngines);
 assert.deepEqual(mergeVideoFlowMother(next,mother,options),next);
 for(const mutation of [
  value=>value.DiyFields=value.DiyFields.filter(row=>row.Name!=='AiVideoFlowCpuConcurrency'),
  value=>value.PhysicalColumns=value.PhysicalColumns.filter(row=>row.COLUMN_NAME!=='AiVideoFlowCpuConcurrency'),
  value=>value.PhysicalColumns.find(row=>row.COLUMN_NAME==='AiVideoFlowCpuConcurrency').IS_NULLABLE='NO',
  value=>value.PhysicalColumns.find(row=>row.COLUMN_NAME==='AiVideoFlowCpuConcurrency').COLUMN_DEFAULT='4',
  value=>value.DDLStatements.forEach(row=>row.DDL=row.DDL.split('\n').filter(line=>!line.includes('`AiVideoFlowCpuConcurrency`')).join('\n')),
 ]){
  const invalid=cpuMother();mutation(invalid);assert.throws(()=>mergeVideoFlowMother(saas,invalid,options),/CpuConcurrency/);
 }
 for(const serverMinVersion of ['9.1.12','9.0.99','8.99.99',undefined])
  assert.throws(()=>mergeVideoFlowMother(saas,cpuMother(),{...options,serverMinVersion}),/CpuConcurrency/);
});
test('permanent receipt metadata merge preserves existing engines and business seeds',()=>{
 const mother=selected(ai,['mci_ai_videoflow_model_receipt','mci_ai_videoflow_file_receipt']);
 const next=mergeVideoFlowMother(ai,mother,{kind:'receipts',version:'v9.0.6',releaseTime:'2026-11-13 21:00:00'});
 assert.deepEqual(next.DataSets,ai.DataSets);assert.deepEqual(next.SysApiEngines,ai.SysApiEngines);assert.equal(next.DiyTables.length,ai.DiyTables.length);
 assert.ok(next.DDLStatements.some(x=>x.IndexName==='uk_ai_videoflow_file_request'));
});
test('SaaS merge preserves all latest tabs and contains no tenant configuration data',()=>{
 const mother=catalogMother();const next=mergeVideoFlowMother(saas,mother,saasOptions);
 assert.deepEqual(next.DataSets,saas.DataSets);assert.equal(next.DiyTables.find(x=>x.Name==='sys_osclients').Tabs,saas.DiyTables.find(x=>x.Name==='sys_osclients').Tabs);
 assert.equal(next.PackageInfo.ServerMinVersion,'9.1.5');
 const catalog=next.DiyFields.find(row=>row.Name==='AiVideoFlowModels');
 assert.equal(catalog.Readonly,1);assert.equal(catalog.InTableEdit,0);assert.equal(catalog.Type,'mediumtext');assert.match(catalog.Description,/microi_manage_saas_videoflow/);
 assert.equal(next.PackageInfo.FieldCount,next.DiyFields.length);assert.equal(next.PackageInfo.PhysicalColumnCount,next.PhysicalColumns.length);
 assert.deepEqual(mergeVideoFlowMother(next,mother,saasOptions),next);
});
test('SaaS metadata export cannot unlock signing status or expose ordinary editable bridge credentials',()=>{
 const mother=catalogMother();
 mother.DiyFields.find(row=>row.Name==='AuthSecret').IsLockField=0;
 const secret=mother.DiyFields.find(row=>row.Name==='AiVideoFlowSharedSecret');secret.Readonly=0;secret.Visible=1;secret.AppVisible=1;
 const next=mergeVideoFlowMother(saas,mother,saasOptions);
 assert.equal(next.DiyFields.find(row=>row.Name==='AuthSecret').IsLockField,1);
 const secured=next.DiyFields.find(row=>row.Name==='AiVideoFlowSharedSecret');assert.equal(secured.Readonly,1);assert.equal(secured.Visible,0);assert.equal(secured.AppVisible,0);
 assert.equal(mother.DiyFields.find(row=>row.Name==='AuthSecret').IsLockField,0);
});
test('missing permanent unique index cannot be published',()=>{
 const mother=selected(ai,['mci_ai_videoflow_model_receipt','mci_ai_videoflow_file_receipt']);mother.DDLStatements=mother.DDLStatements.filter(x=>x.IndexName!=='uk_ai_videoflow_file_request');
 assert.throws(()=>mergeVideoFlowMother(ai,mother,{kind:'receipts',version:'v9.0.6',releaseTime:'2026-11-13 21:00:00'}),/UniqueIndex/);
});
test('pure layout groups never become fabricated physical columns in mother DDL',()=>{
 const mother=catalogMother(),table=mother.DiyTables[0];
 mother.DiyFields.push({Id:'layout-only',TableId:table.Id,Name:'LayoutOnlyGroup',Component:'CollapseGroup'});
 const ddl=mother.DDLStatements.find(row=>/CREATE\s+TABLE/i.test(row.DDL));
 ddl.DDL=ddl.DDL.replace(/\n\)/,',\n  `LayoutOnlyGroup` varchar(255) NULL\n)');
 const next=mergeVideoFlowMother(saas,mother,saasOptions);
 assert.ok(next.DiyFields.some(row=>row.Name==='LayoutOnlyGroup'));
 assert.ok(!next.DDLStatements.some(row=>row.DDL.includes('`LayoutOnlyGroup`')));
});
test('customer engines and business row exports are refused',()=>{
 const mother=selected(ai,['mci_ai_videoflow_model_receipt','mci_ai_videoflow_file_receipt']);mother.DataSets=[{Rows:[{SessionToken:'must-not-export'}]}];
 assert.throws(()=>mergeVideoFlowMother(ai,mother,{kind:'receipts',version:'v9.0.6',releaseTime:'2026-11-13 21:00:00'}),/BusinessData/);
 mother.DataSets=[];const bad=structuredClone(ai);bad.SysApiEngines.push({ApiEngineKey:'nz-private-engine'});
 assert.throws(()=>mergeVideoFlowMother(bad,mother,{kind:'receipts',version:'v9.0.6',releaseTime:'2026-11-13 21:00:00'}),/CustomerEngine/);
});
test('model catalog metadata requires the complete nullable mediumtext closure',()=>{
 for(const missing of ['field','column','ddl']){
  const mother=catalogMother();
  if(missing==='field')mother.DiyFields=mother.DiyFields.filter(row=>row.Name!=='AiVideoFlowModels');
  if(missing==='column')mother.PhysicalColumns=mother.PhysicalColumns.filter(row=>row.COLUMN_NAME!=='AiVideoFlowModels');
  if(missing==='ddl')for(const row of mother.DDLStatements)row.DDL=row.DDL.split('\n').filter(line=>!line.includes('`AiVideoFlowModels`')).join('\n');
  assert.throws(()=>mergeVideoFlowMother(saas,mother,saasOptions),/Models/);
 }
 for(const mutation of [
  mother=>mother.DiyFields.find(row=>row.Name==='AiVideoFlowModels').Type='varchar(50)',
  mother=>mother.PhysicalColumns.find(row=>row.COLUMN_NAME==='AiVideoFlowModels').IS_NULLABLE='NO',
  mother=>mother.PhysicalColumns.find(row=>row.COLUMN_NAME==='AiVideoFlowModels').COLUMN_DEFAULT='[]',
 ]){
  const mother=catalogMother();mutation(mother);
  assert.throws(()=>mergeVideoFlowMother(saas,mother,saasOptions),/ModelsPhysical/);
 }
});
test('model catalog refuses missing runtime binding and tenant configuration rows',()=>{
 for(const serverMinVersion of [undefined,'latest','9.0.8','9.0.7','8.99.99']){
  assert.throws(()=>mergeVideoFlowMother(saas,catalogMother(),{...saasOptions,serverMinVersion}),/ModelsRuntimeVersion/);
 }
 const bad=structuredClone(saas);bad.DataSets.push({TableName:'sys_osclients',Rows:[{AiVideoFlowModels:'tenant-specific'}]});
 assert.throws(()=>mergeVideoFlowMother(bad,catalogMother(),saasOptions),/TenantConfiguration/);
});
