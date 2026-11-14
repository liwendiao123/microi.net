import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {snapshotCandidate,changedCandidate} from './release-candidate.mjs';
import {ReleaseSession} from './release-session.mjs';
import {inspectLocks,assertReleaseAvailable} from './release-lock.mjs';
import {nugetResumeControlPaths,nugetResumeControlTests,sha256,fileProof,recoveryJson,recoveryCounters,originalSessionBinding,nugetResumeRetainedEvidence,nugetResumeSmokeConfig,verifyControlProof} from './release-control-proof.mjs';

const workspace=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const snapshotOptions=original=>({testPolicy:'PlatformRelease',includeDocumentation:Boolean(original.documentationIncluded)});
export function nugetResumeChanges(original,current){
 const changes=changedCandidate(original,current);
 if(!changes.length||changes.some(name=>!nugetResumeControlPaths.includes(name)))throw Error('Only the fixed NuGet resume transport controls may differ; products and HEAD stay frozen');
 return changes.map(name=>({path:name,before:original.files[name]??null,after:current.files[name]}));
}
export function requirePartialNugetCheckpoint(state){
 if(state.credentialRotations?.length||state.controlRecovery)throw Error('Credential recovery cannot be combined with NuGet resume repair');
 if(Object.keys(state.stages).some(key=>key==='docs'||key.startsWith('image:')||key.startsWith('docker:')))throw Error('NuGet resume repair requires the pre-Docker checkpoint');
 if(!Object.keys(state.stages).some(key=>key.startsWith('nuget:')))throw Error('No accepted NuGet packages to preserve');
 // 原生 --resume 明确把 resources 在线写回延后到全部渠道之后。这里仍保留存在的资源回执，
 // 不捏造尚未写回的阶段；资源源码继续受冻结候选保护，正式尾段仍必须完成原生同步。
 for(const key of ['tests','client','backend'])if(!state.stages[key])throw Error('Required original stage missing: '+key);
}
function sessionInputs(file,root){
 const session=new ReleaseSession(file,{root}),state=session.load(),original=recoveryJson(state.candidate.file,state.gateDir);
 if(state.root!==fs.realpathSync(root)||state.candidate.sha256!==sha256(fs.readFileSync(state.candidate.file)))throw Error('Original session or candidate changed');
 return {session,state,original};
}
export async function prepareNugetResumeProof(file,reviewFile,{root=workspace}={}){
 const {state,original}=sessionInputs(file,root);
 requirePartialNugetCheckpoint(state);
 const current=await snapshotCandidate(root,undefined,snapshotOptions(original)),changes=nugetResumeChanges(original,current);
 const review=recoveryJson(reviewFile,state.gateDir);
 if(review.schema!=='microi.release.nuget-resume-control-review.v1'||JSON.stringify(review.changes)!==JSON.stringify(changes)||!Array.isArray(review.reviewedBy)||!review.reviewedBy.length||!review.reason)throw Error('Exact independent NuGet control review is required');
 const output=path.join(state.gateDir,'nuget-resume-control-'+path.basename(file,'.json')+'-'+sha256(JSON.stringify(changes)).slice(0,16)+'.json');
 if(fs.existsSync(output)){verifyControlProof(output,{root,before:original,after:current});return output;}
 const tapFile=output.replace(/\.json$/,'.tap'),childEnvironment={...process.env};
 delete childEnvironment.MICROI_RELEASE_CONTROL_RECOVERY;
 delete childEnvironment.MICROI_RELEASE_NUGET_RESUME_RECOVERY;
 const result=spawnSync(process.execPath,['--test','--test-reporter=tap',...nugetResumeControlTests],{cwd:root,env:childEnvironment,encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:16*1024*1024});
 const tap=String(result.stdout||'')+String(result.stderr||'');
 fs.writeFileSync(tapFile,tap,{flag:'wx'});
 if(result.error||result.status!==0)throw Error('Supplemental NuGet resume tests failed; original release evidence remains intact');
 const counters=recoveryCounters(tap),after=await snapshotCandidate(root,undefined,snapshotOptions(original));
 if(JSON.stringify(nugetResumeChanges(original,after))!==JSON.stringify(changes))throw Error('Control source changed during supplemental tests');
 const smokeConfig=original.files['@smoke-config']?nugetResumeSmokeConfig(process.env.MICROI_RELEASE_SMOKE_CONFIG||'',original.files['@smoke-config']):null;
 if(smokeConfig&&smokeConfig.sha256!==original.files['@smoke-config'])throw Error('Original smoke configuration is required');
 const acceptedNuget=Object.fromEntries(Object.entries(state.stages).filter(([key])=>key.startsWith('nuget:')));
 const proof={schema:'microi.release.nuget-resume-control.v1',createdAt:new Date().toISOString(),sessionFile:path.resolve(file),originalSession:originalSessionBinding(state),acceptedNuget,retainedEvidence:nugetResumeRetainedEvidence(state),
  review:{file:fileProof(reviewFile),reviewedBy:review.reviewedBy,reason:review.reason},changes,...(smokeConfig?{smokeConfig}:{}),
  supplementalTests:{files:[...nugetResumeControlTests],fileHashes:Object.fromEntries(nugetResumeControlTests.map(key=>[key,sha256(fs.readFileSync(path.join(root,key)))])),exitCode:0,counters,tap:fileProof(tapFile)},productTests:'Original immutable PlatformRelease TRX/TAP and artifacts; supplemental tests validate the exact transport controls'};
 fs.writeFileSync(output,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});
 verifyControlProof(output,{root,before:original,after});
 return output;
}
export async function recoverNugetResume(file,reviewFile,currentPlan,{root=workspace}={}){
 const token=process.env.MICROI_RELEASE_LOCK_TOKEN,locks=inspectLocks(root);
 for(const domain of ['api','pc','website']){
  const lock=locks.find(row=>row.domain===domain);
  if(!token||!lock?.exists||lock.running!==true)throw Error('NuGet resume registration requires native platform release locks');
  assertReleaseAvailable(root,domain,token);
 }
 const {session,state}=sessionInputs(file,root);
 session.plan(currentPlan);
 if(state.nugetResumeRecovery){
  verifyControlProof(state.nugetResumeRecovery.file,{root});
  return {registered:true,idempotent:true,proof:state.nugetResumeRecovery.file};
 }
 const proof=await prepareNugetResumeProof(file,reviewFile,{root});
 return {...await session.registerNugetResumeRecovery(proof,currentPlan),proof,channelUploads:0,productTestsReexecuted:false};
}
async function main(){
 const [mode,file,...args]=process.argv.slice(2);
 if(mode==='inspect'){
  const {state,original}=sessionInputs(file,workspace),current=await snapshotCandidate(workspace,undefined,snapshotOptions(original));
  requirePartialNugetCheckpoint(state);
  console.log(JSON.stringify({schema:'microi.release.nuget-resume-control-review.v1',changes:nugetResumeChanges(original,current),reviewedBy:[],reason:''},null,2));
 }else if(mode==='prepare')console.log(await prepareNugetResumeProof(file,args[0]));
 else if(mode==='recover')console.log(JSON.stringify(await recoverNugetResume(file,args[0],args[1])));
 else throw Error('Usage: release-nuget-resume-recovery.mjs inspect|prepare|recover <original-session> ...');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error('NuGet resume control refused: '+error.message);process.exitCode=2;});
