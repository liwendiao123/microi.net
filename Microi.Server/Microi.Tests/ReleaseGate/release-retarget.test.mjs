import {createReleaseScratch,cleanupReleaseScratch} from '../../tools/release-scratch.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {ReleaseSession} from '../../tools/release-session.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const area = path.join(root, '.tmp/release-retarget-fixtures');
const plan = version => `${'a'.repeat(64)}|${version}|API|api|api.Dockerfile|api:{version},api-dev:{version}|PC|client|pc.Dockerfile|pc:{version},pc-dev:{version}|true|false|modern`;
function fixture(t, {bind = true} = {}) {
  const directory = createReleaseScratch(area);
  t.after(() => cleanupReleaseScratch(directory));
  const gate = path.join(directory, 'gate'); fs.mkdirSync(gate);
  const candidate = path.join(gate, 'candidate.json');
  fs.writeFileSync(candidate, JSON.stringify({scope:'PlatformRelease',files:{source:'original'},sourceHead:'a'.repeat(40)}));
  const session = new ReleaseSession(path.join(gate, 'session.json'), {root: directory});
  session.init(directory, '8.7.3', 1792959990, path.join(gate,'timing.jsonl'), gate, plan('8.7.3'));
  if (bind) session.bind(candidate, '8.7.3');
  return {session, candidate, directory};
}
test('explicit unaccepted version transition preserves original start and evidence, then freezes only the final version', t => {
  const {session,candidate}=fixture(t),before=session.load(),bytes=fs.readFileSync(candidate);
  session.retargetUnacceptedVersion('8.7.5',plan('8.7.3'),plan('8.7.5'));
  const after=session.load();
  for (const key of ['root','started','timingFile','gateDir']) assert.equal(after[key],before[key]);
  assert.equal(after.version,'8.7.5');assert.equal(after.planHash,hash(plan('8.7.5')));
  assert.deepEqual(after.stages,{});assert.equal(after.candidate,undefined);assert.equal(after.clientVersion,undefined);
  assert.deepEqual(after.candidateHistory[0].candidate,before.candidate);assert.deepEqual(fs.readFileSync(candidate),bytes);
  assert.equal(after.versionTransitions[0].previousPlanHash,before.planHash);
  session.plan(plan('8.7.5'));assert.throws(()=>session.plan(plan('8.7.3')),/configuration changed/);
  session.bind(candidate,'8.7.5');assert.equal(session.load().clientVersion,'8.7.5');
});
test('transition accepts a candidate already archived by a failed cheap preflight',t=>{
  const {session,candidate}=fixture(t);session.invalidateUnacceptedCandidate();const bytes=fs.readFileSync(candidate);
  session.retargetUnacceptedVersion('8.7.5',plan('8.7.3'),plan('8.7.5'));
  assert.equal(session.load().candidateHistory.length,1);assert.deepEqual(fs.readFileSync(candidate),bytes);
});
test('every accepted stage and an existing test receipt forbid transition without modifying state',t=>{
  for (const key of ['tests','resources','client','backend','docs','nuget:Microi.Core.8.7.3.nupkg','docker:registry/api:8.7.3','testReceipt']) {
    const {session}=fixture(t),state=session.load();
    if(key==='testReceipt')state.testReceipt='original';else state.stages[key]={files:[]};session.save(state);
    const before=fs.readFileSync(session.file);
    assert.throws(()=>session.retargetUnacceptedVersion('8.7.5',plan('8.7.3'),plan('8.7.5')),/Accepted release stages/);
    assert.deepEqual(fs.readFileSync(session.file),before);
  }
});
test('version transition refuses configuration, channel and scope changes',t=>{
  const {session}=fixture(t),before=fs.readFileSync(session.file);
  for(const next of [plan('8.7.5').replace(/^a/,'b'),plan('8.7.5').replace(',api-dev:{version}',''),plan('8.7.5').replace('|true|false|','|false|false|'),plan('8.7.5').replace('|false|modern','|true|modern')]) {
    assert.throws(()=>session.retargetUnacceptedVersion('8.7.5',plan('8.7.3'),next),/cannot change/);
    assert.deepEqual(fs.readFileSync(session.file),before);
  }
  assert.throws(()=>session.retargetUnacceptedVersion('8.7.5',plan('8.7.3').replace(/^a/,'b'),plan('8.7.5')),/Original release plan/);
});
test('changed current or historical candidate evidence and recovery chains forbid transition',t=>{
  for(const archived of [false,true]){
    const {session,candidate}=fixture(t);if(archived)session.invalidateUnacceptedCandidate();fs.appendFileSync(candidate,' ');
    const before=fs.readFileSync(session.file);assert.throws(()=>session.retargetUnacceptedVersion('8.7.5',plan('8.7.3'),plan('8.7.5')),/Original candidate evidence changed/);assert.deepEqual(fs.readFileSync(session.file),before);
  }
  for(const key of ['controlRecovery','nugetResumeRecovery','credentialRotations']){
    const {session}=fixture(t),state=session.load();state[key]=[];session.save(state);
    assert.throws(()=>session.retargetUnacceptedVersion('8.7.5',plan('8.7.3'),plan('8.7.5')),/recovery cannot be combined/);
  }
});
test('invalid, unchanged, regressing and repeated target versions fail closed',t=>{
  const {session}=fixture(t),before=fs.readFileSync(session.file);
  for(const version of ['8.7.3','8.7.2','8.7','8.7.x','999999999999999999999.1.1']){
    assert.throws(()=>session.retargetUnacceptedVersion(version,plan('8.7.3'),plan(version)));
    assert.deepEqual(fs.readFileSync(session.file),before);
  }
  session.retargetUnacceptedVersion('8.7.5',plan('8.7.3'),plan('8.7.5'));
  const updated=fs.readFileSync(session.file);assert.throws(()=>session.retargetUnacceptedVersion('8.7.6',plan('8.7.5'),plan('8.7.6')),/Only one explicit/);assert.deepEqual(fs.readFileSync(session.file),updated);
});
test('entry requires original resume and refuses mixed recovery arguments',()=>{
  const source=fs.readFileSync(path.join(root,'Microi一键编译发布.sh'),'utf8');
  const policy=source.slice(source.indexOf('MICROI_FULL_ONLY=false'),source.indexOf('# 从交互选项完成开始计时'));
  const git=process.platform==='win32'?execFileSync('git',['--exec-path'],{encoding:'utf8'}).trim():'';
  const bash=process.platform==='win32'?path.resolve(git,'../../..','bin/bash.exe'):'bash';
  const run=args=>spawnSync(bash,['--noprofile','--norc','-s','--',...args],{encoding:'utf8',timeout:15000,input:policy+'\nprintf "TARGET=%s COMPLETE=%s" "$MICROI_RELEASE_RETARGET_VERSION" "$MICROI_COMPLETE_PLATFORM_RELEASE"\n',windowsHide:true});
  assert.notEqual(run(['--retarget-unaccepted-version=8.7.5']).status,0);
  for(const extra of ['--refreeze-unaccepted-candidate','--release-version=8.7.5','--rotate-nuget-credential=old','--repair-nuget-resume=proof']) assert.notEqual(run(['--resume=/original/session.json','--retarget-unaccepted-version=8.7.5',extra]).status,0);
  const accepted=run(['--resume=/original/session.json','--retarget-unaccepted-version=8.7.5']);assert.equal(accepted.status,0,accepted.stderr);assert.match(accepted.stdout,/TARGET=8.7.5 COMPLETE=true/);
});
