import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {ReleaseSession} from '../../tools/release-session.mjs';
import {createReleaseScratch, cleanupReleaseScratch} from '../../tools/release-scratch.mjs';
import {inspectArchivedPlatformReleaseEvidence,validatePlatformReleaseSummary,readAuthoritativeTrx} from './release-test-matrix.mjs';
import {roots as nodeRoots,regressionLogFile} from '../run-node-regressions.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const area = path.join(root, '.tmp/release-unpublished-repair/fixtures');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const entry = fs.readFileSync(path.join(root, 'Microi一键编译发布.sh'), 'utf8');
const gitPath = process.platform === 'win32' ? execFileSync('git', ['--exec-path'], {encoding:'utf8'}).trim() : '';
const bash = process.platform === 'win32' ? path.resolve(gitPath, '../../..', 'bin/bash.exe') : 'bash';
const quote = value => "'" + value.replaceAll('\\', '/').replaceAll("'", "'\\''") + "'";

async function fixture(t, extraAdapters = {}, plan = 'original-complete-plan') {
  const directory = createReleaseScratch(area);
  t.after(() => cleanupReleaseScratch(directory));
  const gate = path.join(directory, 'gate'); fs.mkdirSync(gate);
  const candidate = path.join(gate, 'candidate.json');
  fs.writeFileSync(candidate, JSON.stringify({scope:'PlatformRelease', sourceHead:'a'.repeat(40), files:{'product.cs':sha256('old')}}));
  const receipt = path.join(gate, 'tests.json'), raw = path.join(gate, 'original.tap');
  fs.writeFileSync(receipt, '{"oldAcceptedResult":true}'); fs.writeFileSync(raw, 'original raw test bytes');
  const session = new ReleaseSession(path.join(gate, 'session.json'), {root:directory,
    verifyTests:async () => {},
    verifyArchivedTests:async file => {
      assert.equal(file, receipt);
      return {files:[receipt,raw].map(file=>({file,sha256:sha256(fs.readFileSync(file))}))};
    }, ...extraAdapters});
  session.init(directory, '9.1.9', 1794838923, path.join(gate, 'timing.jsonl'), gate, plan);
  session.bind(candidate, '9.1.9');
  await session.seal('tests', [receipt]);
  const dist = path.join(directory, 'dist'); fs.mkdirSync(dist);
  fs.writeFileSync(path.join(dist, 'index.html'), 'original accepted client');
  await session.seal('client', [], {tree:dist});
  return {directory,gate,candidate,receipt,raw,session,dist};
}

test('explicit unpublished repair archives exact originals and reruns every accepted internal gate', async t => {
  const f = await fixture(t), before = f.session.load(), original = fs.readFileSync(f.session.file);
  const answer = await f.session.repairUnpublishedCandidate('original-complete-plan');
  const after = f.session.load();
  for (const key of ['version','started','planHash','timingFile','gateDir','root']) assert.equal(after[key], before[key]);
  assert.deepEqual(after.stages, {}); assert.equal(after.candidate, undefined); assert.equal(after.testReceipt, undefined);
  assert.equal(answer.reason, 'ExplicitUnpublishedCandidateRepair');
  const history = after.unpublishedRepairs[0], manifest = JSON.parse(fs.readFileSync(history.archive.file));
  const copy = source => manifest.files.find(row => row.source === path.resolve(source)).archived.file;
  assert.deepEqual(fs.readFileSync(copy(f.session.file)), original);
  for (const file of [f.candidate,f.receipt,f.raw,path.join(f.dist,'index.html')]) {
    assert.deepEqual(fs.readFileSync(copy(file)), fs.readFileSync(file));
  }
  fs.writeFileSync(path.join(f.dist,'index.html'), 'next build replaces old dist');
  assert.equal(await f.session.decision('tests'), 'run'); assert.equal(await f.session.decision('client'), 'run');
  const next = path.join(f.gate,'next-candidate.json');
  fs.writeFileSync(next,JSON.stringify({scope:'PlatformRelease',files:{'product.cs':sha256('new')}}));
  f.session.bind(next, '9.1.9');
  assert.equal(await f.session.decision('tests'), 'run');
  assert.equal(await f.session.decision('client'), 'run');
  assert.deepEqual(fs.readFileSync(copy(f.session.file)), original, 'new candidate must not re-sign the archived session');
});

