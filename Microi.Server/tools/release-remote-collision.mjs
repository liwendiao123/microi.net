import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {inflateRawSync} from 'node:zlib';
import os from 'node:os';
import {packageMetadata,verifyNugetClosure} from './release-nuget-closure.mjs';
import {readPendingPackageList} from './release-encryption.mjs';

export class RemoteCollisionError extends Error {
 constructor(code){super(code);this.name='RemoteCollisionError';this.code=code;}
}
const fail=code=>{throw new RemoteCollisionError(code);};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const digest=/^sha256:[a-f0-9]{64}$/;
function https(value){
 let url;try{url=new URL(value);}catch{fail('invalid-remote-url');}
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)fail('unsafe-remote-url');
 return url;
}
async function keylessGet(value,fetchImpl,timeout=30000){
 let url=https(value);
 for(let n=0;n<=3;n++){
  let response;try{response=await fetchImpl(url,{method:'GET',redirect:'manual',headers:{Accept:'application/octet-stream, application/json'},signal:AbortSignal.timeout(timeout)});}catch{fail('remote-read-unknown');}
  if(![301,302,303,307,308].includes(response.status))return response;
  const location=response.headers.get('location');await response.body?.cancel?.().catch(()=>{});
  if(!location||n===3)fail('remote-redirect-unknown');url=https(new URL(location,url));
 }
}
const officialNuget='https://api.nuget.org/v3/index.json';
// 仅官方源可使用官方全球下载回读，解决区域 CDN 404；不把超时或 5xx 解释成不存在。
async function officialGet(value,fetchImpl){
 let url=new URL(value);
 for(let n=0;n<=3;n++){
  if(url.protocol!=='https:'||url.username||url.password||url.hash||!['www.nuget.org','api.nuget.org','globalcdn.nuget.org','nuget.azure.cn'].includes(url.hostname)||[...url.searchParams.keys()].some(key=>key!=='packageVersion'))fail('nuget-official-redirect-rejected');
  let response;try{response=await fetchImpl(url,{method:'GET',redirect:'manual',headers:{Accept:'application/octet-stream, application/json'},signal:AbortSignal.timeout(120000)});}catch{fail('remote-read-unknown');}
  if(![301,302,303,307,308].includes(response.status))return response;
  const next=response.headers.get('location');await response.body?.cancel?.().catch(()=>{});
  if(!next||n===3)fail('remote-redirect-unknown');url=new URL(next,url);
 }
}
async function boundedBody(response,max){
 const parts=[];let length=0;
 if(!response.body)fail('nuget-package-empty');
 try{for await(const chunk of response.body){length+=chunk.length;if(length>max)fail('nuget-package-collision');parts.push(chunk);}}catch(error){if(error instanceof RemoteCollisionError)throw error;fail('nuget-package-read-unknown');}
 return Buffer.concat(parts);
}
function zipEntries(bytes){
 // 不解压落盘；只接受有界、普通、非 ZIP64 的 NuGet 文件。所有原始条目均比较，绝不只检查 DLL。
 const bad=()=>fail('nuget-zip-invalid');
 try{
  const end=bytes.length-22;if(end<0||bytes.readUInt32LE(end)!==0x06054b50||bytes.readUInt16LE(end+4)||bytes.readUInt16LE(end+6)||bytes.readUInt16LE(end+20))bad();
  const count=bytes.readUInt16LE(end+10),start=bytes.readUInt32LE(end+16),size=bytes.readUInt32LE(end+12);
  if(!count||count>10000||count!==bytes.readUInt16LE(end+8)||start+size!==end)bad();
  const entries=new Map(),seen=new Set(),ranges=[];let pos=start,total=0;
  for(let i=0;i<count;i++){
   if(pos+46>end||bytes.readUInt32LE(pos)!==0x02014b50)bad();
   const flags=bytes.readUInt16LE(pos+8),method=bytes.readUInt16LE(pos+10),crc=bytes.readUInt32LE(pos+16),compressed=bytes.readUInt32LE(pos+20),length=bytes.readUInt32LE(pos+24),nameLength=bytes.readUInt16LE(pos+28),extra=bytes.readUInt16LE(pos+30),comment=bytes.readUInt16LE(pos+32),offset=bytes.readUInt32LE(pos+42);
   if(flags&~0x800||![0,8].includes(method)||length>256*1024*1024||(total+=length)>1024*1024*1024||bytes.readUInt16LE(pos+34)||pos+46+nameLength+extra+comment>end||((bytes.readUInt32LE(pos+38)>>>16)&0xf000)===0xa000)bad();
   const nameBytes=bytes.subarray(pos+46,pos+46+nameLength),name=new TextDecoder('utf-8',{fatal:true}).decode(nameBytes);
   if(!name||name.includes('\\')||/[:\x00-\x1f\x7f]/.test(name)||name.split('/').some(part=>!part||part==='.'||part==='..')||name.normalize('NFC')!==name||seen.has(name.toLowerCase()))bad();seen.add(name.toLowerCase());
   if(offset+30>start||bytes.readUInt32LE(offset)!==0x04034b50||bytes.readUInt16LE(offset+6)!==flags||bytes.readUInt16LE(offset+8)!==method||bytes.readUInt32LE(offset+14)!==crc||bytes.readUInt32LE(offset+18)!==compressed||bytes.readUInt32LE(offset+22)!==length||bytes.readUInt16LE(offset+26)!==nameLength)bad();
   const body=offset+30+nameLength+bytes.readUInt16LE(offset+28),last=body+compressed;
   if(last>start||!bytes.subarray(offset+30,offset+30+nameLength).equals(nameBytes))bad();
   const data=method===0?bytes.subarray(body,last):inflateRawSync(bytes.subarray(body,last),{maxOutputLength:Math.max(1,length)});
   if(data.length!==length)bad();let actualCrc=0xffffffff;for(const byte of data){actualCrc^=byte;for(let bit=0;bit<8;bit++)actualCrc=(actualCrc>>>1)^((actualCrc&1)?0xedb88320:0);}if(((actualCrc^0xffffffff)>>>0)!==crc)bad();
   entries.set(name,{bytes:length,sha256:sha(data)});ranges.push([offset,last]);pos+=46+nameLength+extra+comment;
  }
  ranges.sort((a,b)=>a[0]-b[0]);if(pos!==end||ranges[0][0]!==0||ranges.at(-1)[1]!==start||ranges.some((range,i)=>i&&range[0]!==ranges[i-1][1]))bad();
  return entries;
 }catch(error){if(error instanceof RemoteCollisionError)throw error;bad();}
}
export function compareNugetRepositoryPayload(local,remote){
 const before=zipEntries(local),after=zipEntries(remote),signature=after.get('.signature.p7s');
 if(before.has('.signature.p7s')||!signature||signature.bytes<1||signature.bytes>1024*1024||after.size!==before.size+1)fail('nuget-package-collision');
 for(const [name,entry]of before)if(JSON.stringify(entry)!==JSON.stringify(after.get(name)))fail('nuget-package-collision');
 return {entryCount:before.size,payloadManifestSha256:sha(JSON.stringify([...before].sort(([a],[b])=>a.localeCompare(b)))),signatureSha256:signature.sha256};
}
export function verifyNugetRepositorySignature(file,fingerprints,{run=spawnSync}={}){
 if(!Array.isArray(fingerprints)||!fingerprints.length||fingerprints.length>20||fingerprints.some(value=>!/^[a-f0-9]{64}$/.test(value)))fail('nuget-repository-certificates-invalid');
 const args=['nuget','verify',file,'--all','--verbosity','detailed',...fingerprints.flatMap(value=>['--certificate-fingerprint',value])];
 const result=run('dotnet',args,{encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:2*1024*1024,env:{...process.env,DOTNET_CLI_UI_LANGUAGE:'en-US'}}),text=String(result.stdout||'')+'\n'+String(result.stderr||'');
 const signer=/Verifying the repository primary signature with certificate:\s*[\s\S]*?SHA256 hash:\s*([A-Fa-f0-9]{64})/.exec(text)?.[1]?.toLowerCase();
 if(result.error||result.status!==0||/\b(?:warning|error)\s+NU\d+/i.test(text)||!/^Signature type: Repository\s*$/m.test(text)||!/^Service index: https:\/\/api[.]nuget[.]org\/v3\/index[.]json\s*$/m.test(text)||!fingerprints.includes(signer))fail('nuget-repository-signature-invalid');
 return {signerSha256:signer,verifier:'dotnet nuget verify --all --certificate-fingerprint',exitCode:0};
}
async function signedRepositoryProof(local,remote,fetchImpl,signatureRun){
 const content=compareNugetRepositoryPayload(local,remote),response=await officialGet('https://api.nuget.org/v3-index/repository-signatures/5.0.0/index.json',fetchImpl);
 if(response.status!==200)fail('nuget-repository-certificates-unknown');
 const bytes=await boundedBody(response,1024*1024);let certificates;try{const index=JSON.parse(bytes.toString());if(index.allRepositorySigned!==true)throw Error();certificates=index.signingCertificates.map(cert=>cert.fingerprints['2.16.840.1.101.3.4.2.1']);}catch{fail('nuget-repository-certificates-invalid');}
 // 验签必须读取刚下载的同一字节，独占临时目录按原生归属守卫回收；无 API Key、无凭据配置。
 const {createReleaseScratch,cleanupReleaseScratch}=await import('./release-scratch.mjs');
 const scratch=createReleaseScratch(os.tmpdir());
 try{const file=path.join(scratch,'repository-package.nupkg');fs.writeFileSync(file,remote,{flag:'wx'});const signature=verifyNugetRepositorySignature(file,certificates,{run:signatureRun});if(sha(fs.readFileSync(file))!==sha(remote))fail('nuget-package-changed');return {...content,...signature,certificateIndexSha256:sha(bytes)};}finally{cleanupReleaseScratch(scratch);}
}
export async function nugetFlatBase(source,fetchImpl=fetch){
 const response=await keylessGet(source,fetchImpl);
 if(response.status!==200)fail('nuget-index-unknown');
 let index;try{const bytes=await response.arrayBuffer();if(bytes.byteLength>4*1024*1024)fail('nuget-index-too-large');index=JSON.parse(Buffer.from(bytes).toString());}catch{fail('nuget-index-invalid');}
 const resources=index?.resources?.filter(row=>(Array.isArray(row?.['@type'])?row['@type']:[row?.['@type']]).includes('PackageBaseAddress/3.0.0'));
 if(!resources?.length)fail('nuget-flat-container-missing');
 return https(resources[0]['@id']).href.replace(/\/?$/,'/');
}
function identityOf(file){
 const rows=packageMetadata([file]);if(rows.length!==1)fail('nuget-identity-invalid');
 const {id,version}=rows[0];
 if(!/^[A-Za-z0-9_.-]+$/.test(id||'')||!/^\d+\.\d+\.\d+(?:\.\d+)?(?:-[A-Za-z0-9.-]+)?$/.test(version||''))fail('nuget-identity-invalid');
 // 发行包已由正式闭包门禁校验；查询仍从实际 nuspec 身份构造，不能猜文件名。
 const normalized=version.replace(/^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/,(_,a,b,c,d)=>[a,b,c,...(d&&Number(d)!==0?[d]:[])].map(v=>String(Number(v))).join('.')).toLowerCase();
 return {id:id.toLowerCase(),version:normalized};
}
export async function inspectNugetPackage(file,source,{fetchImpl=fetch,flatBase,requirePresent=false,signatureRun}={}){
 const identity=identityOf(file),bytes=fs.readFileSync(file),localSha256=sha(bytes);
 const base=flatBase||await nugetFlatBase(source,fetchImpl);
 let response=await keylessGet(`${base}${identity.id}/${identity.version}/${identity.id}.${identity.version}.nupkg`,fetchImpl,120000);
 const proof={...identity,localSha256,bytes:bytes.length,checkedAt:new Date().toISOString()};
 if(response.status===404&&source===officialNuget){await response.body?.cancel?.().catch(()=>{});response=await officialGet(`https://www.nuget.org/api/v2/package/${identity.id}/${identity.version}`,fetchImpl);proof.readback='official-global-fallback';}
 if(response.status===404){await response.body?.cancel?.().catch(()=>{});if(requirePresent)fail('nuget-duplicate-unconfirmed');return {...proof,state:'absent'};}
 if(response.status!==200){await response.body?.cancel?.().catch(()=>{});fail('nuget-package-unknown');}
 const remote=await boundedBody(response,bytes.length+(source===officialNuget?1024*1024:0)),remoteSha256=sha(remote);let repositorySignature;
 if(remoteSha256!==localSha256){if(source!==officialNuget)fail('nuget-package-collision');repositorySignature=await signedRepositoryProof(bytes,remote,fetchImpl,signatureRun);}
 if(sha(fs.readFileSync(file))!==localSha256)fail('nuget-local-package-changed');
 return {...proof,state:'same',remoteSha256,remoteBytes:remote.length,...(repositorySignature?{repositorySignature}: {})};
}
export async function inspectNugetSet(server,version,list,source,{fetchImpl=fetch,sessionFile,pendingList}={}){
 const closure=verifyNugetClosure(server,version,list),complete=readPendingPackageList(list,server,version);
 let pending=complete;
 if(Boolean(sessionFile)!==Boolean(pendingList))fail('nuget-resume-inputs-incomplete');
 if(sessionFile){
  const {ReleaseSession}=await import('./release-session.mjs');
  const session=new ReleaseSession(sessionFile,{root:path.resolve(server,'..')}),state=session.load();
  if(state.version!==version)fail('nuget-resume-version-mismatch');
  const expected=[];
  for(const file of complete.files)if(await session.decision('nuget:'+path.basename(file))!=='reuse')expected.push(file);
  pending=readPendingPackageList(pendingList,server,version);
  if(JSON.stringify(pending.files)!==JSON.stringify(expected))fail('nuget-resume-pending-mismatch');
 }
 const flatBase=await nugetFlatBase(source,fetchImpl),packages=[];
 // 全部包闭包/CAS保持；续发只读原会话逐包校验后尚未接受的集合。
 // 已明确接受的包可能被仓库追加签名，不能把其CDN字节当作再次上传条件。
 for(const file of pending.files)packages.push({file,...await inspectNugetPackage(file,source,{fetchImpl,flatBase})});
 const after=verifyNugetClosure(server,version,list);if(JSON.stringify(after)!==JSON.stringify(closure))fail('nuget-set-changed');
 if(sessionFile){
  const {ReleaseSession}=await import('./release-session.mjs');
  const session=new ReleaseSession(sessionFile,{root:path.resolve(server,'..')});
  for(const file of complete.files)if(!pending.files.includes(file)&&await session.decision('nuget:'+path.basename(file))!=='reuse')fail('nuget-resume-accepted-changed');
 }
 for(const item of packages)if(sha(fs.readFileSync(item.file))!==item.localSha256)fail('nuget-local-package-changed');
 return {schema:'microi.release.nuget-remote-preflight.v1',version,checkedAt:new Date().toISOString(),packages,published:false};
}
function runDocker(args){
 const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:4*1024*1024});
 if(r.error)fail('docker-inspection-unknown');return r;
}
function imageIdentity(image,run){
 const r=run(['image','inspect',image,'--format','{"id":{{json .Id}},"repoDigests":{{json .RepoDigests}}}']);
 if(r.status!==0)fail('docker-local-image-unknown');let row;try{row=JSON.parse(r.stdout);}catch{fail('docker-local-image-invalid');}
 if(!digest.test(row.id)||!Array.isArray(row.repoDigests??[]))fail('docker-local-image-invalid');
 return {id:row.id,repoDigests:row.repoDigests??[]};
}
export function inspectDockerRemote(tag,{run=runDocker}={}){
 const r=run(['buildx','imagetools','inspect',tag,'--format','{{.Manifest.Digest}}']);
 if(r.status===0){const value=r.stdout.trim();if(!digest.test(value))fail('docker-remote-digest-invalid');return {state:'present',digest:value};}
 // Docker 的普通“not found”文本不能证明 HTTP 404；用 manifest 命令仅确认明确的不存在。
 const fallback=run(['manifest','inspect',tag]);
 if(fallback.status!==0&&/\b(?:manifest unknown|MANIFEST_UNKNOWN|no such manifest|404 Not Found)\b/i.test(fallback.stderr||''))return {state:'absent'};
 fail('docker-remote-state-unknown');
}
export function captureDockerPlan(image,prefix,templates,version,{run=runDocker}={}){
 if(!/^[A-Za-z0-9][A-Za-z0-9.:/_-]*$/.test(prefix)||!/^\d+\.\d+\.\d+(?:[-.][A-Za-z0-9.-]+)?$/.test(version))fail('docker-plan-invalid');
 const local=imageIdentity(image,run),tags=[];
 for(const template of templates.split(',')){
  if(!/^[A-Za-z0-9][A-Za-z0-9._/-]*:(?:\{latest\}|\{version\})$/.test(template))fail('docker-tag-invalid');
  const fixed=template.endsWith(':{version}'),tag=`${prefix}/${template.replace('{latest}','latest').replace('{version}',`v${version}`)}`;
  const remote=inspectDockerRemote(tag,{run}),repository=tag.slice(0,tag.lastIndexOf(':'));
  if(fixed&&remote.state==='present'&&!local.repoDigests.includes(`${repository}@${remote.digest}`))fail('docker-version-collision');
  tags.push({tag,fixed,...remote});
 }
 if(!tags.length||new Set(tags.map(row=>row.tag)).size!==tags.length)fail('docker-tags-invalid');
 return {schema:'microi.release.docker-remote-plan.v1',image,localImageId:local.id,checkedAt:new Date().toISOString(),tags,atomicAcrossRegistry:false,published:false};
}
export function recheckDockerPlan(plan,tag,{run=runDocker}={}){
 if(plan?.schema!=='microi.release.docker-remote-plan.v1')fail('docker-plan-invalid');
 const expected=plan.tags?.find(row=>row.tag===tag);if(!expected)fail('docker-tag-not-planned');
 const local=imageIdentity(plan.image,run);if(local.id!==plan.localImageId)fail('docker-local-image-changed');
 const current=inspectDockerRemote(tag,{run});
 if(current.state!==expected.state||(current.digest??null)!==(expected.digest??null))fail('docker-remote-state-changed');
 if(expected.fixed&&current.state==='present'&&!local.repoDigests.includes(`${tag.slice(0,tag.lastIndexOf(':'))}@${current.digest}`))fail('docker-version-collision');
 return {tag,...current,checkedAt:new Date().toISOString(),atomicAcrossRegistry:false};
}
// push 返回成功只证明命令完成；每个实际标签必须独立读回，并与本次本地镜像的仓库摘要相同。
// 再读本地身份，拒绝回读过程中被其它构建覆盖的同名镜像；跨 Registry 仍不宣称原子发布。
export function confirmDockerPublication(plan,tag,{run=runDocker}={}){
 if(plan?.schema!=='microi.release.docker-remote-plan.v1'||!plan.tags?.some(row=>row.tag===tag))fail('docker-tag-not-planned');
 const before=imageIdentity(plan.image,run);if(before.id!==plan.localImageId)fail('docker-local-image-changed');
 const remote=inspectDockerRemote(tag,{run});if(remote.state!=='present')fail('docker-published-tag-missing');
 const repository=tag.slice(0,tag.lastIndexOf(':')),expected=`${repository}@${remote.digest}`;
 const after=imageIdentity(plan.image,run);
 if(after.id!==plan.localImageId)fail('docker-local-image-changed');
 if(!before.repoDigests.includes(expected)||!after.repoDigests.includes(expected))fail('docker-published-digest-mismatch');
 return {schema:'microi.release.docker-published-tag.v1',image:plan.image,localImageId:after.id,tag,digest:remote.digest,checkedAt:new Date().toISOString(),atomicAcrossRegistry:false,published:true};
}
export function writeDockerPublicationReceipt(planFile,tag,receipt,options={}){
 const proof=confirmDockerPublication(JSON.parse(fs.readFileSync(planFile,'utf8')),tag,options);
 // 不先建立“成功”占位文件；未知/不一致返回前完全不写，既有回执也不覆盖。
 fs.writeFileSync(receipt,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});
 return proof;
}
async function main(){
 const [mode,...args]=process.argv.slice(2);
 if(mode==='nuget-preflight'){
  const [server,version,list,config,receipt,sessionFile,pendingList]=args;let settings;try{settings=JSON.parse(fs.readFileSync(config,'utf8').replace(/^\uFEFF/,''));}catch{fail('nuget-config-invalid');}
  const proof=await inspectNugetSet(server,version,list,settings.Source||'https://api.nuget.org/v3/index.json',{sessionFile:sessionFile||undefined,pendingList:pendingList||undefined});fs.writeFileSync(receipt,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});console.log(`NuGet remote preflight verified ${proof.packages.length} pending packages; no uploads.`);return;
 }
 if(mode==='docker-baseline'){
  const [image,prefix,templates,version,receipt]=args;const proof=captureDockerPlan(image,prefix,templates,version);fs.writeFileSync(receipt,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});console.log('Docker remote baseline verified; cross-registry updates are not atomic.');return;
 }
 if(mode==='docker-recheck'){const [receipt,tag]=args;recheckDockerPlan(JSON.parse(fs.readFileSync(receipt,'utf8')),tag);console.log('Docker remote state still matches its pre-push baseline.');return;}
 if(mode==='docker-confirm'){
  const [receipt,tag,publishedReceipt]=args;const proof=writeDockerPublicationReceipt(receipt,tag,publishedReceipt);
  console.log(`Docker published tag verified: ${proof.tag} @ ${proof.digest}`);return;
 }
 fail('remote-collision-usage');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(`Release remote guard failed: ${error instanceof RemoteCollisionError?error.code:'inspection-unknown'}`);process.exitCode=1;});
