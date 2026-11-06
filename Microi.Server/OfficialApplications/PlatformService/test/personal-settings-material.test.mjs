import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(process.env.MICROI_TEST_PERSONAL_SOURCE || new URL('../src/PersonalSettings.vue',import.meta.url),'utf8');
const loadSource = source.slice(source.indexOf('async function load()'),source.indexOf('async function saveProfile()'));
const saveSource = source.slice(source.indexOf('async function savePreference()'),source.indexOf('onMounted(load)'));
function fixture(material) {
  const writes=[];
  const box={loading:{value:true},busy:{value:''},user:{value:{}},profile:{},preference:{},context:{themeMode:'dark',themeTokens:{material:'liquid'}},passwordOnly:false,activeTab:{value:'profile'},availableMenus:{value:[]},
    client:{post:async()=>({Code:1,Data:{Id:'me',ThemeMaterial:material,ThemeMode:'light'}}),extractUploadPath:value=>value||'',ApiEngine:{Run:async(key,params)=>{writes.push({key,params});return {Code:1,Data:{Id:'me',ThemeMaterial:params.ThemeMaterial}};}}},
    refreshAvatarUrls:()=>{},asEnabled:Boolean,parseMenuIds:()=>[],showNotice:()=>{},dispatch:()=>{},Date,
  };
  vm.createContext(box);vm.runInContext(loadSource+saveSource,box);
  return {box,writes};
}
test('个人中心按真实本人投影恢复材质，空值继承而不固化宿主材质',async()=>{
  for(const [input,expected] of [['Glass','Glass'],['Frosted','Frosted'],['Liquid','Liquid'],['Solid','Solid'],['System','System'],[null,'System'],['invalid','System']]) {
    const {box}=fixture(input);await box.load();assert.equal(box.preference.ThemeMaterial,expected);assert.equal(box.context.themeTokens.material,'liquid');
  }
});
test('个人中心提交材质到原Managed接口并刷新当前身份，不指定目标账号或租户',async()=>{
  const {box,writes}=fixture('Frosted');await box.load();await box.savePreference();
  assert.equal(writes.length,1);assert.equal(writes[0].key,'platform-user-update-preferences');assert.equal(writes[0].params.ThemeMaterial,'Frosted');
  assert.equal(Object.hasOwn(writes[0].params,'Id'),false);assert.equal(Object.hasOwn(writes[0].params,'OsClient'),false);
  assert.equal(box.user.value.ThemeMaterial,'Frosted');assert.equal(box.busy.value,'');
});
test('个人中心提供独立材质控件，不把材质混入明暗模式',()=>{
  const material=source.match(/<select v-model="preference.ThemeMaterial">([\s\S]*?)<\/select>/)?.[1];
  assert.ok(material);assert.deepEqual([...material.matchAll(/<option value="([^"]+)"/g)].map(match=>match[1]),['System','Solid','Glass','Frosted','Liquid']);
  const mode=source.match(/<select v-model="preference.ThemeMode">([\s\S]*?)<\/select>/)?.[1];assert.ok(mode);assert.doesNotMatch(mode,/Glass|Frosted|Liquid/);
});
