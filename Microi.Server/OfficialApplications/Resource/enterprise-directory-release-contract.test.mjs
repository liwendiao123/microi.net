import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { validateEnterpriseDirectoryContract } from './enterprise-directory-package-contract.mjs';
import { configureEnterpriseDirectoryPackage } from './configure-enterprise-directory-resource.mjs';
import { configurePackageModel, packageDefinitions } from './configure-v8-first-platform-packages.mjs';
import { advanceOfficialPackageVersion, validateOfficialPackageChangeLog, validateOfficialPackageInstallContracts, validateOfficialResourceEngineCandidate, validateReadableOfficialResource, getMessageNotificationContractKeys } from './resource-sync-core.mjs';
import { validatePaymentMetadataContract } from './configure-payment-channel-metadata-resource.mjs';
import { validateOfficialLeftTreeOptionsPackage } from './configure-official-left-tree-resource.mjs';
import { validateGeneratorAiTrialPackage } from './ai-trial-generator-contract.mjs';
import { getEmbeddedEngineSource } from './application-store-replica-sync.mjs';
const read=name=>fs.readFileSync(new URL('./'+name,import.meta.url),'utf8');
const name='app.microi.sys_user.json', original=JSON.parse(read(name));
const digest=value=>createHash('sha256').update(value,'utf8').digest('hex');
const keys=['platform-enterprise-directory','platform-enterprise-directory-worker','platform-enterprise-session'];
const refresh=read('refresh-resources.mjs'), begin=refresh.indexOf('function validateReleaseCandidate(name, content) {'), end=refresh.indexOf('\nfunction normalizeDownloadedResource(',begin);
const local=new vm.Script(refresh.slice(begin,end)+'\nvalidateReleaseCandidate;').runInNewContext({createHash,validateOfficialPackageChangeLog,validateOfficialPackageInstallContracts,validateOfficialResourceEngineCandidate,validateReadableOfficialResource,getMessageNotificationContractKeys,validatePaymentMetadataContract,validateOfficialLeftTreeOptionsPackage,validateGeneratorAiTrialPackage,getEmbeddedEngineSource},{timeout:1000});
const control=read('official-resource-api.js');
const live=new Function('V8',control.slice(0,control.indexOf('var action = text(PARAM.Action)'))+'\nreturn validatePublishResource;')({Param:{},EncryptHelper:{Sha256Hex:digest}});
const definition=packageDefinitions.find(x=>x.file===name);
for(const [label,validate] of [['generator',model=>validateEnterpriseDirectoryContract(name,model,digest)], ['local',model=>local(name,JSON.stringify(model))], ['official',model=>live(name,JSON.stringify(model))]]) {
 test(label+' accepts all three exact reviewed engines and preserves regeneration',()=>{assert.doesNotThrow(()=>validate(structuredClone(original)));assert.deepEqual(configurePackageModel(structuredClone(original),definition),original);});
 for(const [caseName,mutate] of [
  ['missing worker',x=>{x.SysApiEngines=x.SysApiEngines.filter(e=>e.ApiEngineKey!==keys[1]);x.PackageInfo.ApiEngineCount--;}],
  ['duplicate worker',x=>{x.SysApiEngines.push(structuredClone(x.SysApiEngines.find(e=>e.ApiEngineKey===keys[1])));x.PackageInfo.ApiEngineCount++;}],
  ['altered body',x=>{x.SysApiEngines.find(e=>e.ApiEngineKey===keys[0]).ApiV8Code+='\n// changed';}],
  ['anonymous enabled',x=>{x.SysApiEngines.find(e=>e.ApiEngineKey===keys[0]).AllowAnonymous=1;}],
  ['worker publicly exposed',x=>{x.SysApiEngines.find(e=>e.ApiEngineKey===keys[1]).StopHttp=0;}],
  ['untrusted ownership',x=>{x.ResourcePolicies.ApiEngines[keys[0]].Ownership='Tenant';}],
  ['old minimum',x=>{x.PackageInfo.ServerMinVersion='9.1.9';}],
  ['missing capability',x=>{x.PackageInfo.RequiredPlatformCapabilities=x.PackageInfo.RequiredPlatformCapabilities.filter(c=>c!=='EnterpriseDirectory/1');}],
  ['missing table',x=>{x.DiyTables=x.DiyTables.filter(t=>t.Name!=='mci_enterprise_directory_audit');x.PackageInfo.TableCount--;}],
  ['tenant data',x=>{x.DataSets.push({TableName:'mci_enterprise_directory_tenant',Rows:[{Id:'forbidden'}]});}],
 ]) test(label+' rejects '+caseName,()=>{const bad=structuredClone(original);mutate(bad);assert.throws(()=>validate(bad));});
}
test('legacy v8.7.18 does not acquire the 8.7.19 engines or bypass its original closure',()=>{
 const x=structuredClone(original);x.SysApiEngines=x.SysApiEngines.filter(e=>!keys.includes(e.ApiEngineKey));for(const k of keys)delete x.ResourcePolicies.ApiEngines[k];
 x.PackageInfo.RequiredPlatformCapabilities=x.PackageInfo.RequiredPlatformCapabilities.filter(c=>!['EnterpriseDirectory/1','V8.Method.EnterpriseDirectoryAtom','V8.Method.EnterpriseDirectorySessionAtom'].includes(c));x.PackageInfo.ApiEngineCount=x.SysApiEngines.length;
 advanceOfficialPackageVersion(x.PackageInfo,'v8.7.18','2026-11-13 14:45:15');
 assert.doesNotThrow(()=>validateEnterpriseDirectoryContract(name,x,digest));assert.doesNotThrow(()=>local(name,JSON.stringify(x)));assert.doesNotThrow(()=>live(name,JSON.stringify(x)));
 const forged=structuredClone(x);forged.SysApiEngines.push(structuredClone(original.SysApiEngines.find(e=>e.ApiEngineKey===keys[0])));forged.PackageInfo.ApiEngineCount++;
 assert.throws(()=>local(name,JSON.stringify(forged)));assert.throws(()=>live(name,JSON.stringify(forged)));
});
test('local and official embedded contract bodies remain exactly the reviewed source',()=>{
 const normalize=source=>source.split(/\r?\n/).map(line=>line.trimStart()).join('\n');
 const body=normalize(validateEnterpriseDirectoryContract.toString());assert.ok(normalize(refresh).includes(body));assert.ok(normalize(control).includes(body));
});

