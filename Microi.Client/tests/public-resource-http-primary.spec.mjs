import test from 'node:test';
import assert from 'node:assert/strict';
import {createPublicResourceClient,createPublicResourceRouter} from '../src/utils/public-resource-router.mjs';

test('configured legacy HTTP FileServer resolves a relative public image without backup discovery',async()=>{
 const calls=[];const client=createPublicResourceClient({getContext:()=>({tenant:'tenant',primaryBase:'http://files.example.test:9000/public/'}),post:async x=>{calls.push(x);return {Code:0};}});
 const route=await client.resolve({path:'/tenant/img/photo.png',private:false});
 assert.equal(route.url,'http://files.example.test:9000/public/tenant/img/photo.png');assert.equal(route.primaryUrl,route.url);assert.equal(route.useBackup,false);assert.equal(calls.length,0);
});

test('HTTP primary is compatibility fallback only and cannot authorize a backup binding',async()=>{
 let calls=0;const router=createPublicResourceRouter({getBinding:()=>({tenant:'tenant',storageOwnerTenant:'owner',primaryBase:'http://files.example.test',backupOrigin:'https://backup.example.test',publicBucket:'public-bucket',privateBucket:'private-bucket',targetConfigHash:'a'.repeat(64),sourceMappings:[{origin:'https://files.example.test'}]}),resolveBatch:async()=>{calls++;return {Code:1};}});
 const route=await router.resolve({path:'/tenant/photo.png'});assert.equal(route.url,'http://files.example.test/tenant/photo.png');assert.equal(route.useBackup,false);assert.equal(calls,0);
});

test('HTTP fallback preserves configured port and prefix, Unicode object keys and legacy decorations',async()=>{
 const client=createPublicResourceClient({getContext:()=>({tenant:'tenant',primaryBase:'http://files.example.test:8080/root/'}),post:async()=>{throw Error('No backup expected');}});
 const route=await client.resolve({path:'/tenant/%E5%9B%BE%20%E7%89%87.png?size=80#preview',private:false});
 assert.equal(route.url,'http://files.example.test:8080/root/tenant/%E5%9B%BE%20%E7%89%87.png?size=80#preview');
});

test('HTTP primary compatibility never exposes private paths or permits unsafe configured protocols',async()=>{
 for(const primaryBase of ['javascript:alert(1)','//files.example.test','http://user:pass@files.example.test','http://files.example.test?a=1','http://files.example.test#x','http://files.example.test\\root']){
  const client=createPublicResourceClient({getContext:()=>({tenant:'tenant',primaryBase}),post:async()=>({Code:0})});assert.equal((await client.resolve({path:'/tenant/a.png',private:false})).url,'');
 }
 const client=createPublicResourceClient({getContext:()=>({tenant:'tenant',primaryBase:'http://files.example.test'}),post:async()=>({Code:0})});
 for(const path of ['/private/a.png','/tenant/../a.png','/tenant/%2e%2e/a.png','//attacker.example/a.png','javascript:alert(1)'])assert.equal((await client.resolve({path,private:false})).url,'');
 assert.equal((await client.resolve({path:'/tenant/a.png',private:true})).url,'');assert.equal((await client.resolve({path:'/tenant/a.png'})).url,'');
});

test('HTTP backup and source alias bindings remain rejected with HTTPS primary intact',async()=>{
 for(const variant of ['backup','alias']){
  let calls=0;const binding={tenant:'tenant',storageOwnerTenant:'owner',primaryBase:'https://files.example.test',backupOrigin:'https://backup.example.test',publicBucket:'public-bucket',privateBucket:'private-bucket',targetConfigHash:'a'.repeat(64),sourceMappings:[{origin:'https://files.example.test'}]};
  if(variant==='backup')binding.backupOrigin='http://backup.example.test';else binding.sourceMappings[0].origin='http://files.example.test';
  const router=createPublicResourceRouter({getBinding:()=>binding,resolveBatch:async()=>{calls++;return {Code:0};}});
  assert.equal((await router.resolve({path:'/tenant/a.png'})).url,'https://files.example.test/tenant/a.png');assert.equal(calls,0);
 }
});
