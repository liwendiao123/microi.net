import test from 'node:test';
import assert from 'node:assert/strict';
import {createPublicResourceClient} from '../src/utils/public-resource-router.mjs';

function setup(transform = value => value, options = {}) {
  let clock=Date.parse('2026-10-27T03:00:00Z');
  const calls=[],hash='a'.repeat(64),revision='b'.repeat(64),id='c'.repeat(64),run='d'.repeat(32);
  const context={tenant:'iTdos',primaryBase:'https://file.example.com',backupOrigin:'https://nas.example.com:1120'};
  const binding={StorageOwnerTenant:'itdos',PrimaryBase:context.primaryBase,BackupOrigin:context.backupOrigin,
    PublicBucket:'public-bucket',TargetConfigHash:hash,SourceMappings:[{Origin:context.primaryBase}],
    AliasUrlRoutingProtocol:'PublicSourceUrlRoutes/1',AliasCandidates:[{Origin:'https://static.example.com'}]};
  let hook=null;
  const client=createPublicResourceClient({getContext:()=>context,now:()=>clock,post:async request=>{
    calls.push(request);if(hook)await hook(request);
    if(request.ObjectKeys)return {Code:1,Data:{Protocol:'GenericPublicResourceRoutes/1',TargetConfigHash:hash,Routes:[],Binding:binding}};
    return transform({Code:1,Data:{Protocol:'PublicSourceUrlRoutes/1',TargetConfigHash:hash,Binding:binding,
      Routes:request.PublicUrls.map(url=>{const parsed=new URL(url),key=parsed.pathname.slice(1).split('/').map(decodeURIComponent).join('/');
        return {SourceUrl:url,SourceOrigin:parsed.origin,SourceRoutingFingerprint:'e'.repeat(64),ObjectKey:key,
          UseBackup:true,TargetConfigHash:hash,SourceRevision:revision,ResourceId:id,ExpiresAtUtc:clock/1000+60,
          Url:context.backupOrigin+'/public-bucket/_microi-hotspot/public/v3/itdos/'+id+'/'+revision+'/'+run+'/'+key.split('/').map(encodeURIComponent).join('/')};})}});
  }, ...options});
  return {client,calls,binding,context,advance:ms=>clock+=ms,setHook:value=>hook=value};
}
const input={private:false,path:'https://static.example.com/media/%E6%B5%8B%20%E8%AF%95.mp4'};

test('explicit public alias sends exact URL and first assignment is NAS',async()=>{
  const f=setup(),r=await f.client.resolve(input);assert.equal(r.useBackup,true);assert.equal(r.objectKey,'media/测 试.mp4');
  assert.deepEqual(f.calls[1],{PublicUrls:[input.path],OsClient:'iTdos'});assert.match(r.url,/nas\.example\.com:1120/);
  assert.equal(f.binding.SourceMappings.length,1); // Discovery was not added to the trusted client mapping list.
});
test('private and implicit-public inputs never call public resolver',async()=>{
  const f=setup();assert.equal((await f.client.resolve({...input,private:true})).url,'');
  assert.equal((await f.client.resolve({path:input.path})).url,'');assert.equal(f.calls.length,0);
});
test('unregistered third-party and signed alias stay original without PublicUrls call',async()=>{
  const f=setup();for(const path of ['https://other.example/x.png','https://static.example.com/x.png?Signature=secret']){
    const result=await f.client.resolve({private:false,path});assert.equal(result.useBackup,false);assert.equal(result.url,path);
  }assert.equal(f.calls.some(x=>x.PublicUrls),false);
});
test('old native capability never receives PublicUrls',async()=>{
  const f=setup();delete f.binding.AliasUrlRoutingProtocol;
  const r=await f.client.resolve(input);assert.equal(r.useBackup,false);assert.equal(r.url,input.path);assert.equal(f.calls.length,1);
});
for(const [label,mutate] of [
  ['wrong exact source URL',row=>row.SourceUrl+='x'],
  ['wrong source origin',row=>row.SourceOrigin='https://other.example'],
  ['missing source fingerprint',row=>delete row.SourceRoutingFingerprint],
  ['wrong object key',row=>row.ObjectKey='other.png'],
  ['long alias lease',row=>row.ExpiresAtUtc+=1],
  ['wrong NAS host',row=>row.Url=row.Url.replace('nas.example.com','attacker.example')],
]) test(label+' falls back',async()=>{const f=setup(x=>{mutate(x.Data.Routes[0]);return x;});
  const r=await f.client.resolve(input);assert.equal(r.useBackup,false);assert.equal(r.url,input.path);});
test('positive alias cache expires within sixty seconds and failure has cooldown',async()=>{
  const f=setup();await f.client.resolve(input);await f.client.resolve(input);assert.equal(f.calls.length,2);
  f.client.reportFailure(input);assert.equal((await f.client.resolve(input)).useBackup,false);assert.equal(f.calls.length,2);
  f.advance(61000);assert.equal((await f.client.resolve(input)).useBackup,true);assert.equal(f.calls.length,4);
});
test('tenant change while exact resolution is pending cannot assign old NAS URL',async()=>{
  const f=setup();let release;
  f.setHook(async request=>{if(request.PublicUrls)await new Promise(done=>release=done);});
  const pending=f.client.resolve(input);while(!release)await new Promise(done=>setImmediate(done));
  f.context.tenant='other';release();const r=await pending;assert.equal(r.useBackup,false);
});
test('malformed or duplicate exact rows always settle with the original URL',async()=>{
  for(const mutate of [data=>data.Routes=[null],data=>data.Routes=[data.Routes[0],data.Routes[0]],data=>data.Routes={}]){
    const f=setup(x=>{mutate(x.Data);return x;});
    const r=await f.client.resolve(input);assert.equal(r.useBackup,false);assert.equal(r.url,input.path);
  }
});
test('navigation HEAD cannot outlive its tenant or health lease',async()=>{
  for(const change of ['tenant','expiry']){
    let release;const f=setup(x=>x,{fetchHead:()=>new Promise(done=>release=done)});
    const pending=f.client.resolveForNavigation(input);while(!release)await new Promise(done=>setImmediate(done));
    if(change==='tenant')f.context.tenant='other';else f.advance(61000);
    release({ok:true});assert.equal((await pending).useBackup,false);
  }
});
test('three candidate domains are partitioned into bounded native calls',async()=>{
  const f=setup();f.binding.AliasCandidates.push({Origin:'https://b.example.com'},{Origin:'https://c.example.com'});
  const results=await f.client.resolveMany([input,{private:false,path:'https://b.example.com/x.webp'},{private:false,path:'https://c.example.com/x.zip'}]);
  assert(results.every(x=>x.useBackup));const requests=f.calls.filter(x=>x.PublicUrls);
  assert.equal(requests.length,2);assert(requests.every(x=>new Set(x.PublicUrls.map(u=>new URL(u).origin)).size<=2));
});
