import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {mergeVideoFlowMother} from './configure-videoflow-protocol-resource.mjs';
const directory=new URL('./',import.meta.url),read=name=>JSON.parse(fs.readFileSync(new URL(name,directory),'utf8'));
const ai=read('app.microi.ai-engine.json'),saas=read('app.microi.saas-engine.json');
function selected(model,names){const tables=model.DiyTables.filter(x=>names.includes(x.Name)),ids=tables.map(x=>x.Id);return {DiyTables:tables,DiyFields:model.DiyFields.filter(x=>ids.includes(x.TableId)),PhysicalColumns:model.PhysicalColumns.filter(x=>names.includes(x.TABLE_NAME)),DDLStatements:model.DDLStatements.filter(x=>names.includes(x.TableName)),DataSets:[]};}
test('permanent receipt metadata merge preserves existing engines and business seeds',()=>{
 const mother=selected(ai,['mci_ai_videoflow_model_receipt','mci_ai_videoflow_file_receipt']);
 const next=mergeVideoFlowMother(ai,mother,{kind:'receipts',version:'v9.0.6',releaseTime:'2026-11-13 21:00:00'});
 assert.deepEqual(next.DataSets,ai.DataSets);assert.deepEqual(next.SysApiEngines,ai.SysApiEngines);assert.equal(next.DiyTables.length,ai.DiyTables.length);
 assert.ok(next.DDLStatements.some(x=>x.IndexName==='uk_ai_videoflow_file_request'));
});
test('SaaS merge preserves all latest tabs and contains no tenant configuration data',()=>{
 const mother=selected(saas,['sys_osclients']);const next=mergeVideoFlowMother(saas,mother,{kind:'saas',version:'v8.8.30',releaseTime:'2026-11-13 21:00:00'});
 assert.deepEqual(next.DataSets,saas.DataSets);assert.equal(next.DiyTables.find(x=>x.Name==='sys_osclients').Tabs,saas.DiyTables.find(x=>x.Name==='sys_osclients').Tabs);
 assert.equal(next.PackageInfo.ServerMinVersion,'9.0.8');
});
test('SaaS metadata export cannot unlock signing status or expose ordinary editable bridge credentials',()=>{
 const mother=selected(saas,['sys_osclients']);
 mother.DiyFields.find(row=>row.Name==='AuthSecret').IsLockField=0;
 const secret=mother.DiyFields.find(row=>row.Name==='AiVideoFlowSharedSecret');secret.Readonly=0;secret.Visible=1;secret.AppVisible=1;
 const next=mergeVideoFlowMother(saas,mother,{kind:'saas',version:'v8.8.30',releaseTime:'2026-11-13 21:00:00'});
 assert.equal(next.DiyFields.find(row=>row.Name==='AuthSecret').IsLockField,1);
 const secured=next.DiyFields.find(row=>row.Name==='AiVideoFlowSharedSecret');assert.equal(secured.Readonly,1);assert.equal(secured.Visible,0);assert.equal(secured.AppVisible,0);
 assert.equal(mother.DiyFields.find(row=>row.Name==='AuthSecret').IsLockField,0);
});
test('missing permanent unique index cannot be published',()=>{
 const mother=selected(ai,['mci_ai_videoflow_model_receipt','mci_ai_videoflow_file_receipt']);mother.DDLStatements=mother.DDLStatements.filter(x=>x.IndexName!=='uk_ai_videoflow_file_request');
 assert.throws(()=>mergeVideoFlowMother(ai,mother,{kind:'receipts',version:'v9.0.6',releaseTime:'2026-11-13 21:00:00'}),/UniqueIndex/);
});
test('pure layout groups never become fabricated physical columns in mother DDL',()=>{
 const mother=selected(saas,['sys_osclients']),table=mother.DiyTables[0];
 mother.DiyFields.push({Id:'layout-only',TableId:table.Id,Name:'LayoutOnlyGroup',Component:'CollapseGroup'});
 const ddl=mother.DDLStatements.find(row=>/CREATE\s+TABLE/i.test(row.DDL));
 ddl.DDL=ddl.DDL.replace(/\n\)/,',\n  `LayoutOnlyGroup` varchar(255) NULL\n)');
 const next=mergeVideoFlowMother(saas,mother,{kind:'saas',version:'v8.8.30',releaseTime:'2026-11-13 21:00:00'});
 assert.ok(next.DiyFields.some(row=>row.Name==='LayoutOnlyGroup'));
 assert.ok(!next.DDLStatements.some(row=>row.DDL.includes('`LayoutOnlyGroup`')));
});
test('customer engines and business row exports are refused',()=>{
 const mother=selected(ai,['mci_ai_videoflow_model_receipt','mci_ai_videoflow_file_receipt']);mother.DataSets=[{Rows:[{SessionToken:'must-not-export'}]}];
 assert.throws(()=>mergeVideoFlowMother(ai,mother,{kind:'receipts',version:'v9.0.6',releaseTime:'2026-11-13 21:00:00'}),/BusinessData/);
 mother.DataSets=[];const bad=structuredClone(ai);bad.SysApiEngines.push({ApiEngineKey:'nz-private-engine'});
 assert.throws(()=>mergeVideoFlowMother(bad,mother,{kind:'receipts',version:'v9.0.6',releaseTime:'2026-11-13 21:00:00'}),/CustomerEngine/);
});
