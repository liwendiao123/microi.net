import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { acquireReleaseLock, releaseReleaseLock, assertReleaseAvailable, inspectLocks } from '../../tools/release-lock.mjs';
import { verifyReleaseCoordination, verifyReleaseUpstreams } from '../../tools/release-coordination.mjs';

const tool = fileURLToPath(new URL('../../tools/release-lock.mjs', import.meta.url));
const manager = fileURLToPath(new URL('../../tools/Microi.LocalProcessManager.ps1', import.meta.url));
const token = 'test-owner-0000000000000001';
// Windows 的 PATH 可能先找到 WSL bash；此门禁必须执行正式发布所用的 Git Bash。
const gitExec = process.platform === 'win32' ? execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim() : '';
const bash = process.platform === 'win32' ? path.resolve(gitExec, '../../..', 'bin/bash.exe') : 'bash';
if (process.platform === 'win32') assert.ok(fs.existsSync(bash), 'The release regression requires the actual Git Bash executable.');
function fixture() { return fs.mkdtempSync(path.join(os.tmpdir(), 'microi-lock-domain-')); }
function owner(root, name, text) {
    const lock = path.join(root, '.tmp/microi-process-state', name);
    fs.mkdirSync(lock, {recursive:true}); fs.writeFileSync(path.join(lock, 'owner.env'), text); return lock;
}
function withFixture(fn) { const root=fixture(); try { fn(root); } finally { fs.rmSync(root,{recursive:true,force:true}); } }

test('the real release command wrapper rejects uploads when the shared batch gate fails', () => {
    const source = fs.readFileSync(new URL('../../../Microi一键编译发布.sh', import.meta.url), 'utf8');
    const wrapper = source.match(/^run_release_command\(\) \{\r?\n[\s\S]*?^}/m)?.[0];
    assert.ok(wrapper);
    const result = spawnSync(bash, ['-c', [
        'MICROI_RELEASE_DEADLINE=""',
        'verify_release_coordination(){ printf "guard=%s\\n" "$*"; return 1; }',
        'docker(){ printf "docker=%s\\n" "$*"; }',
        'node(){ printf "node=%s\\n" "$*"; }',
        wrapper,
        'run_release_command docker inspect sample',
        'run_release_command docker push sample || echo refused-docker',
        'run_release_command node Microi.Server/tools/secure-nuget-push.mjs push sample || echo refused-nuget',
        'run_release_command node Microi.Server/OfficialApplications/Resource/refresh-resources.mjs --publish || echo refused-resources',
    ].join('\n')], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split(/\r?\n/), [
        'docker=inspect sample', 'guard=--upstreams', 'refused-docker', 'guard=', 'refused-nuget',
        'guard=--upstreams', 'refused-resources',
    ]);
});

test('worktrees share channel locks and refuse unpublished task changes before release', () => withFixture(root => {
    const primary = path.join(root, 'source');
    const candidate = path.join(root, 'candidate');
    fs.mkdirSync(primary);
    const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
    git(primary, 'init', '-q');
    git(primary, '-c', 'user.name=Release Test', '-c', 'user.email=release@example.test', 'commit', '-q', '--allow-empty', '-m', 'base');
    git(primary, 'worktree', 'add', '-q', '--detach', candidate, 'HEAD');
    const lock = acquireReleaseLock(primary, 'website', process.pid, token);
    assert.throws(() => acquireReleaseLock(candidate, 'website', process.pid, token + 'candidate'), /被占用/);
    releaseReleaseLock(primary, 'website', process.pid, lock.token);
    const shared = path.join(primary, '.tmp/microi-release-coordination');
    const proofs = path.join(shared, 'proofs');
    fs.mkdirSync(proofs, { recursive: true });
    const filename = 'homepage.json';
    const bytes = JSON.stringify({ state: 'validated-local', channels: ['docs'] });
    fs.writeFileSync(path.join(shared, filename), bytes);
    assert.throws(() => verifyReleaseCoordination(candidate, ['docs']), /尚无当前记录的合入证明/);
    assert.deepEqual(verifyReleaseCoordination(candidate, ['api']), []);
    git(primary, '-c', 'user.name=Release Test', '-c', 'user.email=release@example.test', 'commit', '-q', '--allow-empty', '-m', 'integrate homepage');
    const commit = git(primary, 'rev-parse', 'HEAD');
    const recordSha256 = createHash('sha256').update(bytes).digest('hex');
    fs.writeFileSync(path.join(proofs, 'included.json'), JSON.stringify({ [filename]: { recordSha256, commits: { '.': commit } } }));
    assert.throws(() => verifyReleaseCoordination(candidate, ['docs']), /发布候选未合入/);
    git(candidate, 'merge', '--ff-only', commit);
    assert.deepEqual(verifyReleaseCoordination(candidate, ['docs']), [filename]);
    const activeBytes = JSON.stringify({ state: 'testing', channels: ['docs'] });
    fs.writeFileSync(path.join(shared, filename), activeBytes);
    fs.writeFileSync(path.join(proofs, 'included.json'), JSON.stringify({
        [filename]: { recordSha256: createHash('sha256').update(activeBytes).digest('hex'), commits: { '.': commit } },
    }));
    assert.throws(() => verifyReleaseCoordination(candidate, ['docs']), /尚未完成验收/);
    fs.writeFileSync(path.join(shared, filename), bytes);
    fs.appendFileSync(path.join(shared, filename), '\n');
    assert.throws(() => verifyReleaseCoordination(candidate, ['docs']), /尚无当前记录的合入证明/);
}));

