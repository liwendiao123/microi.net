import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import {validateOfficialPackageChangeLog,validateOfficialPackageInstallContracts,
  validateOfficialResourceEngineCandidate,validateReadableOfficialResource,getMessageNotificationContractKeys} from './resource-sync-core.mjs';
import {validatePaymentMetadataContract} from './configure-payment-channel-metadata-resource.mjs';
import {validateOfficialLeftTreeOptionsPackage} from './configure-official-left-tree-resource.mjs';
import {validateGeneratorAiTrialPackage} from './ai-trial-generator-contract.mjs';
import {getEmbeddedEngineSource} from './application-store-replica-sync.mjs';
const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8');
const sha=value=>createHash('sha256').update(String(value)).digest('hex');
const code=read('./official-resource-api.js');
const control=vm.runInNewContext('(function(){'+code.slice(0,code.indexOf('var action = text(PARAM.Action)'))
  +'\nreturn validatePublishResource;})()',{V8:{Param:{},EncryptHelper:{Sha256Hex:sha}}});
const refresh=read('./refresh-resources.mjs'),start=refresh.indexOf('function validateReleaseCandidate('),end=refresh.indexOf('\nfunction normalizeDownloadedResource(',start);
const local=vm.runInNewContext(refresh.slice(start,end)+'\nvalidateReleaseCandidate;',
  {createHash,validateOfficialPackageChangeLog,validateOfficialPackageInstallContracts,validateOfficialResourceEngineCandidate,
    validateReadableOfficialResource,getMessageNotificationContractKeys,validatePaymentMetadataContract,
    validateOfficialLeftTreeOptionsPackage,validateGeneratorAiTrialPackage,getEmbeddedEngineSource});
function measurement(){
  const model=JSON.parse(read('./app.microi.ai-engine.json'));
  model.PackageInfo.Version='v9.1.0';model.PackageInfo.ServerMinVersion='9.1.11';
  model.PackageInfo.ChangeLog.Version='v9.1.0';
  model.PackageInfo.ChangeHistory=`2026-11-17 v9.1.0 ${model.PackageInfo.ChangeLog.Content}\n${model.PackageInfo.ChangeHistory}`;
  model.PackageInfo.RequiredPlatformCapabilities=[...new Set(model.PackageInfo.RequiredPlatformCapabilities
    .filter(value=>!value.startsWith('ApiEngine:platform-local-media-limits@'))
    .concat(['ApiEngine:platform-local-media-limits@v1.1.0','ServerFeature:AiLocalMediaMeasurementV1',
      'AiLocalMediaMeasurement/1','LocalMediaMeasurementControl/1']))];
  const engine=model.SysApiEngines.find(value=>value.ApiEngineKey==='platform-local-media-limits');
  engine.Version='v1.1.0';engine.ApiV8Code=read('./fixtures/local-media-limits-v1.1.0.js');
  return model;
}
const validate=(runner,model)=>runner('app.microi.ai-engine.json',JSON.stringify(model));
for(const [name,runner] of [['official',control],['local',local]]){
  test(name+' accepts reviewed measurement source only in its new package and backend boundary',()=>{
    assert.equal(sha(read('./fixtures/local-media-limits-v1.1.0.js')),'1c21adc4de3e62220f60c8db6fd583da1a2c4aa209ed757cb0aa00db4dab771c');
    assert.doesNotThrow(()=>validate(runner,measurement()));
  });
  test(name+' rejects source, minimum backend, capability, public identity and ownership drift',()=>{
    for(const mutate of [
      model=>{model.PackageInfo.ServerMinVersion='9.1.10';},
      model=>{model.PackageInfo.RequiredPlatformCapabilities=model.PackageInfo.RequiredPlatformCapabilities.filter(value=>value!=='ServerFeature:AiLocalMediaMeasurementV1');},
      model=>{model.PackageInfo.RequiredPlatformCapabilities=model.PackageInfo.RequiredPlatformCapabilities.filter(value=>value!=='LocalMediaMeasurementControl/1');},
      model=>{model.SysApiEngines.find(value=>value.ApiEngineKey==='platform-local-media-limits').ApiV8Code+='\n';},
      model=>{model.SysApiEngines.find(value=>value.ApiEngineKey==='platform-local-media-limits').Version='v1.1.1';},
      model=>{model.SysApiEngines.find(value=>value.ApiEngineKey==='platform-local-media-limits').AllowAnonymous=1;},
      model=>{model.ResourcePolicies.ApiEngines['platform-local-media-limits'].UpgradePolicy='CreateIfMissing';}
    ]){const model=measurement();mutate(model);assert.throws(()=>validate(runner,model));}
  });
  test(name+' never allows measurement bytes to overwrite historical AI909 identity',()=>{
    const model=measurement();model.PackageInfo.Version='v9.0.9';
    model.PackageInfo.ChangeLog.Version='v9.0.9';
    assert.throws(()=>validate(runner,model));
  });
}

for (const [name, runner] of [['official',control],['local',local]]) {
  test(name+' keeps previously released v9.1.2 bytes and separately gates new timeout version',()=>{
    const old=measurement();old.PackageInfo.Version='v9.1.2';old.PackageInfo.ChangeLog.Version='v9.1.2';
    assert.doesNotThrow(()=>validate(runner,old));
    const model=JSON.parse(read('./app.microi.ai-engine.json'));
    assert.doesNotThrow(()=>validate(runner,model));
    const lower=structuredClone(model);lower.PackageInfo.ServerMinVersion='9.2.1';
    assert.throws(()=>validate(runner,lower), /媒体并发窄接口/);
    const drift=structuredClone(model);drift.SysApiEngines.find(row=>row.ApiEngineKey==='platform-local-media-limits').ApiV8Code+='\n';
    assert.throws(()=>validate(runner,drift), /媒体并发窄接口/);
  });
}