test('default refreeze and ordinary resume retain strict successful-stage rejection', async t => {
  const {session} = await fixture(t), bytes = fs.readFileSync(session.file);
  assert.throws(() => session.invalidateUnacceptedCandidate(), /Accepted release stages/);
  assert.equal(await session.decision('client'), 'reuse');
  assert.deepEqual(fs.readFileSync(session.file), bytes);
});

test('a credential rotation and unpublished source repair keep the original version, timing and evidence', async t => {
  const comparison={schema:'microi.release.credential-comparison.v1',
    oldConfigSha256:sha256('old fixture config'),newConfigSha256:sha256('replacement fixture config'),apiKeyChanged:true};
  const originalPlan=comparison.oldConfigSha256+'|9.1.9|complete';
  const replacementPlan=comparison.newConfigSha256+'|9.1.9|complete';
  const {session,receipt}=await fixture(t,{},originalPlan);
  const before=session.load();
  const originalBytes=fs.readFileSync(session.file);

  await assert.rejects(session.repairUnpublishedCandidateAfterCredentialChange(replacementPlan+'|extra',comparison), /plan changed/);
  await assert.rejects(session.repairUnpublishedCandidateAfterCredentialChange(replacementPlan,{...comparison,apiKeyChanged:false}), /ApiKey/);
  assert.deepEqual(fs.readFileSync(session.file),originalBytes);

  await session.repairUnpublishedCandidateAfterCredentialChange(replacementPlan,comparison);
  const after=session.load();
  assert.equal(after.version,before.version);
  assert.equal(after.started,before.started);
  assert.throws(()=>session.plan(originalPlan),/configuration changed/);
  assert.doesNotThrow(()=>session.plan(replacementPlan));
  assert.equal(await session.decision('tests'),'run');
  const archive=JSON.parse(fs.readFileSync(after.unpublishedRepairs[0].archive.file,'utf8'));
  const archivedReceipt=archive.files.find(file=>file.source===receipt);
  assert.deepEqual(fs.readFileSync(archivedReceipt.archived.file),fs.readFileSync(receipt));
  after.unpublishedRepairs[0].credentialChange.nextPlanHash=sha256('unproven replacement');
  session.save(after);
  assert.throws(()=>session.load(),/archived credential/);
});

test('unpublished credential repair refuses an accepted NuGet upload', async t => {
  const comparison={schema:'microi.release.credential-comparison.v1',
    oldConfigSha256:sha256('old fixture config'),newConfigSha256:sha256('replacement fixture config'),apiKeyChanged:true};
  const {session}=await fixture(t,{},comparison.oldConfigSha256+'|9.1.9|complete');
  const state=session.load();
  state.stages['nuget:Microi.Core.9.1.9.nupkg']={completedAt:new Date().toISOString(),files:[]};
  session.save(state);
  const before=fs.readFileSync(session.file);
  await assert.rejects(session.repairUnpublishedCandidateAfterCredentialChange(
    comparison.newConfigSha256+'|9.1.9|complete',comparison), /external/);
  assert.deepEqual(fs.readFileSync(session.file),before);
});