test('one reviewed task started after freezing is deferred for this session only', () => withFixture(root => {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
    git('init', '-q');
    const gateDir = path.join(root, '.tmp', 'microi-release-gate');
    const shared = path.join(root, '.tmp', 'microi-release-coordination');
    fs.mkdirSync(gateDir, { recursive: true });
    fs.mkdirSync(path.join(shared, 'proofs'), { recursive: true });
    const file = path.join(shared, 'late-form-change.json');
    const task = { state: 'source-verified-local', releaseAuthorized: false };
    const digest = data => createHash('sha256').update(data).digest('hex');
    const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
    write(file, task);
    const snapshot = path.join(gateDir, 'candidate.json');
    const sessionFile = path.join(gateDir, 'session.json');
    write(snapshot, { capturedAt: '2026-01-01T00:01:00Z' });
    const session = {
        schema: 'microi.release.session.v1', root: fs.realpathSync(root), gateDir,
        version: '1.2.3', started: 1767225600, planHash: digest('plan'),
        candidate: { file: snapshot, sha256: digest(fs.readFileSync(snapshot)) },
    };
    write(sessionFile, session);
    assert.throws(() => verifyReleaseCoordination(root, ['api'], sessionFile), /尚未完成验收/);
    const review = {
        schema: 'microi.release.next-batch-review.v1', session: path.basename(sessionFile),
        version: session.version, started: session.started, planHash: session.planHash,
        originalCandidateSha256: session.candidate.sha256,
        tasks: [{
            record: path.basename(file), recordSha256: digest(fs.readFileSync(file)),
            startedAt: '2026-01-01T00:02:00Z', evidence: 'Independently reviewed late task',
        }],
    };
    const reviewFile = `${sessionFile}.next-batch.json`;
    write(reviewFile, review);
    assert.deepEqual(verifyReleaseCoordination(root, ['api'], sessionFile), []);
    assert.throws(() => verifyReleaseCoordination(root, ['api']), /尚未完成验收/);
    const another = path.join(shared, 'same-batch.json');
    write(another, { state: 'development' });
    assert.throws(() => verifyReleaseCoordination(root, ['api'], sessionFile), /same-batch\.json/);
    fs.unlinkSync(another);
    write(file, { ...task, releaseAuthorized: true });
    assert.throws(() => verifyReleaseCoordination(root, ['api'], sessionFile), /尚未完成验收/);
    write(file, task);
    write(path.join(shared, 'proofs', 'included.json'), { [path.basename(file)]: {} });
    assert.throws(() => verifyReleaseCoordination(root, ['api'], sessionFile), /尚未完成验收/);
    fs.unlinkSync(path.join(shared, 'proofs', 'included.json'));
    write(reviewFile, { ...review, version: '1.2.4' });
    assert.throws(() => verifyReleaseCoordination(root, ['api'], sessionFile), /不属于当前发布会话/);
    write(reviewFile, { ...review, tasks: [{ ...review.tasks[0], startedAt: '2026-01-01T00:00:59Z' }] });
    assert.throws(() => verifyReleaseCoordination(root, ['api'], sessionFile), /冻结后启动证据/);
}));

