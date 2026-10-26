// 真实路由模块/SFC 的离线回归；不访问生产存储，不产生测试回执文件。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createPublicResourceRouter } from '../src/utils/public-resource-router.mjs';

const checks = [];
async function test(name, fn) {
  try { await fn(); checks.push({ name, passed: true }); }
  catch (error) { checks.push({ name, passed: false, error: error.message }); }
}
const hash = 'a'.repeat(64), configHash = 'c'.repeat(64), resourceId = 'e'.repeat(64), run = 'f'.repeat(32);
const baseTime = Date.parse('2026-10-26T03:00:00Z');
function fixture(handler, options = {}) {
  let time = baseTime, calls = 0;
  let binding = { tenant: 'demo', storageOwnerTenant: 'itdos', primaryBase: 'https://file.example.net',
    backupOrigin: 'https://hub.example.net:1120', publicBucket: 'public-bucket', privateBucket: 'private-bucket',
    targetConfigHash: configHash, sourceMappings: [{ origin: 'https://file.example.net' },
      { origin: 'https://bucket.oss.example.net' }] };
  const row = key => ({ UseBackup: true, ObjectKey: key, SourceRevision: hash, ResourceId: resourceId,
    TargetConfigHash: binding.targetConfigHash, ExpiresAtUtc: Math.floor(time / 1000) + 120,
    Url: binding.backupOrigin + '/' + binding.publicBucket + '/_microi-hotspot/public/v3/' + binding.storageOwnerTenant
      + '/' + resourceId + '/' + hash + '/' + run + '/' + key.split('/').map(encodeURIComponent).join('/') });
  const response = keys => ({ Code: 1, Data: { Protocol: 'GenericPublicResourceRoutes/1',
    TargetConfigHash: binding.targetConfigHash, Routes: keys.map(row) } });
  const router = createPublicResourceRouter({ getBinding: () => binding, now: () => time,
    resolveBatch: async (request, local) => { calls++; return handler ? handler(request, response, row, local) : response(request.ObjectKeys); }, ...options });
  return { router, row, response, get calls() { return calls; }, get binding() { return binding; },
    setBinding(value) { binding = value; }, advance(ms) { time += ms; } };
}

