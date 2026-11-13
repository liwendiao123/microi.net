import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import test from 'node:test';import {createHash} from 'node:crypto';
import {advanceOfficialPackageVersion,validateOfficialPackageChangeLog,validateOfficialPackageInstallContracts,validateOfficialResourceEngineCandidate,validateReadableOfficialResource,getMessageNotificationContractKeys} from './resource-sync-core.mjs';
import {validatePaymentMetadataContract} from './configure-payment-channel-metadata-resource.mjs';import {getEmbeddedEngineSource} from './application-store-replica-sync.mjs';
import {validateOfficialLeftTreeOptionsPackage} from './configure-official-left-tree-resource.mjs';
const read=name=>fs.readFileSync(new URL('./'+name,import.meta.url),'utf8'),refresh=read('refresh-resources.mjs'),control=read('official-resource-api.js'),begin=refresh.indexOf('function validateReleaseCandidate(name, content) {'),end=refresh.indexOf('\nfunction normalizeDownloadedResource(',begin);assert.ok(begin>=0&&end>begin);
const native=new vm.Script(refresh.slice(begin,end)+'\nvalidateReleaseCandidate;').runInNewContext({createHash,validateOfficialPackageChangeLog,validateOfficialPackageInstallContracts,validateOfficialResourceEngineCandidate,validateReadableOfficialResource,getMessageNotificationContractKeys,validatePaymentMetadataContract,getEmbeddedEngineSource,validateOfficialLeftTreeOptionsPackage},{timeout:1000});
const live=new Function('V8',control.slice(0,control.indexOf('var action = text(PARAM.Action)'))+'\nreturn validatePublishResource;')({Param:{},EncryptHelper:{Sha256Hex:value=>createHash('sha256').update(value,'utf8').digest('hex')}});
const contract=JSON.parse(read('official-api-source-contract.json'));
const owners=[['app.microi.sys_user.json','platform-first-password-change','v8.7.16'],['app.microi.module-engine.json','platform-left-tree-scope','v8.4.11']];
for(const [name,key,previous]of owners){
 const original=JSON.parse(read(name));
 for(const [label,validate]of [['actual-local-preflight',native],['actual-official-publication',live]]){
  test(label+' '+key+' accepts exact approved complete source and does not mutate the package',()=>{const before=JSON.stringify(original);assert.doesNotThrow(()=>validate(name,before));assert.equal(JSON.stringify(original),before);const entry=contract.Entries.find(e=>e.Key===key);assert.equal(entry.Package,name);assert.equal(createHash('sha256').update(original.SysApiEngines.find(e=>e.ApiEngineKey===key).ApiV8Code).digest('hex'),entry.Sha256);});
  for(const [field,value]of [['Id','forged-id'],['Version','v1.0.1'],['ApiName','forged'],['ApiAddress','/apiengine/forged'],['ApiRoutes','/api/forged'],['IsEnable',0],['IsDeleted',1],['AllowAnonymous',name.includes('sys_user')?0:1],['EnableLog',1],['StopHttp',1],['ApiRole','["forged"]'],['Timeout',600],['LimitMemory',2048],['LimitRecursion',10000],['MaxStatements',1000000],['Lock',1],['ResponseFile',1],['V8Unlimited',1],['LogParam',1],['LogResult',1],['ApiV8Code','changed body']])test(label+' '+key+' rejects '+field+' drift',()=>{const x=structuredClone(original);x.SysApiEngines.find(e=>e.ApiEngineKey===key)[field]=value;assert.throws(()=>validate(name,JSON.stringify(x)),/Platform905ManagedPackageContract|递归|执行限制/);});
  for(const [label2,change]of [
   ['missing minimum',x=>{delete x.PackageInfo.ServerMinVersion;}],['old minimum',x=>{x.PackageInfo.ServerMinVersion='9.0.4';}],['invalid minimum',x=>{x.PackageInfo.ServerMinVersion=905;}],
   ['ownership',x=>{x.ResourcePolicies.ApiEngines[key].Ownership='Tenant';}],['policy',x=>{x.ResourcePolicies.ApiEngines[key].UpgradePolicy='CreateIfMissing';}],
   ['missing atom capability',x=>{const atom=key==='platform-first-password-change'?'V8.Method.ManageFirstPasswordChange':'V8.Method.ResolveLeftTreeScope';x.PackageInfo.RequiredPlatformCapabilities=x.PackageInfo.RequiredPlatformCapabilities.filter(c=>c!==atom);}],
   ['duplicate key',x=>{x.SysApiEngines.push(structuredClone(x.SysApiEngines.find(e=>e.ApiEngineKey===key)));x.PackageInfo.ApiEngineCount++;}],
   ['arbitrary extra key',x=>{x.SysApiEngines.push({...structuredClone(x.SysApiEngines.find(e=>e.ApiEngineKey===key)),ApiEngineKey:'unreviewed-extra'});x.PackageInfo.ApiEngineCount++;}],
  ])test(label+' '+key+' rejects '+label2,()=>{const x=structuredClone(original);change(x);assert.throws(()=>validate(name,JSON.stringify(x)),/Platform905ManagedPackageContract|重复|闭包|唯一归属|元数据|Hook/);});
  test(label+' '+key+' preserves the genuine old-version closure and refuses premature905 declaration',()=>{
   const x=structuredClone(original);x.SysApiEngines=x.SysApiEngines.filter(e=>e.ApiEngineKey!==key);delete x.ResourcePolicies.ApiEngines[key];x.PackageInfo.ApiEngineCount=x.SysApiEngines.length;x.PackageInfo.RequiredPlatformCapabilities=x.PackageInfo.RequiredPlatformCapabilities.filter(c=>!['ApiEngine:'+key+'@v1.0.0',key==='platform-first-password-change'?'V8.Method.ManageFirstPasswordChange':'V8.Method.ResolveLeftTreeScope'].includes(c));x.PackageInfo.Version=previous;
   const historicalLine=x.PackageInfo.ChangeHistory.split(/\r?\n/).find(line=>line.split(' ')[1]===previous);assert.ok(historicalLine);const parts=historicalLine.split(' ');x.PackageInfo.ChangeLog={Version:previous,Title:'historical compatibility fixture',ChangeType:'Fix',Content:parts.slice(2).join(' '),ReleaseTime:parts[0]+' 00:00:00'};
   x.PackageInfo.ServerMinVersion='8.7.4';assert.doesNotThrow(()=>validate(name,JSON.stringify(x)));
   x.SysApiEngines.push(structuredClone(original.SysApiEngines.find(e=>e.ApiEngineKey===key)));x.PackageInfo.ApiEngineCount++;assert.throws(()=>validate(name,JSON.stringify(x)),/premature owner/);
  });
 }
}