test('release reads the configured live upstream even when the tracking ref has not been refreshed', async t => {
    const root = fixture();
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const remote = path.join(root, 'remote');
    const primary = path.join(root, 'source');
    const candidate = path.join(root, 'candidate');
    fs.mkdirSync(remote);
    const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
    const commit = (cwd, message) => git(cwd, '-c', 'user.name=Release Test', '-c', 'user.email=release@example.test',
        'commit', '-q', '--allow-empty', '-m', message);
    git(remote, 'init', '-q', '-b', 'master');
    commit(remote, 'published baseline');
    git(root, 'clone', '-q', remote, primary);
    git(primary, 'worktree', 'add', '-q', '--detach', candidate, 'HEAD');
    await verifyReleaseUpstreams(candidate, ['docs']);
    const tipsTool = fileURLToPath(new URL('../../tools/release-coordination.mjs', import.meta.url));
    const checkTips = () => spawnSync(process.execPath, [tipsTool, candidate, 'docs', '--upstream-tips'], { encoding: 'utf8', windowsHide: true });
    assert.equal(checkTips().status, 0);
    commit(remote, 'next official change');
    assert.equal(git(primary, 'rev-parse', 'origin/master'), git(candidate, 'rev-parse', 'HEAD'));
    await assert.rejects(verifyReleaseUpstreams(candidate, ['docs']), /发布候选未合入/);
    const drift = checkTips();
    assert.equal(drift.status, 1);
    assert.match(drift.stderr, /发布候选未合入/);
    git(primary, 'fetch', '-q', 'origin');
    git(candidate, 'merge', '--ff-only', 'origin/master');
    await verifyReleaseUpstreams(candidate, ['docs']);
});

