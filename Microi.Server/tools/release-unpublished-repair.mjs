import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createReleaseScratch, cleanupReleaseScratch} from './release-scratch.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const inside = (root,file) => {const relative=path.relative(root,file);return relative===''||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep));};
const fail = message => {throw Error('Unpublished candidate repair refused: '+message);};
const identityKeys = ['schema','root','version','started','planHash','timingFile','gateDir'];
const same = (left,right) => JSON.stringify(left)===JSON.stringify(right);
export const nugetCollisionTransitionReason = 'OfficialNuGetVersionCollision';
function regular(file,boundaries) {
  if(typeof file!=='string'||!path.isAbsolute(file))fail('evidence path must be absolute');
  file=path.resolve(file);
  if(!boundaries.some(root=>inside(root,file)))fail('evidence is outside the release boundary');
  for(let current=file;;current=path.dirname(current)) {
    if(fs.lstatSync(current).isSymbolicLink())fail('evidence cannot use links');
    if(path.dirname(current)===current)break;
  }
  if(!fs.statSync(file).isFile())fail('evidence must be a regular file');
  return file;
}
function proof(file,boundaries) {
  file=regular(file,boundaries);
  return {file,sha256:hash(fs.readFileSync(file)),bytes:fs.statSync(file).size};
}
function checked(expected,boundaries) {
  if(!expected||!/^[a-f0-9]{64}$/.test(expected.sha256||''))fail('original evidence fingerprint is invalid');
  const actual=proof(expected.file,boundaries);
  if(actual.sha256!==expected.sha256)fail('original evidence changed');
  return actual;
}
function internalOnly(state) {
  if(!state.stages||Array.isArray(state.stages)||Object.keys(state.stages).some(key=>!['tests','client','backend'].includes(key)))
    fail('external, image or unknown stage is already accepted; this is not an unpublished candidate');
  if(['controlRecovery','nugetResumeRecovery','credentialRotations','versionTransitions'].some(key=>state[key]!==undefined))
    fail('control, credential or version recovery cannot combine with unpublished repair');
}
function stageFiles(state,boundaries) {
  const files=[];
  for(const [key,stage]of Object.entries(state.stages)){
    if(!stage||!Array.isArray(stage.files)||!Number.isFinite(Date.parse(stage.completedAt)))fail('invalid accepted internal stage: '+key);
    for(const item of stage.files)files.push(checked(item,boundaries));
    if(stage.image||stage.tag)fail('an image or upload cannot be archived as an internal stage');
    if(stage.tree){
      const directory=path.resolve(stage.tree.directory), actual=[];
      if(!inside(state.root,directory)||!Array.isArray(stage.tree.files)||!stage.tree.files.length)fail('artifact tree is outside workspace or empty');
      const walk=folder=>{
        regularDirectory(folder,boundaries);
        for(const name of fs.readdirSync(folder).sort()){
          const file=path.join(folder,name),stat=fs.lstatSync(file);
          if(stat.isSymbolicLink())fail('artifact tree cannot use links');
          if(stat.isDirectory())walk(file);
          else if(stat.isFile())actual.push(proof(file,boundaries));
          else fail('unsupported artifact tree entry');
          if(actual.length>30000)fail('artifact inventory is too large');
        }
      };
      walk(directory);
      if(!same(actual.map(({file,sha256})=>({file,sha256})),stage.tree.files))fail('accepted artifact tree changed');
      files.push(...actual);
    }
  }
  if(state.stages.tests){
    if(state.stages.tests.files.length!==1||path.resolve(state.stages.tests.files[0].file)!==path.resolve(state.testReceipt||''))fail('original test receipt is missing');
  }else if(state.testReceipt)fail('detached original test receipt');
  return files;
}
function regularDirectory(directory,boundaries) {
  if(!boundaries.some(root=>inside(root,directory)))fail('directory outside release boundary');
  for(let current=directory;;current=path.dirname(current)){
    const stat=fs.lstatSync(current);
    if(stat.isSymbolicLink())fail('directory cannot use links');
    if(path.dirname(current)===current)break;
  }
  if(!fs.statSync(directory).isDirectory())fail('archive path must be a directory');
}

