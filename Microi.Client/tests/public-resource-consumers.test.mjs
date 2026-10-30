// 真实路由模块/SFC 的离线回归；不访问生产存储，不产生测试回执文件。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { createPublicResourceClient, createPublicResourceAssignmentGuard, isExplicitPublicResource }
  from '../src/utils/public-resource-router.mjs';
import { requiresPrivateFileUrl, localAttachmentPreviewKind } from '../src/utils/file-upload-preview.js';

const require = createRequire(new URL('../package.json', import.meta.url));
const { parse, compileScript, compileTemplate } = require('@vue/compiler-sfc');
const babel = require('@babel/parser');
const checks = [];
async function test(name, run) { try { await run(); checks.push({ name, passed: true }); }
  catch (error) { checks.push({ name, passed: false, error: error.message }); } }
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const hash = 'a'.repeat(64), configHash = 'c'.repeat(64), resourceId = 'e'.repeat(64), run = 'f'.repeat(32);
const baseTime = Date.parse('2026-10-26T03:00:00Z');
function fixture({ intercept, head = async () => ({ ok: true }) } = {}) {
  let time = baseTime;
  const context = { tenant: 'itdos', primaryBase: 'https://file.example.net', backupOrigin: 'https://hub.example.net:1120' };
  const binding = { StorageOwnerTenant: 'itdos', PrimaryBase: context.primaryBase, BackupOrigin: context.backupOrigin,
    PublicBucket: 'public-bucket', TargetConfigHash: configHash,
    SourceMappings: [{ Origin: context.primaryBase, PathPrefix: '' }] };
  const calls = [], heads = [];
  const row = key => ({ UseBackup: true, ObjectKey: key, SourceRevision: hash, ResourceId: resourceId,
    TargetConfigHash: configHash, ExpiresAtUtc: Math.floor(time / 1000) + 120,
    Url: `${context.backupOrigin}/public-bucket/_microi-hotspot/public/v3/itdos/${resourceId}/${hash}/${run}/${key}` });
  const response = keys => ({ Code: 1, Data: { Protocol: 'GenericPublicResourceRoutes/1', TargetConfigHash: configHash,
    Binding: binding, Routes: keys.map(row) } });
  const client = createPublicResourceClient({ getContext: () => context, now: () => time,
    post: async request => { calls.push(request); return intercept ? intercept(request, response) : response(request.ObjectKeys); },
    fetchHead: async (...args) => { heads.push(args); return head(...args); } });
  return { client, context, binding, calls, heads, response, advance: ms => { time += ms; } };
}