test('API, PC, website and Agent own independent live locks concurrently; same scope remains exclusive', () => withFixture(root => {
    const scopes=['api','pc','website','agent'];
    const locks=scopes.map((scope,i)=>acquireReleaseLock(root,scope,process.pid,token+i));
    assert.equal(inspectLocks(root).filter(row=>row.exists).length,4);
    for(const scope of scopes){
        assert.throws(()=>acquireReleaseLock(root,scope,process.pid,token+'9'),/被占用/);
        assertReleaseAvailable(root,scope,locks.find(lock=>lock.domain===scope).token);
    }
    releaseReleaseLock(root,'website',process.pid,locks[2].token);
    assertReleaseAvailable(root,'website');
    for(const scope of ['api','pc','agent'])assert.throws(()=>assertReleaseAvailable(root,scope),/被占用/);
    for(const lock of locks.filter(lock=>lock.domain!=='website'))releaseReleaseLock(root,lock.domain,process.pid,lock.token);
}));
test('API service starts are blocked by API release, and only its preparation token is exempt',()=>withFixture(root=>{
    acquireReleaseLock(root,'api',process.pid,token);
    assert.throws(()=>assertReleaseAvailable(root,'api'),/被占用/);
    assert.throws(()=>assertReleaseAvailable(root,'api','incorrect'),/被占用/);
    assertReleaseAvailable(root,'api',token);
    assertReleaseAvailable(root,'agent');
}));
test('unknown live legacy lock still protects every domain',()=>withFixture(root=>{
    owner(root,'release.lock',`pid=${process.pid}\nworkspace=${root}\n`);
    for(const domain of ['api','pc','website','agent']) assert.throws(()=>assertReleaseAvailable(root,domain),/被占用/);
}));
test('an Agent label without a verified live Agent command never bypasses legacy protection',()=>withFixture(root=>{
    owner(root,'release.lock',`pid=${process.pid}\nworkspace=${root}\ntask=agent-forged-label\n`);
    assert.throws(()=>assertReleaseAvailable(root,'api'),/被占用/);
}));
test('missing legacy owner remains blocked rather than deleting an initializing lock',()=>withFixture(root=>{
    fs.mkdirSync(path.join(root,'.tmp/microi-process-state/release.lock'),{recursive:true});
    assert.throws(()=>acquireReleaseLock(root,'api',process.pid,token),/被占用/);
}));
test('release refuses another token or PID and preserves the exact original owner',()=>withFixture(root=>{
    const lock=acquireReleaseLock(root,'api',process.pid,token);
    const before=fs.readFileSync(path.join(lock.path,'owner.env'),'utf8');
    assert.throws(()=>releaseReleaseLock(root,'api',process.pid,'wrong'),/只能释放/);
    assert.throws(()=>releaseReleaseLock(root,'api',process.pid+1,token),/只能释放/);
    assert.equal(fs.readFileSync(path.join(lock.path,'owner.env'),'utf8'),before);
    assert.equal(releaseReleaseLock(root,'api',process.pid,token),true);
    assert.equal(releaseReleaseLock(root,'api',process.pid,token),false);
}));
test('invalid domains cannot escape the state directory',()=>withFixture(root=>{
    for(const domain of ['../foreign','legacy','platform',''])assert.throws(()=>acquireReleaseLock(root,domain,process.pid,token),/范围/);
}));
test('dead domain and legacy locks recover without touching other live domain owner',()=>withFixture(root=>{
    const gone=spawnSync(process.execPath,['-e','process.exit(0)']);assert.equal(gone.status,0);
    owner(root,'release.lock',`pid=${gone.pid}\nworkspace=${root}\n`);
    owner(root,'api-release.lock',`pid=${gone.pid}\ndomain=platform\n`);
    const agent=acquireReleaseLock(root,'agent',process.pid,token);
    acquireReleaseLock(root,'api',process.pid,token+'2');
    assert.ok(fs.existsSync(agent.path));assert.ok(!fs.existsSync(path.join(root,'.tmp/microi-process-state/release.lock')));
}));
test('dead lock with unexpected files fails closed without recursively deleting files',()=>withFixture(root=>{
    const gone=spawnSync(process.execPath,['-e','process.exit(0)']);
    const lock=owner(root,'api-release.lock',`pid=${gone.pid}\n`);fs.writeFileSync(path.join(lock,'foreign.txt'),'retain');
    assert.throws(()=>acquireReleaseLock(root,'api',process.pid,token),/未知文件/);
    assert.equal(fs.readFileSync(path.join(lock,'foreign.txt'),'utf8'),'retain');
}));
test('actual legacy Agent subprocess is recognized; API proceeds without modifying its lock',async()=>{
    const root=fixture();const script=path.join(root,'.tmp/agent-test/run-release.py');
    fs.mkdirSync(path.dirname(script),{recursive:true});fs.writeFileSync(script,'setInterval(()=>{},1000);');
    const child=spawn(process.execPath,[script],{stdio:'ignore'});
    try{
        await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
        const lock=owner(root,'release.lock',`pid=${child.pid}\nworkspace=${root}\ntask=agent-test-release\n`);
        const original=fs.readFileSync(path.join(lock,'owner.env'),'utf8');
        // 原实现只看目录存在，必然阻塞；新实现读取真实进程所属的发布范围。
        assert.ok(fs.existsSync(lock));assertReleaseAvailable(root,'api');
        acquireReleaseLock(root,'api',process.pid,token);
        assert.throws(()=>assertReleaseAvailable(root,'agent'),/被占用/);
        assert.equal(fs.readFileSync(path.join(lock,'owner.env'),'utf8'),original);
    }finally{child.kill();await new Promise(resolve=>child.once('exit',resolve));fs.rmSync(root,{recursive:true,force:true});}
});
for (const sameCwd of [true,false]) test('relative legacy Agent Python build entry requires its actual workspace cwd: '+sameCwd,async()=>{
    const root=fixture(), foreign=fixture(), cwd=sameCwd?root:foreign;
    const relative='.tmp/agent-test/build-windows-under-transfer.py',script=path.join(cwd,relative);
    fs.mkdirSync(path.dirname(script),{recursive:true});fs.writeFileSync(script,'setInterval(()=>{},1000);');
    const child=spawn(process.execPath,[relative],{cwd,stdio:'ignore'});
    try {
        await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
        const lock=owner(root,'release.lock',`pid=${child.pid}\nworkspace=${root}\ntask=agent-test-release\n`);
        const before=fs.readFileSync(path.join(lock,'owner.env'),'utf8');
        if(sameCwd && process.platform!=='win32')assertReleaseAvailable(root,'api');
        else assert.throws(()=>assertReleaseAvailable(root,'api'),/被占用/);
        assert.throws(()=>assertReleaseAvailable(root,'agent'),/被占用/);
        assert.equal(fs.readFileSync(path.join(lock,'owner.env'),'utf8'),before);
    }finally{child.kill();await new Promise(resolve=>child.once('exit',resolve));fs.rmSync(root,{recursive:true,force:true});fs.rmSync(foreign,{recursive:true,force:true});}
});
test('actual CLI blocks API restart but permits Agent under an API lock',()=>withFixture(root=>{
    acquireReleaseLock(root,'api',process.pid,token);
    const blocked=spawnSync(process.execPath,[tool,'assert','api',root],{encoding:'utf8'});
    assert.equal(blocked.status,1);assert.match(blocked.stderr,/被占用/);
    assert.equal(spawnSync(process.execPath,[tool,'assert','agent',root]).status,0);
}));
test('actual process manager service guard follows the same domain rules without stopping processes',()=>withFixture(root=>{
    let binary;
    for(const value of [process.env.MICROI_TEST_POWERSHELL,'pwsh','powershell'].filter(Boolean)) {
        const probe=spawnSync(value,['-NoProfile','-Command','$PSVersionTable.PSVersion.ToString()'],{encoding:'utf8',timeout:10000});
        if(probe.error?.code==='ENOENT')continue;assert.ifError(probe.error);assert.equal(probe.status,0,probe.stderr);binary=value;break;
    }
    assert.ok(binary,'PowerShell is required; this regression never skips.');
    const run=(scope='all')=>spawnSync(binary,['-NoProfile','-File',manager,'-Action','AssertServiceStart','-WorkspaceRoot',root,'-ReleaseScope',scope],{encoding:'utf8',timeout:15000});
    acquireReleaseLock(root,'agent',process.pid,token);assert.equal(run().status,0);
    acquireReleaseLock(root,'api',process.pid,token+'2');const blocked=run();assert.equal(blocked.status,1);assert.match(blocked.stderr,/api 发布/);
    assert.equal(run('pc').status,0);assert.equal(run('api').status,1);
    acquireReleaseLock(root,'website',process.pid,token+'3');assert.equal(run('pc').status,0);
}));

