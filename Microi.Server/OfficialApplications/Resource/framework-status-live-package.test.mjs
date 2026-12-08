import fs from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewedStatusLivePackage,reviewedFrameworkStatus21,reverseStatusHistoryPackage,serializeStatusPackage} from './fixtures/framework-status-package-history.mjs';


const read=name=>fs.readFileSync(new URL('./'+name,import.meta.url),'utf8');
const packageSource=read('app.microi.sys-config.json');
const packageFile=reviewedStatusLivePackage('app.microi.sys-config.json',packageSource);

const live=read('platform-framework-status-live.js');
const sha=value=>createHash('sha256').update(value).digest('hex');
const version=value=>String(value).replace(/^v/,'').split('.').map(Number);
function compareVersions(a,b){const x=version(a),y=version(b);for(let i=0;i<Math.max(x.length,y.length);i++){const d=(x[i]||0)-(y[i]||0);if(d)return d;}return 0;}
function validator(file){const source=read(file),a=source.indexOf('function validateFrameworkStatusPackageContract('),b=source.indexOf(file==='refresh-resources.mjs'?'\n    const frameworkStatusKeys =':'\nfunction validateV8FirstPackage(',a+10);assert(a>=0&&b>a);return new vm.Script(source.slice(a,b)+'\nvalidateFrameworkStatusPackageContract;').runInNewContext({createHash,asArray:x=>Array.isArray(x)?x:[],text:x=>String(x??''),rowName:(r,n)=>String(r[n]??'').toLowerCase(),compareVersions,sha256:sha});}
function candidate(){const p=structuredClone(packageFile);assert.equal(p.PackageInfo.Version,'v8.6.21');const main=p.SysApiEngines.find(x=>x.ApiEngineKey==='platform-framework-status');assert.equal(main.Version,'v1.0.3');assert.equal(main.ApiV8Code,read('platform-framework-status.js'));assert.equal(sha(main.ApiV8Code),'bc7de02b767453dfc4479c83461a7567710dbbed85cfa3addae3e2e03d9ce33c');assert.equal(p.SysApiEngines.find(x=>x.ApiEngineKey==='platform-framework-status-live').ApiV8Code,live);return p;}

test('历史 21 夹具从正式 23 逐层验签，拒绝改动过的原文',()=>{
 assert.equal(sha(serializeStatusPackage(packageFile)),'bef8aa73e4f30ae4067bacd41fb86bff32ba85bbda0be8b1d3c20d555078dbf5');
 const raw=read('app.microi.sys-config.json');
 assert.throws(()=>reviewedFrameworkStatus21(raw+' '),/raw byte|SHA/);
 assert.throws(()=>reviewedFrameworkStatus21(raw.replace('"v8.6.23"','"v8.6.22"')),/raw byte|SHA/);
});

for(const file of ['official-resource-api.js','refresh-resources.mjs']){
 const validate=validator(file);
 test(file+' accepts only verified real-envelope live fix while preserving prior package',()=>{
  const p=candidate();assert.doesNotThrow(()=>validate('app.microi.sys-config.json',p));
  assert.doesNotThrow(()=>validate('app.microi.sys-config.json',JSON.parse(packageSource)));
  const previous=reverseStatusHistoryPackage('app.microi.sys-config.json',read('app.microi.sys-config.json'));assert.equal(previous.PackageInfo.Version,'v8.6.20');assert.equal(previous.SysApiEngines.find(x=>x.ApiEngineKey==='platform-framework-status').Version,'v1.0.2');assert.doesNotThrow(()=>validate('app.microi.sys-config.json',previous));
 });
 test(file+' rejects wrong source/version/capability and never changes Hook ownership',()=>{
  for(const change of [p=>p.SysApiEngines.find(x=>x.ApiEngineKey==='platform-framework-status').ApiV8Code+=' ',p=>p.SysApiEngines.find(x=>x.ApiEngineKey==='platform-framework-status').Version='v1.0.2',p=>p.SysApiEngines.find(x=>x.ApiEngineKey==='platform-framework-status-live').ApiV8Code+=' ',p=>p.SysApiEngines.find(x=>x.ApiEngineKey==='platform-framework-status-live').Version='v1.0.1',p=>p.PackageInfo.RequiredPlatformCapabilities=p.PackageInfo.RequiredPlatformCapabilities.filter(x=>!x.startsWith('ApiEngine:platform-framework-status-live@')),p=>p.ResourcePolicies.ApiEngines['platform-framework-status-custom-hook'].UpgradePolicy='Managed']){const p=candidate();change(p);assert.throws(()=>validate('app.microi.sys-config.json',p));}
 });
}
test('历史Live夹具保留当前母版并拒绝未经签收的原始字节',()=>{
 assert.equal(JSON.parse(packageSource).PackageInfo.Version,'v8.6.23');
 assert.equal(packageFile.PackageInfo.Version,'v8.6.21');
 assert.throws(()=>reviewedStatusLivePackage('app.microi.sys-config.json',packageSource+' '));
 const changed=JSON.parse(packageSource);changed.PackageInfo.Version='v999.0.0';
 assert.throws(()=>reviewedStatusLivePackage('app.microi.sys-config.json',JSON.stringify(changed,null,2)+'\n'));
});