// 历史只读校验归档字节，不要求旧 dist 仍在原位置；下一轮构建可以正常替换旧输出。
// 每次 load 都验证这条链，使已上传阶段不能藏进一次“清阶段”恢复里。
export function verifyUnpublishedRepairHistory(state,sessionFile) {
  const recordedTransition = state.versionTransitions?.[0];
  const transition = recordedTransition?.reason === nugetCollisionTransitionReason ? recordedTransition : undefined;
  if (transition && (state.versionTransitions.length !== 1 || state.version !== transition.to
    || state.planHash !== transition.nextPlanHash || !/^\d+\.\d+\.\d+$/.test(transition.from || '')
    || !/^[a-f0-9]{64}$/.test(transition.previousPlanHash || '') || !state.unpublishedRepairs))
    fail('collision version transition is detached from its archive');
  if(state.unpublishedRepairs===undefined)return;
  if(!Array.isArray(state.unpublishedRepairs)||!state.unpublishedRepairs.length||state.unpublishedRepairs.length>20)fail('invalid repair history');
  const parent=path.join(state.gateDir,'unpublished-repairs'),previous=[];
  let planHash=state.unpublishedRepairs[0].identity?.planHash;
  if(!/^[a-f0-9]{64}$/.test(planHash||''))fail('invalid original repair plan');
  for(const row of state.unpublishedRepairs){
    const originalIdentity={...state,version:transition?.from??state.version,planHash};
    if(row.schema!=='microi.release.unpublished-repair.v1'||row.reason!=='ExplicitUnpublishedCandidateRepair'
      ||!Number.isFinite(Date.parse(row.recordedAt))||row.sessionFile!==sessionFile
      ||identityKeys.some(key=>!same(row.identity?.[key],originalIdentity[key])))fail('repair identity changed');
    const archive=checked(row.archive,[parent]),directory=path.dirname(archive.file);
    regularDirectory(directory,[parent]);
    const manifest=JSON.parse(fs.readFileSync(archive.file,'utf8'));
    if(manifest.schema!=='microi.release.unpublished-archive.v1'||manifest.sessionFile!==sessionFile
      ||!same(manifest.identity,row.identity)||!Array.isArray(manifest.files)||manifest.files.length<2||manifest.files.length>40000
      ||manifest.previousRepairsSha256!==hash(JSON.stringify(previous)))fail('repair archive manifest changed');
    const lastArchive = previous.length === state.unpublishedRepairs.length - 1;
    if (!same(manifest.transition, lastArchive ? transition : undefined)) fail('archived version transition changed');
    if(!same(manifest.credentialChange,row.credentialChange))fail('archived credential change does not match');
    if(row.credentialChange){
      const change=row.credentialChange;
      if(transition||change.changedPath!=='/ApiKey'||change.previousPlanHash!==planHash||
        !/^[a-f0-9]{64}$/.test(change.nextPlanHash||'')||change.nextPlanHash===planHash)
        fail('credential change is not bound to the original release plan');
    }
    const sources=new Map(),destinations=new Set();
    for(const file of manifest.files){
      if(typeof file.source!=='string'||!path.isAbsolute(file.source)||sources.has(file.source))fail('invalid archived source mapping');
      const actual=checked(file.archived,[directory]);
      if(destinations.has(actual.file)||actual.bytes!==file.bytes)fail('archive file mapping changed');
      sources.set(file.source,file);destinations.add(actual.file);
    }
    const sessionCopy=sources.get(sessionFile);
    if(!sessionCopy||sessionCopy.archived.sha256!==manifest.originalSessionSha256)fail('original session archive is missing');
    const original=JSON.parse(fs.readFileSync(sessionCopy.archived.file,'utf8'));
    internalOnly(original);
    if(identityKeys.some(key=>!same(original[key],originalIdentity[key]))||!same(original.unpublishedRepairs||[],previous)
      ||!same(original.candidate,row.candidate)||!same(Object.keys(original.stages),row.acceptedStages))fail('archived original repair identity changed');
    const required=[original.candidate,...(original.candidateHistory||[]).map(item=>item.candidate),
      ...Object.values(original.stages).flatMap(stage=>[...stage.files,...(stage.tree?.files||[])])];
    for(const item of required){
      const archived=item&&sources.get(path.resolve(item.file));
      if(!archived||archived.archived.sha256!==item.sha256)fail('original stage evidence is absent from repair archive');
    }
    if(!Array.isArray(manifest.testEvidenceFiles)||manifest.testEvidenceFiles.some(file=>!sources.has(file)))fail('original raw tests missing from archive');
    if(row.credentialChange)planHash=row.credentialChange.nextPlanHash;
    previous.push(row);
  }
  if(planHash!==(transition?.previousPlanHash??state.planHash))fail('repair history does not lead to the current release plan');
}