test('actual Bash combined release functions release their original workspace lock after changing directories',()=>withFixture(root=>{
    const original=fs.readFileSync(fileURLToPath(new URL('../../../Microi一键编译发布.sh',import.meta.url)),'utf8');
    const start=original.indexOf('release_workspace_lock() {');const end=original.indexOf('\nprepare_release_workspace()',start);
    const target=path.join(root,'Microi.Server/tools');fs.mkdirSync(target,{recursive:true});fs.copyFileSync(tool,path.join(target,'release-lock.mjs'));
    const run=spawnSync(bash,['-c',`set -e; print_info(){ :; }; print_fail(){ exit 1; }; MICROI_RELEASE_LOCK_HELD=false; ${original.slice(start,end)}
BUILD_BACKEND=true; BUILD_CLIENT=true; PUBLISH_DOC=true; MICROI_FULL_ONLY=false; SELECTED_API_PLANS=(); SELECTED_CLIENT_PLANS=(); acquire_workspace_lock; cd /; release_workspace_lock`],{cwd:root,encoding:'utf8',timeout:15000});
    assert.equal(run.status,0,run.stderr);for(const scope of ['api','pc','website'])assert.ok(!fs.existsSync(path.join(root,'.tmp/microi-process-state/'+scope+'-release.lock')));
}));
for (const entry of ['--microi-agent','--microi-code']) test(`actual Agent entry ${entry} uses only its domain and releases its lock when the desktop build fails`,()=>withFixture(root=>{
    const original=fileURLToPath(new URL('../../../Microi一键编译发布.sh',import.meta.url));
    fs.copyFileSync(original,path.join(root,'publish.sh'));
    const target=path.join(root,'Microi.Server/tools');fs.mkdirSync(target,{recursive:true});fs.copyFileSync(tool,path.join(target,'release-lock.mjs'));
    fs.mkdirSync(path.join(root,'Microi.Agent/apps/official-desktop'),{recursive:true});fs.writeFileSync(path.join(root,'Microi.Agent/apps/official-desktop/package.json'),'{}');
    fs.writeFileSync(path.join(root,'Microi.Agent/一键打包Mac.sh'),'#!/bin/bash\nnode Microi.Server/tools/release-lock.mjs status platform "$PWD" >/dev/null\nexit 7\n');
    acquireReleaseLock(root,'api',process.pid,token);
    const run=spawnSync(bash,[path.join(root,'publish.sh'),entry,'--mac'],{cwd:root,encoding:'utf8',timeout:15000});
    assert.equal(run.status,7,run.stderr);assert.ok(!fs.existsSync(path.join(root,'.tmp/microi-process-state/agent-release.lock')),run.stdout+run.stderr);
    assert.ok(fs.existsSync(path.join(root,'.tmp/microi-process-state/api-release.lock')));
}));

