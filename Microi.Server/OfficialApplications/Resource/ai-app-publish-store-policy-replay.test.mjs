import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import test from 'node:test';

const source=await readFile(new URL('./ai-app-publish-store.js',import.meta.url),'utf8');
const sha=value=>createHash('sha256').update(value).digest('hex');
function declaration(name){const start=source.indexOf(`function ${name}(`);assert(start>=0);const next=source.indexOf('\nfunction ',start+1);assert(next>start);return source.slice(start,next);}
const snapshotDeclarations=['text','isBlank','toArray','normalizeExactVersion','canonicalResourceJson','sortCanonicalResourceArray','normalizeSnapshotDataSets','normalizeSnapshotMenuContract','buildResourceSnapshot','persistedJsonValue','createResourceSnapshotReceipt'];
const schema="var RESOURCE_SNAPSHOT_SCHEMA='Microi.ApplicationResourceSnapshot',RESOURCE_SNAPSHOT_SCHEMA_VERSION=1;\n";
function publisher(){const context=vm.createContext({JSON,Object,String,V8:{EncryptHelper:{Sha256Hex:sha}}});vm.runInContext(schema+[...new Set([...snapshotDeclarations,'parseObject','sha256Hex','apiEngineMap','normalizeSha256Hashes',...(source.includes('function hasPublishedResourceSnapshot(')?['hasPublishedResourceSnapshot']:[]),'buildApiEngineResourcePolicies'])].map(declaration).join('\n')+'\nfunction readStoredPackage(row){return parseObject(row&&row.AppPakcet,{});}',context);return(rows,policies,previous,publication={ApplicationType:'Web',PublisherType:'官方应用'})=>JSON.parse(JSON.stringify(context.buildApiEngineResourcePolicies(rows,policies,previous?{AppPakcet:JSON.stringify(previous)}:null,publication)));}
function snapshotHash(rows,policies){
 const context=vm.createContext({JSON,Object,String,isFinite});
 vm.runInContext(schema+snapshotDeclarations.map(declaration).join('\n'),context);
 return sha(context.canonicalResourceJson(context.buildResourceSnapshot('fixture-app','v1.2.3',null,{SysApiEngines:rows},policies)));
}
function modernPackage(rows,policies){const hash=snapshotHash(rows,policies);return {PackageInfo:{AppId:'fixture-app',Version:'v1.2.3',AppVersion:'v1.2.3',ResourceSnapshotHash:hash},SysApiEngines:rows,ResourcePolicies:policies,ResourceSnapshot:{Schema:'Microi.ApplicationResourceSnapshot',SchemaVersion:1,HashAlgorithm:'SHA256',Hash:hash}};}
const policy={ApiEngines:{core:{UpgradePolicy:'Managed',Ownership:'Application'}}};

test('an engine upgrade and identical publish replay preserve the complete policy and snapshot hash',()=>{
 const publish=publisher(),old={SysApiEngines:[{ApiEngineKey:'core',ApiV8Code:'old-code'}],ResourcePolicies:{SchemaVersion:1,ApiEngines:{core:{Ownership:'Application',UpgradePolicy:'Managed',BaseHash:sha('old-code')}}}},incoming=[{ApiEngineKey:'core',ApiV8Code:'new-code'}];
 const first=publish(incoming,policy,old),second=publish(incoming,policy,{SysApiEngines:incoming,ResourcePolicies:first});
 assert.equal(first.ApiEngines.core.BaseHash,sha('old-code'));
 assert.deepEqual(second,first);
 assert.equal(sha(JSON.stringify(second)),sha(JSON.stringify(first)));
 const third=publish(incoming,policy,{SysApiEngines:incoming,ResourcePolicies:second});assert.deepEqual(third,first);
});

test('a later real source change advances the base and retains the older compatibility hash',()=>{
 const publish=publisher(),previous={SysApiEngines:[{ApiEngineKey:'core',ApiV8Code:'middle-code'}],ResourcePolicies:{SchemaVersion:1,ApiEngines:{core:{Ownership:'Application',UpgradePolicy:'Managed',BaseHash:sha('old-code')}}}},incoming=[{ApiEngineKey:'core',ApiV8Code:'next-code'}];
 const next=publish(incoming,policy,previous);assert.equal(next.ApiEngines.core.BaseHash,sha('middle-code'));assert.deepEqual(next.ApiEngines.core.CompatibleBaseHashes,[sha('old-code')]);assert.deepEqual(publish(incoming,policy,{SysApiEngines:incoming,ResourcePolicies:next}),next);
});

