import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { configureFileResourceCandidate } from '../../Resource/configure-file-resource-candidate.mjs';
import { officialPackageChangeLogDefinitions } from '../../Resource/configure-official-package-changelogs.mjs';
import resourceManifest from '../file-resource-manifest.mjs';

const read = relative => fs.readFileSync(new URL(relative,import.meta.url),'utf8');
const runtime = new Function('V8',read('../engines/mci-file-resource-runtime.js'));
const publicUrl = new Function('V8',read('../engines/mci-file-resource-public-url.js'));
const key = 'packages/public-app/v1.2.3.json';
test('historical object goes through existing native atom with only exact key',()=>{
  let actual;const result=runtime({Param:{Action:'PinHistoricalPublicObject',ObjectKey:key,OsClient:'ignored',UserId:'ignored'},
    Method:{ManagePublicResourceOffload:input=>(actual=input,{Code:1,Data:{State:'AwaitingTraffic'}})}});
  assert.deepEqual(actual,{Action:'PinHistoricalPublicObject',ObjectKey:key});assert.equal(result.Data.State,'AwaitingTraffic');
});
for (const [name,value] of Object.entries({Ready:true,Sha256:'a'.repeat(64),ConfirmedBytesLowerBound:1073741824,URL:'https://foreign.invalid/a',AccessKey:'secret',SourceTenant:'other',AppKey:'other'}))
  test('historical object rejects caller '+name,()=>{
    let calls=0;const result=runtime({Param:{Action:'PinHistoricalPublicObject',ObjectKey:key,[name]:value},Method:{ManagePublicResourceOffload:()=>{calls++;return {Code:1};}}});
    assert.equal(result.Code,0);assert.equal(calls,0);
  });
test('old native server rejection is returned without a compatibility CRUD path',()=>{
  const result=runtime({Param:{Action:'PinHistoricalPublicObject',ObjectKey:key},Method:{ManagePublicResourceOffload:()=>({Code:0,Msg:'UnknownOffloadAction'})}});
  assert.deepEqual(result,{Code:0,Msg:'UnknownOffloadAction'});
});
test('public wrapper preserves native verified byte proof and does not accept a source URL',()=>{
  const expected={Code:1,Data:{Routes:[{ObjectKey:key,UseBackup:true,VerifiedSha256:'a'.repeat(64),VerifiedSize:123}]}};
  assert.equal(publicUrl({Param:{ObjectKeys:[key]},Method:{GetPublicResourceBackupUrls:()=>expected}}),expected);
  assert.equal(publicUrl({Param:{ObjectKeys:['https://foreign.invalid/a.json']},Method:{}}).Code,0);
});
test('local sys-log body has monotonic versions and actual backend prerequisite',()=>{
  const pkg=JSON.parse(read('../../Resource/app.microi.sys-log.json'));
  const version = String(pkg.PackageInfo.Version).match(/^v(\d+)\.(\d+)\.(\d+)$/);
  assert.ok(version, 'sys-log must use a semantic application-package version');
  const [major, minor, patch] = version.slice(1).map(Number);
  assert.ok(major > 8 || major === 8 && (minor > 6 || minor === 6 && patch >= 14), 'historical resource contract requires sys-log v8.6.14 or newer');
  assert.equal(pkg.PackageInfo.ChangeLog.Version, pkg.PackageInfo.Version);
  const declaredFloor = officialPackageChangeLogDefinitions['app.microi.sys-log.json'].serverMinVersion;
  assert.equal(pkg.PackageInfo.ServerMinVersion, declaredFloor);
  assert.ok(declaredFloor.localeCompare(resourceManifest.minimumNativeServerVersion, 'en', {numeric:true}) >= 0,
    'the full system log package must retain the historical native prerequisite');
  const versions=['mci-file-resource-runtime','mci-file-resource-public-url'];
  for(const key of versions){
    const engine=pkg.SysApiEngines.find(x=>x.ApiEngineKey===key),version=engine.ApiV8Code.match(/Version:\s*(v\d+\.\d+\.\d+)/)?.[1];assert.ok(version);assert.equal(engine.Version,version);
    assert.equal(engine.ApiV8Code,read('../engines/'+key+'.js'));assert.ok(engine.ApiV8Code.includes('Version: '+version));
    assert.equal(pkg.ResourcePolicies.ApiEngines[key].UpgradePolicy,'Managed');
  }
});
test('generator keeps higher server floor and updates older floor without fake capability seed',()=>{
  const pkg=JSON.parse(read('../../Resource/app.microi.sys-log.json'));
  pkg.PackageInfo.ServerMinVersion='9.1.0';const higher=configureFileResourceCandidate(pkg,'app.microi.sys-log.json');
  assert.equal(higher.PackageInfo.ServerMinVersion,'9.1.0');
  pkg.PackageInfo.ServerMinVersion='8.7';const lower=configureFileResourceCandidate(pkg,'app.microi.sys-log.json');
  assert.equal(lower.PackageInfo.ServerMinVersion,resourceManifest.minimumNativeServerVersion);assert.deepEqual(lower.DataSets,pkg.DataSets);assert.deepEqual(lower.ScheduleJobs,pkg.ScheduleJobs);
});
test('install manifest exact engine bytes match candidate and disclose native minimum',()=>{
  const contract=JSON.parse(read('../file-resource-install/installation-contract.json'));
  const manifest=JSON.parse(read('../file-resource-install/manifest.json'));
  assert.equal(contract.minimumNativeServerVersion,resourceManifest.minimumNativeServerVersion);assert.equal(contract.historicalPublicObjectAction,'PinHistoricalPublicObject');
  for(const key of ['mci-file-resource-runtime','mci-file-resource-public-url'])assert.equal(manifest.engines.find(x=>x.apiEngineKey===key).code,read('../engines/'+key+'.js'));
});
