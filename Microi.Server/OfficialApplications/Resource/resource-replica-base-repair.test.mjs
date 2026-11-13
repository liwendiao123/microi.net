import test from 'node:test';import assert from 'node:assert/strict';
import {planConvergedReplicaBaseRepair,planPublishedControlCommonBaseRepair} from './resource-replica-base-repair.mjs';
import {mergeJsonResource} from './resource-sync-core.mjs';
const code='var installed = 318;\nreturn {Code:1};\n';
const store=JSON.stringify({PackageInfo:{Version:'v8.9.16'},SysApiEngines:[{Id:'import',ApiEngineKey:'import-microi-store-package',ApiV8Code:code},{Id:'control',ApiEngineKey:'get-microi-upgrade-resource',ApiV8Code:'var pendingOldControl = 149;'}]});
const args=()=>({name:'import-package.js',basePackage:store,remotePackage:store,previousBase:'var old=317;',local:code,remote:code});
test('only an explicitly selected converged import receipt can advance, preserving pending control',()=>{
 const planned=planConvergedReplicaBaseRepair(args());assert.equal(planned.name,'import-package.js');assert.equal(planned.changed,true);
 assert.equal(planned.proof.RemoteWrites,0);assert.equal(planned.proof.LocalSha256,planned.proof.RemoteSha256);assert.equal(planned.proof.EmbeddedSha256,planned.proof.RemoteSha256);
 assert.ok(!planned.content.includes('pendingOldControl'));assert.equal(planConvergedReplicaBaseRepair({...args(),previousBase:planned.content}).changed,false);
});
test('local, official standalone, published package and common package must all agree',()=>{
 for(const patch of [{local:'var changed=1;'},{remote:'var pending=2;'},{remotePackage:store.replace('318','319')},{basePackage:store.replace('8.9.16','8.9.15')},{name:'../../private'},{name:'bulk-import-packages.js'}])assert.throws(()=>planConvergedReplicaBaseRepair({...args(),...patch}),/Repair/);
});
function merged(field,base,local,remote){return JSON.parse(mergeJsonResource('app.microi.saas-engine.json',...([base,local,remote].map(value=>JSON.stringify({PackageInfo:{[field]:value}}))))).PackageInfo[field];}
test('concurrent minimum runtime increases preserve the highest requirement',()=>{
 assert.equal(merged('ServerMinVersion','9.0.5','9.0.8','9.0.6'),'9.0.8');assert.equal(merged('ClientMinVersion','9.0.5','9.0.7','9.1.0'),'9.1.0');
 assert.equal(merged('ServerMinVersion','9.0.9','9.0.8','9.0.6'),'9.0.9');
});
test('invalid minimum versions and other conflicting policy values retain normal fail-closed merge',()=>{
 assert.throws(()=>merged('ServerMinVersion','9.0.5','9.0.8','latest'),/冲突/);assert.throws(()=>merged('Policy','old','local','remote'),/冲突/);
});

const oldControl='/* Version: v1.5.0 */\nreturn {Code:1};\n',newControl='/* Version: v1.5.2 */\nreturn {Code:1,AuditedNewContract:true};\n';
const oldControlStore=JSON.stringify({PackageInfo:{Version:'v9.0.7'},SysApiEngines:[{ApiEngineKey:'get-microi-upgrade-resource',ApiV8Code:oldControl}]});
const controlArgs=()=>({basePackage:oldControlStore,remotePackage:oldControlStore,previousBase:newControl,local:newControl,remote:newControl});
test('published control common-point restore preserves both new sources and touches only its receipt',()=>{
 const original=controlArgs(),planned=planPublishedControlCommonBaseRepair(original);
 assert.equal(planned.name,'official-resource-api.js');assert.equal(planned.content,oldControl);assert.equal(planned.changed,true);
 assert.equal(planned.proof.LocalSha256,planned.proof.RemoteSha256);assert.equal(planned.proof.LatestSourcePreserved,true);
 assert.equal(planned.proof.LocalSourceWrites,0);assert.equal(planned.proof.RemoteWrites,0);assert.deepEqual(original,controlArgs());
 assert.equal(planPublishedControlCommonBaseRepair({...original,previousBase:planned.content}).changed,false);
});
test('common-point restore rejects changed package, pending source edits and an unknown receipt',()=>{
 for(const patch of [{remotePackage:oldControlStore.replace('9.0.7','9.0.8')},{local:newControl+'// pending\n'},
  {remote:newControl+'// newer\n'},{previousBase:'/* Version: v1.5.1 */\nreturn {Code:0};\n'}])
  assert.throws(()=>planPublishedControlCommonBaseRepair({...controlArgs(),...patch}),/PublishedControlCommonBase/);
});
test('common-point restore cannot bless equal, older or unversioned standalone code',()=>{
 for(const value of [oldControl,newControl.replace('1.5.2','1.4.9'),'return {Code:1};'])
  assert.throws(()=>planPublishedControlCommonBaseRepair({...controlArgs(),previousBase:value,local:value,remote:value}),/PublishedControlCommonBase/);
});
