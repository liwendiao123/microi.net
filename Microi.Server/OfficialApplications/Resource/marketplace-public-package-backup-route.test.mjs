import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const modelSource = readFileSync(new URL('./get-microi-store-model.js', import.meta.url), 'utf8');
const importerSource = readFileSync(new URL('./import-package.js', import.meta.url), 'utf8');
const execute = source => new Function('V8', 'System', source);
const importPrefix = source => source.slice(0, source.indexOf('// PACKAGE_PREFLIGHT_BEFORE_BOOTSTRAP_V2'))
  + '\nreturn {Code:1, Package:Package, Debug:debugLog, PreflightPassed:packagePreflightPassed};';
const runModel = execute(modelSource), runImport = execute(importPrefix(importerSource));
const system = { Text: { Encoding: { UTF8: { GetByteCount: s => Buffer.byteLength(String(s)), GetString: String } } } };
const sha = s => createHash('sha256').update(s).digest('hex');
const body = JSON.stringify({PackageInfo:{AppId:'app.example.store',Version:'v1.0.0',ServerMinVersion:'8.6.0'},SysMenus:[]});
const copy = x => JSON.parse(JSON.stringify(x));
function fixture() {
  const row = {Id:'store-1',AppId:'app.example.store',AppVersion:'v1.0.0',AppPakcet:'',IsPublic:1,
    PackageStorageMode:'HdfsPublic',PackageHdfsPath:'/itdos/microi-store/packages/store-1/immutable.json',
    PackageSha256:sha(body),PackageSize:Buffer.byteLength(body),StoreVersionId:'version-1'};
  const key=row.PackageHdfsPath.slice(1), primary='https://file.example.test', backup='https://nas.example.test:1120';
  row.PackageDownloadUrl=primary+'/'+key;
  const resource=sha('resource'), revision=sha('descriptor, not body'), config=sha('config');
  const nas=backup+'/itdos/_microi-hotspot/public/v3/itdos/'+resource+'/'+revision+'/'+'a'.repeat(32)+'/'+key;
  const route={Code:1,Data:{Protocol:'GenericPublicResourceRoutes/1',TargetConfigHash:config,
    Binding:{StorageOwnerTenant:'itdos',PrimaryBase:primary,BackupOrigin:backup,PublicBucket:'itdos',TargetConfigHash:config},
    Routes:[{ObjectKey:key,UseBackup:true,Url:nas,ResourceId:resource,SourceRevision:revision,TargetConfigHash:config,
      ExpiresAtUtc:Math.floor(Date.now()/1000)+120,VerifiedSha256:row.PackageSha256,VerifiedSize:row.PackageSize}]}};
  const gets=[],posts=[],native=[],cache=new Map(),writes=[];
  let payload=body, primaryStatus=503, snapshot=null, routeFailure=false;
  const v8={OsClient:'iTdos',OsClientModel:{DbType:'MySql'},InvokeType:'Client',
    Param:{Id:row.Id,IncludePackage:false,IncludePackageSummary:true},CurrentUser:{Id:'admin',Level:9999},
    SysConfig:{FileServer:primary,FileServerBak:backup},EncryptHelper:{Sha256Hex:sha},
    Method:{GetBackendVersion:()=> '8.7.7',GetCurrentToken:()=>null,NewGuid:()=> 'route-test',
      GetPublicResourceBackupUrls(p){native.push(copy(p)); if(routeFailure)throw Error('old backend');return copy(route);},
      GetPrivateFileUrl:()=>({Code:1,Data:'https://private.example.test/package?signature=secret'})},
    Cache:{Get:k=>cache.get(k),Set(k,v){writes.push(k);cache.set(k,v);return true;}},
    Http:{Post(request){posts.push(copy(request));
      if(request.Url.includes('/mci-file-resource-public-url?')) {if(routeFailure)throw Error('resolver unavailable');return copy(route);}
      return {Code:1,Data:copy(row)};},
      GetResponse(request){gets.push(copy(request));return {StatusCode:request.Url===nas?200:primaryStatus,Content:payload};}},
    FormEngine:{GetFormData(table){return table==='mic_data_version'?{Code:1,Data:{Data:JSON.stringify(snapshot),Version:'historical'}}:{Code:1,Data:copy(row)};},
      GetTableData:()=>({Code:1,Data:[]})}};
  return {row,route,nas,key,primary,v8,gets,posts,native,cache,writes,
    setPrimaryStatus:s=>primaryStatus=s,setPayload:p=>payload=p,setSnapshot:s=>snapshot=s,failResolver:()=>routeFailure=true,
    model:fn=>(fn||runModel)(v8,system),
    importer:fn=>(fn||runImport)({...v8,OsClient:'buyer-tenant',Param:{StoreId:row.Id,StoreApiBase:'https://source.example.test',StoreOsClient:'iTdos'}},system)};
}