test('unknown old platform lock protects API, PC and website while Agent remains independent',()=>withFixture(root=>{
    owner(root,'platform-release.lock',`pid=${process.pid}\nworkspace=${root}\ndomain=platform\n`);
    for(const scope of ['api','pc','website'])assert.throws(()=>assertReleaseAvailable(root,scope),/被占用/);
    assertReleaseAvailable(root,'agent');
}));
test('verified old API hotfix process permits PC and website without changing its original lock',async()=>{
    const root=fixture(),script=path.join(root,'Microi一键编译发布.sh');
    fs.writeFileSync(script,'setInterval(()=>{},1000);');
    const child=spawn(process.execPath,[script,'--docker-only-hotfix'],{cwd:root,stdio:'ignore'});
    try{
        await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
        const lock=owner(root,'platform-release.lock',`pid=${child.pid}\nworkspace=${root}\ndomain=platform\n`);
        const before=fs.readFileSync(path.join(lock,'owner.env'),'utf8');
        assert.throws(()=>assertReleaseAvailable(root,'api'),/被占用/);
        for(const scope of ['pc','website','agent'])assertReleaseAvailable(root,scope);
        assert.equal(fs.readFileSync(path.join(lock,'owner.env'),'utf8'),before);
    }finally{child.kill();await new Promise(resolve=>child.once('exit',resolve));fs.rmSync(root,{recursive:true,force:true});}
});
test('combined Bash acquisition failure releases only locks obtained by that invocation',()=>withFixture(root=>{
    const original=fs.readFileSync(fileURLToPath(new URL('../../../Microi一键编译发布.sh',import.meta.url)),'utf8');
    const start=original.indexOf('release_workspace_lock() {'),end=original.indexOf('\nprepare_release_workspace()',start);
    const target=path.join(root,'Microi.Server/tools');fs.mkdirSync(target,{recursive:true});fs.copyFileSync(tool,path.join(target,'release-lock.mjs'));
    const pc=acquireReleaseLock(root,'pc',process.pid,token);
    const before=fs.readFileSync(path.join(pc.path,'owner.env'),'utf8');
    const run=spawnSync(bash,['-c',`set -e; print_info(){ :; }; print_fail(){ exit 1; }; MICROI_RELEASE_LOCK_HELD=false; ${original.slice(start,end)}
BUILD_BACKEND=true; BUILD_CLIENT=true; PUBLISH_DOC=false; MICROI_FULL_ONLY=false; SELECTED_API_PLANS=(); SELECTED_CLIENT_PLANS=(); acquire_workspace_lock`],{cwd:root,encoding:'utf8',timeout:15000});
    assert.equal(run.status,1);assert.ok(!fs.existsSync(path.join(root,'.tmp/microi-process-state/api-release.lock')));
    assert.equal(fs.readFileSync(path.join(pc.path,'owner.env'),'utf8'),before);
}));

for(const [scope,flags] of [
    ['api','BUILD_BACKEND=true; BUILD_CLIENT=false; PUBLISH_DOC=false'],
    ['pc','BUILD_BACKEND=false; BUILD_CLIENT=true; PUBLISH_DOC=false'],
    ['website','BUILD_BACKEND=false; BUILD_CLIENT=false; PUBLISH_DOC=true']
])test('actual Bash single '+scope+' release acquires only its selected scope',()=>withFixture(root=>{
    const original=fs.readFileSync(fileURLToPath(new URL('../../../Microi一键编译发布.sh',import.meta.url)),'utf8');
    const start=original.indexOf('release_workspace_lock() {'),end=original.indexOf('\nprepare_release_workspace()',start);
    const target=path.join(root,'Microi.Server/tools');fs.mkdirSync(target,{recursive:true});fs.copyFileSync(tool,path.join(target,'release-lock.mjs'));
    const run=spawnSync(bash,['-c',`set -e; print_info(){ :; }; print_fail(){ exit 1; }; MICROI_RELEASE_LOCK_HELD=false; ${original.slice(start,end)}
${flags}; MICROI_FULL_ONLY=false; SELECTED_API_PLANS=(); SELECTED_CLIENT_PLANS=(); acquire_workspace_lock
node Microi.Server/tools/release-lock.mjs status ${scope} "$PWD"
release_workspace_lock`],{cwd:root,encoding:'utf8',timeout:15000});
    assert.equal(run.status,0,run.stderr);
    const active=JSON.parse(run.stdout.split('\n').find(line=>line.startsWith('['))).filter(lock=>lock.exists);
    assert.deepEqual(active.map(lock=>lock.domain),[scope]);
    assert.equal(active[0].running,true,'The actual shell owner must remain live in the native Node PID namespace.');
}));