await test('Concurrent first assignments share Binding and one batch with deduplicated keys', async () => {
  const f = fixture(); const result = await Promise.all(['a.png','b.glb','a.png'].map(path => f.client.resolve({path,private:false})));
  assert.equal(result.every(row => row.useBackup),true); assert.equal(f.calls.length,2);
  assert.deepEqual(f.calls[0].ObjectKeys,[]); assert.deepEqual(f.calls[1].ObjectKeys,['a.png','b.glb']);
  assert.equal(result[0].url,result[2].url);
});
await test('Private or unknown limit never requests Binding or route', async () => {
  const f=fixture(); for(const privateValue of [true,undefined,null,0]) {
    assert.equal((await f.client.resolve({path:'a.png',private:privateValue})).url,''); }
  assert.equal(f.calls.length,0);
});
await test('Missing FileServerBak keeps original without network', async () => {
  const f=fixture(); f.context.backupOrigin=''; const route=await f.client.resolve({path:'/a.png',private:false});
  assert.equal(route.url,'https://file.example.net/a.png');assert.equal(f.calls.length,0);
});
await test('Native Binding cannot change configured backup origin or primary base', async () => {
  for(const field of ['BackupOrigin','PrimaryBase']) { const f=fixture();f.binding[field]='https://untrusted.example.net';
    assert.equal((await f.client.resolve({path:'a.png',private:false})).useBackup,false); assert.equal(f.calls.length,1); }
});
await test('A failed bootstrap is negatively cached and retries after cooldown', async () => {
  const f=fixture({intercept:()=>({Code:0})});
  await f.client.resolve({path:'a.png',private:false});await f.client.resolve({path:'b.png',private:false});assert.equal(f.calls.length,1);
  f.advance(15001);await f.client.resolve({path:'b.png',private:false});assert.equal(f.calls.length,2);
});
await test('Tenant change rejects pending bootstrap', async () => {
  const wait=deferred();const f=fixture({intercept:async(req,response)=>{await wait.promise;return response(req.ObjectKeys);}});
  const result=f.client.resolve({path:'a.png',private:false});f.context.tenant='other';wait.resolve();
  assert.equal((await result).useBackup,false);assert.equal(f.calls.length,1);
});
await test('Explicit clear rejects pending bootstrap even if context text is unchanged', async () => {
  const wait=deferred();const f=fixture({intercept:async(req,response)=>{await wait.promise;return response(req.ObjectKeys);}});
  const result=f.client.resolve({path:'a.png',private:false});f.client.clear();wait.resolve();
  assert.equal((await result).useBackup,false);assert.equal(f.calls.length,1);
});
await test('NAS navigation HEAD failure falls back once and suppresses second NAS attempt', async () => {
  const f=fixture({head:async()=>{throw Error('network');}});
  const input={path:'movie.mp4',private:false};assert.equal((await f.client.resolveForNavigation(input)).url,'https://file.example.net/movie.mp4');
  assert.equal((await f.client.resolveForNavigation(input)).useBackup,false);assert.equal(f.heads.length,1);
  assert.equal(f.heads[0][1].method,'HEAD');assert.equal(f.heads[0][1].credentials,'omit');assert.equal(f.heads[0][1].redirect,'error');
});
await test('Successful NAS HEAD keeps verified URL without source request', async () => {
  const f=fixture();assert.equal((await f.client.resolveForNavigation({path:'a.png',private:false})).useBackup,true);
  assert.equal(f.heads.length,1);assert.match(f.heads[0][0],/^https:\/\/hub\.example\.net:1120\//);
});
await test('Signed URL is preserved only as fallback and never sent as object key', async () => {
  const f=fixture();const path='https://file.example.net/a.png?Signature=not-a-real-secret';
  const route=await f.client.resolve({path,private:false});assert.equal(route.useBackup,false);assert.equal(route.url,path);
  assert.equal(f.calls.length,1);assert.deepEqual(f.calls[0].ObjectKeys,[]);
});
await test('Legacy relative query or encoded filename falls back without truncation or double encoding', async()=>{
  const f=fixture();for(const path of ['/images/a.png?v=12','/images/%E5%9B%BE.png']) {
    const route=await f.client.resolve({path,private:false});assert.equal(route.useBackup,false);
    assert.equal(route.url,'https://file.example.net'+path);
  }
  assert.equal(f.calls.length,1);
});
await test('Over one hundred inputs are chunked and no request exceeds API limit', async () => {
  const f=fixture();const result=await f.client.resolveMany(Array.from({length:205},(_,i)=>({path:`item-${i}.png`,private:false})));
  assert.equal(result.every(row=>row.useBackup),true);assert.deepEqual(f.calls.map(x=>x.ObjectKeys.length),[0,100,100,5]);
});
await test('Explicit public fact never defaults missing or string Limit to false', () => {
  assert.equal(isExplicitPublicResource({},undefined),false);assert.equal(isExplicitPublicResource({Limit:'false'},false),false);
  assert.equal(isExplicitPublicResource({Limit:true},false),false);assert.equal(isExplicitPublicResource({Limit:false},true),true);
  assert.equal(isExplicitPublicResource({},false),true);
});

const componentFolder = new URL('../src/views/form-engine/diy-field-component/',import.meta.url);
const components = new Map();
for(const name of ['diy-imgupload.vue','diy-fileupload.vue']) {
  const source=fs.readFileSync(new URL(name,componentFolder),'utf8');
  const parsed=parse(source,{filename:name}); const script=parsed.descriptor.scriptSetup.content;
  const ast=babel.parse(script,{sourceType:'module'});
  const expressions=new Map();
  for(const node of ast.program.body) if(node.type==='VariableDeclaration') for(const decl of node.declarations)
    if(decl.id.type==='Identifier'&&decl.init) expressions.set(decl.id.name,script.slice(decl.init.start,decl.init.end));
  components.set(name,{source,parsed,script,ast,expressions});
  await test(`${name} real SFC script and template compile`,()=>{
    assert.deepEqual(parsed.errors,[]);const result=compileScript(parsed.descriptor,{id:name});
    assert.ok(result.content.length>1000);const template=compileTemplate({source:parsed.descriptor.template.content,filename:name,id:name,
      compilerOptions:{bindingMetadata:result.bindings}});assert.deepEqual(template.errors,[]);
  });
}
await test('DiyCommon actual module parses and uses the established PostAsync argument order',()=>{
  const source=fs.readFileSync(new URL('../src/utils/diy.common.js',import.meta.url),'utf8');
  const ast=babel.parse(source,{sourceType:'module'});assert.ok(ast.program.body.length>10);
  assert.match(source,/PostAsync\('\/apiengine\/mci-file-resource-public-url', data,\s*undefined, undefined, 'json', \{ suppressAuthFailure: true, suppressErrorNotification: true, timeout: 5000 \}\)/);
});

// Execute function expressions extracted from the real SFC source, not copies of the implementation.
function componentHarness(name) {
  const source=components.get(name);const isImage=name==='diy-imgupload.vue';const wait=deferred();const calls=[],writes=[],privateCalls=[],windows=[];
  const metadata={Id:'file-1',Path:'models/tree.glb',Limit:false,Name:'tree.glb'};
  const model={Id:'row-1',File:metadata};const form=new Proxy(model,{set(target,key,value){writes.push([key,value]);target[key]=value;return true;}});
  const props={FormDiyTableModel:form,TableRowId:'row-1',field:{Name:'File',Id:'field-1',TableId:'table-1',Config:{ImgUpload:{Limit:false},FileUpload:{Limit:false}}},
    DiyTableModel:{Name:'Diy_Test'},SysMenuId:'menu-1',modelValue:metadata};
  const context={props,console:{log(){},error(){},warn(){}},URLSearchParams,createPublicResourceAssignmentGuard,isExplicitPublicResource,
    requiresPrivateFileUrl,localAttachmentPreviewKind,attachmentPreview:{value:null},
    normalizeValue:value=>typeof value==='string'&&value.startsWith('{')?JSON.parse(value):value,
    getMultipleFlag:{value:false},rolePermissionEnabled:{value:false},SysConfig:{value:{}},canReadFile:()=>true,
    singleFileMeta:{value:metadata},getFileStoragePath:()=>metadata.Path,
    isImageFile:()=>false,isOfficePreviewEnabled:()=>false,isOfficeFile:()=>false,
    imagePreviewList:{value:[]},imagePreviewVisible:{value:false},emit(){},
    window:{open(url){const w={opener:{},closed:false,location:{replace(value){w.destination=value;}},close(){w.closed=true;}};windows.push({url,w});return w;}},
    DiyCommon:{GetOsClient:()=> 'itdos',IsNull:value=>value===undefined||value===null||value==='',Result:result=>result.Code===1,Tips(){},
      GetServerPath:path=>'https://file.example.net/'+path,
      GetPublicResourceRoute:(path,options)=>{calls.push({path,options});return wait.promise;},
      GetPublicResourceFallback:path=>({useBackup:false,url:'https://file.example.net/'+path}),
      Post:(...args)=>privateCalls.push(args)}};
  vm.createContext(context);
  const install=key=>{context[key]=vm.runInContext(`(${source.expressions.get(key)})`,context);};
  if(isImage){install('publicImageAssignments');install('imageIsExplicitPublic');install('onPublicImageError');}
  else{install('publicFileAssignments');install('fileRequiresPrivateUrl');install('fileIsExplicitPublic');install('openPublicNavigationWindow');install('GoUrl');}
  install('setRealPath');
  const route={useBackup:true,url:'https://hub.example.net:1120/public-bucket/verified/tree.glb',primaryUrl:'https://file.example.net/models/tree.glb'};
  return{context,props,form,metadata,wait,calls,writes,privateCalls,windows,route,
    guard:isImage?context.publicImageAssignments:context.publicFileAssignments};
}
for(const name of components.keys()) {
  await test(`${name} first public assignment is placeholder then NAS, never primary`,async()=>{
    const h=componentHarness(name);const task=h.context.setRealPath('File',h.metadata.Path,false,'',true);
    assert.equal(h.form.File_File_RealPath,'./static/img/loading.gif');assert.equal(h.calls.length,1);
    h.wait.resolve(h.route);await task;assert.equal(h.form.File_File_RealPath,h.route.url);
    assert.equal(h.writes.some(([,value])=>value===h.route.primaryUrl),false);
  });
  await test(`${name} immediate initialization replaces cached primary before first render`,async()=>{
    const h=componentHarness(name);h.form.File_File_RealPath=h.route.primaryUrl;h.writes.length=0;
    const watcher=components.get(name).ast.program.body.map(node=>node.expression)
      .find(node=>node?.type==='CallExpression'&&node.callee.name==='watch'
        && components.get(name).script.slice(node.arguments[1].start,node.arguments[1].end).includes('Assignments.tickets()'));
    assert.ok(watcher);assert.equal(watcher.arguments[2].properties.find(p=>p.key.name==='immediate').value.value,true);
    const callback=vm.runInContext(`(${components.get(name).script.slice(watcher.arguments[1].start,watcher.arguments[1].end)})`,h.context);
    callback();assert.equal(h.form.File_File_RealPath,'./static/img/loading.gif');
    h.wait.resolve(h.route);await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.form.File_File_RealPath,h.route.url);
  });
  for(const change of ['form','row','field','file-path','file-private','unmount']) await test(`${name} ${change} change rejects stale response`,async()=>{
    const h=componentHarness(name);const task=h.context.setRealPath('File',h.metadata.Path,false,'',true);
    if(change==='form')h.props.FormDiyTableModel={Id:'row-1',File:{...h.metadata}};
    if(change==='row')h.props.TableRowId='row-2';if(change==='field')h.props.field.Id='field-2';
    if(change==='file-path')h.metadata.Path='models/new.glb';if(change==='file-private')h.metadata.Limit=true;
    if(change==='unmount')h.guard.dispose();
    h.wait.resolve(h.route);await task;assert.equal(h.writes.some(([,value])=>value===h.route.url),false);
  });
  await test(`${name} private path retains private API and never invokes public resolver`,async()=>{
    const h=componentHarness(name);await h.context.setRealPath('File',h.metadata.Path,true);
    assert.equal(h.calls.length,0);assert.equal(h.privateCalls.length,1);assert.equal(h.privateCalls[0][0],'/apiengine/platform-private-file-url');
    h.privateCalls[0][2]({Code:1,Data:'https://private.example.net/short-lived'});
    assert.equal(h.form.File_File_RealPath,'https://private.example.net/short-lived');
  });
  await test(`${name} legacy missing public flag preserves compatibility path without resolver`,async()=>{
    const h=componentHarness(name);await h.context.setRealPath('File',h.metadata.Path,undefined,'',false);
    assert.equal(h.calls.length,0);assert.equal(h.form.File_File_RealPath,h.route.primaryUrl);
  });
}
await test('Image error switches NAS to primary only once',async()=>{
  const h=componentHarness('diy-imgupload.vue');const task=h.context.setRealPath('File',h.metadata.Path,false,'',true);
  h.wait.resolve(h.route);await task;h.context.onPublicImageError('File');h.context.onPublicImageError('File');
  assert.equal(h.form.File_File_RealPath,h.route.primaryUrl);
  assert.equal(h.writes.filter(([,value])=>value===h.route.primaryUrl).length,1);
});
await test('Role-restricted files never use generic public resolver even if metadata says false',async()=>{
  const h=componentHarness('diy-fileupload.vue');h.context.rolePermissionEnabled.value=true;
  // 角色权限来源是字段配置；新版实际私有判定读取该配置，而非测试中独立修改的 computed 替身。
  h.props.field.Config.FileUpload.EnableRolePermission=true;
  await h.context.setRealPath('File',h.metadata.Path,false,'',true);assert.equal(h.calls.length,0);
});
await test('Configured private file branch is not overridden by persisted false metadata',async()=>{
  const h=componentHarness('diy-fileupload.vue');h.props.field.Config.FileUpload.Limit=true;
  assert.equal(h.context.fileIsExplicitPublic(h.metadata),false);
});
await test('Direct public download reserves click window and navigates only after resolution',async()=>{
  const h=componentHarness('diy-fileupload.vue');const task=h.context.GoUrl(h.route.primaryUrl,h.metadata);
  assert.equal(h.windows.length,1);assert.equal(h.windows[0].url,'');assert.equal(h.windows[0].w.opener,null);
  assert.equal(h.windows[0].w.destination,undefined);h.wait.resolve(h.route);await task;
  assert.equal(h.windows[0].w.destination,h.route.url);assert.equal(h.calls[0].options.Navigation,true);
});
await test('Stale direct download closes its pending window without navigating',async()=>{
  const h=componentHarness('diy-fileupload.vue');const task=h.context.GoUrl(h.route.primaryUrl,h.metadata);
  h.props.TableRowId='row-2';h.wait.resolve(h.route);await task;
  assert.equal(h.windows[0].w.closed,true);assert.equal(h.windows[0].w.destination,undefined);
});
const failed=checks.filter(row=>!row.passed);const report={checkedAt:new Date().toISOString(),status:failed.length?'Failed':'Passed',
  passed:checks.length-failed.length,failed:failed.length,scope:'Actual consumer module and extracted SFC functions; local mocked transports',
  productionIntegration:false,networkCalls:0,checks};
console.log(JSON.stringify({status:report.status,passed:report.passed,failed:report.failed}));
for(const row of failed)console.log(JSON.stringify(row));process.exitCode=failed.length?1:0;
