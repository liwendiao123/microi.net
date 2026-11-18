import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const root = new URL('../../', import.meta.url);
const require = createRequire(import.meta.url);
const { parse } = require('acorn');
const helperText = fs.readFileSync(new URL('Microi.Client/src/utils/application-preview-entry.js',root),'utf8');
const helper = await import('data:text/javascript;base64,'+Buffer.from(helperText).toString('base64'));
const { resolvePublicApplicationPreview: route, findInstalledPreviewApplication: findInstalled, publicApplicationPreviewObjectKey } = helper;
const app = {Id:'app-row',AppKey:'taoyuan',ApplicationType:'Web',IsPublic:1,PreviewUrl:'https://file.microi.net/itdos/micro-app/taoyuan/index.html'};
const runtime = {apiBase:'https://api.itdos.com',osClient:'iTdos',fileServer:'https://file.microi.net'};
const source = app.PreviewUrl, target='https://api.itdos.com/micro-app/iTdos/taoyuan/index.html';
test('两独立发行工程使用相同纯入口决策实现',()=>{
 const platformHelper = fs.readFileSync(new URL('Microi.Server/OfficialApplications/PlatformService/src/application-preview-entry.js',root),'utf8');
 assert.equal(helperText.replaceAll('\r\n','\n'),platformHelper.replaceAll('\r\n','\n'));
});
for (const type of ['Web','UniApp','MicroService']) test(`${type} 当前公开入口交给原生 resolver`,()=>assert.equal(route(source,{...app,ApplicationType:type},runtime),target));
test('旧官方 CDN 别名只在可信官方文件源中接受',()=>{
 assert.equal(route(source.replace('file.microi.net','static.itdos.com'),app,runtime),target);
 assert.equal(route(source,app,{...runtime,fileServer:'https://customer.example'}),source);
});
for (const [label,meta] of [['私有',{IsPublic:0}],['未知公开性',{IsPublic:undefined}],['只有旧 AppType',{ApplicationType:undefined,AppType:'Web'}],['只有 AppId',{AppKey:undefined,AppId:'taoyuan'}],['跨租户元数据',{OsClient:'other'}]])
 test(`${label} 不推导公开入口`,()=>assert.equal(route(source,{...app,...meta},runtime),source));
for(const value of [source.replace('/index.html','/v1.2.3/index.html'),source.replace('/index.html','/versions/v1.2.3/index.html'),source.replace('/index.html','/releases/r1/index.html'),source+'?version=v1.2.3',source+'?Signature=signature',source+'?OriginalStorage=1',source.replace('file.microi.net','evil.example'),source.replace('/itdos/','/other/'),source.replace('/taoyuan/','/other-app/'),source.replace('/index.html','/assets/index.js'),source.replace('/itdos/','/itdos/%2e%2e/itdos/')])
 test(`不重写独立身份 ${value}`,()=>assert.equal(route(value,app,runtime),value));