await test('Relative legacy path routes before first source assignment', async () => {
  const f=fixture();const r=await f.router.resolve({path:'/demo/models/tree.glb'});
  assert.equal(r.useBackup,true);assert.match(r.url,/hub\.example\.net:1120\/public-bucket\//);
  assert.equal(r.primaryUrl,'https://file.example.net/demo/models/tree.glb');assert.equal(f.calls,1);
});
await test('Existing hardcoded approved CDN URL maps to the same object', async () => {
  const f=fixture();const r=await f.router.resolve({path:'https://file.example.net/demo/model.glb'});
  assert.equal(r.useBackup,true);assert.equal(r.objectKey,'demo/model.glb');
});
await test('Unicode percent encoding round-trips exactly', async () => {
  const f=fixture();const r=await f.router.resolve({path:'https://file.example.net/demo/%E5%9B%BE%20%E7%89%87.png'});
  assert.equal(r.objectKey,'demo/图 片.png');assert.equal(r.useBackup,true);assert.match(r.url,/%E5%9B%BE%20%E7%89%87\.png$/);
});
await test('Duplicate paths in one render are one request and one key', async () => {
  let keys;const f=fixture((request,response)=>{keys=request.ObjectKeys;return response(keys);});
  const result=await f.router.resolveMany([{path:'/demo/a.js'},{path:'https://file.example.net/demo/a.js'},{path:'/demo/a.js'}]);
  assert.equal(f.calls,1);assert.deepEqual(keys,['demo/a.js']);assert.equal(result.every(x=>x.useBackup),true);
});
await test('Concurrent consumer calls share the in-flight request', async () => {
  let release;const f=fixture(async(request,response)=>{await new Promise(resolve=>release=resolve);return response(request.ObjectKeys);});
  const a=f.router.resolve({path:'/demo/a.js'}),b=f.router.resolve({path:'/demo/a.js'});await Promise.resolve();release();
  assert.equal((await a).useBackup,true);assert.equal((await b).useBackup,true);assert.equal(f.calls,1);
});
await test('Positive cache expires and triggers a fresh proof', async () => {
  const f=fixture();await f.router.resolve({path:'/demo/a.js'});await f.router.resolve({path:'/demo/a.js'});assert.equal(f.calls,1);
  f.advance(121000);await f.router.resolve({path:'/demo/a.js'});assert.equal(f.calls,2);
});
await test('Sync cache-only compatibility does not pretend to resolve first load', async () => {
  const f=fixture();assert.equal(f.router.peek({path:'/demo/a.png'}).reason,'NotResolvedYet');assert.equal(f.calls,0);
  await f.router.resolve({path:'/demo/a.png'});assert.equal(f.router.peek({path:'/demo/a.png'}).useBackup,true);
});
await test('Private files never call anonymous public resolver', async () => {
  const f=fixture();const r=await f.router.resolve({path:'/demo/document.pdf',private:true});assert.equal(r.url,'');assert.equal(r.reason,'PrivateRoutingNotSupported');assert.equal(f.calls,0);
});
await test('Signed original URL is retained but is never promoted to NAS', async () => {
  const f=fixture();const path='https://file.example.net/demo/a?Signature=example';const r=await f.router.resolve({path});
  assert.equal(r.url,path);assert.equal(r.useBackup,false);assert.equal(f.calls,0);
});
await test('Foreign public URL is preserved without asking resolver', async () => {
  const f=fixture();const path='https://images.other.example/a.png';assert.equal((await f.router.resolve({path})).url,path);assert.equal(f.calls,0);
});
await test('Raw or encoded traversal never enters resolver', async () => {
  const f=fixture();for(const path of ['https://file.example.net/demo/../a','https://file.example.net/demo/%2e%2e/a','https://file.example.net/demo%2fa'])
    assert.equal((await f.router.resolve({path})).useBackup,false);assert.equal(f.calls,0);
});
await test('No new javascript/protocol-relative navigation is introduced', async () => {
  const f=fixture();for(const path of ['javascript:alert(1)','//evil.example/a','../a'])assert.equal((await f.router.resolve({path})).url,'');assert.equal(f.calls,0);
});
await test('Missing NAS binding still constructs the original public FileServer URL', async () => {
  const f=fixture();f.setBinding({...f.binding,backupOrigin:''});const r=await f.router.resolve({path:'/demo/a.png'});
  assert.equal(r.url,'https://file.example.net/demo/a.png');assert.equal(r.reason,'BackupBindingUnavailable');assert.equal(f.calls,0);
});
await test('Backend failures preserve primary and briefly suppress repeated lookup', async () => {
  const f=fixture(()=>{throw Error('offline');});const r=await f.router.resolve({path:'/demo/a.png'});assert.equal(r.reason,'ResolverUnavailable');
  assert.equal(r.url,'https://file.example.net/demo/a.png');await f.router.resolve({path:'/demo/a.png'});assert.equal(f.calls,1);
  f.advance(16000);await f.router.resolve({path:'/demo/a.png'});assert.equal(f.calls,2);
});
await test('Hung resolver has a bounded timeout and cancellation signal', async () => {
  let signal;const f=fixture((_,__,___,local)=>{signal=local.signal;return new Promise(()=>{});},{timeoutMs:5});
  const r=await f.router.resolve({path:'/demo/a.png'});await Promise.resolve();assert.equal(r.reason,'ResolverUnavailable');assert.equal(signal.aborted,true);
});
for(const [name,mutate] of [
  ['unexpected backup origin',r=>{r.Url=r.Url.replace('hub.example.net','evil.example');}],
  ['private bucket target',r=>{r.Url=r.Url.replace('/public-bucket/','/private-bucket/');}],
  ['wrong source key',r=>{r.ObjectKey='other/a.js';}],
  ['wrong target object suffix',r=>{r.Url=r.Url.replace('/demo/a.js','/demo/b.js');}],
  ['query-bearing NAS URL',r=>{r.Url+='?Signature=example';}],
  ['wrong target binding',r=>{r.TargetConfigHash=hash;}],
  ['expired proof',r=>{r.ExpiresAtUtc=Math.floor(baseTime/1000);}],
  ['excessive proof lifetime',r=>{r.ExpiresAtUtc=Math.floor(baseTime/1000)+301;}],
  ['missing source revision',r=>{delete r.SourceRevision;}],
]) await test('Reject '+name, async()=>{
  const f=fixture((request,response)=>{const result=response(request.ObjectKeys);mutate(result.Data.Routes[0]);return result;});
  const r=await f.router.resolve({path:'/demo/a.js'});assert.equal(r.useBackup,false);assert.equal(r.url,'https://file.example.net/demo/a.js');
});
await test('Duplicate backend routes are ambiguous rather than last-write-wins', async () => {
  const f=fixture((request,response)=>{const r=response(request.ObjectKeys);r.Data.Routes.push(r.Data.Routes[0]);return r;});assert.equal((await f.router.resolve({path:'/demo/a.js'})).useBackup,false);
});
await test('Tenant switch during lookup cannot populate new tenant routes', async () => {
  let release;const f=fixture(async(request,response)=>{const result=response(request.ObjectKeys);await new Promise(r=>release=r);return result;});
  const pending=f.router.resolve({path:'/demo/a.js'});await Promise.resolve();f.setBinding({...f.binding,tenant:'another'});release();
  const r=await pending;assert.equal(r.useBackup,false);assert.equal(r.reason,'TenantOrBindingChanged');
});
await test('NAS error switches once to primary and creates cooldown', async () => {
  const f=fixture();await f.router.resolve({path:'/demo/a.js'});const r=f.router.reportFailure({path:'/demo/a.js'});assert.equal(r.useBackup,false);
  assert.equal((await f.router.resolve({path:'/demo/a.js'})).reason,'BackupFailureCooldown');assert.equal(f.calls,1);
  f.advance(31000);assert.equal((await f.router.resolve({path:'/demo/a.js'})).useBackup,true);assert.equal(f.calls,2);
});
await test('A late valid response cannot erase an observed NAS failure cooldown', async () => {
  let release;const f=fixture(async(request,response)=>{await new Promise(r=>release=r);return response(request.ObjectKeys);});
  const pending=f.router.resolve({path:'/demo/a.js'});await Promise.resolve();f.router.reportFailure({path:'/demo/a.js'});release();
  assert.equal((await pending).reason,'BackupFailureCooldown');
});
await test('Batch size is bounded before network or memory work', async () => {
  const f=fixture();await assert.rejects(f.router.resolveMany(Array(101).fill({path:'/demo/a'})),/ResourceBatchLimitExceeded/);assert.equal(f.calls,0);
});
await test('Actual C# planner response is consumed without contract translation', async () => {
  const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/public-resource-pipeline.json',import.meta.url),'utf8'));
  assert.equal(fixture.SyntheticFixture,true);assert.equal(fixture.NotProductionEvidence,true);
  const router=createPublicResourceRouter({getBinding:()=>fixture.Binding,now:()=>Date.parse(fixture.NowUtc),
    resolveBatch:()=>fixture.Response});
  const result=await router.resolveMany(fixture.Response.Data.Routes.map(row=>({path:'/'+row.ObjectKey})));
  assert.equal(result.length,5);assert.equal(result.every(row=>row.useBackup),true);
  for(const selected of result)assert.equal(selected.url,fixture.Response.Data.Routes.find(row=>row.ObjectKey===selected.objectKey).Url);
  const model=result.find(row=>row.objectKey==='tenant/app/model.gltf'),texture=result.find(row=>row.objectKey==='tenant/shared/texture.png');
  assert.equal(new URL('../shared/texture.png',model.url).href,texture.url);
});
const failed=checks.filter(x=>!x.passed);const report={checkedAt:new Date().toISOString(),status:failed.length?'Failed':'Passed',
  passed:checks.length-failed.length,failed:failed.length,scope:'IsolatedConsumerAdapterOnly',productionIntegration:false,networkCalls:0,checks};
console.log(JSON.stringify({status:report.status,passed:report.passed,failed:report.failed,scope:report.scope}));
for(const item of failed)console.log(JSON.stringify(item));process.exitCode=failed.length?1:0;
