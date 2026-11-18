import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {verifyFinal,verifyImageArchive} from './release-encryption.mjs';
import {dockerLoadedIdentity} from './release-built-image-identity.mjs';
import {verifyPublishedConfig,verifyPublishedImageArchive} from './release-smoke-config.mjs';
import {createReleaseScratch,cleanupReleaseScratch} from './release-scratch.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function ordinary(file){
 const full=path.resolve(file);
 for(let current=full;;current=path.dirname(current)){
  assert.ok(!fs.lstatSync(current).isSymbolicLink(),'Image verification evidence contains a link');
  if(path.dirname(current)===current)break;
 }
 assert.ok(fs.statSync(full).isFile(),'Image verification evidence must be an ordinary file');
 return fs.readFileSync(full);
}
const fingerprint=file=>({file:path.resolve(file),sha256:hash(ordinary(file))});
function sessionScope(file){
 if(!file)return null;
 const full=path.resolve(file),session=JSON.parse(ordinary(full));
 assert.equal(session.schema,'microi.release.session.v1','Unknown release session');
 assert.match(session.version||'',/^\d+\.\d+\.\d+$/);
 assert.ok(Number.isSafeInteger(session.started)&&session.started>0,'Invalid release session start');
 assert.equal(path.dirname(full),fs.realpathSync(session.gateDir),'Session must belong to its gate directory');
 assert.equal(session.root,fs.realpathSync(session.root),'Release root must be canonical');
 assert.match(session.planHash||'',/^[a-f0-9]{64}$/);
 assert.ok(session.candidate?.file&&session.candidate?.sha256,'Frozen candidate evidence is required');
 assert.equal(fingerprint(session.candidate.file).sha256,session.candidate.sha256,'Frozen candidate receipt changed');
 // 阶段封印会正常改变会话正文；缓存身份绑定不可变候选，不绑定可变的 stages。
 return {file:full,root:session.root,version:session.version,started:session.started,planHash:session.planHash,candidate:session.candidate};
}
function toolIdentity(){
 return ['release-image-verification.mjs','release-built-image-identity.mjs','release-smoke-config.mjs','release-encryption.mjs','inspect-docker-image-dlls.py','release-scratch.mjs']
  .map(name=>({name,sha256:hash(ordinary(fileURLToPath(new URL(name,import.meta.url))))}));
}
function inputs(publish,template,encryptionReceipt,session){
 const configuration=verifyPublishedConfig(publish,template);
 const receipt=encryptionReceipt?fingerprint(encryptionReceipt):null;
 // 每次命中仍读取真实 DLL 和加密签名；只读校验不能改写 encryptedAt 使自身缓存失效。
 const encryption=encryptionReceipt?verifyFinal(publish,encryptionReceipt,{persist:false}):null;
 if(receipt)assert.equal(fingerprint(encryptionReceipt).sha256,receipt.sha256,'Encryption receipt changed during validation');
 return {scope:sessionScope(session),publish:path.resolve(publish),template:fingerprint(template),configuration,
  encryptionReceipt:receipt,dlls:encryption?.encrypted??null,tools:toolIdentity()};
}
function readCache(file){
 if(!fs.existsSync(file))return null;
 const bytes=ordinary(file);
 try{return JSON.parse(bytes);}catch{return null;}
}
function saveCache(file,proof){
 if(fs.existsSync(file))ordinary(file);
 const temporary=file+'.'+randomUUID()+'.pending';
 fs.writeFileSync(temporary,JSON.stringify(proof,null,2)+'\n',{flag:'wx',mode:0o600});
 try{fs.renameSync(temporary,file);}finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
}
export function verifyApiImage(image,publish,template,encryptionReceipt,session,{runDocker=(args,options)=>execFileSync('docker',args,options)}={}){
 const inspect=()=>dockerLoadedIdentity(JSON.parse(runDocker(['image','inspect',image,'--format','{{json .}}'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()));
 const identity=inspect(),initial=inputs(publish,template,encryptionReceipt,session);
 const cacheFile=initial.scope?path.join(path.dirname(initial.scope.file),'api-static-image-'+hash(JSON.stringify(initial.scope))+'.json'):null;
 const cached=cacheFile?readCache(cacheFile):null;
 const cachedConfigId=identity.configId||cached?.binding?.configId;
 const binding={...initial,imageId:identity.imageId,configId:cachedConfigId};
 if(cached?.schema===1&&cached.complete===true&&equal(cached.binding,binding)&&equal(cached.configuration,initial.configuration)&&equal(cached.dlls,initial.dlls)&&
    /^sha256:[a-f0-9]{64}$/.test(cachedConfigId||'')&&Number.isFinite(Date.parse(cached.verifiedAt))&&cached.proofSha256===hash(JSON.stringify({binding:cached.binding,configuration:cached.configuration,dlls:cached.dlls,verifiedAt:cached.verifiedAt}))){
  assert.deepEqual(inspect(),identity,'Docker image identity changed during cached verification');
  assert.deepEqual(inputs(publish,template,encryptionReceipt,session),initial,'Release inputs changed during cached verification');
  return {...cached,image,reused:true,cacheFile};
 }
 const parent=cacheFile?path.dirname(cacheFile):path.dirname(path.resolve(encryptionReceipt||template));
 const temporary=createReleaseScratch(parent);let failure,proof;
 try{
  const archive=path.join(temporary,'image.tar');
  // 同一次不可变镜像导出供原有两项严格校验使用，不创建容器或保留大归档。
  runDocker(['image','save','--output',archive,identity.imageId],{stdio:['ignore','pipe','pipe']});
  if(!identity.configId){
   const python=process.platform==='win32'?'python':'python3';
   const parser=fileURLToPath(new URL('./inspect-docker-image-dlls.py',import.meta.url));
   const resolved=JSON.parse(execFileSync(python,[parser,archive,identity.imageId,'--config-only'],{encoding:'utf8'}));
   assert.equal(resolved.imageId,identity.imageId,'Archive image identity differs from loaded Docker manifest');
   assert.match(resolved.configId||'',/^sha256:[a-f0-9]{64}$/);
   binding.configId=resolved.configId;
  }
  const configuration=verifyPublishedImageArchive(archive,binding.configId,template);
  const dlls=initial.dlls?verifyImageArchive(archive,binding.configId,initial.dlls):null;
  assert.deepEqual(inputs(publish,template,encryptionReceipt,session),initial,'Release inputs changed during image verification');
  assert.deepEqual(inspect(),identity,'Docker image identity changed during image verification');
  const verifiedAt=new Date().toISOString(),content={binding,configuration,dlls,verifiedAt};
  proof={schema:1,complete:true,...content,proofSha256:hash(JSON.stringify(content))};
 }catch(error){failure=error;throw error;
 }finally{
  try{cleanupReleaseScratch(temporary);}catch(error){if(!failure)throw error;console.error(`Static image cleanup failed: ${error.message}`);}
 }
 // 只有两项验证及归档清理都成功才保存回执；失败或缺证据不能复用。
 if(cacheFile)saveCache(cacheFile,proof);
 return {...proof,image,reused:false,cacheFile};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [image,publish,template,encryptionReceipt,session]=process.argv.slice(2);
 assert.ok(image&&publish&&template,'Image, publish directory and public template are required');
 console.log(JSON.stringify(verifyApiImage(image,publish,template,encryptionReceipt||null,session||null)));
}
