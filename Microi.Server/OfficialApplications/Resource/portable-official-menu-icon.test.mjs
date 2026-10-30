import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import {normalizeOfficialMenuIcon as normalize,buildPortableOfficialMenuIconSql as buildSql} from './portable-official-menu-icon.mjs';
const relative='/itdos/microi/webos-icons/ios-skeuomorphic-v2/202609/ai.webp',absolute='https://file.microi.net'+relative;
test('可信官方默认图片跨租户继续使用经过公开验证的官方CDN',()=>{
  assert.equal(normalize(relative,true),absolute);
  assert.equal(normalize('/itdos/sysmenu/20241019/reminders.png',true),'https://file.microi.net/itdos/sysmenu/20241019/reminders.png');
  assert.equal(normalize('/upload/sysmenu/201905/legacy_preview.png',true),'https://file.microi.net/upload/sysmenu/201905/legacy_preview.png');
});
test('菜单上传对象和数组保留元数据，仅修正图片地址且重复执行幂等',()=>{
  for(const input of [JSON.stringify({Id:'icon',Name:'a',Path:relative,State:1}),JSON.stringify([{Path:relative},{Path:absolute}])]){
    const output=normalize(input,true);assert.ok(output.includes(absolute));assert.equal(normalize(output,true),output);
    const parsed=JSON.parse(output);if(!Array.isArray(parsed))assert.equal(parsed.Id,'icon');
  }
});
test('普通来源、私有及客户路径、签名参数、越界路径和内置字体图标不被公开重写',()=>{
  assert.equal(normalize(relative,false),relative);
  for(const input of ['fas fa-user','Box','/customer/private/a.png','/itdos/private/a.png',relative+'?token=secret','/itdos/sysmenu/../../private/a.png','{bad json}',absolute])assert.equal(normalize(input,true),input);
});
test('模板图片 SQL 仅更新发生变化的默认图标并转义原值与Id',()=>{
  const result=buildSql([{Id:"id'1",Icon:relative},{Id:'private',Icon:'/private/x.png'},{Id:'font',Icon:'fas fa-cog'}]);
  assert.equal(result.Count,1);assert.match(result.Sql,/WHERE Id='id''1'/);assert.ok(result.Sql.includes(absolute));
  assert.ok(!result.Sql.includes('private'));
});
test('空库保留授权平台接口，默认图标在所有清理结束后写入',()=>{
  const p=JSON.parse(fs.readFileSync(new URL('./app.microi.saas-engine.json',import.meta.url),'utf8'));
  const s=p.SysApiEngines.find(e=>e.ApiEngineKey==='admin_get_empty_database_sanitization_sql').ApiV8Code;
  assert.doesNotMatch(s,/delete from sys_apiengine where ApiEngineKey='check-license'/i);
  assert.ok(s.includes(normalize.toString()));
  assert.ok(s.lastIndexOf('${portableMenuIcons.Sql}')>s.lastIndexOf('${cleanupOperationalResidueSql}'));
});
test('商城导入只在原有可信官方包门禁下规范声明的图标，不增加缺省覆盖',()=>{
  const p=JSON.parse(fs.readFileSync(new URL('./app.microi.store.json',import.meta.url),'utf8'));
  const s=p.SysApiEngines.find(e=>e.ApiEngineKey==='import-microi-store-package').ApiV8Code;
  assert.ok(s.includes(normalize.toString()));
  assert.match(s,/hasOwnProperty.call\(modelCopy, 'Icon'\)[\s\S]{0,150}normalizeOfficialMenuIcon\(modelCopy.Icon, trustedOfficialPlatformPackage\)/);
  const context=vm.createContext({});vm.runInContext(normalize.toString(),context);
  assert.equal(context.normalizeOfficialMenuIcon(relative,true),absolute);
});
