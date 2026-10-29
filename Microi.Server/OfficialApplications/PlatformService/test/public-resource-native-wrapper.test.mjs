import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
const stage = path.dirname(fileURLToPath(import.meta.url));
const platform = path.resolve(stage,'..');
const code = fs.readFileSync(path.join(platform,'engines/mci-file-resource-public-url.js'),'utf8');
function run(param) {
  const calls=[];
  const V8={Param:param,Method:{
    GetPublicResourceBackupUrls:p=>{calls.push(p);return {Code:1,Data:{Protocol:'GenericPublicResourceRoutes/1'}};},
    GetPublicResourceBackupUrl:p=>{calls.push(p);return {Code:1,Data:{UseBackup:false}};},
  }};
  return {value:vm.runInNewContext('(function(){'+code+'})()', {V8}), calls};
}
test('empty batch bootstraps only native public binding',()=>{const r=run({ObjectKeys:[]});assert.equal(r.value.Code,1);assert.equal(r.calls.length,1);assert.equal(r.calls[0].ObjectKeys.length,0);});
test('100 canonical public keys forwarded to native resolver',()=>{const r=run({ObjectKeys:Array.from({length:100},(_,i)=>'models/a'+i+'.glb')});assert.equal(r.value.Code,1);assert.equal(r.calls[0].ObjectKeys.length,100);});
for(const value of [Array(101).fill('a.png'),'a.png',{},['https://example.test/a.png'],['x.png?signature=secret'],['%2e%2e/x.png'],['a\\b.png'],[7]])
  test('invalid batch rejected before native call: '+JSON.stringify(value).slice(0,50),()=>{const r=run({ObjectKeys:value});assert.equal(r.value.Code,0);assert.equal(r.calls.length,0);});
test('ambiguous scalar and batch rejected',()=>{const r=run({ObjectKeys:['a.png'],FilePathName:'a.png'});assert.equal(r.value.Code,0);assert.equal(r.calls.length,0);});
test('existing scalar route remains native',()=>{const r=run({FilePathName:'a.png'});assert.equal(r.value.Code,1);assert.equal(r.calls[0].FilePathName,'a.png');});
test('literal space object key matches native and decoded consumer identity',()=>{const r=run({ObjectKeys:['images/a b.png']});assert.equal(r.value.Code,1);assert.equal(r.calls[0].ObjectKeys[0],'images/a b.png');});

test('exact public alias URL is forwarded only as a native identity claim',()=>{
  const url='https://static.example.com/media/a%20b.mp4',r=run({PublicUrls:[url],SourceTenant:'other',Provider:'untrusted'});
  assert.equal(r.value.Code,1);assert.equal(r.calls.length,1);assert.deepEqual(JSON.parse(JSON.stringify(r.calls[0])),{PublicUrls:[url]});
});
for(const value of [[UrlForTest()+'?Signature=x'],['http://static.example.com/x.png'],['https://user@static.example.com/x.png'],[{}],Array(101).fill(UrlForTest())])
  test('unsafe PublicUrls are rejected before native call '+JSON.stringify(value).slice(0,50),()=>{const r=run({PublicUrls:value});assert.equal(r.value.Code,0);assert.equal(r.calls.length,0);});
function UrlForTest(){return 'https://static.example.com/a.webp';}
test('PublicUrls cannot mix with scalar or ObjectKeys',()=>{for(const other of [{ObjectKeys:[]},{FilePathName:'a.webp'}]){
  const r=run({PublicUrls:[UrlForTest()],...other});assert.equal(r.value.Code,0);assert.equal(r.calls.length,0);
}});
test('direct scheduler engine call is fail closed',()=>{const source=fs.readFileSync(path.join(platform,'engines/mci-file-resource-scheduler.js'),'utf8');const value=vm.runInNewContext('(function(){'+source+'})()',{});assert.equal(value.Code,0);assert.equal(value.Msg,'PUBLIC_RESOURCE_OFFLOAD_NATIVE_SCHEDULER_REQUIRED');});
test('owner installation material includes every Managed wrapper without tenant jobs or configuration seeds',async()=>{
  const {manifest,contract}=await import('../build-file-resource-install-materials.mjs');
  assert.equal(manifest.engines.length,5);assert.equal(manifest.jobs.length,0);assert.ok(!manifest.tables.some(x=>x.name.toLowerCase()==='sys_config'));
  for(const e of manifest.engines) {
    assert.equal(contract.resourcePolicies.ApiEngines[e.apiEngineKey].UpgradePolicy,'Managed');
    const raw=fs.readFileSync(path.join(platform,'engines',e.apiEngineKey+'.js'),'utf8');
    assert.equal(e.code,raw);
    assert.equal(contract.sourceHashes.engines[e.apiEngineKey],crypto.createHash('sha256').update(raw).digest('hex'));
  }
  const durable=manifest.tables.find(x=>x.name==='mci_file_offload_state');
  assert.equal(durable.readPrimary,1);
  assert.ok(durable.fields.some(x=>x.name==='Receipt'&&x.type==='longtext'));
  assert.equal(manifest.engines.find(x=>x.apiEngineKey==='mci-file-resource-public-url').allowAnonymous,true);
  assert.equal(contract.publicAliasUrlProtocol,'PublicSourceUrlRoutes/1');
  assert.equal(contract.publicAliasDiscoveryIsAuthority,false);
  assert.equal(manifest.engines.find(x=>x.apiEngineKey==='mci-file-resource-scheduler').allowAnonymous,false);
  assert.equal(contract.schedulerRegistration.preserveExistingPauseOrDeletion,true);
});
