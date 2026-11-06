import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {configureThemeMaterialPackage, MATERIAL_RELEASE_TITLE} from './configure-theme-material-resource.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(name,import.meta.url),'utf8'));
const mother = read('./theme-material-fields.json');
const preferenceSource = fs.readFileSync(new URL('./platform-user-update-preferences.js',import.meta.url),'utf8');
const before = name => read(`./app.microi.${name}.json`);

test('母版材质只投影真实两字段/物理列，保留表布局、菜单、种子和所有其它资源', () => {
  for (const name of ['sys-config','sys_user','saas-engine']) {
    const input=before(name), {model}=configureThemeMaterialPackage(input,mother,preferenceSource,name);
    assert.deepEqual(model.DiyTables,input.DiyTables);assert.deepEqual(model.SysMenus,input.SysMenus);assert.deepEqual(model.DataSets,input.DataSets);
    assert.deepEqual(model.ResourcePolicies,input.ResourcePolicies);
    for (const item of input.DiyFields.filter(field=>field.Name!=='ThemeMaterial')) assert.ok(model.DiyFields.some(field=>JSON.stringify(field)===JSON.stringify(item)));
    const expected = name==='sys-config'?['sys_config']:name==='sys_user'?['sys_user']:['sys_config','sys_user'];
    for (const tableName of expected) {
      const table=model.DiyTables.find(row=>row.Name.toLowerCase()===tableName);
      const field=model.DiyFields.filter(row=>row.TableId===table.Id&&row.Name==='ThemeMaterial');assert.equal(field.length,1);
      assert.equal(field[0].Component,'Radio');assert.equal(field[0].DefaultValue,tableName==='sys_user'?'System':'Solid');
      assert.deepEqual(JSON.parse(field[0].Data).map(row=>row.Key),tableName==='sys_user'?['System','Solid','Glass','Frosted','Liquid']:['Solid','Glass','Frosted','Liquid']);
      const physical=model.PhysicalColumns.filter(row=>row.TABLE_NAME.toLowerCase()===tableName&&row.COLUMN_NAME==='ThemeMaterial');assert.equal(physical.length,1);assert.equal(physical[0].IS_NULLABLE,'YES');
      const ddl=model.DDLStatements.find(row=>row.TableName.toLowerCase()===tableName&&/^CREATE TABLE/i.test(row.DDL));assert.equal(ddl.DDL.match(/`ThemeMaterial` /g)?.length,1);
    }
    for(const [key,resource] of [['FieldCount','DiyFields'],['PhysicalColumnCount','PhysicalColumns'],['ApiEngineCount','SysApiEngines']]) assert.equal(model.PackageInfo[key],model[resource].length);
  }
});

test('个人偏好Managed引擎仅由系统账号拥有且与独立源码/版本一致', () => {
  for (const name of ['sys-config','sys_user','saas-engine']) {
    const {model}=configureThemeMaterialPackage(before(name),mother,preferenceSource,name);
    const engines=model.SysApiEngines.filter(row=>row.ApiEngineKey==='platform-user-update-preferences');
    assert.equal(engines.length,name==='sys_user'?1:0);
    if (engines.length) {assert.equal(engines[0].ApiV8Code,preferenceSource.replaceAll('\r\n','\n'));assert.equal(engines[0].Version,'v1.2.2');}
  }
});

test('重复投影保持同版本同字节，保留历史日志，同一批修订不连续升包', () => {
  const input=before('sys_user');input.DiyFields=input.DiyFields.filter(row=>row.Name!=='ThemeMaterial');
  const first=configureThemeMaterialPackage(input,mother,preferenceSource,'sys_user');assert.equal(first.changed,true);
  const second=configureThemeMaterialPackage(first.model,mother,preferenceSource,'sys_user');assert.equal(second.changed,false);assert.deepEqual(second.model,first.model);
  assert.equal(first.model.PackageInfo.ChangeLog.Title,MATERIAL_RELEASE_TITLE);
  assert.ok(first.model.PackageInfo.ChangeHistory.includes(input.PackageInfo.ChangeHistory || ''));
  const revision=structuredClone(first.model);revision.DiyFields.find(row=>row.Name==='ThemeMaterial').Label='drift';
  const repaired=configureThemeMaterialPackage(revision,mother,preferenceSource,'sys_user');
  assert.equal(repaired.model.PackageInfo.Version,first.model.PackageInfo.Version);
  assert.equal(repaired.model.PackageInfo.ChangeHistory,first.model.PackageInfo.ChangeHistory);
});

test('缺少母版、类型/枚举漂移、无归属或错误Managed策略均失败且不修改输入', () => {
  for (const mutate of [m=>m.fields.pop(),m=>m.columns.pop(),m=>m.fields[0].Type='mediumtext',m=>m.fields[0].Data='[]',m=>delete m.columnDdl['sys_config.ThemeMaterial']]) {
    const source=structuredClone(mother);mutate(source);const input=before('saas-engine'), original=JSON.stringify(input);
    assert.throws(()=>configureThemeMaterialPackage(input,source,preferenceSource,'saas-engine'));assert.equal(JSON.stringify(input),original);
  }
  const input=before('sys_user');input.ResourcePolicies.ApiEngines['platform-user-update-preferences'].UpgradePolicy='CreateIfMissing';
  assert.throws(()=>configureThemeMaterialPackage(input,mother,preferenceSource,'sys_user'),/Managed/);
  assert.throws(()=>configureThemeMaterialPackage(before('sys_user'),mother,preferenceSource,'other'),/责任包/);
});