test('legacy missing or explicit malformed bases use actual previous source and stabilize',()=>{
 for(const base of [undefined,null,'','invalid','a'.repeat(63),'a'.repeat(65)]){const publish=publisher(),incoming=[{ApiEngineKey:'core',ApiV8Code:'unchanged'}],previous={SysApiEngines:incoming,ResourcePolicies:{ApiEngines:{core:{Ownership:'Application',UpgradePolicy:'Managed',BaseHash:base}}}};const first=publish(incoming,policy,previous);assert.equal(first.ApiEngines.core.BaseHash,sha('unchanged'));assert.deepEqual(publish(incoming,policy,{SysApiEngines:incoming,ResourcePolicies:first}),first);}
});

test('new Managed first publication and frozen replay keep absent base and complete resource snapshot',()=>{
 const publish=publisher(),incoming=[{ApiEngineKey:'core',ApiV8Code:'first-source'}],first=publish(incoming,policy,null);
 assert.equal(Object.hasOwn(first.ApiEngines.core,'BaseHash'),false);
 const second=publish(incoming,policy,modernPackage(incoming,first));
 assert.equal(Object.hasOwn(second.ApiEngines.core,'BaseHash'),false);
 assert.deepEqual(second,first);assert.equal(snapshotHash(incoming,second),snapshotHash(incoming,first));
 assert.deepEqual(publish(incoming,policy,modernPackage(incoming,second)),first);
});

test('adding one Managed key to an existing package preserves prior baselines and replay snapshot',()=>{
 const publish=publisher(),oldRows=[{ApiEngineKey:'core',ApiV8Code:'unchanged'}],previous={SysApiEngines:oldRows,ResourcePolicies:{SchemaVersion:1,ApiEngines:{core:{Ownership:'Application',UpgradePolicy:'Managed',BaseHash:sha('ancestor')}}}},incoming=[...oldRows,{ApiEngineKey:'new-trial',ApiV8Code:'new-trial-source'}],requested={ApiEngines:{...policy.ApiEngines,'new-trial':{Ownership:'Application',UpgradePolicy:'Managed'}}};
 const first=publish(incoming,requested,previous),second=publish(incoming,requested,modernPackage(incoming,first));
 assert.equal(first.ApiEngines.core.BaseHash,sha('ancestor'));assert.equal(Object.hasOwn(first.ApiEngines['new-trial'],'BaseHash'),false);
 assert.deepEqual(second,first);assert.equal(snapshotHash(incoming,second),snapshotHash(incoming,first));
});

test('identical Managed with absent base retains compatibility metadata without inventing a base',()=>{
 const publish=publisher(),incoming=[{ApiEngineKey:'core',ApiV8Code:'unchanged'}],previous=modernPackage(incoming,{SchemaVersion:1,ApiEngines:{core:{Ownership:'Application',UpgradePolicy:'Managed',CompatibleBaseHashes:[sha('ancestor')]}}});
 const first=publish(incoming,policy,previous);assert.equal(Object.hasOwn(first.ApiEngines.core,'BaseHash'),false);assert.deepEqual(first.ApiEngines.core.CompatibleBaseHashes,[sha('ancestor')]);
 assert.deepEqual(publish(incoming,policy,modernPackage(incoming,first)),first);
});