for (const stage of ['resources','docs','image:api','nuget:Microi.Core.9.1.9.nupkg','docker:registry/api:v9.1.9','unknown-channel']) {
  test('unpublished repair rejects any external, image or unknown checkpoint: ' + stage, async t => {
    const f = await fixture(t), state = f.session.load();
    state.stages[stage] = {completedAt:new Date().toISOString(),files:[]}; f.session.save(state);
    const bytes = fs.readFileSync(f.session.file);
    await assert.rejects(f.session.repairUnpublishedCandidate('original-complete-plan'), /unpublished|external|stage/i);
    assert.deepEqual(fs.readFileSync(f.session.file), bytes);
    assert.equal(fs.existsSync(path.join(f.gate,'unpublished-repairs')),false);
  });
}
for (const item of ['candidate','tests','client','plan','controlRecovery','nugetResumeRecovery','credentialRotations','versionTransitions']) {
  test('unpublished repair rejects changed evidence or incompatible recovery: ' + item, async t => {
    const f = await fixture(t);
    if (item==='candidate') fs.appendFileSync(f.candidate,' ');
    else if (item==='tests') fs.appendFileSync(f.receipt,' ');
    else if (item==='client') fs.appendFileSync(path.join(f.dist,'index.html'),' ');
    else if (item!=='plan') { const state=f.session.load();state[item]=[{}];f.session.save(state); }
    const bytes=fs.readFileSync(f.session.file);
    await assert.rejects(f.session.repairUnpublishedCandidate(item==='plan'?'other-plan':'original-complete-plan'));
    assert.deepEqual(fs.readFileSync(f.session.file), bytes);
  });
}
test('archive copy interruption never clears original session or accepted stages', async t => {
  const f=await fixture(t,{archiveCopyFile:() => {throw Error('injected copy failure');}});
  const bytes=fs.readFileSync(f.session.file);
  await assert.rejects(f.session.repairUnpublishedCandidate('original-complete-plan'),/injected copy failure/);
  assert.deepEqual(fs.readFileSync(f.session.file),bytes);
  assert.equal(await f.session.decision('client'),'reuse');
});
test('archive copies are independently verified and a successful-copy corruption leaves the session intact',async t=>{
  const f=await fixture(t,{archiveCopyFile:(source,target,flags)=>{
    fs.copyFileSync(source,target,flags);fs.appendFileSync(target,'corrupt-copy');
  }});
  const bytes=fs.readFileSync(f.session.file);
  await assert.rejects(f.session.repairUnpublishedCandidate('original-complete-plan'),/changed/);
  assert.deepEqual(fs.readFileSync(f.session.file),bytes);
});
test('archive corruption prevents subsequent read, bind and publication decisions',async t=>{
  const f=await fixture(t);await f.session.repairUnpublishedCandidate('original-complete-plan');
  const state=f.session.load(),manifest=JSON.parse(fs.readFileSync(state.unpublishedRepairs[0].archive.file));
  fs.appendFileSync(manifest.files.find(row=>row.source===f.raw).archived.file,'tamper');
  assert.throws(()=>f.session.load(),/archive|repair|changed/i);
  assert.throws(()=>f.session.bind(f.candidate,'9.1.9'),/archive|repair|changed/i);
  await assert.rejects(f.session.decision('tests'),/archive|repair|changed/i);
});
test('repair history cannot be reinterpreted as accepted channels or detached from session identity',async t=>{
  const f=await fixture(t);await f.session.repairUnpublishedCandidate('original-complete-plan');
  const state=f.session.load();
  state.unpublishedRepairs[0].identity.version='9.2.0';f.session.save(state);
  assert.throws(()=>f.session.load(),/repair|identity/i);
});

async function collisionFixture(t, inspectOfficialPackage) {
  const fixtureState = await fixture(t, {
    inspectOfficialPackage,
    readOfficialFlatBase: async () => 'https://api.nuget.org/v3-flatcontainer/',
  });
  const {directory,session,gate} = fixtureState;
  const config = path.join(directory,'release.json');
  fs.writeFileSync(config,'{"Source":"https://api.nuget.org/v3/index.json"}');
  const plan = version => [sha256(fs.readFileSync(config)),version,'api','pc','true','false','modern'].join('|');
  const start = session.load();
  start.planHash = sha256(plan('9.1.9'));
  session.save(start);
  const packageFile = path.join(gate,'Microi.Core.9.1.9.nupkg');
  fs.writeFileSync(packageFile,'sealed package bytes');
  await session.seal('backend',[packageFile]);
  return {...fixtureState,config,plan,packageFile};
}

