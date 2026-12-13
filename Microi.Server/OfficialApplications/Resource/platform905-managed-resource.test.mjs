import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {configurePlatform905ManagedPackage,platform905ManagedDefinitions} from './configure-platform905-managed-resource.mjs';
import {readOfficialApiSource} from './official-api-source.mjs';
import {configurePackageModel,packageDefinitions} from './configure-v8-first-platform-packages.mjs';
import {compareSemanticVersions} from './application-store-replica-sync.mjs';
const read=file=>JSON.parse(fs.readFileSync(new URL(file,import.meta.url),'utf8'));
const next=v=>{const p=v.slice(1).split('.').map(Number);p[2]++;return 'v'+p.join('.');};
const release=(file,pkg)=>({file,previous:pkg.PackageInfo.Version,version:next(pkg.PackageInfo.Version),
  releaseTime:'2026-11-12 12:00:00',title:'905测试发行元数据',content:'固定Managed接口与宿主905能力；这是内存夹具，不是官方版本选择或实际发布。'});
for(const [file,def]of Object.entries(platform905ManagedDefinitions)) {
  test(`${file}: official source and stable Managed policy are reproducible without changing input`,()=>{
    const model=read(file),before=JSON.stringify(model),r=release(file,model);
    const result=configurePlatform905ManagedPackage(model,r),engine=result.SysApiEngines.find(e=>e.ApiEngineKey===def.key);
    assert.equal(JSON.stringify(model),before);assert.equal(engine.ApiV8Code,readOfficialApiSource(def.key));
    assert.equal(engine.AllowAnonymous,def.anonymous);assert.equal(engine.EnableLog,0);assert.equal(engine.StopHttp,0);
    assert.deepEqual(result.ResourcePolicies.ApiEngines[def.key],{Ownership:'Platform',UpgradePolicy:'Managed'});
    assert.equal(result.PackageInfo.ServerMinVersion,
      compareSemanticVersions(model.PackageInfo.ServerMinVersion || '0.0.0','9.0.5')>0
        ? model.PackageInfo.ServerMinVersion : '9.0.5');
    assert.equal(result.PackageInfo.Version,r.version);
    assert.equal(result.PackageInfo.ChangeLog.Version,r.version);
    assert.equal(JSON.stringify(configurePlatform905ManagedPackage(result,r)),JSON.stringify(result));
    for(const key of Object.keys(model).filter(k=>!['SysApiEngines','ResourcePolicies','PackageInfo'].includes(k)))assert.deepEqual(result[key],model[key]);
    assert.deepEqual(result.SysApiEngines.filter(e=>e.ApiEngineKey!==def.key),model.SysApiEngines.filter(e=>e.ApiEngineKey!==def.key));
    assert.deepEqual(Object.fromEntries(Object.entries(result.ResourcePolicies.ApiEngines).filter(([k])=>k!==def.key)),Object.fromEntries(Object.entries(model.ResourcePolicies.ApiEngines).filter(([k])=>k!==def.key)));
  });
  test(`${file}: unknown future package and newer engine fail before mutating input`,()=>{
    const pkg=read(file),r=release(file,pkg);pkg.PackageInfo.Version='v99.0.0';const before=JSON.stringify(pkg);
    assert.throws(()=>configurePlatform905ManagedPackage(pkg,r),/FreshReleaseVersion/);assert.equal(JSON.stringify(pkg),before);
    const out=configurePlatform905ManagedPackage(read(file),r);out.SysApiEngines.find(e=>e.ApiEngineKey===def.key).Version='v1.0.1';
    const frozen=JSON.stringify(out);assert.throws(()=>configurePlatform905ManagedPackage(out,r),/NewerEngine/);assert.equal(JSON.stringify(out),frozen);
  });
  test(`${file}: keep stable existing id and higher server floor, reject foreign ownership or duplicate`,()=>{
    const pkg=read(file),r=release(file,pkg);let out=configurePlatform905ManagedPackage(pkg,r);
    out.PackageInfo.ServerMinVersion='9.2.0';out.SysApiEngines.find(e=>e.ApiEngineKey===def.key).Id='stable-existing-id';
    const again=configurePlatform905ManagedPackage(out,r);assert.equal(again.PackageInfo.ServerMinVersion,'9.2.0');
    assert.equal(again.SysApiEngines.find(e=>e.ApiEngineKey===def.key).Id,'stable-existing-id');
    out.ResourcePolicies.ApiEngines[def.key]={Ownership:'Tenant',UpgradePolicy:'CreateIfMissing'};
    assert.throws(()=>configurePlatform905ManagedPackage(out,r),/OwnershipMismatch/);
    out.SysApiEngines.push({...out.SysApiEngines.find(e=>e.ApiEngineKey===def.key)});
    assert.throws(()=>configurePlatform905ManagedPackage(out,r),/DuplicateManaged/);
  });
}
test('unrelated package and absent explicit fresh release are refused; no generic package mutation',()=>{
  assert.throws(()=>configurePlatform905ManagedPackage(read('app.microi.saas-engine.json'),{file:'app.microi.saas-engine.json'}),/OwnerMismatch/);
  assert.throws(()=>configurePlatform905ManagedPackage(read('app.microi.sys_user.json'),{file:'app.microi.sys_user.json'}),/FreshReleaseVersion/);
});

