import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import test from 'node:test';
import {inspectNugetPackage,inspectNugetSet,captureDockerPlan,recheckDockerPlan,inspectDockerRemote,confirmDockerPublication,writeDockerPublicationReceipt,compareNugetRepositoryPayload,verifyNugetRepositorySignature} from '../../tools/release-remote-collision.mjs';
import {ReleaseSession} from '../../tools/release-session.mjs';

const source='https://packages.example.test/v3/index.json';
const index=()=>new Response(JSON.stringify({resources:[{'@type':'PackageBaseAddress/3.0.0','@id':'https://flat.example.test/'}]}));
function zip(file,id='Example',version='8.6.4'){
 const name=Buffer.from('package.nuspec'),data=Buffer.from(`<package><metadata><id>${id}</id><version>${version}</version></metadata></package>`);
 let crc=0xffffffff;for(const byte of data){crc^=byte;for(let n=0;n<8;n++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}crc=(crc^0xffffffff)>>>0;
 const local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22);
 local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt32LE(crc,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(name.length,26);
 central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt32LE(crc,16);central.writeUInt32LE(data.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(name.length,28);
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(central.length+name.length,12);end.writeUInt32LE(local.length+name.length+data.length,16);
 fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,Buffer.concat([local,name,data,central,name,end]));return fs.readFileSync(file);
}
async function fixture(run){const root=fs.mkdtempSync(path.join(os.tmpdir(),'microi-remote-collision-'));try{return await run(root);}finally{fs.rmSync(root,{recursive:true});}}
// 给真实静态镜像校验提供 USTAR 字节；不以容器命令替身绕过 layer/config 摘要检查。
function staticImageTar(entries){
 const parts=[];
 for(const [name,data]of entries){
  const body=Buffer.from(data),header=Buffer.alloc(512);
  header.write(name,0,100);header.write('0000644\0',100,8);header.write('0000000\0',108,8);header.write('0000000\0',116,8);
  header.write(body.length.toString(8).padStart(11,'0')+'\0',124,12);header.write('00000000000\0',136,12);
  header.fill(32,148,156);header.write('0',156,1);header.write('ustar\0',257,6);header.write('00',263,2);
  header.write(header.reduce((sum,byte)=>sum+byte,0).toString(8).padStart(6,'0')+'\0 ',148,8);
  parts.push(header,body,Buffer.alloc((512-body.length%512)%512));
 }
 return Buffer.concat([...parts,Buffer.alloc(1024)]);
}

for(const state of ['absent','same','different','unauthorized','forbidden','server-error','network-unknown','truncated'])test(`actual NuGet identity and complete bytes: ${state}`,()=>fixture(async root=>{
 const file=path.join(root,'filename-is-not-identity.nupkg'),bytes=zip(file),calls=[];
 const fetchImpl=async(url,options)=>{
  calls.push({url:String(url),options});assert.equal(options.headers['X-NuGet-ApiKey'],undefined);
  if(String(url)===source)return index();
  assert.equal(String(url),'https://flat.example.test/example/8.6.4/example.8.6.4.nupkg');
  if(state==='network-unknown')throw Error('fictional private response');
  if(state==='absent')return new Response(null,{status:404});
  if(state==='unauthorized'||state==='forbidden'||state==='server-error')return new Response(null,{status:{unauthorized:401,forbidden:403,'server-error':503}[state]});
  return new Response(state==='same'?bytes:state==='truncated'?bytes.subarray(0,bytes.length-1):Buffer.alloc(bytes.length));
 };
 if(state==='same'||state==='absent'){
  const result=await inspectNugetPackage(file,source,{fetchImpl});assert.equal(result.state,state);assert.equal(result.localSha256,createHash('sha256').update(bytes).digest('hex'));
 }else await assert.rejects(()=>inspectNugetPackage(file,source,{fetchImpl}),/nuget-package-collision|nuget-package-unknown|remote-read-unknown/);
 assert.equal(calls.length,2);
}));
test('409 readback cannot accept a CDN 404 as confirmation',()=>fixture(async root=>{
 const file=path.join(root,'Example.8.6.4.nupkg');zip(file);
 await assert.rejects(()=>inspectNugetPackage(file,source,{requirePresent:true,fetchImpl:async url=>String(url)===source?index():new Response(null,{status:404})}),/duplicate-unconfirmed/);
}));

function storedNuget(entries){
 const locals=[],centrals=[];let offset=0;
 for(const [name,value,attributes=0]of entries){
  const filename=Buffer.from(name),data=Buffer.from(value);let crc=0xffffffff;for(const byte of data){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}crc=(crc^0xffffffff)>>>0;
  const local=Buffer.alloc(30),central=Buffer.alloc(46);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt32LE(crc,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(filename.length,26);
  central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt32LE(crc,16);central.writeUInt32LE(data.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(filename.length,28);central.writeUInt32LE(attributes,38);central.writeUInt32LE(offset,42);
  locals.push(local,filename,data);centrals.push(central,filename);offset+=local.length+filename.length+data.length;
 }
 const end=Buffer.alloc(22),directory=Buffer.concat(centrals);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...locals,directory,end]);
}
const signedSource='https://api.nuget.org/v3/index.json',fingerprint='1'.repeat(64);
const originalEntries=[['Example.nuspec','<package><metadata><id>Example</id><version>8.6.4</version></metadata></package>'],['lib/net10.0/Example.dll','original final encrypted bytes'],['logo.png','original logo']];
const repositoryOutput=`Signature type: Repository\nService index: ${signedSource}\nVerifying the repository primary signature with certificate:\n  SHA256 hash: ${fingerprint}\n`;
test('repository-signing equality compares every original entry, retains exact metadata and only permits one additional signature',()=>{
 const proof=compareNugetRepositoryPayload(storedNuget(originalEntries),storedNuget([...originalEntries,['.signature.p7s','signature']]));
 assert.equal(proof.entryCount,3);assert.match(proof.payloadManifestSha256,/^[a-f0-9]{64}$/);
});
for(const change of ['dll','nuspec','logo','missing','extra','unsigned','empty-signature','duplicate','case-duplicate','traversal','backslash','absolute','drive','symlink','crc','local-name','trailing','prefix'])test(`repository comparison rejects ${change}`,()=>{
 let entries=originalEntries.map(row=>[...row]);entries.push(['.signature.p7s','signature']);
 if(['dll','nuspec','logo'].includes(change))entries[{dll:1,nuspec:0,logo:2}[change]][1]+=' changed';
 if(change==='missing')entries.splice(1,1);
 if(change==='extra')entries.push(['extra.txt','unapproved']);
 if(change==='unsigned')entries.pop();
 if(change==='empty-signature')entries.at(-1)[1]='';
 if(change==='duplicate')entries.push([...entries[1]]);
 if(change==='case-duplicate')entries.push([entries[1][0].toUpperCase(),entries[1][1]]);
 if(['traversal','backslash','absolute','drive'].includes(change))entries[1][0]={traversal:'../Example.dll',backslash:'lib\\Example.dll',absolute:'/Example.dll',drive:'C:/Example.dll'}[change];
 if(change==='symlink')entries[1][2]=0xa0000000;
 let remote=storedNuget(entries);
 if(change==='crc')remote[30+Buffer.byteLength(entries[0][0])] ^= 1;
 if(change==='local-name')remote[30] ^= 1;
 if(change==='trailing')remote=Buffer.concat([remote,Buffer.from('trailing')]);
 if(change==='prefix')remote=Buffer.concat([Buffer.from('prefix'),remote]);
 assert.throws(()=>compareNugetRepositoryPayload(storedNuget(originalEntries),remote),/nuget-package-collision|nuget-zip-invalid/);
});
for(const change of ['failed','unknown','wrong-cert','author','other-repository','warning','no-type'])test(`official verifier rejects ${change}`,()=>{
 let stdout=repositoryOutput,status=0,error;
 if(change==='failed')status=1;
 if(change==='unknown')error=Error('timeout');
 if(change==='wrong-cert')stdout=stdout.replace(fingerprint,'2'.repeat(64));
 if(change==='author')stdout=stdout.replace('Signature type: Repository','Signature type: Author');
 if(change==='other-repository')stdout=stdout.replace(signedSource,'https://elsewhere.test/v3/index.json');
 if(change==='warning')stdout+='\nwarning NU3018: untrusted root';
 if(change==='no-type')stdout=stdout.replace('Signature type: Repository','');
 assert.throws(()=>verifyNugetRepositorySignature('/read-only/package.nupkg',[fingerprint],{run:()=>({status,stdout,error})}),/signature-invalid/);
});
test('actual dotnet verifier rejects a structurally valid package with invalid CMS instead of trusting a signature filename',()=>fixture(root=>{
 const file=path.join(root,'invalid.nupkg');fs.writeFileSync(file,storedNuget([...originalEntries,['.signature.p7s','not a CMS signature']]));
 assert.throws(()=>verifyNugetRepositorySignature(file,[fingerprint]),/signature-invalid/);
}));
for(const scenario of ['signed','regional-404','wrong-signature','local-drift','global-404','foreign-redirect','cert-index-failed'])test(`official readback and bounded recovery: ${scenario}`,()=>fixture(async root=>{
 const file=path.join(root,'Example.8.6.4.nupkg'),local=storedNuget(originalEntries),remote=storedNuget([...originalEntries,['.signature.p7s','signature']]);fs.writeFileSync(file,local);const calls=[];let temporary;
 const fetchImpl=async(url,options)=>{
  url=String(url);calls.push(url);assert.equal(options.method,'GET');assert.equal(options.headers['X-NuGet-ApiKey'],undefined);
  if(url===signedSource)return index();
  if(url.includes('/repository-signatures/'))return scenario==='cert-index-failed'?new Response(null,{status:503}):new Response(JSON.stringify({allRepositorySigned:true,signingCertificates:[{fingerprints:{'2.16.840.1.101.3.4.2.1':fingerprint}}]}));
  if(url.startsWith('https://flat.')&&['regional-404','global-404','foreign-redirect'].includes(scenario))return new Response(null,{status:404});
  if(url.startsWith('https://www.nuget.org/')&&scenario==='global-404')return new Response(null,{status:404});
  if(url.startsWith('https://www.nuget.org/'))return new Response(null,{status:302,headers:{location:scenario==='foreign-redirect'?'https://elsewhere.test/package.nupkg':'https://globalcdn.nuget.org/packages/example.8.6.4.nupkg?packageVersion=8.6.4'}});
  return new Response(remote);
 };
 const signatureRun=(binary,args,options)=>{assert.equal(binary,'dotnet');assert.deepEqual(args.slice(0,2),['nuget','verify']);assert.ok(args.includes('--all'));assert.deepEqual(args.slice(-2),['--certificate-fingerprint',fingerprint]);assert.equal(options.env.DOTNET_CLI_UI_LANGUAGE,'en-US');temporary=args[2];assert.deepEqual(fs.readFileSync(temporary),remote);if(scenario==='local-drift')fs.appendFileSync(file,'changed');return {status:scenario==='wrong-signature'?1:0,stdout:repositoryOutput};};
 if(['signed','regional-404'].includes(scenario)){
  const proof=await inspectNugetPackage(file,signedSource,{fetchImpl,signatureRun,requirePresent:true});assert.equal(proof.state,'same');assert.equal(proof.localSha256,sha256(local));assert.equal(proof.remoteSha256,sha256(remote));assert.equal(proof.repositorySignature.entryCount,3);
  if(scenario==='regional-404')assert.equal(proof.readback,'official-global-fallback');
 }else await assert.rejects(()=>inspectNugetPackage(file,signedSource,{fetchImpl,signatureRun,requirePresent:true}),/nuget-repository-signature-invalid|nuget-local-package-changed|nuget-duplicate-unconfirmed|nuget-official-redirect-rejected|nuget-repository-certificates-unknown/);
 if(temporary)assert.equal(fs.existsSync(temporary),false,'native scratch cleanup runs on accepted and rejected verification');
}));
test('nonofficial feeds cannot opt into repository-signature equivalence or global fallback',()=>fixture(async root=>{
 const file=path.join(root,'Example.8.6.4.nupkg');fs.writeFileSync(file,storedNuget(originalEntries));let verified=false;
 await assert.rejects(()=>inspectNugetPackage(file,source,{fetchImpl:async url=>String(url)===source?index():new Response(storedNuget([...originalEntries,['.signature.p7s','signature']])),signatureRun:()=>{verified=true;return {status:0,stdout:repositoryOutput};}}),/collision/);assert.equal(verified,false);
}));
test('keyless package reads follow bounded HTTPS mirrors without sending secrets and reject unsafe redirects',()=>fixture(async root=>{
 const file=path.join(root,'Example.8.6.4.nupkg'),bytes=zip(file);
 for(const safe of [true,false]){
  const fetchImpl=async(url,options)=>{
   assert.equal(options.headers['X-NuGet-ApiKey'],undefined);
   if(String(url)===source)return index();
   if(String(url).startsWith('https://flat.'))return new Response(null,{status:302,headers:{Location:(safe?'https:':'http:')+'//mirror.example.test/package.nupkg'}});
   return new Response(bytes);
  };
  if(safe)assert.equal((await inspectNugetPackage(file,source,{fetchImpl})).state,'same');else await assert.rejects(()=>inspectNugetPackage(file,source,{fetchImpl}),/unsafe-remote-url/);
 }
}));
test('all actual pending NuGet packages must be clear before any upload; later collision fails whole preflight',()=>fixture(async root=>{
 const server=path.join(root,'Microi.Server'),list=path.join(root,'pending.nul'),files=['Example','Another'].map(id=>{const file=path.join(server,id,'bin/Release',`${id}.8.6.4.nupkg`);zip(file,id);return file;});
 fs.writeFileSync(list,files.join('\0')+'\0');const reads=[];
 await assert.rejects(()=>inspectNugetSet(server,'8.6.4',list,source,{fetchImpl:async(url,options)=>{assert.equal(options.method,'GET');if(String(url)===source)return index();reads.push(String(url));return String(url).includes('/example/')?new Response('different'):new Response(null,{status:404});}}),/collision/);
 assert.equal(reads.length,2);
}));

async function partialNugetFixture(root){
 const server=path.join(root,'Microi.Server'),list=path.join(root,'complete.nul'),pending=path.join(root,'pending.nul');
 const files=['Accepted','Pending'].map(id=>{const file=path.join(server,id,'bin/Release',`${id}.8.6.4.nupkg`);zip(file,id);return file;});
 fs.writeFileSync(list,files.join('\0')+'\0');fs.writeFileSync(pending,files[1]+'\0');
 const gate=path.join(root,'gate');fs.mkdirSync(gate);const candidate=path.join(gate,'candidate.json');fs.writeFileSync(candidate,JSON.stringify({scope:'PlatformRelease'}));
 const session=new ReleaseSession(path.join(gate,'session.json'),{root});session.init(root,'8.6.4',1792959990,path.join(gate,'timing.jsonl'),gate,'all');session.bind(candidate,'8.6.4');
 await session.seal('nuget:'+path.basename(files[0]),[files[0]]);
 return {server,list,pending,files,session,options:{sessionFile:session.file,pendingList:pending}};
}
test('partial NuGet resume skips repository-re-signed accepted packages but remotely checks every unaccepted package',()=>fixture(async root=>{
 const f=await partialNugetFixture(root),reads=[];
 const proof=await inspectNugetSet(f.server,'8.6.4',f.list,source,{...f.options,fetchImpl:async url=>{if(String(url)===source)return index();reads.push(String(url));assert.match(String(url),/\/pending\//);return new Response(null,{status:404});}});
 assert.equal(proof.packages.length,1);assert.equal(proof.packages[0].id,'pending');assert.equal(reads.length,1);
 assert.equal(await f.session.decision('nuget:'+path.basename(f.files[0])),'reuse');
}));
test('partial NuGet resume refuses an accepted checkpoint removed during remote reads',()=>fixture(async root=>{
 const f=await partialNugetFixture(root);
 await assert.rejects(()=>inspectNugetSet(f.server,'8.6.4',f.list,source,{...f.options,fetchImpl:async url=>{
  if(String(url)===source)return index();
  const state=f.session.load();delete state.stages['nuget:'+path.basename(f.files[0])];f.session.save(state);
  return new Response(null,{status:404});
 }}),/nuget-resume-accepted-changed/);
}));
for(const change of ['omit-pending','include-accepted','foreign-package','accepted-local-bytes','pending-collision','pending-unknown'])test(`partial NuGet resume rejects ${change}`,()=>fixture(async root=>{
 const f=await partialNugetFixture(root);let reads=0;
 if(change==='omit-pending')fs.writeFileSync(f.pending,f.files[0]+'\0');
 if(change==='include-accepted')fs.writeFileSync(f.pending,f.files.join('\0')+'\0');
 if(change==='foreign-package'){const other=path.join(f.server,'Foreign/bin/Release/Foreign.8.6.4.nupkg');zip(other,'Foreign');fs.writeFileSync(f.pending,other+'\0');}
 if(change==='accepted-local-bytes')fs.appendFileSync(f.files[0],'tampered');
 await assert.rejects(()=>inspectNugetSet(f.server,'8.6.4',f.list,source,{...f.options,fetchImpl:async url=>{if(String(url)===source)return index();reads++;return change==='pending-unknown'?new Response(null,{status:503}):new Response('collision');}}),/pending-mismatch|evidence changed|collision|unknown|ZIP|inventory/i);
 if(['omit-pending','include-accepted','foreign-package','accepted-local-bytes'].includes(change))assert.equal(reads,0);
}));

const imageId='sha256:'+'a'.repeat(64),remoteDigest='sha256:'+'b'.repeat(64),otherDigest='sha256:'+'c'.repeat(64);
function dockerMock(remote,{repoDigests=[],id=imageId,unknown=false,ambiguous=false}={}){
 return args=>{
  if(args[0]==='image')return {status:0,stdout:JSON.stringify({id,repoDigests})};
  const tag=args[0]==='buildx'?args[3]:args[2],value=remote[tag];
  if(args[0]==='buildx'&&value)return {status:0,stdout:value+'\n'};
  return {status:1,stdout:'',stderr:unknown?'TLS timeout':ambiguous?'not found':`no such manifest: ${tag}`};
 };
}
test('Docker only explicit manifest absence is absence; network and ambiguous failures remain unknown',()=>{
 assert.equal(inspectDockerRemote('registry.test/repo:v8.6.4',{run:dockerMock({})}).state,'absent');
 for(const options of [{unknown:true},{ambiguous:true}])assert.throws(()=>inspectDockerRemote('registry.test/repo:v8.6.4',{run:dockerMock({},options)}),/unknown/);
});
test('fixed Docker tag needs the accepted local image exact RepoDigest; another existing tag stops the entire plan',()=>{
 const remote={'registry.test/team/api:v8.6.4':remoteDigest};
 assert.throws(()=>captureDockerPlan('local','registry.test/team','api:{latest},api:{version}','8.6.4',{run:dockerMock(remote)}),/version-collision/);
 const plan=captureDockerPlan('local','registry.test/team','api:{latest},api:{version}','8.6.4',{run:dockerMock(remote,{repoDigests:[`registry.test/team/api@${remoteDigest}`]})});
 assert.equal(plan.tags[1].digest,remoteDigest);assert.equal(plan.atomicAcrossRegistry,false);
});
test('Docker every push recheck rejects absent-to-present, digest mutation, local-image drift and unknown for latest too',()=>{
 const remote={'registry.test/team/api:latest':remoteDigest};const plan=captureDockerPlan('local','registry.test/team','api:{latest},api:{version}','8.6.4',{run:dockerMock(remote)});
 recheckDockerPlan(plan,'registry.test/team/api:latest',{run:dockerMock(remote)});
 assert.throws(()=>recheckDockerPlan(plan,'registry.test/team/api:latest',{run:dockerMock({'registry.test/team/api:latest':otherDigest})}),/state-changed/);
 assert.throws(()=>recheckDockerPlan(plan,'registry.test/team/api:v8.6.4',{run:dockerMock({'registry.test/team/api:v8.6.4':otherDigest})}),/state-changed/);
 assert.throws(()=>recheckDockerPlan(plan,'registry.test/team/api:latest',{run:dockerMock(remote,{id:otherDigest})}),/local-image-changed/);
 assert.throws(()=>recheckDockerPlan(plan,'registry.test/team/api:latest',{run:dockerMock({},{unknown:true})}),/unknown/);
});

test('Docker publication is confirmed only when the remote tag matches this accepted image repository digest',()=>{
 const tag='registry.test/team/api:v8.6.4',repo='registry.test/team/api';
 const plan=captureDockerPlan('local','registry.test/team','api:{version}','8.6.4',{run:dockerMock({})});
 const proof=confirmDockerPublication(plan,tag,{run:dockerMock({[tag]:remoteDigest},{repoDigests:[`${repo}@${remoteDigest}`]})});
 assert.equal(proof.published,true);assert.equal(proof.localImageId,imageId);assert.equal(proof.digest,remoteDigest);
 for(const [remote,options,message] of [
  [{},{repoDigests:[`${repo}@${remoteDigest}`]},/published-tag-missing/],
  [{[tag]:otherDigest},{repoDigests:[`${repo}@${remoteDigest}`]},/published-digest-mismatch/],
  [{[tag]:remoteDigest},{repoDigests:[`registry.test/other/api@${remoteDigest}`]},/published-digest-mismatch/],
  [{[tag]:remoteDigest},{id:otherDigest,repoDigests:[`${repo}@${remoteDigest}`]},/local-image-changed/],
  [{},{unknown:true},/remote-state-unknown/]
 ])assert.throws(()=>confirmDockerPublication(plan,tag,{run:dockerMock(remote,options)}),message);
 let reads=0;const mock=dockerMock({[tag]:remoteDigest},{repoDigests:[`${repo}@${remoteDigest}`]});
 assert.throws(()=>confirmDockerPublication(plan,tag,{run:args=>args[0]==='image'&&++reads===2?{status:0,stdout:JSON.stringify({id:otherDigest,repoDigests:[`${repo}@${remoteDigest}`]})}:mock(args)}),/local-image-changed/);
});

test('actual Docker confirmation writes its receipt only after verification and never overwrites earlier evidence',()=>fixture(root=>{
 const tag='registry.test/team/api:v8.6.4',repo='registry.test/team/api';
 const planFile=path.join(root,'plan.json'),receipt=path.join(root,'published.json');
 fs.writeFileSync(planFile,JSON.stringify(captureDockerPlan('local','registry.test/team','api:{version}','8.6.4',{run:dockerMock({})})));
 for(const run of [dockerMock({}),dockerMock({},{unknown:true}),dockerMock({[tag]:otherDigest},{repoDigests:[`${repo}@${remoteDigest}`]})]){
  assert.throws(()=>writeDockerPublicationReceipt(planFile,tag,receipt,{run}));
  assert.equal(fs.existsSync(receipt),false,'A failed or unknown readback must not create a success receipt');
 }
 const run=dockerMock({[tag]:remoteDigest},{repoDigests:[`${repo}@${remoteDigest}`]});
 const proof=writeDockerPublicationReceipt(planFile,tag,receipt,{run}),bytes=fs.readFileSync(receipt);
 assert.deepEqual(JSON.parse(bytes),proof);assert.equal(proof.published,true);
 assert.throws(()=>writeDockerPublicationReceipt(planFile,tag,receipt,{run}),/EEXIST/);
 assert.deepEqual(fs.readFileSync(receipt),bytes);
}));

for(const scenario of ['success','digest-mismatch','readback-timeout','push-failed'])test(`actual platform Docker loop requires post-push confirmation before completion: ${scenario}`,()=>fixture(root=>{
 const scriptFile=fileURLToPath(new URL('../../../Microi一键编译发布.sh',import.meta.url));
 const script=fs.readFileSync(scriptFile,'utf8');
 const start=script.indexOf('docker_push_plan() {'),end=script.indexOf('\nif [ ${#SELECTED_API_PLANS',start);
 assert.ok(start>0&&end>start);
 const sessionFunctions=script.slice(script.indexOf('release_stage_needed() {'),script.indexOf('# 发布进程专用输出目录'));
 const loop=sessionFunctions+'\n'+script.slice(start,end);
 const guardStart=script.indexOf('validate_publish_artifacts() {'),guardEnd=script.indexOf('\n}',guardStart)+2;
 assert.ok(guardStart>0&&guardEnd>guardStart);const artifactGuard=script.slice(guardStart,guardEnd);
 const template=fs.readFileSync(path.join(path.dirname(scriptFile),'Microi.Server/Microi.net.Api/appsettings.json'));
 fs.mkdirSync(path.join(root,'fixture'),{recursive:true});
 fs.mkdirSync(path.join(root,'Microi.Server/Microi.net.Api'),{recursive:true});
 fs.writeFileSync(path.join(root,'Microi.Server/Microi.net.Api/appsettings.json'),template);
 fs.writeFileSync(path.join(root,'fixture/appsettings.json'),template);
 for(const name of ['Microi.net.Api.dll','Microi.net.Api.deps.json','Microi.net.Api.runtimeconfig.json'])fs.writeFileSync(path.join(root,'fixture',name),'fixture');
 const digest=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');
 const layer=staticImageTar([['app/appsettings.json',template]]);
 const config=Buffer.from(JSON.stringify({rootfs:{type:'layers',diff_ids:[digest(layer)]}}));
 const imageId=digest(config),imageArchive=path.join(root,'fixture-image.tar');
 fs.writeFileSync(imageArchive,staticImageTar([['manifest.json',JSON.stringify([{Config:'config.json',Layers:['layer.tar']}])],['config.json',config],['layer.tar',layer]]));
 const imageAdapter=path.join(root,'verify-fixture-image.mjs');
 fs.writeFileSync(imageAdapter,`import fs from 'node:fs';import {verifyPublishedImage} from ${JSON.stringify(pathToFileURL(path.join(path.dirname(scriptFile),'Microi.Server/tools/release-smoke-config.mjs')).href)};
 const [image,template,published]=process.argv.slice(2);
 const run=(_command,args)=>{if(args[0]==='image'&&args[1]==='inspect')return JSON.stringify({Id:${JSON.stringify(imageId)}});if(args[0]==='image'&&args[1]==='save'){if(args.at(-1)!==${JSON.stringify(imageId)})throw Error('Image identity changed');fs.copyFileSync(${JSON.stringify(imageArchive)},args[3]);return '';}throw Error('Container creation or unexpected Docker operation');};
 console.log(JSON.stringify(verifyPublishedImage(image,template,run)));`);
 const shellQuote=value=>"'"+value.replaceAll('\\','/').replaceAll("'","'\\''")+"'";
 fs.mkdirSync(path.join(root,'Microi.Server/Microi.net.Api/bin/Release'),{recursive:true});
 const git=process.platform==='win32'?spawnSync('git',['--exec-path'],{encoding:'utf8'}):null;
 const bash=git?path.resolve(git.stdout.trim(),'../../..','bin/bash.exe'):'bash';
 const run=spawnSync(bash,['--noprofile','--norc','-s'],{cwd:root,encoding:'utf8',timeout:15000,input:`set -e
MICROI_RELEASE_GATE_DIR="$PWD"; MICROI_RELEASE_CANDIDATE=fixture; PUBLISH_DIR=fixture; MICROI_ENCRYPTION_RECEIPT=fixture
MICROI_RELEASE_WORKSPACE="$PWD"; MICROI_SMOKE_CONFIG_TOOL=${shellQuote(path.join(path.dirname(scriptFile),'Microi.Server/tools/release-smoke-config.mjs'))}; REAL_NODE=${shellQuote(process.execPath)}; IMAGE_FIXTURE=${shellQuote(imageAdapter)}
COMMAND_LOG="$PWD/budget-calls.txt"
PUBLISH_BACKEND=true; BUILD_CLIENT=false; HAS_ENCRYPT=true; DOCKER_REGISTRY=registry.test; DOCKER_NAMESPACE=team
print_step(){ :; }; print_info(){ :; }; print_warning(){ :; }; print_fail(){ printf 'FAILED=%s\\n' "$*"; exit 17; }; print_success(){ printf 'COMPLETE=%s\\n' "$*"; }
run_release_command(){ printf 'BUDGET=%s\\n' "$*" >> "$COMMAND_LOG"; "$@"; }
node(){
 if [ "$1" = Microi.Server/tools/release-image-verification.mjs ]; then
  "$REAL_NODE" "$IMAGE_FIXTURE" "$2" "$4" "$PUBLISH_DIR/appsettings.json"
 elif [ "$1" = "$MICROI_SMOKE_CONFIG_TOOL" ]; then
  if [ "$2" = image ]; then "$REAL_NODE" "$IMAGE_FIXTURE" "$3" "$4" "$PUBLISH_DIR/appsettings.json"; else "$REAL_NODE" "$@"; fi
 elif [ "$2" = docker-confirm ]; then
  printf 'CONFIRM=%s\\n' "$4"
  ${scenario==='digest-mismatch'?'return 1':scenario==='readback-timeout'?'return 124':':' }
  printf 'verified' > "$5"
 fi
}
docker(){
 if [ "$1" = push ]; then printf 'PUSH=%s\\n' "$2"; ${scenario==='push-failed'?'return 42':':'}; fi
}
# 这里针对构建后的发布回读，真实加载及缺少 IID 由发布入口的独立用例覆盖。
build_loaded_release_image(){ RELEASE_IMAGE_BUILT_ID=${shellQuote(imageId)}; }
${artifactGuard}
${loop}
docker_push_plan 'fixture|api|local|api:{latest},api:{version}' 8.6.4
`});
 assert.ifError(run.error);
 const success=scenario==='success';assert.equal(run.status===0,success,run.stdout+'\n'+run.stderr);
 assert.equal(run.stdout.includes('COMPLETE='),success);
 const proofs=fs.readdirSync(root).filter(file=>/-published-\d+\.json$/.test(file));assert.equal(proofs.length,success?2:0);
 if(success){assert.match(run.stdout,/PUSH=.*:latest[\s\S]*CONFIRM=.*:latest[\s\S]*PUSH=.*:v8\.6\.4[\s\S]*CONFIRM=.*:v8\.6\.4[\s\S]*COMPLETE=/);}
 else assert.equal(run.stdout.includes('PUSH=registry.test/team/api:v8.6.4'),false,'Failed first tag prevents the next tag');
 const budgetCalls=fs.readFileSync(path.join(root,'budget-calls.txt'),'utf8');
 for(const command of ['release-artifact.mjs','release-image-verification.mjs','docker tag','docker image inspect','docker push'])assert.ok(budgetCalls.includes(`BUDGET=${command.startsWith('release-')?'node Microi.Server/tools/':''}${command}`),budgetCalls);
 if(scenario!=='push-failed')assert.match(budgetCalls,/BUDGET=node Microi.Server\/tools\/release-remote-collision.mjs docker-confirm/);
}));
test('formal shell runs whole-set preflight before first NuGet and Docker baseline before any version/latest push',()=>{
 const script=fs.readFileSync(fileURLToPath(new URL('../../../Microi一键编译发布.sh',import.meta.url)),'utf8');
 const nuget=script.indexOf('release-remote-collision.mjs nuget-preflight'),loop=script.indexOf('while IFS= read -r -d');assert.ok(nuget>0&&nuget<loop);
 const docker=script.slice(script.indexOf('docker_push_plan() {'));assert.ok(docker.indexOf('docker-baseline')<docker.indexOf('for _img_tag'));
 assert.match(docker,/docker-recheck[^\n]+\|\| print_fail[^\n]+\n\s*run_release_command docker push/);
});
test('two same-version formal preflights create independent proof files and preserve both originals',()=>fixture(root=>{
 const script=fs.readFileSync(fileURLToPath(new URL('../../../Microi一键编译发布.sh',import.meta.url)),'utf8');
 const lines=script.split('\n').filter(line=>line.includes('_nuget_remote_receipt=')||line.includes('release-remote-collision.mjs nuget-preflight')).join('\n');
 const budget=script.slice(script.indexOf('# 从交互选项完成开始计时'),script.indexOf('# Windows (Git Bash) 下'));
 assert.equal(lines.split('\n').length,2);
 const git=process.platform==='win32'?spawnSync('git',['--exec-path'],{encoding:'utf8'}):null;
 const bash=git?path.resolve(git.stdout.trim(),'../../..','bin/bash.exe'):'bash';
 const quote=value=>"'"+value.replaceAll('\\','/').replaceAll("'","'\\''")+"'";
 const result=spawnSync(bash,['--noprofile','--norc','-s'],{cwd:root,encoding:'utf8',input:`set -e\nMICROI_RELEASE_GATE_DIR="$PWD"; VERSION=8.6.4; _nupkg_list_file=fixture; CONFIG_FILE=fixture\nprint_fail(){ exit 17; }\n${budget}\nnode(){ ${quote(process.execPath)} -e 'require("fs").writeFileSync(process.argv[1],"fresh remote proof",{flag:"wx"})' "\${@: -1}"; }\n${lines}\n${lines}\n`});
 assert.ifError(result.error);assert.equal(result.status,0,result.stderr);
 const files=fs.readdirSync(root);assert.equal(files.length,2);assert.ok(files.every(file=>/^nuget-remote-8\.6\.4-\d+-\d+\.json$/.test(file)));
 assert.ok(files.every(file=>fs.readFileSync(path.join(root,file),'utf8')==='fresh remote proof'));
}));


// Exact supplemental NuGet resume control regressions stay in this already-frozen test file.
import {nugetResumeControlPaths,nugetResumeControlTests,sha256,fileProof,originalSessionBinding,nugetResumeRetainedEvidence,nugetResumeSmokeConfig,verifyControlProof,recoveryCounters} from '../../tools/release-control-proof.mjs';
import {nugetResumeChanges,requirePartialNugetCheckpoint} from '../../tools/release-nuget-resume-recovery.mjs';
import {changedReleaseCandidate} from '../../tools/release-candidate.mjs';

function nugetControlFixture(t,{externalSmoke=false,deferredResources=false}={}){
 const area=fs.mkdtempSync(path.join(os.tmpdir(),'microi-nuget-control-')),root=path.join(area,'candidate'),gate=path.join(area,'gate');
 fs.mkdirSync(root);fs.mkdirSync(gate);t.after(()=>fs.rmSync(area,{recursive:true}));
 const files={};
 for(const name of new Set([...nugetResumeControlPaths,...nugetResumeControlTests,'Microi.Client/src/product.js'])){
  const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'original:'+name);files[name]=sha256(fs.readFileSync(file));
 }
 const resourceNames=['export-package.js','import-package.js','ai-app-publish-store.js','official-resource-api.js','app.microi.form-engine.json','app.microi.module-engine.json','app.microi.saas-engine.json','app.microi.sso.json','app.microi.store.json','app.microi.sys_user.json','app.microi.sys-config.json','app.microi.message-notification.json','app.microi.ai-engine.json','app.microi.sys-log.json'];
 if(deferredResources)for(const name of resourceNames){const key='Microi.Server/OfficialApplications/Resource/'+name,file=path.join(root,key),value=name.endsWith('.json')?JSON.stringify({SysApiEngines:[],ResourcePolicies:{ApiEngines:{}}}):'// fixture '+name;fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);files[key]=sha256(value);}
 const smoke=path.join(area,'authorized-profile-settings.json');
 if(externalSmoke){fs.writeFileSync(smoke,'previously-authorized smoke settings');files['@smoke-config']=sha256(fs.readFileSync(smoke));}
 const original={scope:'PlatformRelease',sourceHead:'a'.repeat(40),documentationIncluded:true,files},candidate=path.join(gate,'candidate.json');
 fs.writeFileSync(candidate,JSON.stringify(original));
 const rawTrx=path.join(gate,'original.trx'),rawTap=path.join(gate,'original.tap');fs.writeFileSync(rawTrx,'original authoritative TRX');fs.writeFileSync(rawTap,'original authoritative TAP');
 const testReceipt=path.join(gate,'result.json');fs.writeFileSync(testReceipt,JSON.stringify({dotnet:fileProof(rawTrx),node:{tapReceipts:[fileProof(rawTap)]}}));
 const accepted=path.join(root,'accepted.nupkg');fs.writeFileSync(accepted,'original accepted package');
 const client=path.join(root,'dist');fs.mkdirSync(client);const index=path.join(client,'index.html');fs.writeFileSync(index,'sealed frontend');
 const state={schema:'microi.release.session.v1',root,version:'8.9.3',started:1793870430,timingFile:path.join(gate,'timing.jsonl'),gateDir:gate,planHash:'b'.repeat(64),candidate:fileProof(candidate),clientVersion:'8.9.3',testReceipt,
  stages:{tests:{files:[fileProof(testReceipt)]},resources:{files:[]},client:{files:[],tree:{directory:client,files:[fileProof(index)]}},backend:{files:[fileProof(accepted)]},'nuget:accepted.nupkg':{files:[fileProof(accepted)]},'nuget:second.nupkg':{files:[fileProof(accepted)]}}};
 if(deferredResources)delete state.stages.resources;
 const session=path.join(gate,'session.json'),writeState=()=>fs.writeFileSync(session,JSON.stringify(state));writeState();
 const changed='Microi.Server/tools/release-remote-collision.mjs';fs.appendFileSync(path.join(root,changed),' reviewed transport fix');
 const current={...original,files:{...files,[changed]:sha256(fs.readFileSync(path.join(root,changed)))}};
 const changes=nugetResumeChanges(original,current),review=path.join(gate,'review.json');fs.writeFileSync(review,JSON.stringify({changes,reviewedBy:['independent-reviewer'],reason:'partial NuGet transport only'}));
 const tap=path.join(gate,'supplemental.tap');fs.writeFileSync(tap,'# tests 1\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n');
 const proof={schema:'microi.release.nuget-resume-control.v1',sessionFile:session,originalSession:originalSessionBinding(state),acceptedNuget:Object.fromEntries(Object.entries(state.stages).filter(([key])=>key.startsWith('nuget:'))),retainedEvidence:nugetResumeRetainedEvidence(state),
  review:{file:fileProof(review),reviewedBy:['independent-reviewer'],reason:'partial NuGet transport only'},changes,...(externalSmoke?{smokeConfig:nugetResumeSmokeConfig(smoke,files['@smoke-config'])}:{}),supplementalTests:{files:[...nugetResumeControlTests],fileHashes:Object.fromEntries(nugetResumeControlTests.map(key=>[key,sha256(fs.readFileSync(path.join(root,key)))])),exitCode:0,counters:{tests:1,pass:1,fail:0,cancelled:0,skipped:0,todo:0},tap:fileProof(tap)}};
 const proofFile=path.join(gate,'control.json'),writeProof=()=>fs.writeFileSync(proofFile,JSON.stringify(proof));writeProof();
 const resourceReceipt={schema:'microi.release.official-resources-published.v1',candidate:state.candidate,completedAt:new Date().toISOString(),resources:resourceNames.map(name=>({name,sourceSha256:files['Microi.Server/OfficialApplications/Resource/'+name],verifiedSha256:files['Microi.Server/OfficialApplications/Resource/'+name],remoteSha256:files['Microi.Server/OfficialApplications/Resource/'+name]})),projection:{PackageCount:9,ManagedCount:0,CreateIfMissingCount:0,VerifiedApiEngineCount:0,ApiEngineKeys:[],ProjectionSha256:sha256(''),PackageHashes:Object.fromEntries(resourceNames.filter(name=>name.endsWith('.json')&&name!=='app.microi.sys-log.json').map(name=>[name,files['Microi.Server/OfficialApplications/Resource/'+name]]))}};
 return {root,gate,state,original,current,proof,proofFile,writeProof,writeState,accepted,index,rawTrx,rawTap,tap,smoke,resourceReceipt};
}
test('NuGet control supports the original sibling-gate layout and preserves immutable product/source/test binding',t=>{
 const f=nugetControlFixture(t),before=fs.readFileSync(f.state.candidate.file),trx=fs.readFileSync(f.rawTrx);
 const result=verifyControlProof(f.proofFile,{root:f.root,before:f.original,after:f.current});assert.equal(result.approved.size,1);
 assert.deepEqual(changedReleaseCandidate(f.original,f.current,{root:f.root,controlProof:f.proofFile}),[]);
 assert.deepEqual(fs.readFileSync(f.state.candidate.file),before);assert.deepEqual(fs.readFileSync(f.rawTrx),trx);
});
test('NuGet control accepts the unchanged authorized external profile solely by its original frozen bytes',t=>{
 const f=nugetControlFixture(t,{externalSmoke:true});
 assert.equal(path.relative(f.root,f.smoke).startsWith('..'),true);
 assert.equal(verifyControlProof(f.proofFile,{root:f.root,before:f.original,after:f.current}).approved.size,1);
 assert.deepEqual(changedReleaseCandidate(f.original,f.current,{root:f.root,controlProof:f.proofFile}),[]);
 fs.appendFileSync(f.smoke,' drift');assert.throws(()=>verifyControlProof(f.proofFile,{root:f.root}),/smoke configuration changed/);
});
test('NuGet external smoke proof cannot replace the frozen hash or use another configuration',t=>{
 const f=nugetControlFixture(t,{externalSmoke:true});
 f.proof.smokeConfig.file=f.accepted;f.proof.smokeConfig.sha256=sha256(fs.readFileSync(f.accepted));f.writeProof();
 assert.throws(()=>verifyControlProof(f.proofFile,{root:f.root}),/smoke configuration changed/);
});
for(const change of ['product','head','scope','composition'])test(`NuGet control cannot excuse ${change} drift`,t=>{
 const f=nugetControlFixture(t),after=structuredClone(f.current);
 if(change==='product')after.files['Microi.Client/src/product.js']='c'.repeat(64);
 if(change==='head')after.sourceHead='c'.repeat(40);
 if(change==='scope')after.scope='Full';
 if(change==='composition')after.composition={changed:true};
 assert.throws(()=>nugetResumeChanges(f.original,after),/fixed NuGet/);
 assert.throws(()=>verifyControlProof(f.proofFile,{root:f.root,before:f.original,after}),/Product|scope|HEAD/i);
});
for(const change of ['candidate','accepted-package','frontend','raw-trx','raw-tap','supplemental-tap','control-source'])test(`NuGet control rejects changed ${change} bytes`,t=>{
 const f=nugetControlFixture(t),file={candidate:f.state.candidate.file,'accepted-package':f.accepted,frontend:f.index,'raw-trx':f.rawTrx,'raw-tap':f.rawTap,'supplemental-tap':f.tap,'control-source':path.join(f.root,'Microi.Server/tools/release-remote-collision.mjs')}[change];fs.appendFileSync(file,' changed');
 assert.throws(()=>verifyControlProof(f.proofFile,{root:f.root,before:f.original,after:f.current}),/changed|hash|evidence|inventory/i);
});
for(const change of ['accepted-omission','accepted-forgery','retained-omission','failed-tests','zero-tests','review-hash','unknown-control'])test(`NuGet control rejects ${change}`,t=>{
 const f=nugetControlFixture(t);
 if(change==='accepted-omission')delete f.proof.acceptedNuget['nuget:second.nupkg'];
 if(change==='accepted-forgery')f.proof.acceptedNuget['nuget:accepted.nupkg']={files:[]};
 if(change==='retained-omission')f.proof.retainedEvidence=f.proof.retainedEvidence.slice(1);
 if(change==='failed-tests')f.proof.supplementalTests.exitCode=1;
 if(change==='zero-tests'){f.proof.supplementalTests.counters={tests:0,pass:0,fail:0,cancelled:0,skipped:0,todo:0};fs.writeFileSync(f.tap,'# tests 0\n# pass 0\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n');f.proof.supplementalTests.tap=fileProof(f.tap);}
 if(change==='review-hash')f.proof.review.file.sha256='d'.repeat(64);
 if(change==='unknown-control')f.proof.changes[0].path='Microi.Client/src/product.js';
 f.writeProof();assert.throws(()=>verifyControlProof(f.proofFile,{root:f.root,before:f.original,after:f.current}),/accepted|inventory|tests|review|boundary|changed/i);
});
test('registered control allows additional genuinely accepted channels without replacing original receipts',t=>{
 const f=nugetControlFixture(t);f.state.nugetResumeRecovery=fileProof(f.proofFile);f.state.stages['nuget:new.nupkg']={files:[fileProof(f.accepted)]};f.writeState();
 assert.equal(verifyControlProof(f.proofFile,{root:f.root,before:f.original,after:f.current}).approved.size,1);
 f.state.stages['nuget:accepted.nupkg']={files:[]};f.writeState();assert.throws(()=>verifyControlProof(f.proofFile,{root:f.root}),/accepted NuGet/);
});
test('deferred resource first seal requires a full real-shaped projection receipt and keeps every original control binding',async t=>{
 const f=nugetControlFixture(t,{deferredResources:true});f.state.nugetResumeRecovery=fileProof(f.proofFile);f.writeState();
 const session=new ReleaseSession(f.proof.sessionFile,{root:f.root}),before=fs.readFileSync(session.file),candidate=fs.readFileSync(f.state.candidate.file);
 assert.equal(await session.decision('resources'),'run');await assert.rejects(session.seal('resources'),/publication receipt/);assert.deepEqual(fs.readFileSync(session.file),before);
 const file=path.join(f.gate,'real-shaped-resources.json'),invalid=structuredClone(f.resourceReceipt);invalid.resources.pop();fs.writeFileSync(file,JSON.stringify(invalid));await assert.rejects(session.seal('resources',[file]),/incomplete/);assert.deepEqual(fs.readFileSync(session.file),before);
 fs.writeFileSync(file,JSON.stringify(f.resourceReceipt));await session.seal('resources',[file]);assert.equal(await session.decision('resources'),'reuse');
 assert.equal(verifyControlProof(f.proofFile,{root:f.root,before:f.original,after:f.current}).approved.size,1);
 const after=session.load();assert.deepEqual(after.stages['nuget:accepted.nupkg'],f.state.stages['nuget:accepted.nupkg']);assert.deepEqual(fs.readFileSync(f.state.candidate.file),candidate);
 await assert.rejects(session.seal('resources',[file]),/cannot reseal/);
 fs.appendFileSync(file,' ');await assert.rejects(session.decision('resources'),/evidence changed/);
});
test('resource deferral cannot delete or replace an originally accepted resource stage',async t=>{
 const f=nugetControlFixture(t);f.state.nugetResumeRecovery=fileProof(f.proofFile);f.writeState();
 const session=new ReleaseSession(f.proof.sessionFile,{root:f.root});await assert.rejects(session.decision('resources'),/control recovery binding/);
 delete f.state.stages.resources;f.writeState();await assert.rejects(session.decision('resources'),/Original release session evidence changed/);
});
for(const invalid of ['no-nuget','no-tests','no-backend','docker','image','docs','credential'])test(`native repair checkpoint rejects ${invalid}`,t=>{
 const f=nugetControlFixture(t),state=structuredClone(f.state);
 if(invalid==='no-nuget')for(const key of Object.keys(state.stages))if(key.startsWith('nuget:'))delete state.stages[key];
 if(invalid==='no-tests')delete state.stages.tests;
 if(invalid==='no-backend')delete state.stages.backend;
 if(invalid==='docker')state.stages['docker:example/api:v8.9.3']={files:[]};
 if(invalid==='image')state.stages['image:api']={files:[]};
 if(invalid==='docs')state.stages.docs={files:[]};
 if(invalid==='credential')state.credentialRotations=[{}];
 assert.throws(()=>requirePartialNugetCheckpoint(state),/checkpoint|stage|packages|Credential/i);
});
test('native entry keeps complete closure/CAS and binds remote reads to its verified session pending list',()=>{
 const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..'),source=fs.readFileSync(path.join(root,'Microi一键编译发布.sh'),'utf8');
 assert.match(source,/--repair-nuget-resume=\*/);assert.match(source,/release-nuget-resume-recovery\.mjs recover/);
 assert.match(source,/pending-packages[^\n]+"\$_nupkg_list_file"[^\n]+"\$_nupkg_pending_file"/);
 assert.match(source,/_nuget_resume_args=\("\$MICROI_RELEASE_SESSION" "\$_nupkg_pending_file"\)/);
 assert.match(source,/nuget-preflight[^\n]+"\$_nupkg_list_file"[^\n]+"\$\{_nuget_resume_args\[@\]\}"/);
 assert.match(source,/release-nuget-closure\.mjs Microi\.Server "\$VERSION" "\$_nupkg_list_file"/);
 assert.match(source,/release-encryption\.mjs packages-cas/);
 assert.ok(source.indexOf('release-nuget-resume-recovery.mjs recover')<source.indexOf('预检官方网站候选'));
});
test('native recovery preserves deferred resource publication and requires all original product stages',t=>{
 const f=nugetControlFixture(t);delete f.state.stages.resources;requirePartialNugetCheckpoint(f.state);
 const source=fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../Microi一键编译发布.sh'),'utf8');
 assert.match(source,/MICROI_DEFER_OFFICIAL_RESOURCE_PUBLISH[^\n]+MICROI_RELEASE_RESUME/);
 assert.match(source,/MICROI_RELEASE_RESOURCES_PENDING=true/);
 assert.match(source,/MICROI_RELEASE_RESOURCES_PENDING[^\n]+release_stage_needed resources/);
 assert.match(source,/release_stage_seal resources "\$MICROI_RELEASE_RESOURCES_RECEIPT"/);
 delete f.state.stages.client;assert.throws(()=>requirePartialNugetCheckpoint(f.state),/Required original stage missing: client/);
});
test('native NuGet recovery explicitly fixes the actual Node child reporter to strict TAP',()=>fixture(async root=>{
 const workspace=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
 const source=fs.readFileSync(path.join(workspace,'Microi.Server/tools/release-nuget-resume-recovery.mjs'),'utf8');
 const argumentSource=/spawnSync\(process\.execPath,(\[[^\n]+?\]),\{cwd:root/.exec(source)?.[1];
 assert.ok(argumentSource,'actual native recovery child arguments are present');
 assert.match(argumentSource,/'--test-reporter=tap'/);
 const specimen=path.join(root,'real-reporter-fixture.mjs');
 fs.writeFileSync(specimen,"import test from 'node:test'; test('real strict TAP child',()=>{});\n");
 const args=Function('nugetResumeControlTests','return '+argumentSource)([specimen]);
 const environment={...process.env};delete environment.NODE_TEST_CONTEXT;
 const child=spawnSync(process.execPath,args,{cwd:root,env:environment,encoding:'utf8',windowsHide:true,timeout:15000});
 assert.ifError(child.error);assert.equal(child.status,0,child.stderr);
 assert.match(child.stdout,/^TAP version 13/m);
 assert.deepEqual(recoveryCounters(child.stdout),{tests:1,pass:1,fail:0,cancelled:0,skipped:0,todo:0});
 assert.throws(()=>recoveryCounters('✔ real strict TAP child\nℹ tests 1\nℹ pass 1\n'),/failed|skipped|zero cases/);
}));
