import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../src/microi.js',import.meta.url),'utf8');
function fixture() {
  const attrs={},vars={},handlers=[];let listener;
  const root={setAttribute:(name,value)=>{attrs[name]=value;},style:{setProperty:(key,value)=>{vars[key]=value;},removeProperty:key=>{delete vars[key];}}};
  const data={apiBase:'https://tenant.invalid',osClient:'fixture',token:'private-token',themeMode:'light',themeTokens:{material:'frosted',materialOverlay:'rgba(255,255,255,.94)',materialBlur:'24px'}};
  const box={V8:{},document:{querySelector:selector=>{assert.equal(selector,'[data-mci-ui-root="microi-platform-service"]');return root;}},window:{microApp:{getData:()=>data,addDataListener:fn=>{listener=fn;},removeDataListener:()=>{}},addEventListener:(name,fn)=>handlers.push({name,fn}),removeEventListener:()=>{}}};
  vm.createContext(box);vm.runInContext(source.replace(/^import V8[^\n]*\n/,'').replaceAll('export function','function'),box);
  return {box,root,attrs,vars,send:patch=>listener(patch),handlers};
}
function iframeFixture({iframe=true,supported=true}={}) {
  const value={'background-color':'rgb(10, 20, 30)','background-image':'url(original.png)'},priorities={'background-color':'important','background-image':''};
  const f=fixture();const mql={matches:false,addEventListener:(name,fn)=>{mql.changed=fn;}};
  f.box.document.body={style:{getPropertyValue:key=>value[key]||'',getPropertyPriority:key=>priorities[key]||'',setProperty:(key,next,priority='')=>{value[key]=next;priorities[key]=priority;},removeProperty:key=>{delete value[key];delete priorities[key];}}};
  f.box.window.self={};f.box.window.top=iframe?{}:f.box.window.self;f.box.CSS={supports:()=>supported};f.box.matchMedia=()=>mql;
  return {...f,value,priorities,mql};
}
test('材质宿主快照只修改本应用根，实色与非法枚举清理旧透明令牌',()=>{
  const {box,attrs,vars}=fixture();
  box.applyHostMaterial({themeTokens:{material:'frosted',materialOverlay:'rgba(255,255,255,.94)',materialBlur:'24px',evil:'url(secret)'}});
  assert.equal(attrs['data-mci-material'],'frosted');assert.equal(vars['--mci-host-material-overlay'],'rgba(255,255,255,.94)');assert.equal(vars['--mci-host-material-blur'],'24px');assert.equal(Object.keys(vars).length,2);
  for(const material of ['solid','invalid','url(evil)',{},undefined]) {box.applyHostMaterial({themeTokens:{material,materialOverlay:'rgba(0,0,0,.5)'}});assert.equal(attrs['data-mci-material'],'solid');assert.deepEqual(vars,{});}
});
test('已有数据订阅原地更新材质且保留租户身份、明暗模式及未保存业务状态',()=>{
  const {box,attrs,send}=fixture();const received=[];const input={Name:'尚未保存'};
  const stop=box.subscribeContext(context=>received.push(context));assert.equal(attrs['data-mci-material'],'frosted');
  send({themeTokens:{material:'liquid',materialBlur:'14px'},themeMode:'dark'});
  assert.equal(attrs['data-mci-material'],'liquid');assert.equal(received.at(-1).apiBase,'https://tenant.invalid');assert.equal(received.at(-1).osClient,'fixture');assert.equal(received.at(-1).token,'private-token');assert.equal(received.at(-1).themeMode,'dark');assert.equal(input.Name,'尚未保存');stop();
});
test('自有iframe透出壁纸，实色或减少透明动态恢复原背景与important并保留其它样式',()=>{
  const {box,value,priorities,mql}=iframeFixture();
  const original={...value};
  box.applyHostMaterial({themeTokens:{material:'glass'}});assert.equal(value['background-color'],'transparent');assert.equal(value['background-image'],'none');assert.equal(priorities['background-color'],'important');
  value['margin-top']='3px';
  mql.matches=true;mql.changed();assert.equal(value['background-color'],original['background-color']);assert.equal(value['background-image'],original['background-image']);assert.equal(priorities['background-color'],'important');assert.equal(priorities['background-image'],'');assert.equal(value['margin-top'],'3px');
  mql.matches=false;mql.changed();assert.equal(value['background-color'],'transparent');
  box.applyHostMaterial({themeTokens:{material:'solid'}});assert.equal(value['background-color'],original['background-color']);assert.equal(value['background-image'],original['background-image']);
});
test('非iframe兼容模式与不支持滤镜时不触碰当前body背景',()=>{
  for(const options of [{iframe:false},{supported:false}]) {const {box,value}=iframeFixture(options);const before={...value};box.applyHostMaterial({themeTokens:{material:'frosted'}});assert.deepEqual(value,before);}
});