test('the lifecycle engine is reproducible from the published account package and requires a new version',()=>{
 const sources=Object.fromEntries(keys.map(key=>[key,read(`${key}.js`)]));
 const mother={DiyTables:original.DiyTables.filter(table=>table.Name.startsWith('mci_enterprise_directory_')),
  DiyFields:[],PhysicalColumns:[],DDLStatements:[],SysMenus:[],DataSets:[]};
 const releaseTime='2026-11-30 17:00:00';
 const model=configureEnterpriseDirectoryPackage(original,mother,sources,releaseTime,'v8.7.25');
 assert.equal(model.SysApiEngines.find(engine=>engine.ApiEngineKey===keys[0]).Version,'v1.0.8');
 assert.ok(model.PackageInfo.RequiredPlatformCapabilities.includes('EnterpriseDirectory/Lifecycle2'));
 assert.deepEqual(configureEnterpriseDirectoryPackage(model,mother,sources,releaseTime,'v8.7.25'),model);
 assert.doesNotThrow(()=>validateEnterpriseDirectoryContract(name,model,digest));
 assert.doesNotThrow(()=>local(name,JSON.stringify(model)));
 assert.doesNotThrow(()=>live(name,JSON.stringify(model)));
 const stale=structuredClone(model); stale.PackageInfo.Version='v8.7.24';
 assert.throws(()=>validateEnterpriseDirectoryContract(name,stale,digest),/lifecycle/);
});
