import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// 执行真实SFC中的权限计算和导航方法；不借账号名称或_IsAdmin推断平台等级。
const source=readFileSync(new URL('../src/layout/components/ThemeSelect.vue',import.meta.url),'utf8');
const script=source.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/import\s+[\s\S]*?\s+from\s+["'][^"']+["'];/g,'').replace('export default','const component =');
const component=new Function(`const Brush={},Sunny={},Moon={},Check={},MagicStick={},InfoFilled={},Grid={},Menu={},Expand={},Setting={},UiDensitySelect={};${script};return component;`)();
test('主题面板系统设置入口只给已登录平台超级管理员，导航再核验',()=>{
 assert.equal(typeof component.computed.canOpenSystemSettings,'function');
 const cases=[[{},false],[{Id:'u',Level:9998,_IsAdmin:true},false],[{Id:'u',Level:9999},true],[{Id:'u',Level:'10000'},true],[{Id:'u',Level:Infinity},false],[{Id:'u',Level:9999,_AccessKeySession:true},false]];
 for(const [CurrentUser,expected]of cases){const calls=[];const context={CurrentUser,anonymous:false,ShowThemes:true,$router:{push:v=>calls.push(v)}};Object.defineProperty(context,'canOpenSystemSettings',{get:()=>component.computed.canOpenSystemSettings.call(context)});assert.equal(context.canOpenSystemSettings,expected);component.methods.openSystemSettings.call(context);assert.equal(calls.length,expected?1:0);if(expected){assert.equal(calls[0].path,'/system-config');assert.equal(context.ShowThemes,false);}}
 assert.equal(component.computed.canOpenSystemSettings.call({CurrentUser:{Id:'u',Level:9999},anonymous:true}),false);
});