test('official NuGet collision archives internal results and preserves the original clock when advancing the version',async t=>{
  const fixtureState = await collisionFixture(t,async(file,source)=>{
    assert.equal(path.basename(file),'Microi.Core.9.1.9.nupkg');
    assert.equal(source,'https://api.nuget.org/v3/index.json');
    throw Object.assign(Error('already published with different bytes'),{code:'nuget-package-collision'});
  });
  const {session,plan,config,raw} = fixtureState;
  const before = session.load();
  const originalBytes = fs.readFileSync(session.file);
  await session.retargetOfficialNugetCollision('9.2.0',plan('9.1.9'),plan('9.2.0'),config);
  const after = session.load();
  assert.equal(after.version,'9.2.0');
  assert.equal(after.started,before.started);
  assert.equal(after.timingFile,before.timingFile);
  assert.deepEqual(after.stages,{});
  const manifest = JSON.parse(fs.readFileSync(after.unpublishedRepairs[0].archive.file));
  assert.deepEqual(manifest.transition,after.versionTransitions[0]);
  assert.deepEqual(fs.readFileSync(manifest.files.find(entry=>entry.source===session.file).archived.file),originalBytes);
  assert.deepEqual(fs.readFileSync(manifest.files.find(entry=>entry.source===raw).archived.file),fs.readFileSync(raw));
  after.versionTransitions[0].collision.package = 'wrong package';
  session.save(after);
  assert.throws(()=>session.load(),/transition changed/);
});

test('collision retarget rejects missing remote proof and any earlier successful upload preflight',async t=>{
  const {session,plan,config,gate} = await collisionFixture(t,async()=>({state:'absent'}));
  const bytes = fs.readFileSync(session.file);
  await assert.rejects(session.retargetOfficialNugetCollision('9.2.0',plan('9.1.9'),plan('9.2.0'),config),/could not be confirmed/);
  assert.deepEqual(fs.readFileSync(session.file),bytes);
  fs.writeFileSync(path.join(gate,'nuget-remote-9.1.9-1-1.json'),'{}');
  await assert.rejects(session.retargetOfficialNugetCollision('9.2.0',plan('9.1.9'),plan('9.2.0'),config),/may have enabled uploads/);
  assert.deepEqual(fs.readFileSync(session.file),bytes);
});
test('second repair requires a new candidate and preserves the complete prior repair chain',async t=>{
  const f=await fixture(t);await f.session.repairUnpublishedCandidate('original-complete-plan');
  await assert.rejects(f.session.repairUnpublishedCandidate('original-complete-plan'),/candidate/i);
  const next=path.join(f.gate,'next.json');fs.writeFileSync(next,JSON.stringify({scope:'PlatformRelease',files:{new:sha256('new')}}));
  f.session.bind(next,'9.1.9');await f.session.seal('client',[],{tree:f.dist});
  await f.session.repairUnpublishedCandidate('original-complete-plan');
  assert.equal(f.session.load().unpublishedRepairs.length,2);
});
test('unpublished repair refuses linked original evidence and out-of-bound stage files',async t=>{
  const f=await fixture(t),state=f.session.load();
  state.stages.client.files=[{file:fileURLToPath(import.meta.url),sha256:sha256(fs.readFileSync(fileURLToPath(import.meta.url)))}];
  f.session.save(state);const bytes=fs.readFileSync(f.session.file);
  await assert.rejects(f.session.repairUnpublishedCandidate('original-complete-plan'),/outside|boundary/i);
  assert.deepEqual(fs.readFileSync(f.session.file),bytes);
});
test('unpublished repair refuses a linked archive directory without following it',async t=>{
  const f=await fixture(t),outside=path.join(f.directory,'other-data'),link=path.join(f.gate,'unpublished-repairs');
  fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'protected.txt'),'must remain');
  fs.symlinkSync(outside,link,'junction');
  try{
    const bytes=fs.readFileSync(f.session.file);
    await assert.rejects(f.session.repairUnpublishedCandidate('original-complete-plan'),/link/i);
    assert.deepEqual(fs.readFileSync(f.session.file),bytes);
    assert.equal(fs.readFileSync(path.join(outside,'protected.txt'),'utf8'),'must remain');
  }finally{fs.unlinkSync(link);}
});
test('unpublished repair refuses linked raw evidence and preserves the link target',async t=>{
  const f=await fixture(t),rawBytes=fs.readFileSync(f.raw);
  fs.unlinkSync(f.raw);fs.symlinkSync(f.receipt,f.raw,'file');
  try{
    const bytes=fs.readFileSync(f.session.file),targetBytes=fs.readFileSync(f.receipt);
    await assert.rejects(f.session.repairUnpublishedCandidate('original-complete-plan'),/link/i);
    assert.deepEqual(fs.readFileSync(f.session.file),bytes);
    assert.deepEqual(fs.readFileSync(f.receipt),targetBytes);
  }finally{fs.unlinkSync(f.raw);fs.writeFileSync(f.raw,rawBytes);}
});