export async function archiveUnpublishedCandidate(session,state,currentPlan,{verifyArchivedTests,copyFile=fs.copyFileSync,transition,credentialChange}={}) {
  internalOnly(state);
  if(typeof currentPlan!=='string'||hash(currentPlan)!==state.planHash)fail('original release plan changed');
  const boundaries=[state.root,state.gateDir],sessionBytes=fs.readFileSync(regular(session.file,boundaries));
  if(!same(JSON.parse(sessionBytes),state))fail('session changed while preparing repair');
  const originalCandidate=checked(state.candidate,boundaries),files=[proof(session.file,boundaries),originalCandidate];
  for(const row of state.candidateHistory||[])files.push(checked(row.candidate,boundaries));
  files.push(...stageFiles(state,boundaries));
  let testEvidenceFiles=[];
  if(state.stages.tests){
    const result=await verifyArchivedTests(state.testReceipt,state.candidate.file,{root:state.root,gateDir:state.gateDir});
    if(!Array.isArray(result?.files)||!result.files.length)fail('original raw test inventory is missing');
    const verified=result.files.map(file=>checked(file,boundaries));
    testEvidenceFiles=[...new Set(verified.map(file=>file.file))].sort();
    files.push(...verified);
  }
  const unique=[...new Map(files.map(file=>[file.file,file])).values()].sort((a,b)=>a.file.localeCompare(b.file));
  const totalBytes=unique.reduce((sum,file)=>sum+file.bytes,0);
  // 独立复制只保留证据，不复制源码/依赖；预留 1 GiB，不能把未知容量视为空间充足。
  const capacity=fs.statfsSync(state.gateDir);
  if(capacity.bavail*capacity.bsize<totalBytes+1024**3)fail('insufficient disk for immutable repair archive');
  const parent=path.join(state.gateDir,'unpublished-repairs');
  const directory=createReleaseScratch(parent);
  let saved=false;
  try{
    const identity=Object.fromEntries(identityKeys.map(key=>[key,state[key]])),archived=[];
    const dataDirectory=path.join(directory,'files');fs.mkdirSync(dataDirectory);
    for(const [index,file]of unique.entries()){
      const target=path.join(dataDirectory,String(index).padStart(5,'0')+'-'+path.basename(file.file));
      checked(file,boundaries);
      copyFile(file.file,target,fs.constants.COPYFILE_EXCL);
      const readback=checked({file:target,sha256:file.sha256},[directory]);
      if(readback.bytes!==file.bytes)fail('archive copy size changed');
      archived.push({source:file.file,bytes:file.bytes,archived:{file:target,sha256:file.sha256}});
    }
    const manifest={schema:'microi.release.unpublished-archive.v1',sessionFile:session.file,identity,
      originalSessionSha256:hash(sessionBytes),previousRepairsSha256:hash(JSON.stringify(state.unpublishedRepairs||[])),
      testEvidenceFiles,files:archived,...(transition ? {transition} : {}),...(credentialChange ? {credentialChange} : {})};
    const manifestFile=path.join(directory,'archive.json');
    fs.writeFileSync(manifestFile,JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
    const row={schema:'microi.release.unpublished-repair.v1',reason:'ExplicitUnpublishedCandidateRepair',
      recordedAt:new Date().toISOString(),sessionFile:session.file,identity,candidate:state.candidate,
      acceptedStages:Object.keys(state.stages),archive:{file:manifestFile,sha256:hash(fs.readFileSync(manifestFile))},
      ...(credentialChange ? {credentialChange} : {})};
    const next={...state,stages:{},unpublishedRepairs:[...(state.unpublishedRepairs||[]),row]};
    if (transition) {
      next.version = transition.to;
      next.planHash = transition.nextPlanHash;
      next.versionTransitions = [transition];
    }
    if(credentialChange)next.planHash=credentialChange.nextPlanHash;
    delete next.candidate;delete next.clientVersion;delete next.testReceipt;
    verifyUnpublishedRepairHistory(next,session.file);
    // 复制和回读期间若有并行写入，停止，不用归档前的旧对象覆盖另一个进程的会话。
    if(!fs.readFileSync(session.file).equals(sessionBytes))fail('session changed during evidence archival');
    session.save(next);saved=true;return row;
  }finally{
    // 归档失败只回收本次自有副本；成功归档属于原会话恢复链，保留到交付证据归档阶段。
    if(!saved)cleanupReleaseScratch(directory);
  }
}
