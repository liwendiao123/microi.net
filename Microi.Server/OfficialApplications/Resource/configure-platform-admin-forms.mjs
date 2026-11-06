import fs from 'node:fs';
import {applyOfficialNotice} from './official-api-engine-notice.mjs';
const directory=new URL('./',import.meta.url);
const read=name=>JSON.parse(fs.readFileSync(new URL(name,directory),'utf8'));
const spec=read('platform-admin-forms.json');
const files=['app.microi.sys_user.json','app.microi.saas-engine.json','app.microi.store.json'];
const versions=['v8.7.13','v8.8.16','v8.8.6'];
const descriptions=['帐号、岗位增加受保护的批量删除，保留可信目录与会话处理。','角色增加受保护的批量删除和基础信息、MCP配置、表直连权限分组。','发布新应用仅保留基础关键信息，次要字段移至更多信息；保留制作应用与更新日志。'];
for(let index=0;index<files.length;index++){
 const p=read(files[index]);
 if(index===0&&!p.SysMenus.some(m=>m.Id===spec.jobModule.Id))p.SysMenus.push(spec.jobModule);
 for(const {moduleId,button} of Object.values(spec.batch)){
  const m=p.SysMenus.find(m=>m.Id===moduleId);if(!m)continue;
  const buttons=JSON.parse(m.BatchSelectMoreBtns||'[]').filter(b=>b.Id!==button.Id);buttons.push(button);m.BatchSelectMoreBtns=JSON.stringify(buttons);
 }
 if(index===0){
  const key='platform-directory-batch-delete';
  const policy={Ownership:'Platform',UpgradePolicy:'Managed'};
  const source=applyOfficialNotice(fs.readFileSync(new URL(key+'.js',directory),'utf8'),{appName:'系统账号',key,policy});
  const template=p.SysApiEngines.find(e=>e.ApiEngineKey==='platform-sys-user-admin');
  const existing=p.SysApiEngines.find(e=>e.ApiEngineKey===key);
  const engine={...template,Id:'01M6R2Q0A0EP7AYGF3ZZKGQ47G',ApiEngineKey:key,ApiName:'系统目录批量删除',ApiV8Code:source,Version:'v1.0.0',ApiRoutes:'',ApiAddress:'/apiengine/'+key,ApiRole:'["$authenticated"]',AllowAnonymous:0,StopHttp:0,IsEnable:1,ChangeHistory:'2026-11-06 v1.0.0 系统帐号、角色与岗位的受保护批量删除，保留逐项可信回执。'};
  if(existing)Object.assign(existing,engine);else p.SysApiEngines.push(engine);
  p.ResourcePolicies.ApiEngines[key]=policy;
 }
 if(index===1){
  p.SysApiEngines=p.SysApiEngines.filter(e=>e.ApiEngineKey!=='platform-directory-batch-delete');
  delete p.ResourcePolicies.ApiEngines['platform-directory-batch-delete'];
 }
 if(index===2){
  const table=p.DiyTables.find(t=>t.Id===spec.market.tableId);if(!table)throw Error('Missing owned marketplace form');
  table.Tabs=JSON.stringify(spec.market.tabs);table.Column=2;
  // 标准当前租户登记表单使用原生表/菜单ACL读取。下载接口默认要求
  // 已发布包，不能拿它当新草稿的表单读取替代，也不能放宽包完整性。
  const apiReplace=JSON.parse(table.ApiReplace||'{}');apiReplace.Select='';table.ApiReplace=JSON.stringify(apiReplace);
  const typeField=p.DiyFields.find(f=>f.Name==='ApplicationType');
  const typeOptions=JSON.parse(typeField.Data||'[]');
  if(!typeOptions.some(option=>option.Key==='Regular'))typeOptions.unshift({Key:'Regular',Value:'普通平台应用'});
  typeField.Data=JSON.stringify(typeOptions);typeField.DefaultValue='Regular';
  for(const patch of spec.market.patches){
   const field=p.DiyFields.find(f=>f.Name===patch.name||f.Id===patch.id);if(!field)throw Error('Missing owned marketplace field '+patch.name);
   field.Tab=patch.tab;if(patch.sort!==undefined)field.Sort=patch.sort;
  }
 }
 p.PackageInfo.Version=versions[index];
 p.PackageInfo.ChangeLog={Version:versions[index],Title:'平台管理表单与批量操作完善',ChangeType:'Optimize',Content:descriptions[index],ReleaseTime:'2026-11-06 18:00:00'};
 const line='2026-11-06 '+versions[index]+' '+descriptions[index];
 p.PackageInfo.ChangeHistory=[line,...String(p.PackageInfo.ChangeHistory||'').split('\n').filter(x=>x&&!x.includes(' '+versions[index]+' '))].join('\n')+'\n';
 p.PackageInfo.MenuCount=p.SysMenus.length;p.PackageInfo.ApiEngineCount=p.SysApiEngines.length;
 fs.writeFileSync(new URL(files[index],directory),JSON.stringify(p,null,2)+'\n');
 console.log(files[index]+': '+versions[index]);
}