test('archival verifier reads the exact original TRX, TAP, plan and candidate without trusting repaired source',async t=>{
  const directory=createReleaseScratch(area);t.after(()=>cleanupReleaseScratch(directory));
  const gate=path.join(directory,'gate');fs.mkdirSync(gate);
  const write=(name,value)=>{const file=path.join(gate,name);fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value));return file;};
  const fingerprint=file=>({file,sha256:sha256(fs.readFileSync(file))});
  const sourceHead='a'.repeat(40),files=Object.fromEntries(nodeRoots.map((name,index)=>[name+'/fixture-'+index+'.test.mjs',sha256('old-source-'+index)]));
  const candidate=write('candidate.json',{scope:'PlatformRelease',sourceHead,files});
  const trx=write('microi-platform.trx','<TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010"><Results><UnitTestResult testName="Archive fixture" outcome="Passed"/></Results><ResultSummary outcome="Completed"><Counters total="1" passed="1" executed="1" failed="0" notExecuted="0"/></ResultSummary></TestRun>');
  const groups=nodeRoots.map((name,index)=>({root:name,scope:'RegularPlatform',files:[Object.keys(files)[index]],notApplicable:[],tests:2,pass:2,fail:0,cancelled:0,skipped:0,todo:0}));
  const report=write('node-regressions.json',groups),taps=[];
  for(const group of groups){
    const file=regressionLogFile(gate,group.root);
    fs.writeFileSync(file,'TAP version 13\n# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n');
    taps.push({...fingerprint(file),scope:group.scope,notApplicable:group.notApplicable});
  }
  const receipt={schemaVersion:1,scope:'PlatformRelease',filter:'Category!=FullStack',
    dotnet:{trxFile:trx,trxSha256:fingerprint(trx).sha256,tests:1,passed:1,failed:0,skipped:0},
    node:{reportFile:report,reportSha256:fingerprint(report).sha256,groups:groups.length,tests:groups.length*2,passed:groups.length*2,failed:0,skipped:0}};
  const tests=write('platform-release-tests.json',receipt),plan=write('plan.json',{schemaVersion:1,scope:'PlatformRelease',
    sourceHead,candidateManifest:fingerprint(candidate),filter:receipt.filter});
  const summary=validatePlatformReleaseSummary(receipt,readAuthoritativeTrx(trx),groups);
  const result={schemaVersion:1,accepted:true,sourceHead,candidateManifest:fingerprint(candidate),...summary,
    testReceipt:fingerprint(tests),planReceipt:fingerprint(plan),dotnet:fingerprint(trx),
    node:{...fingerprint(report),tapReceipts:taps}};
  const resultFile=write('platform-release-result.json',result),options={root:directory,gateDir:gate};
  const checked=inspectArchivedPlatformReleaseEvidence(resultFile,candidate,options);
  assert.equal(checked.files.length,6+groups.length);
  assert.ok(checked.files.every(row=>row.sha256===fingerprint(row.file).sha256));
  fs.writeFileSync(path.join(directory,'changed-source.cs'),'repaired current source');
  assert.deepEqual(inspectArchivedPlatformReleaseEvidence(resultFile,candidate,options),checked);
  for(const file of [trx,plan,report,tests,taps[0].file,candidate]){
    const original=fs.readFileSync(file);fs.appendFileSync(file,' ');
    assert.throws(()=>inspectArchivedPlatformReleaseEvidence(resultFile,candidate,options),/changed|candidate|mismatch/i);
    fs.writeFileSync(file,original);
  }
  const external=fileURLToPath(import.meta.url);
  result.node={...result.node,file:external};write('platform-release-result.json',result);
  assert.throws(()=>inspectArchivedPlatformReleaseEvidence(resultFile,candidate,options),/identity|boundary|mismatch/i);
  result.node={...fingerprint(report),tapReceipts:taps};write('platform-release-result.json',result);
  const session=new ReleaseSession(path.join(gate,'session.json'),{root:directory,verifyTests:async()=>{}});
  session.init(directory,'9.1.9',1794838923,path.join(gate,'timing.jsonl'),gate,'original-plan');
  session.bind(candidate,'9.1.9');await session.seal('tests',[resultFile]);
  await session.repairUnpublishedCandidate('original-plan');
  const state=session.load(),manifest=JSON.parse(fs.readFileSync(state.unpublishedRepairs[0].archive.file));
  fs.appendFileSync(trx,'original source evidence is superseded');
  assert.deepEqual(session.load(),state,'archived TRX must remain independently verifiable when the original result directory changes');
  fs.appendFileSync(manifest.files.find(row=>row.source===trx).archived.file,'changed archive');
  assert.throws(()=>session.load(),/archive|repair|changed/i);
});
for (const args of [
  ['--repair-unpublished-candidate'],
  ['--resume=/original/session.json','--repair-unpublished-candidate','--refreeze-unaccepted-candidate'],
  ['--resume=/original/session.json','--repair-unpublished-candidate','--retarget-unaccepted-version=9.2.0'],
  ['--resume=/original/session.json','--repair-unpublished-candidate','--rotate-nuget-credential=old.dpapi','--credential-control-proof=proof.json'],
  ['--resume=/original/session.json','--repair-unpublished-candidate','--credential-control-proof=proof.json'],
  ['--resume=/original/session.json','--repair-unpublished-candidate','--credential-recovery-dry-run'],
  ['--resume=/original/session.json','--repair-unpublished-candidate','--repair-nuget-resume=proof.json'],
  ['--resume=/original/session.json','--repair-unpublished-candidate','--release-version=9.2.0'],
])test('actual parser rejects unpublished repair without exclusive original resume: '+args.join(' '),()=>{
  const policy=entry.slice(entry.indexOf('MICROI_FULL_ONLY=false'),entry.indexOf('# 从交互选项完成开始计时'));
  const result=spawnSync(bash,['--noprofile','--norc','-s','--',...args],{cwd:root,encoding:'utf8',timeout:15000,input:policy+'\necho INVALID_ACCEPTED\n'});
  assert.equal(result.status,1,result.stdout+result.stderr);
  assert.doesNotMatch(result.stdout,/INVALID_ACCEPTED/);
});
test('actual parser permits only the DPAPI snapshot with unpublished repair',()=>{
  const policy=entry.slice(entry.indexOf('MICROI_FULL_ONLY=false'),entry.indexOf('# 从交互选项完成开始计时'));
  const result=spawnSync(bash,['--noprofile','--norc','-s','--',
    '--resume=/original/session.json','--repair-unpublished-candidate','--rotate-nuget-credential=old.dpapi'],
  {cwd:root,encoding:'utf8',timeout:15000,input:policy+'\necho ACCEPTED\n'});
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert.match(result.stdout,/ACCEPTED/);
});
test('actual native unpublished repair locks before archival and calls the new session operation',()=>{
  const start=entry.indexOf('        if [ "$MICROI_RELEASE_REPAIR_UNPUBLISHED" = true ]; then');
  const end=entry.indexOf('\n        fi',start)+11;
  assert.ok(start>=0&&end>start,'explicit native recovery branch is missing');
  const result=spawnSync(bash,['--noprofile','--norc','-s'],{cwd:root,encoding:'utf8',timeout:15000,input:[
    'set -e', 'MICROI_RELEASE_REPAIR_UNPUBLISHED=true',
    'MICROI_RELEASE_SESSION_TOOL=session-tool; MICROI_RELEASE_SESSION=original-session; _session_plan=original-plan',
    'acquire_workspace_lock(){ echo LOCK; }',
    'node(){ printf "OP:%s\\n" "$*"; }',
    'print_fail(){ echo "$*" >&2; exit 7; }; print_warning(){ :; }',
    '_resume_candidate=old-candidate',entry.slice(start,end),'printf "CANDIDATE=%s\\n" "$_resume_candidate"',
  ].join('\n')});
  assert.equal(result.status,0,result.stderr);
  assert.ok(result.stdout.indexOf('LOCK')<result.stdout.indexOf('OP:'));
  assert.match(result.stdout,/repair-unpublished-candidate original-session original-plan/);
  assert.match(result.stdout,/CANDIDATE=\s*$/);
});