test('standard sys_user regeneration preserves approved905 resource identity/body/policy and higher host floor',()=>{
  const file='app.microi.sys_user.json',pkg=read(file),r=release(file,pkg),def=packageDefinitions.find(x=>x.file===file);
  const approved=configurePlatform905ManagedPackage(pkg,r),key='platform-first-password-change';
  const engine=structuredClone(approved.SysApiEngines.find(e=>e.ApiEngineKey===key));
  const policy=structuredClone(approved.ResourcePolicies.ApiEngines[key]);
  // 旧样本 9.2.0 已低于企业目录分页协议要求。分别验证拒绝降级、保留更高门槛。
  const tooOld=structuredClone(approved);
  tooOld.PackageInfo.ServerMinVersion='9.5.8';
  assert.throws(()=>configurePackageModel(tooOld,def),/paging requires lifecycle and server 9\.5\.9/);
  const higherFloor='9.6.0';
  assert.ok(compareSemanticVersions(higherFloor,approved.PackageInfo.ServerMinVersion)>0);
  approved.PackageInfo.ServerMinVersion=higherFloor;
  const regenerated=configurePackageModel(structuredClone(approved),def);
  assert.deepEqual(regenerated.SysApiEngines.find(e=>e.ApiEngineKey===key),engine);
  assert.deepEqual(regenerated.ResourcePolicies.ApiEngines[key],policy);
  assert.equal(regenerated.PackageInfo.Version,r.version);assert.equal(regenerated.PackageInfo.ServerMinVersion,higherFloor);
  assert.equal(JSON.stringify(configurePackageModel(structuredClone(regenerated),def)),JSON.stringify(regenerated));
});
test('standard regeneration rejects905 body/version/ownership/admission drift and duplicates before any mutation',()=>{
  const file='app.microi.sys_user.json',pkg=read(file),r=release(file,pkg),def=packageDefinitions.find(x=>x.file===file);
  for(const mutate of [
    e=>{e.SysApiEngines.find(x=>x.ApiEngineKey==='platform-first-password-change').ApiV8Code+='\nreturn {Code:1};';},
    e=>{e.SysApiEngines.find(x=>x.ApiEngineKey==='platform-first-password-change').Version='v1.0.1';},
    e=>{e.ResourcePolicies.ApiEngines['platform-first-password-change'].Ownership='Tenant';},
    e=>{e.SysApiEngines.find(x=>x.ApiEngineKey==='platform-first-password-change').AllowAnonymous=0;},
    e=>{e.SysApiEngines.push(structuredClone(e.SysApiEngines.find(x=>x.ApiEngineKey==='platform-first-password-change')));},
  ]){
    const candidate=configurePlatform905ManagedPackage(pkg,r);mutate(candidate);const before=JSON.stringify(candidate);
    assert.throws(()=>configurePackageModel(candidate,def),/Platform905/);assert.equal(JSON.stringify(candidate),before);
  }
});
test('standard legacy sys_user generation cannot invent905 resources or select their release version',()=>{
  const file='app.microi.sys_user.json',pkg=read(file),def=packageDefinitions.find(x=>x.file===file);
  // Construct an explicitly historical pre905 structural fixture; current8717 owns the entry.
  pkg.SysApiEngines=pkg.SysApiEngines.filter(x=>x.ApiEngineKey!=='platform-first-password-change');
  delete pkg.ResourcePolicies.ApiEngines['platform-first-password-change'];
  pkg.PackageInfo.RequiredPlatformCapabilities=pkg.PackageInfo.RequiredPlatformCapabilities.filter(x=>!['ApiEngine:platform-first-password-change@v1.0.0','V8.Method.ManageFirstPasswordChange'].includes(x));
  const laterKeys=['platform-enterprise-directory','platform-enterprise-directory-worker','platform-enterprise-session'];
  pkg.SysApiEngines=pkg.SysApiEngines.filter(x=>!laterKeys.includes(x.ApiEngineKey));
  for(const key of laterKeys) delete pkg.ResourcePolicies.ApiEngines[key];
  pkg.PackageInfo.RequiredPlatformCapabilities=pkg.PackageInfo.RequiredPlatformCapabilities.filter(x=>!['EnterpriseDirectory/1','V8.Method.EnterpriseDirectoryAtom','V8.Method.EnterpriseDirectorySessionAtom'].includes(x));
  pkg.PackageInfo.ApiEngineCount=pkg.SysApiEngines.length;
  pkg.PackageInfo.Version='v8.7.16';delete pkg.PackageInfo.ChangeLog;
  assert.equal(pkg.SysApiEngines.some(x=>x.ApiEngineKey==='platform-first-password-change'),false);
  const result=configurePackageModel(structuredClone(pkg),def);
  assert.equal(result.SysApiEngines.some(x=>x.ApiEngineKey==='platform-first-password-change'),false);
  assert.equal(result.PackageInfo.Version,pkg.PackageInfo.Version);
});
