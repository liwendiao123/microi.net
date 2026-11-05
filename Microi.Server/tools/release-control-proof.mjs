import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

// Only the credential-recovery control change is eligible. Product source,
// recipes, application resources, dependencies, Skills and HEAD stay frozen.
export const credentialControlPaths=Object.freeze([
 'Microi一键编译发布.sh',
 'Microi.Server/tools/release-session.mjs',
 'Microi.Server/tools/release-candidate.mjs',
 'Microi.Server/tools/release-artifact.mjs',
 'Microi.Server/tools/secure-nuget-push.mjs',
 'Microi.Server/Microi.Tests/ReleaseGate/release-test-matrix.mjs',
 'Microi.Server/Microi.Tests/ReleaseGate/release-session.test.mjs',
 'Microi.Server/tools/release-control-proof.mjs',
 'Microi.Server/tools/release-credential-recovery.mjs',
 'Microi.Server/tools/Compare-MicroiPublishCredential.ps1',
]);
export const credentialControlTests=Object.freeze([
 'Microi.Server/Microi.Tests/ReleaseGate/release-session.test.mjs',
 'Microi.Server/Microi.Tests/ReleaseGate/release-candidate.test.mjs',
 'Microi.Server/Microi.Tests/ReleaseGate/release-test-matrix.test.mjs',
 'Microi.Server/Microi.Tests/ReleaseGate/release-artifact.test.mjs',
 'Microi.Server/Microi.Tests/ReleaseGate/secure-nuget-push.test.mjs',
]);
export const sha256=value=>createHash('sha256').update(value).digest('hex');
export function regularRecoveryFile(filename,root){
 const full=path.resolve(filename),relative=path.relative(path.resolve(root),full);
 if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('Recovery file is outside its owned boundary');
 for(let current=full;;current=path.dirname(current)){
  if(fs.lstatSync(current).isSymbolicLink())throw Error('Recovery paths cannot use links');
  if(path.dirname(current)===current)break;
 }
 if(!fs.statSync(full).isFile())throw Error('Recovery evidence must be a regular file');
 return full;
}
export function recoveryJson(filename,root){
 const full=regularRecoveryFile(filename,root);
 if(fs.statSync(full).size>16*1024*1024)throw Error('Recovery evidence exceeds its bounded size');
 return JSON.parse(fs.readFileSync(full,'utf8').replace(/^\uFEFF/,''));
}
export const fileProof=filename=>({file:path.resolve(filename),sha256:sha256(fs.readFileSync(filename))});
export function recoveryCounters(text){
 const counters=Object.fromEntries(['tests','pass','fail','cancelled','skipped','todo'].map(key=>[key,Number([...text.matchAll(new RegExp('^# '+key+' (\\d+)\\r?$','gm'))].at(-1)?.[1]??NaN)]));
 if(!counters.tests||counters.tests!==counters.pass||['fail','cancelled','skipped','todo'].some(key=>counters[key]!==0))throw Error('Recovery control tests failed, were skipped or had zero cases');
 return counters;
}
export function originalSessionBinding(state){
 return {schema:state.schema,root:state.root,version:state.version,started:state.started,timingFile:state.timingFile,gateDir:state.gateDir,planHash:state.planHash,
  candidate:state.candidate,candidateHistory:state.candidateHistory,clientVersion:state.clientVersion,testReceipt:state.testReceipt,
  stages:Object.fromEntries(['tests','resources','client','backend'].filter(key=>Object.hasOwn(state.stages,key)).map(key=>[key,state.stages[key]]))};
}
export function verifyControlProof(filename,{root,before,after}={}){
 const full=path.resolve(filename),proof=recoveryJson(full,root),state=recoveryJson(proof.sessionFile,root);
 if(proof.schema!=='microi.release.credential-control.v1'||path.resolve(state.root)!==path.resolve(root)||path.resolve(state.gateDir)!==path.dirname(full))throw Error('Credential control proof identity is invalid');
 regularRecoveryFile(proof.sessionFile,state.gateDir);
 if(JSON.stringify(originalSessionBinding(state))!==JSON.stringify(proof.originalSession))throw Error('Original release session evidence changed');
 if(sha256(fs.readFileSync(regularRecoveryFile(state.candidate.file,state.gateDir)))!==state.candidate.sha256||state.candidate.sha256!==proof.originalSession.candidate.sha256)throw Error('Original frozen candidate changed');
 const original=recoveryJson(state.candidate.file,state.gateDir);
 if(!proof.review||!Array.isArray(proof.review.reviewedBy)||!proof.review.reviewedBy.length||!proof.review.reason)throw Error('Explicit control source review is missing');
 if(!proof.review.file||sha256(fs.readFileSync(regularRecoveryFile(proof.review.file.file,state.gateDir)))!==proof.review.file.sha256)throw Error('Independent control source review changed');
 if(original.files['@smoke-config']){
  if(!proof.smokeConfig||sha256(fs.readFileSync(regularRecoveryFile(proof.smokeConfig.file,root)))!==original.files['@smoke-config']||proof.smokeConfig.sha256!==original.files['@smoke-config'])throw Error('Original smoke configuration changed');
 }
 if(before&&(before.sourceHead!==original.sourceHead||before.scope!==original.scope||Boolean(before.documentationIncluded)!==Boolean(original.documentationIncluded)||JSON.stringify(before.files)!==JSON.stringify(original.files)))throw Error('Control proof does not belong to this original candidate');
 if(after&&(after.sourceHead!==original.sourceHead||after.scope!==original.scope||Boolean(after.documentationIncluded)!==Boolean(original.documentationIncluded)||JSON.stringify(after.composition??null)!==JSON.stringify(original.composition??null)))throw Error('Control recovery cannot change HEAD or product scope');
 if(!Array.isArray(proof.changes)||!proof.changes.length||new Set(proof.changes.map(row=>row.path)).size!==proof.changes.length)throw Error('Invalid exact control change inventory');
 const approved=new Set();
 for(const row of proof.changes){
  if(!credentialControlPaths.includes(row.path)||row.before!==(original.files[row.path]??null)||!/^([a-f0-9]{64})$/.test(row.after))throw Error('Control change is outside the fixed recovery boundary');
  const live=regularRecoveryFile(path.join(root,row.path),root);
  if(sha256(fs.readFileSync(live))!==row.after||(after&&after.files[row.path]!==row.after))throw Error('Recovery control tool changed after supplemental verification');
  approved.add(row.path);
 }
 const test=proof.supplementalTests;
 if(!test||JSON.stringify(test.files)!==JSON.stringify(credentialControlTests)||!test.fileHashes||test.exitCode!==0)throw Error('Supplemental control test inventory is invalid');
 for(const key of credentialControlTests){
  if(sha256(fs.readFileSync(regularRecoveryFile(path.join(root,key),root)))!==test.fileHashes[key])throw Error('Supplemental test source changed');
 }
 const tap=regularRecoveryFile(test.tap.file,state.gateDir),bytes=fs.readFileSync(tap);
 if(sha256(bytes)!==test.tap.sha256||JSON.stringify(recoveryCounters(bytes.toString('utf8')))!==JSON.stringify(test.counters))throw Error('Supplemental control TAP changed');
 // Every before/after difference must be enumerated, including new helpers.
 if(after){
  for(const key of new Set([...Object.keys(original.files),...Object.keys(after.files)])){
   if(original.files[key]!==after.files[key]&&!approved.has(key))throw Error('Product or undeclared source changed during credential recovery: '+key);
  }
 }
 const last=state.credentialRotations?.at(-1);
 if(last){
  if(last.controlProof.sha256!==sha256(fs.readFileSync(full))||path.resolve(last.controlProof.file)!==full||sha256(fs.readFileSync(regularRecoveryFile(last.configFile,root)))!==last.newConfigSha256)throw Error('Rotated configuration or its exact control proof changed');
 }
 return {proof,state,approved};
}
