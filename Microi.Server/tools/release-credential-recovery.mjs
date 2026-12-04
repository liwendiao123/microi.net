import fs from 'node:fs';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {snapshotCandidate,changedCandidate} from './release-candidate.mjs';
import {ReleaseSession} from './release-session.mjs';
import {inspectLocks,assertReleaseAvailable} from './release-lock.mjs';
import {credentialControlPaths,credentialControlTests,sha256,fileProof,regularRecoveryFile,recoveryJson,recoveryCounters,originalSessionBinding,verifyControlProof} from './release-control-proof.mjs';

const workspace=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const snapshotOptions=original=>({testPolicy:'PlatformRelease',includeDocumentation:Boolean(original.documentationIncluded)});
export function controlChanges(original,current){
 const changes=changedCandidate(original,current);
 if(!changes.length||changes.some(name=>!credentialControlPaths.includes(name)))throw Error('Only the exact credential recovery control paths may differ; HEAD and products remain frozen');
 return changes.map(name=>({path:name,before:original.files[name]??null,after:current.files[name]}));
}
export function compareCredentialConfig(snapshot,config,entropy,{root=workspace,snapshotRoot=root}={}){
 regularRecoveryFile(snapshot,snapshotRoot);regularRecoveryFile(config,root);
 if(process.platform!=='win32')throw Error('This DPAPI recovery requires the original Windows user');
 let text;
 try{text=execFileSync('pwsh',['-NoProfile','-File',path.join(workspace,'Microi.Server/tools/Compare-MicroiPublishCredential.ps1'),'-OldSnapshot',snapshot,'-CurrentConfig',config,'-Entropy',entropy],{encoding:'utf8',windowsHide:true,timeout:20000,maxBuffer:65536,stdio:['ignore','pipe','pipe']});}
 catch(error){const stage=/credential-proof-stage:([a-z-]+)/.exec(String(error.stderr||''))?.[1]||'unavailable';throw Error('Publish credential comparison refused; safe stage='+stage);}
 let result;try{result=JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw Error('Invalid private credential comparison proof');}
 const keys=['oldConfigSha256','newConfigSha256','nonCredentialSha256','oldKeySha256','newKeySha256'];
 if(result.schema!=='microi.release.credential-comparison.v1'||keys.some(key=>!/^[a-f0-9]{64}$/.test(result[key]||''))||typeof result.apiKeyChanged!=='boolean')throw Error('Invalid private credential comparison proof');
 return result;
}
function sessionInputs(file){
 const session=new ReleaseSession(file),state=session.load(),original=recoveryJson(state.candidate.file,state.gateDir);
 if(state.root!==fs.realpathSync(workspace)||state.candidate.sha256!==sha256(fs.readFileSync(state.candidate.file)))throw Error('Original session or candidate is invalid');
 return {session,state,original};
}
function requireReleaseLocks(){
 const token=process.env.MICROI_RELEASE_LOCK_TOKEN,locks=inspectLocks(workspace);
 for(const domain of ['api','pc','website']){
  const lock=locks.find(row=>row.domain===domain);
  if(!token||!lock?.exists||lock.running!==true)throw Error('Credential registration requires the existing native platform release locks');
  assertReleaseAvailable(workspace,domain,token);
 }
}
function compareSessionCredential(file,state,snapshot,config){
 const match=path.basename(file).match(/^session-(\d+)-(\d+)\.json$/);
 if(!match||Number(match[1])!==state.started)throw Error('Original session name does not match its timing identity');
 // 隔离发行的证据目录可以在工作树之外。快照必须属于原会话，当前配置仍须位于工作树内。
 return compareCredentialConfig(snapshot,config,'Microi.Release.Session:'+match[1]+'-'+match[2],{snapshotRoot:state.gateDir});
}
export async function prepareControlProof(file,reviewFile,{root=workspace}={}){
 const {state,original}=sessionInputs(file);
 const current=await snapshotCandidate(root,undefined,snapshotOptions(original)),changes=controlChanges(original,current);
 const review=recoveryJson(reviewFile,state.gateDir);
 if(review.schema!=='microi.release.credential-control-review.v1'||JSON.stringify(review.changes)!==JSON.stringify(changes)||!Array.isArray(review.reviewedBy)||!review.reviewedBy.length||!review.reason)throw Error('Exact independent control source review is required before supplemental validation');
 const output=path.join(state.gateDir,'credential-control-'+path.basename(file,'.json')+'-'+sha256(JSON.stringify(changes)).slice(0,16)+'.json');
 if(fs.existsSync(output)){verifyControlProof(output,{root,before:original,after:current});return output;}
 const tapFile=output.replace(/\.json$/,'.tap');
 const childEnvironment={...process.env};delete childEnvironment.MICROI_RELEASE_CONTROL_RECOVERY;
 const result=spawnSync(process.execPath,['--test',...credentialControlTests],{cwd:root,env:childEnvironment,encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:16*1024*1024});
 const tap=String(result.stdout||'')+String(result.stderr||'');
 fs.writeFileSync(tapFile,tap,{flag:'wx'});
 if(result.error||result.status!==0)throw Error('Supplemental credential recovery control tests failed; inspect its independent TAP');
 const counters=recoveryCounters(tap);
 const after=await snapshotCandidate(root,undefined,snapshotOptions(original));
 if(JSON.stringify(controlChanges(original,after))!==JSON.stringify(changes))throw Error('Source changed during supplemental control validation');
 const smokeConfig=original.files['@smoke-config']?fileProof(regularRecoveryFile(process.env.MICROI_RELEASE_SMOKE_CONFIG||'',root)):null;
 if(smokeConfig&&smokeConfig.sha256!==original.files['@smoke-config'])throw Error('Original smoke input is required for control recovery');
 const proof={schema:'microi.release.credential-control.v1',createdAt:new Date().toISOString(),sessionFile:path.resolve(file),originalSession:originalSessionBinding(state),review:{file:fileProof(reviewFile),reviewedBy:review.reviewedBy,reason:review.reason},changes,...(smokeConfig?{smokeConfig}:{}),
  supplementalTests:{files:[...credentialControlTests],fileHashes:Object.fromEntries(credentialControlTests.map(key=>[key,sha256(fs.readFileSync(path.join(root,key)))])),exitCode:0,counters,tap:fileProof(tapFile)},productTests:'Original immutable PlatformRelease evidence; supplemental TAP covers recovery controls only'};
 fs.writeFileSync(output,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});
 verifyControlProof(output,{root,before:original,after});
 return output;
}
export async function recoverCredential(file,snapshot,config,currentPlan,controlProof,{dryRun=false}={}){
 if(!dryRun)requireReleaseLocks();
 const {session,state,original}=sessionInputs(file);
 const current=await snapshotCandidate(workspace,undefined,snapshotOptions(original));
 verifyControlProof(controlProof,{root:workspace,before:original,after:current});
 const comparison=compareSessionCredential(file,state,snapshot,config);
 const previous=process.env.MICROI_RELEASE_CONTROL_RECOVERY;
 process.env.MICROI_RELEASE_CONTROL_RECOVERY=path.resolve(controlProof);
 try{
  // Independently re-read all original accepted evidence, not a synthesized pass.
  const reused=[];
  for(const key of ['tests','resources','client','backend'])if(state.stages[key]){
   if(await session.decision(key)!=='reuse')throw Error('Original accepted stage cannot be reused: '+key);
   reused.push(key);
  }
  const result=session.rotateNugetCredential(comparison,currentPlan,{configFile:config,snapshotFile:snapshot,controlProof,dryRun});
  return {...result,reusedStages:reused,channelUploads:0,productTestsReexecuted:false};
 }finally{if(previous===undefined)delete process.env.MICROI_RELEASE_CONTROL_RECOVERY;else process.env.MICROI_RELEASE_CONTROL_RECOVERY=previous;}
}
async function repairUnpublishedCredential(file,snapshot,config,currentPlan){
 requireReleaseLocks();
 const {session,state}=sessionInputs(file);
 // DPAPI 对照只允许更新 ApiKey。旧候选测试即使成功，源码变更仍进入完整验证。
 const comparison=compareSessionCredential(file,state,snapshot,config);
 return session.repairUnpublishedCandidateAfterCredentialChange(currentPlan,comparison);
}
async function main(){
 const [mode,file,...args]=process.argv.slice(2);
 if(mode==='inspect'){
  const {state,original}=sessionInputs(file),current=await snapshotCandidate(workspace,undefined,snapshotOptions(original));
  console.log(JSON.stringify({schema:'microi.release.credential-control-review.v1',changes:controlChanges(original,current),reviewedBy:[],reason:'',originalSessionSha256:sha256(fs.readFileSync(file))},null,2));
 }else if(mode==='prepare')console.log(await prepareControlProof(file,args[0]));
 else if(mode==='context'){
  const {proof}=verifyControlProof(file,{root:workspace});
  process.stdout.write(proof.smokeConfig?.file||'');
 }
 else if(mode==='dry-run'||mode==='rotate'){
  const [snapshot,config,plan,proof]=args;
  console.log(JSON.stringify(await recoverCredential(file,snapshot,config,plan,proof,{dryRun:mode==='dry-run'})));
 }else if(mode==='repair-unpublished'){
  await repairUnpublishedCredential(file,args[0],args[1],args[2]);
 }else throw Error('Usage: release-credential-recovery.mjs inspect|prepare|dry-run|rotate|repair-unpublished <original-session> ...');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(()=>{console.error('Credential recovery refused; original evidence and credentials were not overwritten. Inspect the safe control proof and original gates.');process.exitCode=2;});
