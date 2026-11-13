import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { configureFirstPasswordPolicyPackage } from './configure-first-password-policy-resource.mjs';

function packageFor(name='系统设置') {
  return {PackageInfo:{Name:name,Version:'v1.0.0'},DiyTables:[{Id:'config',Name:'Sys_Config',Tabs:JSON.stringify([{Id:'password',Name:'密码强度',Display:true}])}],
    DiyFields:[{Id:'existing',TableId:'config',Name:'Existing',Config:'preserve'}],PhysicalColumns:[],
    DDLStatements:[{TableName:'Sys_Config',DDL:'CREATE TABLE IF NOT EXISTS `Sys_Config` (\n  `Id` varchar(36) NOT NULL PRIMARY KEY\n) ENGINE=InnoDB;'}],
    DataSets:[{TableName:'sys_config',Rows:[{Id:'tenant',PwdForceFirstChange:1}]}],SysApiEngines:[{ApiEngineKey:'hook',ApiV8Code:'tenant'}]};
}
function mother() { const p=packageFor();p.DiyFields.push({Id:'force',TableId:'config',Name:'PwdForceFirstChange',Label:'首次登录强制修改密码',Type:'int',Component:'Switch',Visible:1,AppVisible:1,Readonly:0,DefaultValue:'0',Tab:'password'});p.PhysicalColumns.push({TABLE_NAME:'sys_config',COLUMN_NAME:'PwdForceFirstChange',DATA_TYPE:'int',COLUMN_TYPE:'int(11)',IS_NULLABLE:'YES',COLUMN_DEFAULT:null});return p; }
const release={previous:'v1.0.0',version:'v1.0.1',time:'2026-11-13 14:20:00'};

test('both official owners deliver one visible nullable switch under the real password tab',()=>{
  for(const name of ['系统设置','SaaS引擎']) {
    const old=packageFor(name), before=structuredClone(old), result=configureFirstPasswordPolicyPackage(old,mother(),release);
    assert.deepEqual(old,before);
    assert.equal(result.DiyFields.filter(f=>f.Name==='PwdForceFirstChange').length,1);
    assert.match(result.DDLStatements[0].DDL,/`PwdForceFirstChange` int NULL/);
    assert.deepEqual(result.DataSets,old.DataSets);
    assert.deepEqual(result.SysApiEngines,old.SysApiEngines);
    assert.equal(result.PackageInfo.ChangeLog.Version,'v1.0.1');
    assert.deepEqual(configureFirstPasswordPolicyPackage(result,mother(),release),result);
  }
});
test('missing or unsafe mother metadata, duplicate resources and stale release fail closed',()=>{
  for(const mutate of [p=>p.DiyFields.pop(),p=>p.DiyFields.at(-1).Visible=0,p=>p.DiyFields.at(-1).DefaultValue='1',p=>p.PhysicalColumns[0].IS_NULLABLE='NO']){
    const m=mother();mutate(m);assert.throws(()=>configureFirstPasswordPolicyPackage(packageFor(),m,release));
  }
  assert.throws(()=>configureFirstPasswordPolicyPackage(packageFor('other'),mother(),release));
  assert.throws(()=>configureFirstPasswordPolicyPackage(packageFor(),mother(),{...release,version:'v1.0.0'}));
});
test('shipped full packages contain the first-login setting without seeding tenant values',()=>{
  for(const name of ['sys-config','saas-engine']) {
    const p=JSON.parse(fs.readFileSync(new URL(`app.microi.${name}.json`,import.meta.url),'utf8'));
    const t=p.DiyTables.find(t=>t.Name.toLowerCase()==='sys_config');
    const matches=p.DiyFields.filter(f=>f.TableId===t.Id&&f.Name==='PwdForceFirstChange');
    assert.equal(matches.length,1,`${name} missing first-login setting`);
    assert.equal(matches[0].Visible,1);assert.equal(matches[0].AppVisible,1);assert.equal(matches[0].Component,'Switch');
    assert.equal(matches[0].DefaultValue,'0');assert.equal(matches[0].FormWidth??null,null);
    assert.equal(JSON.parse(t.Tabs).find(tab=>tab.Id===matches[0].Tab)?.Name,'密码强度');
    assert.equal(p.PhysicalColumns.filter(c=>c.TABLE_NAME.toLowerCase()==='sys_config'&&c.COLUMN_NAME==='PwdForceFirstChange').length,1);
    for(const d of p.DataSets||[]) if(String(d.TableName).toLowerCase()==='sys_config') for(const row of d.Rows||[]) assert.equal(Object.hasOwn(row,'PwdForceFirstChange'),false);
  }
});
