import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import {withoutReviewedTrial} from './fixtures/ai-trial-models.mjs';
const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8');
const sha=value=>createHash('sha256').update(String(value)).digest('hex');
const code=read('./official-resource-api.js');
const library=code.slice(0,code.indexOf('var action = text(PARAM.Action)'));
const validate=vm.runInNewContext('(function(){'+library+'\nreturn validatePublishResource;})()',
  {V8:{Param:{},EncryptHelper:{Sha256Hex:sha}}});
const current=()=>JSON.parse(read('./app.microi.ai-engine.json'));
const previousSource=read('./fixtures/local-media-limits-v1.0.0.js');
const compatSource=read('./fixtures/local-media-limits-v1.0.1.js');
function compatibility(){
  const model=withoutReviewedTrial(current());
  model.PackageInfo.Version='v9.0.9';model.PackageInfo.ServerMinVersion='9.1.10';
  const content=model.PackageInfo.ChangeHistory.split('\n').find(line=>line.includes(' v9.0.9 ')).split(' v9.0.9 ')[1];
  model.PackageInfo.ChangeLog={Version:'v9.0.9',Title:'媒体并发配置入口传输兼容修复',
    ChangeType:'Fix',Content:content,ReleaseTime:'2026-11-17 08:16:00'};
  model.PackageInfo.RequiredPlatformCapabilities=model.PackageInfo.RequiredPlatformCapabilities
    .filter(value=>!['ServerFeature:AiLocalMediaMeasurementV1','AiLocalMediaMeasurement/1','LocalMediaMeasurementControl/1'].includes(value))
    .map(value=>value.startsWith('ApiEngine:platform-local-media-limits@')?'ApiEngine:platform-local-media-limits@v1.0.1':value);
  const engine=model.SysApiEngines.find(value=>value.ApiEngineKey==='platform-local-media-limits');
  engine.Version='v1.0.1';engine.ApiV8Code=compatSource;
  return model;
}
function previous(){
  const model=compatibility();
  model.PackageInfo.Version='v9.0.8';
  model.PackageInfo.ChangeLog.Version='v9.0.8';
  model.PackageInfo.RequiredPlatformCapabilities=model.PackageInfo.RequiredPlatformCapabilities.map(x=>
    x==='ApiEngine:platform-local-media-limits@v1.0.1'?'ApiEngine:platform-local-media-limits@v1.0.0':x);
  const engine=model.SysApiEngines.find(x=>x.ApiEngineKey==='platform-local-media-limits');
  engine.Version='v1.0.0';engine.ApiV8Code=previousSource;
  return model;
}
const run=model=>validate('app.microi.ai-engine.json',JSON.stringify(model));
test('reviewed historical bytes still publish under their exact original version boundary',()=>{
  assert.equal(sha(previousSource),'5852feec09175bc7a919e7a9e45b6dd220d2df58712d9e47ce3a8f4b5f010c39');
  assert.equal(run(previous()).Version,'v9.0.8');
});
test('compatibility release requires exact new version body and managed identity',()=>{
  assert.equal(sha(compatSource),'d184f26a827232bb3f434a2cafe1742ff9753a4c9ede109673f078199322ef96');
  assert.equal(run(compatibility()).Version,'v9.0.9');
  for(const mutate of [
    m=>{m.SysApiEngines.find(x=>x.ApiEngineKey==='platform-local-media-limits').Version='v1.0.0';},
    m=>{m.SysApiEngines.find(x=>x.ApiEngineKey==='platform-local-media-limits').ApiV8Code=previousSource;},
    m=>{m.SysApiEngines.find(x=>x.ApiEngineKey==='platform-local-media-limits').AllowAnonymous=1;},
    m=>{m.SysApiEngines.find(x=>x.ApiEngineKey==='platform-local-media-limits').ApiV8Code+='\nreturn {};';},
    m=>{m.PackageInfo.RequiredPlatformCapabilities=m.PackageInfo.RequiredPlatformCapabilities.filter(x=>!x.endsWith('limits@v1.0.1'));},
  ]){
    const model=compatibility();mutate(model);assert.throws(()=>run(model),/媒体并发窄接口/);
  }
  const unsafeHook=compatibility();
  unsafeHook.ResourcePolicies.ApiEngines['platform-local-media-limits'].UpgradePolicy='CreateIfMissing';
  assert.throws(()=>run(unsafeHook),/租户 Hook 默认模板不安全：platform-local-media-limits/);
});
test('new source cannot masquerade as a historical release or authorize an arbitrary future engine',()=>{
  const old=previous(),engine=old.SysApiEngines.find(x=>x.ApiEngineKey==='platform-local-media-limits');
  engine.Version='v1.0.1';engine.ApiV8Code=read('./platform-local-media-limits.js');
  assert.throws(()=>run(old),/媒体并发窄接口/);
  const future=current();future.SysApiEngines.find(x=>x.ApiEngineKey==='platform-local-media-limits').Version='v1.0.2';
  assert.throws(()=>run(future),/媒体并发窄接口/);
});
