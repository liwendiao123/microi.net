import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {projects,capturePlain,verifyEncrypted} from '../../tools/release-encryption.mjs';
import {verifyApiImage} from '../../tools/release-image-verification.mjs';
import {verifyClientImage} from '../../tools/release-client-image-verification.mjs';
import {verifyLoadedBuild} from '../../tools/release-built-image-identity.mjs';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const hash=(b,algorithm='sha256')=>createHash(algorithm).update(b).digest('hex');
const names=projects.map(p=>p+'.dll');
function tar(entries){
 const parts=[];
 for(const [name,content] of entries){
  const body=Buffer.from(content),h=Buffer.alloc(512);h.write(name,0,100);h.write('0000644\0',100,8);h.write('0000000\0',108,8);h.write('0000000\0',116,8);
  h.write(body.length.toString(8).padStart(11,'0')+'\0',124,12);h.write('00000000000\0',136,12);h.fill(32,148,156);h.write('0',156);h.write('ustar\0',257,6);h.write('00',263,2);
  h.write(h.reduce((n,v)=>n+v,0).toString(8).padStart(6,'0')+'\0 ',148,8);parts.push(h,body,Buffer.alloc((512-body.length%512)%512));
 }
 return Buffer.concat([...parts,Buffer.alloc(1024)]);
}
test('bound build IID refuses empty or stale output but accepts the matching loaded manifest and config IDs',()=>{
 const f=fixture();try{
  const iidFile=path.join(f.dir,'image.iid');
  const inspect=()=>JSON.parse(f.runDocker(['image','inspect']));
  assert.throws(()=>verifyLoadedBuild(iidFile,'fixture-build',inspect),/ENOENT/);
  fs.writeFileSync(iidFile,'sha256:'+'e'.repeat(64));
  assert.throws(()=>verifyLoadedBuild(iidFile,'fixture-build',inspect),/does not match this build IID/);
  for(const iid of [f.configId,f.manifestId]){
   fs.writeFileSync(iidFile,iid+'\n');
   assert.equal(verifyLoadedBuild(iidFile,'fixture-build',inspect).imageId,f.manifestId);
  }
  assert.throws(()=>verifyLoadedBuild(iidFile,'fixture-build',ref=>
    ref==='fixture-build'?inspect():{Id:'sha256:'+'f'.repeat(64)}),/different content/);
 }finally{f.dispose();}
});
test('actual archived PC files and Nginx config must all match the frozen Web candidate',()=>{
 const f=fixture();try{
  const receipt=path.join(f.dir,'client-artifact.json');
  const fixed=[
   ['etc/nginx/conf.d/default.conf','server {}'],
   ['usr/share/nginx/html/index.html','entry'],
   ['usr/share/nginx/html/assets/site.js','const next = 1;'],
  ];
  const expected={'default.conf':hash(fixed[0][1]),'dist/index.html':hash(fixed[1][1]),'dist/assets/site.js':hash(fixed[2][1])};
  fs.writeFileSync(receipt,JSON.stringify({schema:1,candidate:JSON.parse(fs.readFileSync(f.candidate)),files:expected}));
  function image(entries){
   const layer=tar(entries);
   const config=Buffer.from(JSON.stringify({rootfs:{type:'layers',diff_ids:['sha256:'+hash(layer)]}}));
   f.configId='sha256:'+hash(config);
   f.archive=tar([['manifest.json',JSON.stringify([{Config:'config.json',Layers:['layer.tar']}])],['config.json',config],['layer.tar',layer]]);
  }
  const check=()=>verifyClientImage(f.manifestId,receipt,f.candidate,{runDocker:f.runDocker});
  image(fixed);
  assert.equal(check().filesVerified,3);
  image([...fixed.slice(0,-1),[fixed[2][0],'const old = 1;']]);
  assert.throws(check,/PC image differs from frozen artifact.*1 changed/s);
  image([...fixed,['usr/share/nginx/html/assets/old.js','leftover']]);
  assert.throws(check,/PC image differs from frozen artifact.*1 extra/s);
  image(fixed);
  fs.writeFileSync(f.candidate,JSON.stringify({fixture:'another release'}));
  assert.throws(check,/another frozen source candidate/);
 }finally{f.dispose();}
});
function fixture(){
 const parent=path.join(root,'.tmp');fs.mkdirSync(parent,{recursive:true});
 const dir=fs.mkdtempSync(path.join(parent,'release-image-cache-')),publish=path.join(dir,'publish');fs.mkdirSync(publish);
 const template=path.join(dir,'public.json'),receipt=path.join(dir,'encryption.json'),session=path.join(dir,'session.json'),candidate=path.join(dir,'candidate.json');
 const publicBytes=Buffer.from(JSON.stringify({AppSettings:{OsClient:'public',OsClientDbConn:'',OsClientRedisHost:'',OsClientRedisPwd:'',OsClientDbMongoConn:''}})+'\n');
 fs.writeFileSync(template,publicBytes);fs.writeFileSync(path.join(publish,'appsettings.json'),publicBytes);
 for(const name of names)fs.writeFileSync(path.join(publish,name),'plain-'+name);capturePlain(publish,receipt);
 for(const name of names)fs.writeFileSync(path.join(publish,name),'encrypted-'+name);
 fs.writeFileSync(path.join(publish,'.microi-encrypted'),names.map(n=>n+'='+hash('encrypted-'+n,'md5')).join('\n'));verifyEncrypted(publish,receipt);
 fs.writeFileSync(candidate,JSON.stringify({scope:'PlatformRelease',fixture:true}));
 const scope={schema:'microi.release.session.v1',root:fs.realpathSync(dir),version:'8.7.7',started:1793000000,gateDir:fs.realpathSync(dir),planHash:hash('all channels'),candidate:{file:candidate,sha256:hash(fs.readFileSync(candidate))},stages:{}};
 fs.writeFileSync(session,JSON.stringify(scope));
 const f={dir,publish,template,receipt,session,candidate,scope,publicBytes,calls:[],saves:0,manifestId:'sha256:'+hash('manifest-one'),failSave:false};
 f.build=({configuration=publicBytes,dll='encrypted-',extra=[]}={})=>{
  const layer=tar([['app/appsettings.json',configuration],...names.map(n=>['app/'+n,dll+n]),...extra]);
  const config=Buffer.from(JSON.stringify({rootfs:{type:'layers',diff_ids:['sha256:'+hash(layer)]}}));f.configId='sha256:'+hash(config);
  f.archive=tar([['manifest.json',JSON.stringify([{Config:'config.json',Layers:['layer.tar']}])],['config.json',config],['layer.tar',layer]]);
 };
 f.build();
 f.runDocker=(args)=>{
  f.calls.push(args);
  if(args[0]==='image'&&args[1]==='inspect')return JSON.stringify({Id:f.manifestId,Descriptor:{digest:f.manifestId,mediaType:'application/vnd.oci.image.manifest.v1+json',annotations:{'config.digest':f.configId}}});
  assert.deepEqual(args.slice(0,3),['image','save','--output'],'No containers or other Docker operation permitted');assert.equal(args.at(-1),f.manifestId);f.saves++;
  if(f.failSave)throw Object.assign(new Error('fixture save failed'),{status:47});fs.writeFileSync(args[3],f.archive);f.onSave?.();return '';
 };
 f.verify=(image='fixture/api:latest',useSession=true,useEncryption=true)=>verifyApiImage(image,publish,template,useEncryption?receipt:null,useSession?session:null,{runDocker:f.runDocker});
 f.cacheFiles=()=>fs.readdirSync(dir).filter(n=>n.startsWith('api-static-image-')&&n.endsWith('.json'));
 f.dispose=()=>{assert.equal(path.dirname(dir),parent);assert.ok(!fs.lstatSync(dir).isSymbolicLink());assert.ok(!fs.readdirSync(dir).some(n=>/^release-scratch-/.test(n)&&fs.statSync(path.join(dir,n)).isDirectory()),'Shared archive scratch must be removed');fs.rmSync(dir,{recursive:true,force:false});};
 return f;
}
test('three tags reuse one immutable image export and both real static readers; encryption receipt remains byte exact',()=>{
 const f=fixture();try{
  const before=fs.readFileSync(f.receipt),first=f.verify(),second=f.verify('fixture/api:v8.7.7'),third=f.verify('another/api:latest');
  assert.equal(first.reused,false);assert.equal(second.reused,true);assert.equal(third.reused,true);assert.equal(f.saves,1);
  assert.equal(first.configuration.sha256,hash(f.publicBytes));assert.deepEqual(Object.keys(first.dlls).sort(),names.sort());
  assert.deepEqual(fs.readFileSync(f.receipt),before);assert.equal(first.binding.encryptionReceipt.sha256,hash(before));
  assert.equal(first.binding.imageId,f.manifestId);assert.equal(first.binding.configId,f.configId);assert.equal(f.calls.filter(c=>c[1]==='inspect').length,6);
 }finally{f.dispose();}
});
for(const change of ['image-id','config-id','encryption-receipt','session','candidate','missing-proof','damaged-proof','verifier-proof'])test(`static cache invalidates ${change}`,()=>{
 const f=fixture();try{
  const first=f.verify();
  if(change==='image-id')f.manifestId='sha256:'+hash('manifest-two');
  if(change==='config-id')f.build({extra:[['app/non-target.txt','harmless']]});
  if(change==='encryption-receipt'){const m=JSON.parse(fs.readFileSync(f.receipt));m.encryptedAt='2026-10-26T01:02:03Z';fs.writeFileSync(f.receipt,JSON.stringify(m));}
  if(change==='session'){f.scope.started++;fs.writeFileSync(f.session,JSON.stringify(f.scope));}
  if(change==='candidate'){fs.writeFileSync(f.candidate,'{"scope":"PlatformRelease","changed":true}');f.scope.candidate.sha256=hash(fs.readFileSync(f.candidate));fs.writeFileSync(f.session,JSON.stringify(f.scope));}
  if(change==='missing-proof')fs.unlinkSync(first.cacheFile);
  if(change==='damaged-proof')fs.writeFileSync(first.cacheFile,'{broken');
  if(change==='verifier-proof'){const proof=JSON.parse(fs.readFileSync(first.cacheFile));proof.binding.tools[0].sha256='0'.repeat(64);fs.writeFileSync(first.cacheFile,JSON.stringify(proof));}
  assert.equal(f.verify().reused,false);assert.equal(f.saves,2);assert.equal(f.verify().reused,true);assert.equal(f.saves,2);
 }finally{f.dispose();}
});
test('mutable session stages do not invalidate the same frozen candidate',()=>{
 const f=fixture();try{f.verify();f.scope.stages['docker:fixture/api:latest']={completedAt:new Date().toISOString()};fs.writeFileSync(f.session,JSON.stringify(f.scope));assert.equal(f.verify().reused,true);assert.equal(f.saves,1);}finally{f.dispose();}
});
test('template byte changes require archive validation and never create a success for the changed template',()=>{
 const f=fixture();try{
  const first=f.verify(),proof=fs.readFileSync(first.cacheFile),changed=Buffer.concat([f.publicBytes,Buffer.from(' ')]);
  fs.writeFileSync(f.template,changed);fs.writeFileSync(path.join(f.publish,'appsettings.json'),changed);
  for(let i=0;i<2;i++)assert.throws(()=>f.verify(),/configuration differs/);
  assert.equal(f.saves,3);assert.deepEqual(fs.readFileSync(first.cacheFile),proof);
 }finally{f.dispose();}
});
for(const change of ['dll','signature','missing-receipt','candidate-proof'])test(`cache hit still rejects current ${change} drift`,()=>{
 const f=fixture();try{
  f.verify();
  if(change==='dll')fs.writeFileSync(path.join(f.publish,names[0]),'drift');
  if(change==='signature')fs.writeFileSync(path.join(f.publish,'.microi-encrypted'),'invalid');
  if(change==='missing-receipt')fs.unlinkSync(f.receipt);
  if(change==='candidate-proof')fs.writeFileSync(f.candidate,'changed');
  assert.throws(()=>f.verify());assert.equal(f.saves,1);
 }finally{f.dispose();}
});
for(const failure of ['save','configuration','dll'])test(`failed ${failure} creates no reusable success`,()=>{
 const f=fixture();try{
  if(failure==='save')f.failSave=true;
  if(failure==='configuration')f.build({configuration:'{}'});
  if(failure==='dll')f.build({dll:'stale-'});
  for(let i=0;i<2;i++)assert.throws(()=>f.verify(),failure==='save'?e=>e.status===47:/differs|stale DLL/);
  assert.equal(f.saves,2);assert.equal(f.cacheFiles().length,0);
 }finally{f.dispose();}
});
test('no session shares each export across both checks but cannot reuse a previous invocation',()=>{
 const f=fixture();try{assert.equal(f.verify('fixture/api:latest',false).reused,false);assert.equal(f.verify('fixture/api:tag',false).reused,false);assert.equal(f.saves,2);assert.equal(f.cacheFiles().length,0);}finally{f.dispose();}
});
test('configuration-only evidence cannot satisfy subsequent encrypted image checks',()=>{
 const f=fixture();try{assert.equal(f.verify('fixture/api:latest',true,false).dlls,null);assert.equal(f.verify().reused,false);assert.equal(f.saves,2);}finally{f.dispose();}
});
for(const drift of ['receipt','image'])test(`changes during archive verification cannot seal ${drift} success`,()=>{
 const f=fixture();try{
  f.onSave=()=>{
   if(drift==='image')f.manifestId='sha256:'+hash('changed during validation');
   else{const model=JSON.parse(fs.readFileSync(f.receipt));model.encryptedAt='2026-10-26T02:03:04Z';fs.writeFileSync(f.receipt,JSON.stringify(model));}
  };
  assert.throws(()=>f.verify(),/changed during/);assert.equal(f.cacheFiles().length,0);
 }finally{f.dispose();}
});
test('cache reuse rejects receipt drift during its fresh image identity readback',()=>{
 const f=fixture();try{
  f.verify();const docker=f.runDocker;let reads=0;
  f.runDocker=args=>{const result=docker(args);if(args[1]==='inspect'&&++reads===2){const model=JSON.parse(fs.readFileSync(f.receipt));model.encryptedAt='2026-10-26T03:04:05Z';fs.writeFileSync(f.receipt,JSON.stringify(model));}return result;};
  assert.throws(()=>f.verify(),/changed during cached verification/);assert.equal(f.saves,1);
 }finally{f.dispose();}
});