test('v3 current API 路径和旧错误 FileServer 基址均恢复同一权威 API',()=>{
 const v3='/micro-app/v3/tenants/itdos/kinds/runtime/apps/taoyuan/assets/index.html';
 assert.equal(route(runtime.apiBase+v3,app,runtime),target);
 assert.equal(route(runtime.fileServer+v3,app,runtime),target);
 assert.equal(route(runtime.fileServer+'/micro-app/itdos/taoyuan/index.html',app,runtime),target);
});
test('文件源桶前缀和 API 虚拟目录不丢失',()=>{
 const ctx={...runtime,fileServer:'https://files.example/public',apiBase:'https://api.example/site'};
 assert.equal(route('https://files.example/public/itdos/micro-app/taoyuan/index.html#scene',app,ctx),'https://api.example/site/micro-app/iTdos/taoyuan/index.html#scene');
});
test('拒绝将 URL 凭据和主动协议提升为公开 API',()=>{
 assert.equal(route('https://user:password@file.microi.net/itdos/micro-app/taoyuan/index.html',app,runtime),'');
 assert.equal(route('javascript:alert(1)',app,runtime),'');
});
test('已安装应用只按稳定身份唯一匹配，不按显示名称或歧义映射',()=>{
 assert.equal(findInstalled({AppKey:'taoyuan'},[app]),app);
 assert.equal(findInstalled({Name:'桃源'},[{...app,Name:'桃源'}]),null);
 assert.equal(findInstalled({AppKey:'taoyuan'},[app,{...app,Id:'second'}]),null);
});
function script(file){const all=fs.readFileSync(file,'utf8');return all.split('<script setup>')[1].split('</script>')[0];}
const wb='Microi.Client/src/views/ai-engine/ai-app-workbench.vue';
const market='Microi.Server/OfficialApplications/PlatformService/src/Marketplace.vue';
function functions(prefix,file,names){
 const s=script(new URL(file,root));
 const ast=parse(s,{ecmaVersion:'latest',sourceType:'module'});
 return ast.body.filter(n=>n.type==='FunctionDeclaration'&&names.includes(n.id.name)).map(n=>s.slice(n.start,n.end)).join('\n');
}
test('两个 SFC 全部 script setup 语法均可解析',()=>{for(const f of[wb,market])parse(script(new URL(''+f,root)),{ecmaVersion:'latest',sourceType:'module'});});
function workbench(prefix='overlay',options={}){
 const state={value:{PreviewIdentity:app}};
 const params=[];
 const DiyCommon={GetApiBase:()=>runtime.apiBase,GetOsClient:()=>runtime.osClient,GetFileServer:()=>runtime.fileServer,
 FormEngine:{async GetFormData(table,param){params.push({table,param});if(options.fail)throw Error('permission');return{Code:1,Data:options.row||app};}}};
 const context=vm.createContext({URL,resolvePublicApplicationPreview:route,DiyCommon,currentApp:state,currentUserId:{value:'user'},
 previewUrl:{value:''},previewLoading:{value:true},activeView:{value:''},selectedVersionKey:{value:''},
 versionKey:row=>row.Id,getAppCurrentVersion:row=>row.VersionNo,
 compareVersionItemsDesc:()=>0,
 async runAiAppEngine(){options.onDetail?.(DiyCommon);return{App:app,Versions:[{Id:'v2',VersionNo:'v2.0.0',PreviewUrl:source.replace('/index.html','/v2.0.0/index.html')}]};}});
 vm.runInContext(functions(prefix,wb,['normalizePreviewUrl','getCurrentAuthorityPreview','getVersionPreviewUrl','readPreviewIdentity','getPublishedPreviewUrl','refreshPreviewHtml','selectVersion']),context);
 return {context,params,DiyCommon};
}
test('工作台当前预览使用已授权 current API',async()=>{
 const after=workbench();
 assert.equal(await after.context.getPublishedPreviewUrl(app),target);
 assert.deepEqual(Array.from(after.params[0].param._SelectFields).sort(),['Id','AppKey','ApplicationType','IsPublic','PreviewUrl','PublicPublishPath'].sort());
 assert.equal(after.params[0].param.Id,app.Id);assert.equal(after.params[0].param.OsClient,undefined);
});
test('工作台身份读取失败或返回非精确 Id 时保留旧版本地址',async()=>{
 for(const o of[{fail:true},{row:{...app,Id:'wrong'}},{row:{...app,IsPublic:0}}])assert.equal(await workbench('overlay',o).context.getPublishedPreviewUrl(app),source.replace('/index.html','/v2.0.0/index.html'));
});
test('工作台权威记录已为 API current 时也不退回历史 CDN',async()=>{
 assert.equal(await workbench('overlay',{row:{...app,PreviewUrl:target}}).context.getPublishedPreviewUrl(app),target);
});
test('手工历史选择保留原 URL，即使路径是旧 current 投影也不重新改写',()=>{
 const {context}=workbench(); context.selectVersion({Id:'v1',VersionNo:'v1.0.0',PreviewUrl:source});
 assert.equal(context.previewUrl.value,source);
});
test('工作台读取过程中租户改变，不打开迟到的旧租户预览',async()=>{
 const {context}=workbench('overlay',{onDetail:common=>{common.GetOsClient=()=> 'other';}});
 assert.equal(await context.getPublishedPreviewUrl(app),'');
});
function marketplace(prefix='overlay',row=app){
 const opened=[],contexts={apiBase:runtime.apiBase,osClient:runtime.osClient,fileServer:runtime.fileServer};
 const context=vm.createContext({URL,resolvePublicApplicationPreview:route,findInstalledPreviewApplication:findInstalled,publicApplicationPreviewObjectKey,
 context:contexts,installedApplications:{value:row?[row]:[]},installedVersion:app=>app.InstalledVersion||'',
 effectiveSource:{value:{ApiBase:'https://upstream.example',OsClient:'remote',FileServer:'https://source-files.example'}},
 canonicalBaseSafe:v=>String(v||'').replace(/\/+$/,''),parseUploadUrl:v=>v||'',appName:a=>a.Name,
 sameAsCurrent:source=>source.ApiBase===runtime.apiBase&&source.OsClient===runtime.osClient,
 showMessage:()=>{},client:{post(){throw Error('scalar not expected for a current API entry');}},
 window:{location:{origin:'https://host.example'},open(){const w={opener:{},location:{replace:v=>opened.push(v)}};return w;}}});
 vm.runInContext(functions(prefix,market,['resolveRuntimePreviewUrl','runtimePreviewUrl','findInstalledApplication','openAppPreview']),context);
 return {context,opened};
}
test('商城 installed PreviewUrl 使用目标租户 API',()=>{
 const listed={AppKey:'taoyuan',InstalledVersion:'v2'};
 assert.equal(marketplace().context.runtimePreviewUrl(listed),target);
});
test('源商城公开不覆盖已安装应用私有性，也不退回源应用',()=>{
 const listed={AppKey:'taoyuan',InstalledVersion:'v2',IsPublic:1,PreviewUrl:'https://remote.example/preview'};
 assert.equal(marketplace('overlay',{...app,IsPublic:0}).context.runtimePreviewUrl(listed),source);
 assert.equal(marketplace('overlay',null).context.runtimePreviewUrl(listed),'');
});
test('未安装的来源应用绑定其来源 API/tenant/FileServer，不借当前租户分流',()=>{
 const ctx=marketplace().context;
 const a={...app,StoreApiBase:'https://upstream.example',StoreOsClient:'remote',_FileServer:'https://source-files.example',PreviewUrl:'/remote/micro-app/taoyuan/index.html'};
 assert.equal(ctx.runtimePreviewUrl(a),'https://upstream.example/micro-app/remote/taoyuan/index.html');
});
test('商城实际打开原生入口，无需额外标量选择',async()=>{
 const {context,opened}=marketplace();await context.openAppPreview({AppKey:'taoyuan',InstalledVersion:'v2'});assert.deepEqual(opened,[target]);
});
test('商城精确版本兼容仍可经原生标量回读，未 Ready 保留原 URL',async()=>{
 const versionUrl=source.replace('/index.html','/v2.0.0/index.html');
 for (const ready of [true,false]) {
  const {context,opened}=marketplace('overlay',{...app,PreviewUrl:versionUrl});let count=0;
  context.client.post=async(endpoint,param)=>{count++;assert.equal(param.FilePathName,'itdos/micro-app/taoyuan/v2.0.0/index.html');return{Code:1,Data:{UseBackup:ready,Url:'https://nas.example/exact-verified-version/index.html'}};};
  await context.openAppPreview({AppKey:'taoyuan',InstalledVersion:'v2'});
  assert.equal(count,1);assert.deepEqual(opened,[ready?'https://nas.example/exact-verified-version/index.html':versionUrl]);
 }
});
test('跨源、签名和私有入口不得交给当前租户标量解析',()=>{
 for(const [value,meta]of[[source+'?Signature=s',app],[source.replace('file.microi.net','other.example'),app],[source,{...app,IsPublic:0}]])assert.equal(publicApplicationPreviewObjectKey(value,meta,runtime),'');
});
