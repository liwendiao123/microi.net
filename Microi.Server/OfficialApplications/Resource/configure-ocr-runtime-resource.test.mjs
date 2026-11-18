import assert from 'node:assert/strict';
import test from 'node:test';
import {reconcileOcrRuntimeResource} from './configure-ocr-runtime-resource.mjs';

function fixture() {
  const tableId = '6fc136be-9346-4508-af0d-988b25987d51';
  const names = ['OcrVideoMaxFileMB','OcrVideoSourcesJson'];
  const engine = {ApiEngineKey:'platform-ocr-recognize',Version:'v1.0.4',EnableLog:0,ApiV8Code:'Microi.OCR/2'};
  return {
    original:{PackageInfo:{Version:'v1.2.3'},SysApiEngines:[{...engine,Version:'v1.0.2'}, {ApiEngineKey:'unrelated',ApiV8Code:'keep'}],
      ResourcePolicies:{ApiEngines:{'platform-ocr-recognize':{UpgradePolicy:'Managed'}}},
      DDLStatements:[{TableName:'sys_osclients',DDL:'CREATE TABLE `sys_osclients` (\n  `Id` varchar(64) NULL,\n)'}],
      DiyFields:[{TableId:tableId,Name:'AnotherTask',Id:'preserve'}],
      PhysicalColumns:[],DataSets:[{Name:'preserve'}]},
    mother:{SysApiEngines:[engine],DiyFields:names.map(Name=>({TableId:tableId,Name,Id:Name,Config:'{"TextShowPassword":true}'})),
      PhysicalColumns:names.map(COLUMN_NAME=>({TABLE_NAME:'sys_osclients',COLUMN_NAME,IS_NULLABLE:'YES',COLUMN_DEFAULT:null})),
      DDLStatements:[{TableName:'sys_osclients',DDL:'CREATE TABLE `sys_osclients` (\n  `Id` varchar(64) NULL,\n  `OcrVideoMaxFileMB` int NULL,\n  `OcrVideoSourcesJson` mediumtext NULL,\n)'}]}
  };
}

test('OCR projection preserves unrelated package changes and native secret-control metadata',()=>{
  const {original,mother}=fixture();
  const before=structuredClone(original);
  const {model,changed}=reconcileOcrRuntimeResource(original,mother);
  assert.equal(changed,true);
  assert.deepEqual(original,before);
  assert.deepEqual(model.DataSets,before.DataSets);
  assert.deepEqual(model.SysApiEngines[1],before.SysApiEngines[1]);
  assert.deepEqual(model.DiyFields[0],before.DiyFields[0]);
  assert.equal(model.DiyFields[2].Config,'{"TextShowPassword":true}');
  assert.equal(model.PackageInfo.FieldCount,3);
  assert.equal(reconcileOcrRuntimeResource(model,mother).changed,false);
});

test('OCR projection rejects logging documents, missing mother columns and conflicting ownership',()=>{
  for (const mutate of [
    value=>value.mother.SysApiEngines[0].EnableLog=1,
    value=>value.mother.PhysicalColumns.pop(),
    value=>value.original.ResourcePolicies.ApiEngines['platform-ocr-recognize'].UpgradePolicy='CreateIfMissing',
    value=>value.mother.PhysicalColumns[0].COLUMN_DEFAULT='customer-value'
  ]) {
    const value=fixture(); mutate(value);
    assert.throws(()=>reconcileOcrRuntimeResource(value.original,value.mother));
  }
});