test('真实模型摘要和安装入口在旧 OSS/CDN 503 时使用已校验 NAS 字节',()=>{
  for(const kind of ['model','importer']) {
    const f=fixture(), r=f[kind]();assert.equal(r.Code,1,r.Msg);assert.equal(f.gets.length,1);
    assert.equal(f.gets[0].Url,f.nas);assert.deepEqual(f.gets[0].Headers,{Accept:'application/json'});
    if(kind==='importer') {
      assert.equal(r.PreflightPassed,true);assert.equal(r.Package.PackageInfo.Version,'v1.0.0');
      assert.equal(f.posts.length,2);const call=f.posts[1];
      assert.equal(call.Url,'https://source.example.test/apiengine/mci-file-resource-public-url?OsClient=iTdos');
      assert.deepEqual(call.PostParam,{ObjectKeys:[f.key]});assert.deepEqual(call.Headers,{Accept:'application/json'});
      assert.equal(call.Timeout,10);assert.equal(call.RequireSsrfProtection,true);
    }
  }
});
test('只改变响应 URL，原始指针、版本、SHA 和数据库对象保持原样',()=>{
  const f=fixture(),before=copy(f.row);f.v8.Param={Id:f.row.Id,PackagePointerMode:'HdfsV1'};
  const r=f.model();assert.equal(r.Code,1);assert.equal(r.Data.PackageDownloadUrl,f.nas);
  for(const name of ['PackageHdfsPath','PackageSha256','PackageSize','AppVersion','StoreVersionId'])assert.equal(r.Data[name],before[name]);
  assert.deepEqual(f.row,before);assert.equal(f.gets.length,0);assert.equal(f.writes.length,0);
});
test('安装热缓存复用已验字节，不再调用 resolver 或下载；权威模型仍每片回读',()=>{
  const f=fixture();f.importer();f.importer();assert.equal(f.gets.length,1);
  assert.equal(f.posts.filter(r=>r.Url.includes('/mci-file-resource-public-url?')).length,1);
  assert.equal(f.posts.filter(r=>r.Url.includes('/get-microi-store-model?')).length,2);
  assert.doesNotMatch([...f.cache.values()][0],/nas\.example|signature=|PackageDownloadUrl/);
});
test('未 Ready、旧合同、摘要大小漂移、过期及绑定无效均原地址回退',()=>{
  const mutations=[r=>r.Data.Routes[0].UseBackup=false,r=>delete r.Data.Routes[0].VerifiedSha256,
    r=>delete r.Data.Routes[0].VerifiedSize,r=>r.Data.Routes[0].VerifiedSha256=sha('wrong'),
    r=>r.Data.Routes[0].VerifiedSha256=r.Data.Routes[0].SourceRevision,r=>r.Data.Routes[0].VerifiedSize++,
    r=>r.Data.Routes[0].VerifiedSize=String(r.Data.Routes[0].VerifiedSize),r=>r.Data.Routes[0].ExpiresAtUtc=1,
    r=>r.Data.Routes[0].ExpiresAtUtc=Math.floor(Date.now()/1000)+3600,r=>r.Data.Binding.StorageOwnerTenant='other',
    r=>r.Data.Binding.TargetConfigHash=sha('other'),r=>r.Data.TargetConfigHash=sha('other'),
    r=>r.Data.Routes[0].TargetConfigHash=sha('other'),r=>r.Data.Routes[0].ObjectKey='other/packages/pkg.json',
    r=>r.Data.Routes.push(copy(r.Data.Routes[0])),r=>r.Code=0,r=>delete r.Data.Binding,
    r=>r.Data.Binding.PublicBucket='itdos-filerole',r=>r.Data.Binding.BackupOrigin='https://evil.example.test'];
  for(const change of mutations)for(const kind of ['model','importer']){
    const f=fixture();change(f.route);f.setPrimaryStatus(200);assert.equal(f[kind]().Code,1);
    assert.equal(f.gets[0].Url,f.row.PackageDownloadUrl);
  }
});
test('恶意目标域、userinfo、路径穿越、双重编码、查询和碎片均拒绝分流',()=>{
  const changes=[u=>u.replace('nas.example.test','nas.example.test.evil.test'),u=>u.replace('https://','https://user:pass@'),
    u=>u.replace('/itdos/_','/private/_'),u=>u+'/../another.json',u=>u.replace('/immutable.json','/%2e%2e/immutable.json'),
    u=>u+'?token=bad',u=>u+'#x',u=>u.replace('/v3/','/v3//'),u=>u.replace('https:','http:'),u=>u.replace('/itdos/','/itdos-filerole/')];
  for(const change of changes)for(const kind of ['model','importer']){
    const f=fixture();f.route.Data.Routes[0].Url=change(f.nas);f.setPrimaryStatus(200);
    assert.equal(f[kind]().Code,1);assert.equal(f.gets[0].Url,f.row.PackageDownloadUrl);
  }
});
test('私有、跨租户、非 JSON、非 packages 与污染对象键不查询 resolver',()=>{
  const edits=[r=>r.IsPublic=0,r=>r.PackageStorageMode='HdfsPrivate',r=>r.PackageHdfsPath='/other/packages/a.json',
    r=>r.PackageHdfsPath='/itdos/packages/a.js',r=>r.PackageHdfsPath='/itdos/assets/a.json',
    r=>r.PackageHdfsPath='/itdos/packages/../a.json',r=>r.PackageHdfsPath='/itdos/packages/%2e%2e/a.json',
    r=>r.PackageHdfsPath='//itdos/packages/a.json',r=>r.PackageHdfsPath='/itdos/packages/a.json?x=1'];
  for(const edit of edits)for(const kind of ['model','importer']){
    const f=fixture();edit(f.row);f.setPrimaryStatus(200);assert.equal(f[kind]().Code,1);
    assert.equal(f.native.length,0);assert.equal(f.posts.filter(r=>r.Url.includes('/mci-file-resource-public-url?')).length,0);
  }
});
test('可信来源不匹配的绝对 URL 不能作为对象别名进入 NAS',()=>{
  for(const original of ['https://file.example.test.evil.test/x','https://file.example.test/itdos/microi-store/packages/store-1/immutable.json?signature=secret']){
    const f=fixture();f.row.PackageDownloadUrl=original;f.setPrimaryStatus(200);assert.equal(f.importer().Code,1);
    assert.equal(f.gets[0].Url,original);
  }
});
test('resolver 不可用只做一次有界尝试；正文 hash 不同仍失败且不写缓存',()=>{
  for(const kind of ['model','importer']){
    const f=fixture();f.failResolver();f.setPrimaryStatus(200);assert.equal(f[kind]().Code,1);
    assert.equal(f.gets[0].Url,f.row.PackageDownloadUrl);
    const bad=fixture();bad.setPayload(body+' ');
    if(kind==='model')assert.equal(bad.model().Code,0);else assert.throws(()=>bad.importer(),/下载校验失败/);
    assert.equal(bad.writes.length,0);
  }
});
test('历史快照选择保持精确 SHA/版本；当前包 Ready 不能替代另一历史包',()=>{
  const f=fixture(),old=copy(f.row);old.AppVersion='v0.9.0';old.PackageHdfsPath='/itdos/microi-store/packages/store-1/old.json';
  old.PackageSha256=sha('old');f.setSnapshot(old);f.v8.Param={Id:f.row.Id,StoreVersionId:'old-version',ExpectedAppVersion:'v0.9.0',PackagePointerMode:'HdfsV1'};
  const r=f.model();assert.equal(r.Code,1);assert.equal(r.Data.AppVersion,'v0.9.0');assert.equal(r.Data.StoreVersionId,'old-version');
  assert.equal(r.Data.PackageDownloadUrl,f.primary+old.PackageHdfsPath);assert.deepEqual(f.native[0],{ObjectKeys:[old.PackageHdfsPath.slice(1)]});
  f.row.IsPublic=0;f.v8.CurrentUser=null;assert.equal(f.model().Code,2);
});
test('历史版本已有自身精确回执时可走 NAS，当前版本发布不改写历史选择',()=>{
  const f=fixture(),old=copy(f.row);old.AppVersion='v0.9.0';old.PackageHdfsPath='/itdos/microi-store/packages/store-1/old.json';
  const oldBody=JSON.stringify({PackageInfo:{AppId:'app.example.store',Version:'v0.9.0'}});
  old.PackageSha256=sha(oldBody);old.PackageSize=Buffer.byteLength(oldBody);f.setSnapshot(old);
  const route=f.route.Data.Routes[0];route.ObjectKey=old.PackageHdfsPath.slice(1);
  route.Url=f.nas.replace(/immutable\.json$/,'old.json');route.VerifiedSha256=old.PackageSha256;route.VerifiedSize=old.PackageSize;
  f.v8.Param={Id:f.row.Id,StoreVersionId:'old-version',ExpectedAppVersion:'v0.9.0',PackagePointerMode:'HdfsV1'};
  const r=f.model();assert.equal(r.Code,1);assert.equal(r.Data.PackageDownloadUrl,route.Url);
  assert.equal(r.Data.AppVersion,'v0.9.0');assert.equal(r.Data.PackageSha256,old.PackageSha256);
  assert.equal(r.Data.StoreVersionId,'old-version');assert.equal(f.row.AppVersion,'v1.0.0');assert.equal(f.gets.length,0);
});
test('模型已给出的同一 NAS 地址仍由固定来源重新验证，不使用目标租户 FileServerBak',()=>{
  const f=fixture();f.row.PackageDownloadUrl=f.nas;f.v8.SysConfig.FileServerBak='https://buyer-nas.example.test';
  assert.equal(f.importer().Code,1);assert.equal(f.gets[0].Url,f.nas);
});
test('两处使用完全相同的严格选择器，完整 importer 可解析',()=>{
  const helper=s=>s.slice(s.indexOf('// MARKETPLACE_VERIFIED_PUBLIC_PACKAGE_ROUTE_V1'),s.indexOf('// END_MARKETPLACE_VERIFIED_PUBLIC_PACKAGE_ROUTE_V1'));
  assert.equal(helper(modelSource),helper(importerSource));assert.ok(helper(modelSource).length>4000);assert.doesNotThrow(()=>execute(importerSource));
});

// 发布接入前的独立重放可显式提供冻结旧源码目录；普通回归无需依赖本机绝对路径。
if(process.env.MARKETPLACE_ROUTE_BASELINE_DIR){
  const root=process.env.MARKETPLACE_ROUTE_BASELINE_DIR;
  test('冻结旧源码真实入口在同一 503 案例失败，新源码 NAS 成功',()=>{
    const oldModel=execute(readFileSync(root+'/get-microi-store-model.js','utf8'));
    const oldImport=execute(importPrefix(readFileSync(root+'/import-package.js','utf8')));
    const m=fixture();assert.equal(m.model(oldModel).Code,0);assert.equal(m.gets[0].Url,m.row.PackageDownloadUrl);
    const i=fixture();assert.throws(()=>i.importer(oldImport),/下载失败/);assert.equal(i.gets[0].Url,i.row.PackageDownloadUrl);
    assert.equal(fixture().model().Code,1);assert.equal(fixture().importer().Code,1);
  });
}