test('a syntactically valid snapshot marker without matching persisted resource proof cannot preserve missing base',()=>{
 const publish=publisher(),incoming=[{ApiEngineKey:'core',ApiV8Code:'unchanged'}],policies={SchemaVersion:1,ApiEngines:{core:{Ownership:'Application',UpgradePolicy:'Managed'}}};
 for(const mutate of [p=>delete p.PackageInfo.ResourceSnapshotHash,p=>p.PackageInfo.ResourceSnapshotHash='f'.repeat(64),p=>p.ResourceSnapshot.Hash='f'.repeat(64),p=>p.ResourceSnapshot.SchemaVersion=2,p=>p.ResourceSnapshot.HashAlgorithm='SHA1',p=>p.ResourcePolicies.SchemaVersion=2,p=>p.SysApiEngines[0].ApiV8Code='changed-after-hash']){
  const previous=modernPackage(JSON.parse(JSON.stringify(incoming)),JSON.parse(JSON.stringify(policies)));mutate(previous);
  const rows=previous.SysApiEngines;assert.equal(publish(rows,policy,previous).ApiEngines.core.BaseHash,sha(rows[0].ApiV8Code));
 }
});

test('modern proof does not preserve explicitly malformed baseline or suppress real source changes',()=>{
 const publish=publisher(),incoming=[{ApiEngineKey:'core',ApiV8Code:'unchanged'}];
 for(const base of [null,'','invalid','a'.repeat(63)]){const previous=modernPackage(incoming,{SchemaVersion:1,ApiEngines:{core:{Ownership:'Application',UpgradePolicy:'Managed',BaseHash:base}}});assert.equal(publish(incoming,policy,previous).ApiEngines.core.BaseHash,sha('unchanged'));}
 const previous=modernPackage(incoming,{SchemaVersion:1,ApiEngines:{core:{Ownership:'Application',UpgradePolicy:'Managed'}}});assert.equal(publish([{ApiEngineKey:'core',ApiV8Code:'new-source'}],policy,previous).ApiEngines.core.BaseHash,sha('unchanged'));
});

test('source change from an absent baseline still establishes actual previous source hash',()=>{
 const publish=publisher(),previous={SysApiEngines:[{ApiEngineKey:'core',ApiV8Code:'old-source'}],ResourcePolicies:{ApiEngines:{core:{Ownership:'Application',UpgradePolicy:'Managed'}}}},incoming=[{ApiEngineKey:'core',ApiV8Code:'new-source'}];
 const first=publish(incoming,policy,previous);assert.equal(first.ApiEngines.core.BaseHash,sha('old-source'));
 assert.deepEqual(publish(incoming,policy,{SysApiEngines:incoming,ResourcePolicies:first}),first);
});

test('changed policy or ownership cannot preserve an absent unrelated baseline',()=>{
 const publish=publisher(),incoming=[{ApiEngineKey:'core',ApiV8Code:'unchanged'}];
 for(const prior of [{Ownership:'Platform',UpgradePolicy:'Managed'},{Ownership:'Application',UpgradePolicy:'CreateIfMissing'}]){
  const previous={SysApiEngines:incoming,ResourcePolicies:{ApiEngines:{core:prior}}};assert.equal(publish(incoming,policy,previous).ApiEngines.core.BaseHash,sha('unchanged'));
 }
});

test('changed ownership or policy cannot reuse an unrelated preserved base',()=>{
 const publish=publisher(),incoming=[{ApiEngineKey:'core',ApiV8Code:'unchanged'}];
 for(const prior of [{Ownership:'Platform',UpgradePolicy:'Managed'},{Ownership:'Application',UpgradePolicy:'CreateIfMissing'}]){const previous={SysApiEngines:incoming,ResourcePolicies:{ApiEngines:{core:{...prior,BaseHash:sha('ancestor')}}}};assert.equal(publish(incoming,policy,previous).ApiEngines.core.BaseHash,sha('unchanged'));}
});

test('tenant CreateIfMissing hooks retain their separate policy and emit no baseline',()=>{
 const publish=publisher(),incoming=[{ApiEngineKey:'hook',ApiV8Code:'template'}],requested={ApiEngines:{hook:{UpgradePolicy:'CreateIfMissing',Ownership:'Tenant'}}};const first=publish(incoming,requested,{SysApiEngines:incoming,ResourcePolicies:{ApiEngines:{hook:{UpgradePolicy:'Managed',Ownership:'Platform',BaseHash:sha('old')}}}});assert.deepEqual(first.ApiEngines.hook,{Ownership:'Tenant',UpgradePolicy:'CreateIfMissing'});assert.deepEqual(publish(incoming,requested,{SysApiEngines:incoming,ResourcePolicies:first}),first);
});
