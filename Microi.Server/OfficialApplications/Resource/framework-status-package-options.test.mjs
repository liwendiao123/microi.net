import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const read=name=>JSON.parse(fs.readFileSync(new URL('./'+name,import.meta.url),'utf8'));
for(const name of ['app.microi.sys-config.json','app.microi.saas-engine.json']){
 test(name+' distributes independent status hide choices without changing the existing control contract',()=>{
  const p=read(name),field=p.DiyFields.find(x=>x.Name==='HideFrameworkFunctions');assert.ok(field);
  const choices=JSON.parse(field.Data);for(const [Key,Value]of [['FrameworkStatusTop','框架右上角状态区'],['FrameworkStatusSidebar','框架左下角状态区']])assert.deepEqual(choices.filter(x=>x.Key===Key),[{Key,Value}]);
  const cfg=JSON.parse(field.Config);assert.equal(field.Component,'Checkbox');assert.equal(cfg.DataSource,'KeyValue');assert.equal(cfg.SelectSaveField,'Key');assert.equal(cfg.SelectLabel,'Value');
  for(const old of ['Chat','BackgroundTasks','Search','Language','Theme','AI','Bluetooth','SystemStyle','FullScreen'])assert.equal(choices.filter(x=>x.Key===old).length,1,old);
 });
 test(name+' cannot redistribute tenant status layout or visibility selections',()=>{
  const p=read(name);for(const set of p.DataSets??[]){if(String(set.TableName).toLowerCase()!=='sys_config')continue;assert.equal(set.ConflictPolicy,'InsertIfMissing');for(const row of set.Rows??[])assert.ok(!Object.keys(row).some(k=>['frameworkstatuswidgets','hideframeworkfunctions'].includes(k.toLowerCase())));}
  const layout=p.DiyFields.find(x=>x.Name==='FrameworkStatusWidgets');assert.ok(layout);assert.ok(layout.DefaultValue==null||layout.DefaultValue==='');
 });
}
test('status Hook retains Tenant/CreateIfMissing and remains outside SaaS managed ownership',()=>{
 const p=read('app.microi.sys-config.json'),s=read('app.microi.saas-engine.json');assert.deepEqual(p.ResourcePolicies.ApiEngines['platform-framework-status-custom-hook'],{Ownership:'Tenant',UpgradePolicy:'CreateIfMissing'});
 assert.equal(s.SysApiEngines.some(x=>String(x.ApiEngineKey).startsWith('platform-framework-status')),false);
});
