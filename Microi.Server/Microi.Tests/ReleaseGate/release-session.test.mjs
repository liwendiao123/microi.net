import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import {ReleaseSession,replaceSessionFile} from '../../tools/release-session.mjs';
import {createReleaseScratch, cleanupReleaseScratch} from '../../tools/release-scratch.mjs';
import {credentialControlPaths,credentialControlTests,sha256,fileProof,originalSessionBinding,verifyControlProof,recoveryCounters} from '../../tools/release-control-proof.mjs';
import {controlChanges,compareCredentialConfig} from '../../tools/release-credential-recovery.mjs';
import {changedCandidate,changedReleaseCandidate} from '../../tools/release-candidate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const area = path.join(root, '.tmp/release-resume-hardening-20261026/fixtures');
fs.mkdirSync(area, {recursive: true});
const gitPath = process.platform === 'win32' ? execFileSync('git', ['--exec-path'], {encoding: 'utf8'}).trim() : '';
const bashPath = process.platform === 'win32' ? path.resolve(gitPath, '../../..', 'bin/bash.exe') : 'bash';
const entrySource = fs.readFileSync(path.join(root, 'Microi一键编译发布.sh'), 'utf8');
function bashRun(body) {
  const result = spawnSync(bashPath, ['--noprofile', '--norc', '-s'], {cwd: root, encoding: 'utf8', timeout: 15000, input: 'set -e\nset -o pipefail\n' + body});
  assert.ifError(result.error); return result;
}
function fixture(t, adapters = {}, candidateFiles = {a: 'a'}) {
  const directory = createReleaseScratch(area);
  t.after(() => cleanupReleaseScratch(directory));
  const gate = path.join(directory, 'gate'); fs.mkdirSync(gate);
  const candidate = path.join(gate, 'candidate.json');
  fs.writeFileSync(candidate, JSON.stringify({scope: 'PlatformRelease', files: candidateFiles, sourceHead: 'a'.repeat(40)}));
  const session = new ReleaseSession(path.join(gate, 'session.json'), {root: directory, ...adapters});
  session.init(directory, '8.7.3', 1792959990, path.join(gate, 'timing.jsonl'), gate, 'all-channels');
  session.bind(candidate, '8.7.3');
  return {directory, gate, candidate, session};
}

test('unaccepted failed candidate can be archived without resetting version, plan, start or evidence', t => {
  const {session,candidate,gate}=fixture(t);
  const before=session.load(), bytes=fs.readFileSync(candidate);
  session.invalidateUnacceptedCandidate();
  const after=session.load();
  for(const key of ['version','started','planHash','timingFile','gateDir'])assert.equal(after[key],before[key]);
  assert.deepEqual(after.stages,{});assert.equal(after.candidate,undefined);
  assert.deepEqual(after.candidateHistory[0].candidate,before.candidate);
  assert.deepEqual(fs.readFileSync(candidate),bytes);
  const next=path.join(gate,'next.json');fs.writeFileSync(next,JSON.stringify({scope:'PlatformRelease',files:{a:'b'}}));
  session.bind(next,before.version);assert.equal(session.load().candidate.file,next);
});
test('unaccepted candidate reset refuses altered original evidence',t=>{
  const {session,candidate}=fixture(t);const before=session.load();
  fs.appendFileSync(candidate,' ');
  assert.throws(()=>session.invalidateUnacceptedCandidate(),/Original candidate evidence changed/);
  assert.deepEqual(session.load(),before);
});
test('unaccepted candidate reset refuses every sealed stage including already accepted channels',async t=>{
  for(const key of ['tests','resources','client','backend','docs','nuget:Microi.Core.8.7.3.nupkg','docker:registry/api:8.7.3']) {
    const {session}=fixture(t);const state=session.load();
    state.stages[key]={completedAt:new Date().toISOString(),files:[]};session.save(state);
    assert.throws(()=>session.invalidateUnacceptedCandidate(),/Accepted release stages/);
    assert.deepEqual(session.load(),state);
  }
});
test('session replacement retries transient Windows sharing errors without deleting the destination',()=>{
  let calls=0;const waits=[];
  replaceSessionFile('owned.tmp','session.json',{platform:'win32',wait:n=>waits.push(n),rename:(a,b)=>{
    assert.equal(a,'owned.tmp');assert.equal(b,'session.json');
    if(++calls<3)throw Object.assign(Error('shared'),{code:'EPERM'});
  }});
  assert.equal(calls,3);assert.deepEqual(waits,[50,100]);
  calls=0;assert.throws(()=>replaceSessionFile('owned.tmp','session.json',{platform:'win32',wait:()=>{},rename:()=>{
    calls++;throw Object.assign(Error('persistent'),{code:'EPERM'});
  }}),/persistent/);assert.equal(calls,6);
});
test('resume parser selects the original complete platform flow instead of a partial rerun', () => {
  const entry = process.env.MICROI_TEST_RELEASE_ENTRY || path.join(root, 'Microi一键编译发布.sh');
  const source = fs.readFileSync(entry, 'utf8');
  const policy = source.slice(source.indexOf('MICROI_FULL_ONLY=false'), source.indexOf('# 从交互选项完成开始计时'));
  const git = process.platform === 'win32' ? execFileSync('git', ['--exec-path'], {encoding: 'utf8'}).trim() : '';
  const bash = process.platform === 'win32' ? path.resolve(git, '../../..', 'bin/bash.exe') : 'bash';
  const result = spawnSync(bash, ['--noprofile', '--norc', '-s', '--', '--resume=/original/session.json'],
    {cwd: root, encoding: 'utf8', timeout: 15000, input: `${policy}\nprintf 'COMPLETE=%s\\nRESUME=%s\\n' "$MICROI_COMPLETE_PLATFORM_RELEASE" "$MICROI_RELEASE_RESUME"\n`});
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /COMPLETE=true/);
  assert.match(result.stdout, /RESUME=\/original\/session.json/);
});
test('resumed test receipt keeps the fresh capture path representation, including spaces', async t => {
  const {session, gate, directory} = fixture(t, {verifyTests: async () => {}});
  const results = path.join(gate, 'results with spaces'); fs.mkdirSync(results);
  const receipt = path.join(results, 'platform-release-result.json'); fs.writeFileSync(receipt, '{"original":true}');
  await session.seal('tests', [receipt]);
  const before = session.load();
  const lines = entrySource.replaceAll('\r\n', '\n').split('\n');
  const branch = prefix => {
    const start = lines.findIndex(line => line.trimStart().startsWith(prefix));
    const end = lines.findIndex((line, index) => index >= start && line.trim() === 'export MICROI_RELEASE_TEST_RECEIPT');
    assert.ok(start >= 0 && end >= start, 'actual receipt branch is missing');
    return lines.slice(start, end + 1).join('\n');
  };
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  const result = bashRun([
    `is_windows_shell(){ return ${process.platform === 'win32' ? 0 : 1}; }`,
    'print_fail(){ echo "$*" >&2; exit 7; }',
    'MICROI_RELEASE_SESSION_TOOL=' + quote(path.join(root, 'Microi.Server/tools/release-session.mjs').replaceAll('\\', '/')),
    'MICROI_RELEASE_SESSION=' + quote(session.file.replaceAll('\\', '/')),
    '_full_test_results=' + quote(results.replaceAll('\\', '/')),
    'cd ' + quote(directory.replaceAll('\\', '/')),
    branch('MICROI_RELEASE_TEST_RECEIPT="$_full_test_results/platform-release-result.json"'),
    'captured="$MICROI_RELEASE_TEST_RECEIPT"',
    branch('MICROI_RELEASE_TEST_RECEIPT=$(node "$MICROI_RELEASE_SESSION_TOOL" get "$MICROI_RELEASE_SESSION" tests)'),
    'printf "CAPTURED=%s\\nRESUMED=%s\\n" "$captured" "$MICROI_RELEASE_TEST_RECEIPT"',
  ].join('\n'));
  assert.equal(result.status, 0, result.stderr);
  const captured = result.stdout.match(/^CAPTURED=(.+)$/m)?.[1];
  const resumed = result.stdout.match(/^RESUMED=(.+)$/m)?.[1];
  assert.equal(captured, receipt.replaceAll('\\', '/'));
  assert.equal(resumed, captured);
  assert.deepEqual(session.load(), before, 'read-only recovery must not rewrite the original session or stage evidence');
  assert.equal(fs.readFileSync(receipt, 'utf8'), '{"original":true}');
});

for (const state of ['absent', 'sealed', 'changed']) test(`actual frontend preflight checks only an unsealed build: ${state}`, async t => {
  const {session, directory} = fixture(t), dist = path.join(directory, 'dist'); fs.mkdirSync(dist);
  const artifact = path.join(dist, 'index.html'); fs.writeFileSync(artifact, 'accepted client bytes');
  if (state !== 'absent') await session.seal('client', [], {tree: dist});
  if (state === 'changed') fs.writeFileSync(artifact, 'changed after acceptance');
  const before = session.load();
  const quote = value => "'" + value.replaceAll('\\', '/').replaceAll("'", "'\\''") + "'";
  const begin = entrySource.indexOf('# 前端资源预检必须发生在版本号、升级资源和其它源码变更之前。');
  const end = entrySource.indexOf('# ─── 阶段（条件）: 更新版本号', begin);
  const helperBegin = entrySource.indexOf('release_stage_needed() {');
  const helperEnd = entrySource.indexOf('release_stage_seal() {', helperBegin);
  assert.ok(begin >= 0 && end > begin && helperBegin >= 0 && helperEnd > helperBegin);
  const result = bashRun([
    'BUILD_CLIENT=true',
    'print_fail(){ echo "REFUSED:$*" >&2; exit 7; }',
    'print_info(){ :; }; print_phase(){ :; }; print_step(){ :; }; print_success(){ :; }',
    'run_client_preflight(){ echo LOW_MEMORY_PREFLIGHT; return 1; }',
    'MICROI_RELEASE_SESSION_TOOL=' + quote(path.join(root, 'Microi.Server/tools/release-session.mjs')),
    'MICROI_RELEASE_SESSION=' + quote(session.file),
    'cd ' + quote(directory),
    entrySource.slice(helperBegin, helperEnd),
    entrySource.slice(begin, end),
  ].join('\n'));
  assert.equal(result.status, state === 'sealed' ? 0 : 7, result.stderr);
  assert.equal(result.stdout.includes('LOW_MEMORY_PREFLIGHT'), state === 'absent');
  if (state === 'changed') assert.match(result.stderr, /Completed release artifact changed|原步骤证据失效/);
  assert.deepEqual(session.load(), before, 'preflight must not alter the sealed checkpoint');
});

for (const scenario of [
  {name: 'explicit platform', args: '--platform-release', paused: false, exit: 0},
  {name: 'explicit resume failure', args: '--resume=/original/session.json', paused: false, exit: 7},
  {name: 'interactive menu 8', args: '', paused: true, exit: 0},
]) test(`actual Windows TTY exit preserves cleanup and status: ${scenario.name}`, () => {
  const policy = entrySource.slice(entrySource.indexOf('MICROI_FULL_ONLY=false'), entrySource.indexOf('# 从交互选项完成开始计时'));
  const pauseInit = entrySource.split(/\r?\n/).find(line => line.startsWith('MICROI_SKIP_EXIT_PAUSE='));
  const begin = entrySource.indexOf('finish_windows_session() {');
  const end = entrySource.indexOf('if [[ "$OSTYPE"', begin);
  assert.ok(pauseInit && begin >= 0 && end > begin);
  const result = bashRun([
    'set -- ' + scenario.args,
    policy,
    pauseInit,
    // The menu runs after initialization; its complete-channel selection remains interactive.
    'MICROI_COMPLETE_PLATFORM_RELEASE=true',
    'is_windows_shell(){ return 0; }',
    '[(){ if [[ $# -eq 3 && $1 == -t && $2 == 0 && $3 == "]" ]]; then return 0; fi; builtin [ "$@"; }',
    'read(){ echo EXIT_PAUSED; return 0; }',
    'stop_active_client_build(){ echo BUILD_STOP_CHECK; }',
    'cleanup_release_scratch(){ echo SCRATCH_CLEANUP; }',
    'release_workspace_lock(){ echo LOCK_RELEASED; }',
    entrySource.slice(begin, end),
    'trap finish_windows_session EXIT',
    'exit ' + scenario.exit,
  ].join('\n'));
  assert.equal(result.status, scenario.exit, result.stderr);
  for (const marker of ['BUILD_STOP_CHECK', 'SCRATCH_CLEANUP', 'LOCK_RELEASED']) assert.equal(result.stdout.split(marker).length - 1, 1, marker);
  assert.equal(result.stdout.includes('EXIT_PAUSED'), scenario.paused, result.stdout + result.stderr);
});

test('new process keeps the first start, version and channel plan', t => {
  const {session, directory} = fixture(t);
  const recovered = new ReleaseSession(session.file, {root: directory});
  assert.equal(recovered.load().started, 1792959990);
  assert.equal(recovered.load().version, '8.7.3');
  recovered.plan('all-channels');
  assert.throws(() => recovered.plan('website-only'), /configuration changed/);
  assert.throws(() => recovered.init(directory, '8.7.4', 1792960000, 'other', path.dirname(session.file), 'all-channels'), /already exists/);
});
test('failed or absent tests cannot become a reusable checkpoint', async t => {
  const {session, gate} = fixture(t, {verifyTests: async () => {throw Error('raw TRX failed');}});
  const receipt = path.join(gate, 'tests.json'); fs.writeFileSync(receipt, '{}');
  assert.equal(await session.decision('tests'), 'run');
  await assert.rejects(session.seal('tests', [receipt]), /raw TRX failed/);
  assert.equal(await session.decision('tests'), 'run');
});
test('test reuse invokes the original raw-evidence verifier again', async t => {
  let verified = 0;
  const {session, gate} = fixture(t, {verifyTests: async () => {verified++;}});
  const receipt = path.join(gate, 'tests.json'); fs.writeFileSync(receipt, '{"original":true}');
  await session.seal('tests', [receipt]);
  assert.equal(await session.decision('tests'), 'reuse');
  assert.equal(verified, 2);
  fs.writeFileSync(receipt, '{"original":false}');
  await assert.rejects(session.decision('tests'), /evidence changed/);
});
test('completed packages are reusable without waiting on the public package index', async t => {
  const {session, directory} = fixture(t, {inspectRemote: () => {throw Error('must not wait for CDN');}});
  const pkg = path.join(directory, 'Package.8.7.3.nupkg'); fs.writeFileSync(pkg, 'accepted-package-bytes');
  await session.seal('nuget:Package.8.7.3.nupkg', [pkg]);
  assert.equal(await session.decision('nuget:Package.8.7.3.nupkg'), 'reuse');
  fs.writeFileSync(pkg, 'different-package-bytes');
  await assert.rejects(session.decision('nuget:Package.8.7.3.nupkg'), /evidence changed/);
});
test('Docker stores actual image ID rather than guessing a config digest', async t => {
  const manifestId = 'sha256:' + 'a'.repeat(64), configId = 'sha256:' + 'b'.repeat(64);
  const {session} = fixture(t, {inspectImage: image => image === 'microi-web:latest' || image === manifestId ? manifestId : configId});
  await session.seal('image:client', [], {image: 'microi-web:latest'});
  assert.equal(session.load().stages['image:client'].image, manifestId);
  assert.equal(await session.decision('image:client'), 'reuse');
});
test('remaining-only publication never downgrades a remotely advanced Docker tag', async t => {
  const hash = 'sha256:' + 'a'.repeat(64); let remote = hash;
  const {session, gate} = fixture(t, {inspectRemote: () => ({state: 'present', digest: remote})});
  const proof = path.join(gate, 'published.json'), tag = 'registry.example/platform/api:v8.7.3';
  fs.writeFileSync(proof, JSON.stringify({schema: 'microi.release.docker-published-tag.v1', tag, published: true, digest: hash}));
  await session.seal('docker:' + tag, [], {tagReceipt: proof});
  assert.equal(await session.decision('docker:' + tag), 'reuse');
  remote = 'sha256:' + 'c'.repeat(64);
  await assert.rejects(session.decision('docker:' + tag), /refusing to overwrite/);
});
test('failed Docker confirmation is not recorded as published', async t => {
  const {session, gate} = fixture(t), tag = 'registry.example/platform/api:latest';
  const proof = path.join(gate, 'unknown.json'); fs.writeFileSync(proof, JSON.stringify({published: false, tag}));
  await assert.rejects(session.seal('docker:' + tag, [], {tagReceipt: proof}), /not independently confirmed/);
  assert.equal(await session.decision('docker:' + tag), 'run');
});
test('website-only recovery preserves built output but detects additions and drift', async t => {
  const {session, directory} = fixture(t), dist = path.join(directory, 'dist'); fs.mkdirSync(dist);
  fs.writeFileSync(path.join(dist, 'index.html'), 'frozen website');
  await session.seal('docs', [], {tree: dist});
  assert.equal(await session.decision('docs'), 'reuse');
  assert.equal(await session.decision('image:api'), 'run');
  fs.writeFileSync(path.join(dist, 'unexpected.js'), 'changed');
  await assert.rejects(session.decision('docs'), /artifact changed/);
});
test('frozen candidate cannot be replaced and evidence cannot escape the release boundary', async t => {
  const {session, candidate} = fixture(t);
  assert.throws(() => session.bind(candidate, '8.7.4'), /version or scope mismatch/);
  await assert.rejects(session.seal('backend', [fileURLToPath(import.meta.url)]), /outside/);
  fs.writeFileSync(candidate, JSON.stringify({scope: 'PlatformRelease', files: {b: 'b'}}));
  await assert.rejects(session.seal('resources'), /candidate receipt changed/);
});
const dockerFunction = entrySource.slice(entrySource.indexOf('docker_push_plan() {'), entrySource.indexOf('\nif [ ${#SELECTED_API_PLANS[@]} -gt 0 ] || [ ${#SELECTED_CLIENT_PLANS[@]} -gt 0 ]; then', entrySource.indexOf('docker_push_plan() {')));
const shellFakes = String.raw`
print_step(){ :; }; print_info(){ :; }; print_success(){ :; }; print_warning(){ :; }; print_fail(){ echo "REFUSED:$*" >&2; exit 7; }
run_release_command(){ printf 'CALL:%s\n' "$*"; }
node(){ if [ "$1" = session-tool ]; then case "$2" in image) printf 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';; esac; else command node "$@"; fi; }
MICROI_RELEASE_SESSION=session.json
MICROI_RELEASE_SESSION_TOOL=session-tool
MICROI_RELEASE_GATE_DIR=/gate
MICROI_RELEASE_CANDIDATE=/candidate.json
MICROI_RELEASE_TEST_POLICY=PlatformRelease
MICROI_ENCRYPTION_RECEIPT=/encrypted.json
PUBLISH_DIR=/publish
DOCKER_REGISTRY=registry.example
DOCKER_NAMESPACE=platform
BUILD_CLIENT=true
PUBLISH_BACKEND=true
HAS_ENCRYPT=false
`;
test('actual Docker function resumes only the remaining tag without rebuilding an image', () => {
  const result = bashRun(shellFakes + String.raw`
release_stage_needed(){ case "$1" in image:*|docker:*:latest) return 1;; *) return 0;; esac; }
` + dockerFunction + '\ndocker_push_plan "PC|client|microi-web|web:{latest},web:{version}" 8.7.3\n');
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /CALL:docker build /);
  assert.doesNotMatch(result.stdout, /CALL:docker push .*:latest/);
  assert.match(result.stdout, /CALL:docker push registry\.example\/platform\/web:v8\.7\.3/);
  assert.match(result.stdout, /release-artifact\.mjs verify client/);
});
test('actual PC publication entry blocks stale image before sealing, tagging or pushing', () => {
  const result = bashRun(shellFakes + String.raw`
run_release_command(){
  printf 'CALL:%s\n' "$*"
  [[ "$*" != *release-client-image-verification.mjs* ]]
}
release_stage_needed(){ case "$1" in image:*) return 1;; *) return 0;; esac; }
` + dockerFunction + '\ndocker_push_plan "PC|client|microi-web|web:{latest},web:{version}" 8.7.3\n');
  assert.equal(result.status, 7);
  assert.match(result.stdout, /release-client-image-verification\.mjs/);
  assert.doesNotMatch(result.stdout, /CALL:docker (?:tag|push)/);
});
test('actual native Docker entry refuses all three successful commands without an IID, including cached fallback', () => {
  const begin = entrySource.indexOf('RELEASE_LOADED_TAGS=()');
  const imageHelper = entrySource.slice(begin, entrySource.indexOf('docker_push_plan() {', begin));
  const result = bashRun(shellFakes + String.raw`
set -e
MICROI_RELEASE_WORKSPACE="$PWD"
MICROI_RELEASE_SCRATCH=$(mktemp -d)
trap 'rmdir "$MICROI_RELEASE_SCRATCH"/docker-image.* "$MICROI_RELEASE_SCRATCH"' EXIT
START_TIME=1794979819
sleep(){ :; }
docker(){
  if [ "$1" = image ] && [ "$2" = inspect ]; then return 1; fi
  printf 'DOCKER:%s\n' "$*"
}
release_stage_needed(){ return 0; }
node(){
  if [[ "$1" = *release-built-image-identity.mjs ]]; then
    test -f "$2"; return
  elif [[ "$1" = session-tool ]]; then
    printf 'SEAL:%s\n' "$*"
  else command node "$@"
  fi
}
` + imageHelper + '\n' + dockerFunction + '\ndocker_push_plan "PC|client|microi-web|web:{latest},web:{version}" 8.7.3\n');
  assert.equal(result.status, 7, result.stderr);
  const builds = result.stdout.split('\n').filter(value => value.startsWith('CALL:docker build --load --iidfile '));
  assert.equal(builds.length, 3);
  assert.equal(new Set(builds.map(value => value.match(/--iidfile (.*?) --provenance/)[1])).size, 3);
  assert.match(builds[2], /--pull=false/);
  assert.doesNotMatch(result.stdout, /SEAL:|CALL:docker (?:tag|push)/);
});
test('empty frontend version fails before Docker build or upload', () => {
  const result = bashRun(shellFakes + '\nrelease_stage_needed(){ return 0; }\n' + dockerFunction + '\ndocker_push_plan "PC|client|microi-web|web:{latest},web:{version}" ""\n');
  assert.equal(result.status, 7);
  assert.doesNotMatch(result.stdout, /CALL:docker (?:build|push)/);
});
test('actual website recovery does not prepare, build or republish other products', () => {
  const begin = entrySource.indexOf('# ─── 阶段（条件）: 发布官方网站文档');
  const end = entrySource.indexOf('# ─── 本地产物路径提示', begin);
  // 官网目标在发布预检阶段声明，单独回放续发阶段也要从正式脚本读取同一份目标。
  const targets = entrySource.match(/^[ \t]*_doc_targets=\([^\r\n]+\)/m);
  assert.ok(targets);
  const result = bashRun(shellFakes + String.raw`
release_stage_needed(){ case "$1" in docs|docker:registry.cn-beijing.aliyuncs.com/*) return 1;; *) return 0;; esac; }
ensure_docker_running(){ :; }
DOCKER_USERNAME=fixture
DOCKER_PASSWORD=fixture
DOCKER_REGION=hangzhou
START_TIME=1792959990
VERSION=8.7.3
PUBLISH_DOC=true
print_phase(){ :; }
` + targets[0] + '\n' + entrySource.slice(begin, end));
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /install --frozen-lockfile|docs:build|CALL:docker build |microi-api|microi-web|nuget-push/);
  const pushes = result.stdout.split('\n').filter(line => line.startsWith('CALL:docker push '));
  assert.deepEqual(pushes, ['CALL:docker push registry.cn-hangzhou.aliyuncs.com/microios/microi-doc:latest']);
});
for (const status of [524, 403]) test(`resource recovery reads back once only for ambiguous HTTP ${status}`, t => {
  const {directory} = fixture(t), counter = path.join(directory, 'calls.txt').replaceAll('\\', '/');
  const begin = entrySource.indexOf('publish_resources_with_readback() {');
  const end = entrySource.indexOf('\n# 后端发布产物', begin);
  const result = bashRun([
    'MICROI_RELEASE_SCRATCH=' + JSON.stringify(directory.replaceAll('\\', '/')),
    'MICROI_RELEASE_CANDIDATE=/candidate.json',
    'counter=' + JSON.stringify(counter),
    'print_warning(){ :; }',
    `run_release_command(){ if [ "$2" = Microi.Server/tools/release-candidate.mjs ]; then return 0; fi; echo call >> "$counter"; if [ "$(wc -l < "$counter")" -eq 1 ]; then echo 'HTTP ${status}'; return 1; fi; echo recovered; echo true > "$MICROI_RELEASE_RESOURCES_RECEIPT"; }`,
    entrySource.slice(begin, end),
    'publish_resources_with_readback',
  ].join('\n'));
  assert.equal(result.status, status === 524 ? 0 : 1, result.stderr);
  assert.equal(fs.readFileSync(counter, 'utf8').trim().split('\n').length, status === 524 ? 2 : 1);
});

function credentialFixture(t){
 const f=fixture(t),original={scope:'PlatformRelease',sourceHead:'a'.repeat(40),files:{'product.cs':sha256('product')}};
 const current={...original,files:{...original.files}};
 for(const key of credentialControlPaths){
  const file=path.join(f.directory,key);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'reviewed:'+key);
  current.files[key]=sha256(fs.readFileSync(file));
  if(!key.endsWith('release-control-proof.mjs')&&!key.endsWith('release-credential-recovery.mjs')&&!key.endsWith('Compare-MicroiPublishCredential.ps1'))original.files[key]=sha256('original:'+key);
 }
 for(const key of credentialControlTests){
  const file=path.join(f.directory,key);if(!fs.existsSync(file)){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'unchanged:'+key);original.files[key]=current.files[key]=sha256(fs.readFileSync(file));}
 }
 const oldConfig=JSON.stringify({ApiKey:'fictional-old',Source:'https://api.nuget.org/v3/index.json',Password:'fictional-docker'}),newConfig=JSON.stringify({ApiKey:'fictional-new',Source:'https://api.nuget.org/v3/index.json',Password:'fictional-docker'});
 const config=path.join(f.directory,'private-config.json'),snapshot=path.join(f.gate,'old.dpapi');fs.writeFileSync(config,newConfig);fs.writeFileSync(snapshot,'fixture-encrypted-data');
 const tail='|8.7.3|api|pc|true|false|modern',oldPlan=sha256(oldConfig)+tail,newPlan=sha256(newConfig)+tail;
 fs.writeFileSync(f.candidate,JSON.stringify(original));const state=f.session.load();state.planHash=sha256(oldPlan);state.candidate=fileProof(f.candidate);f.session.save(state);
 const changes=controlChanges(original,current),reviewFile=path.join(f.gate,'review.json');fs.writeFileSync(reviewFile,JSON.stringify({changes,reviewedBy:['independent-review'],reason:'Credential control change only'}));
 const tap=path.join(f.gate,'supplemental.tap');fs.writeFileSync(tap,'TAP version 13\n# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n');
 const proofFile=path.join(f.gate,'control.json'),proof={schema:'microi.release.credential-control.v1',sessionFile:f.session.file,originalSession:originalSessionBinding(f.session.load()),review:{file:fileProof(reviewFile),reviewedBy:['independent-review'],reason:'Credential control change only'},changes,supplementalTests:{files:[...credentialControlTests],fileHashes:Object.fromEntries(credentialControlTests.map(key=>[key,sha256(fs.readFileSync(path.join(f.directory,key)))])),exitCode:0,counters:recoveryCounters(fs.readFileSync(tap,'utf8')),tap:fileProof(tap)}};
 fs.writeFileSync(proofFile,JSON.stringify(proof));
 const comparison={schema:'microi.release.credential-comparison.v1',oldConfigSha256:sha256(oldConfig),newConfigSha256:sha256(newConfig),nonCredentialSha256:sha256('stable'),oldKeySha256:sha256('fictional-old'),newKeySha256:sha256('fictional-new'),apiKeyChanged:true};
 return {...f,original,current,config,snapshot,newPlan,oldPlan,proofFile,proof,reviewFile,tap,comparison,options:{configFile:config,snapshotFile:snapshot,controlProof:proofFile}};
}

test('credential-only recovery preserves original plan, timing, candidate and accepted evidence; replay is idempotent',t=>{
 const f=credentialFixture(t),before=f.session.load(),candidate=fs.readFileSync(f.candidate);
 const dry=f.session.rotateNugetCredential(f.comparison,f.newPlan,{...f.options,dryRun:true});assert.equal(dry.credentialsReady,true);assert.deepEqual(f.session.load(),before);
 const result=f.session.rotateNugetCredential(f.comparison,f.newPlan,f.options);assert.equal(result.registered,true);
 const after=f.session.load();assert.deepEqual(originalSessionBinding(after),originalSessionBinding(before));assert.deepEqual(fs.readFileSync(f.candidate),candidate);assert.equal(after.planHash,before.planHash);
 f.session.plan(f.newPlan);assert.throws(()=>f.session.plan(f.oldPlan),/configuration changed/);
 assert.equal(f.session.rotateNugetCredential(f.comparison,f.newPlan,f.options).idempotent,true);
 const withChannel=f.session.load();withChannel.stages['nuget:Example.8.7.3.nupkg']={files:[]};f.session.save(withChannel);
 assert.equal(f.session.rotateNugetCredential(f.comparison,f.newPlan,f.options).idempotent,true);
 fs.appendFileSync(f.config,' ');assert.throws(()=>f.session.plan(f.newPlan),/evidence changed/);
});

test('credential recovery refuses wrong old plan, unchanged credential and first registration after any channel',t=>{
 const f=credentialFixture(t),before=f.session.load();
 assert.throws(()=>f.session.rotateNugetCredential({...f.comparison,oldConfigSha256:'b'.repeat(64)},f.newPlan,f.options),/original release configuration/);
 assert.throws(()=>f.session.rotateNugetCredential({...f.comparison,apiKeyChanged:false},f.newPlan,f.options),/not been saved/);
 const pending=f.session.rotateNugetCredential({...f.comparison,apiKeyChanged:false},f.newPlan,{...f.options,dryRun:true});assert.equal(pending.credentialsReady,false);
 assert.deepEqual(f.session.load(),before);
 const state=f.session.load();state.stages['docker:registry/api:8.7.3']={files:[]};f.session.save(state);
 assert.throws(()=>f.session.rotateNugetCredential(f.comparison,f.newPlan,f.options),/pre-channel/);
});

test('exact control proof rejects product drift, HEAD drift, undeclared files and changed after hashes',t=>{
 const f=credentialFixture(t);
 assert.equal(changedCandidate(f.original,f.current).length,credentialControlPaths.length);
 assert.deepEqual(changedReleaseCandidate(f.original,f.current,{root:f.directory,controlProof:f.proofFile}),[]);
 for(const modified of [ {...f.current,sourceHead:'b'.repeat(40)}, {...f.current,files:{...f.current.files,'product.cs':sha256('changed')}}, {...f.current,files:{...f.current.files,'new-product.cs':sha256('new')}} ])assert.throws(()=>changedReleaseCandidate(f.original,modified,{root:f.directory,controlProof:f.proofFile}),/HEAD|Product|undeclared/);
 fs.appendFileSync(path.join(f.directory,credentialControlPaths[0]),'drift');assert.throws(()=>verifyControlProof(f.proofFile,{root:f.directory}),/tool changed/);
});

test('control proof rejects changed independent review, TAP, original candidate and failed supplemental counters',t=>{
 const f=credentialFixture(t);verifyControlProof(f.proofFile,{root:f.directory});
 const review=fs.readFileSync(f.reviewFile);fs.appendFileSync(f.reviewFile,' ');assert.throws(()=>verifyControlProof(f.proofFile,{root:f.directory}),/review changed/);fs.writeFileSync(f.reviewFile,review);
 const tap=fs.readFileSync(f.tap);fs.appendFileSync(f.tap,' ');assert.throws(()=>verifyControlProof(f.proofFile,{root:f.directory}),/TAP changed/);fs.writeFileSync(f.tap,tap);
 fs.appendFileSync(f.candidate,' ');assert.throws(()=>verifyControlProof(f.proofFile,{root:f.directory}),/candidate changed/);
 assert.throws(()=>recoveryCounters('# tests 1\n# pass 0\n# fail 1\n# cancelled 0\n# skipped 0\n# todo 0\n'),/failed/);
});

if(process.platform==='win32')test('Windows DPAPI credential comparison accepts only one changed ApiKey and rejects every other change without secret output',t=>{
 const {directory,gate}=fixture(t),snapshot=path.join(gate,'original.dpapi'),config=path.join(directory,'config.json'),entropy='Microi.Release.Session:fixture';
 const original={ApiKey:'fictional-old-key',Source:'https://api.nuget.org/v3/index.json',Region:'cn',Namespace:'microi',Username:'fictional',Password:'fictional-password'};
 const protect="Add-Type -AssemblyName System.Security.Cryptography.ProtectedData;[IO.File]::WriteAllBytes($args[0],[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd()),[Text.Encoding]::UTF8.GetBytes($args[1]),[Security.Cryptography.DataProtectionScope]::CurrentUser))";
 const protectFile=path.join(directory,'protect.ps1');fs.writeFileSync(protectFile,protect);
 const protectedResult=spawnSync('pwsh',['-NoProfile','-File',protectFile,snapshot,entropy],{input:JSON.stringify(original),encoding:'utf8',windowsHide:true});assert.equal(protectedResult.status,0,protectedResult.stderr);
 fs.writeFileSync(config,JSON.stringify({...original,ApiKey:'fictional-new-key'}));const result=compareCredentialConfig(snapshot,config,entropy,{root:directory});assert.equal(result.apiKeyChanged,true);assert.equal(result.oldConfigSha256,sha256(JSON.stringify(original)));
 const isolatedCandidate=path.join(directory,'isolated-candidate');fs.mkdirSync(isolatedCandidate);
 const isolatedConfig=path.join(isolatedCandidate,'config.json');fs.copyFileSync(config,isolatedConfig);
 // 真实的 Windows 发行将 DPAPI 备份保存在同会话证据目录，隔离源码和配置在独立目录。
 assert.throws(()=>compareCredentialConfig(snapshot,isolatedConfig,entropy,{root:isolatedCandidate}),/outside its owned boundary/);
 assert.deepEqual(compareCredentialConfig(snapshot,isolatedConfig,entropy,{root:isolatedCandidate,snapshotRoot:gate}),result);
 assert.throws(()=>compareCredentialConfig(snapshot,config,entropy,{root:isolatedCandidate,snapshotRoot:gate}),/outside its owned boundary/);
 assert.throws(()=>compareCredentialConfig(protectFile,isolatedConfig,entropy,{root:isolatedCandidate,snapshotRoot:gate}),/outside its owned boundary/);
 for(const mutation of [{...original,ApiKey:'fictional-new-key',Source:'https://attacker.invalid/index.json'},{...original,ApiKey:'fictional-new-key',Password:'changed'},{...original,ApiKey:'fictional-new-key',Other:'added'},{...original,ApiKey:null}]){fs.writeFileSync(config,JSON.stringify(mutation));assert.throws(()=>compareCredentialConfig(snapshot,config,entropy,{root:directory}),/comparison refused/);}
 fs.writeFileSync(config,'{"ApiKey":"one","ApiKey":"two"}');assert.throws(()=>compareCredentialConfig(snapshot,config,entropy,{root:directory}),/comparison refused/);
 assert.throws(()=>compareCredentialConfig(snapshot,config,'wrong-entropy',{root:directory}),/comparison refused/);
});
else test('non-Windows recovery explicitly refuses the Windows DPAPI snapshot',t=>{
 const {directory,gate}=fixture(t),snapshot=path.join(gate,'old.dpapi'),config=path.join(directory,'config.json');fs.writeFileSync(snapshot,'fixture');fs.writeFileSync(config,'{}');
 assert.throws(()=>compareCredentialConfig(snapshot,config,'fixture',{root:directory}),/original Windows user/);
});

test('NuGet publisher checks rotated config bytes before parsing, networking or package upload and never echoes a key',t=>{
 const {directory}=fixture(t),config=path.join(directory,'private.json'),raw=JSON.stringify({ApiKey:'fictional-cas-secret',Source:'https://api.nuget.org/v3/index.json'});
 fs.writeFileSync(config,raw);const cli=path.join(root,'Microi.Server/tools/secure-nuget-push.mjs');
 const accepted=spawnSync(process.execPath,[cli,'probe',config,'',sha256(raw)],{encoding:'utf8'});assert.equal(accepted.status,0,accepted.stderr);
 const rejected=spawnSync(process.execPath,[cli,'push',path.join(directory,'never-upload.nupkg'),config,'a'.repeat(64)],{encoding:'utf8'});assert.equal(rejected.status,1);assert.match(rejected.stderr,/rotated-config-changed/);assert.doesNotMatch(rejected.stdout+rejected.stderr,/fictional-cas-secret/);
});

const resourceSource = fs.readFileSync(path.join(root, 'Microi.Server/OfficialApplications/Resource/refresh-resources.mjs'), 'utf8');
const resourceNames = [...resourceSource.match(/const resourceNames = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(row => row[1]);
const officialControlSource = fs.readFileSync(path.join(root, 'Microi.Server/OfficialApplications/Resource/official-resource-api.js'), 'utf8');
const projectionReadbackStart = officialControlSource.indexOf('  var projectionRows = [];', officialControlSource.indexOf('function reconcilePublishedApiEngines()'));
const projectionReadbackEnd = officialControlSource.indexOf('  return stats;', projectionReadbackStart) + '  return stats;'.length;
assert.ok(projectionReadbackStart >= 0 && projectionReadbackEnd > projectionReadbackStart);
function serverProjectionFixture(contents) {
  const projections = [], hashes = {}, stats = {PackageCount:9,ManagedCount:0,CreateIfMissingCount:0};
  for (const name of resourceNames.filter(name=>name.endsWith('.json')&&name!=='app.microi.sys-log.json')) {
    const content=contents.get(name), model=JSON.parse(content);hashes[name]=sha256(content);
    for (const engine of model.SysApiEngines) {
      const policy=model.ResourcePolicies.ApiEngines[engine.ApiEngineKey.trim()].UpgradePolicy;
      projections.push({Engine:engine,Policy:policy});stats[policy==='Managed'?'ManagedCount':'CreateIfMissingCount']++;
    }
  }
  // 直接运行现有线上控制面的投影摘要代码；这里仅替代数据库读，不重写摘要算法。
  const actual=vm.runInNewContext('(function(){'+officialControlSource.slice(projectionReadbackStart,projectionReadbackEnd)+'})()',{
    prepared:{Projections:projections,PackageHashes:hashes},stats,sha256,text:value=>String(value??''),
    readLiveApiEngineRows:key=>[projections.find(row=>row.Engine.ApiEngineKey===key).Engine],
    liveManagedEngineEquals:()=>true,buildLiveApiEngineModel:engine=>engine,
  });
  return JSON.parse(JSON.stringify(actual));
}
function resourceFixture(t, actualPackages = new Map()) {
  const files = {}, contents = new Map();
  for (const name of resourceNames) {
    const content = actualPackages.get(name) ?? (name.endsWith('.json') ? JSON.stringify({SysApiEngines: [{Id:'stable-'+name,ApiEngineKey:name, Name:name,ApiV8Code:'// Version: v1.2.3\nreturn 1;',Version:'v1.2.3',ApiAddress:'/fixture/'+name,ApiRoutes:'[]'}], ResourcePolicies:{ApiEngines:{[name]:{UpgradePolicy:'Managed'}}}},null,2)+'\n' : '// '+name+'\n');
    contents.set(name, content); files['Microi.Server/OfficialApplications/Resource/'+name] = sha256(content);
  }
  const f = fixture(t, {}, files);
  for (const [name, content] of contents) { const file=path.join(f.directory,'Microi.Server/OfficialApplications/Resource',name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content); }
  const receipt = {schema:'microi.release.official-resources-published.v1',candidate:f.session.load().candidate,completedAt:new Date().toISOString(),
    resources:resourceNames.map(name=>({name,sourceSha256:files['Microi.Server/OfficialApplications/Resource/'+name],verifiedSha256:files['Microi.Server/OfficialApplications/Resource/'+name],remoteSha256:sha256(contents.get(name))})),
    projection:serverProjectionFixture(contents)};
  return {...f,receipt,contents,proof:path.join(f.gate,'published-resources.json')};
}
test('legacy empty resource checkpoint requires real writeback and preserves all accepted channels', async t=>{
  const {session}=resourceFixture(t), state=session.load();
  state.stages.resources={completedAt:'2026-11-13T20:34:00.000Z',files:[]};
  state.stages['nuget:Example.8.7.3.nupkg']={completedAt:'2026-11-13T20:47:00.000Z',files:[]};session.save(state);
  const bytes=fs.readFileSync(session.file);
  assert.equal(await session.decision('resources'),'run');
  assert.equal(await session.decision('nuget:Example.8.7.3.nupkg'),'reuse');
  assert.deepEqual(fs.readFileSync(session.file),bytes,'inspection must not rewrite historical evidence');
  await assert.rejects(session.seal('resources'),/publication receipt/i);
});
test('resources seal binds all fourteen readbacks and the second live projection to the original candidate',async t=>{
  const f=resourceFixture(t);fs.writeFileSync(f.proof,JSON.stringify(f.receipt));
  await f.session.seal('resources',[f.proof]);assert.equal(await f.session.decision('resources'),'reuse');
  const sealed=f.session.load();fs.appendFileSync(f.proof,' ');
  await assert.rejects(f.session.decision('resources'),/evidence changed/);assert.deepEqual(f.session.load(),sealed);
});
for(const change of ['missing','duplicate','candidate','source','verified','remote','projection','keys','policy','packageHash','packageMissing','packageExtra','aggregateHex']) test('resources reject incomplete or mismatched online proof: '+change,async t=>{
  const f=resourceFixture(t), r=structuredClone(f.receipt);
  if(change==='missing')r.resources.pop();
  if(change==='duplicate')r.resources[13]=r.resources[0];
  if(change==='candidate')r.candidate.sha256='e'.repeat(64);
  if(change==='source')r.resources[0].sourceSha256='e'.repeat(64);
  if(change==='verified')r.resources[0].verifiedSha256='e'.repeat(64);
  if(change==='remote')r.resources[0].remoteSha256='not-a-hash';
  if(change==='projection')r.projection.ManagedCount=8;
  if(change==='keys')r.projection.ApiEngineKeys[0]='wrong';
  if(change==='policy')r.projection.ProjectionSha256='';
  if(change==='packageHash')r.projection.PackageHashes['app.microi.form-engine.json']='e'.repeat(64);
  if(change==='packageMissing')delete r.projection.PackageHashes['app.microi.form-engine.json'];
  if(change==='packageExtra')r.projection.PackageHashes['app.microi.sys-log.json']='e'.repeat(64);
  if(change==='aggregateHex')r.projection.ProjectionSha256='d'.repeat(64);
  fs.writeFileSync(f.proof,JSON.stringify(r));const before=fs.readFileSync(f.session.file);
  await assert.rejects(f.session.seal('resources',[f.proof]),/resource|projection|candidate/i);
  assert.deepEqual(fs.readFileSync(f.session.file),before);
});
test('resources bind the actual nine package sources to the existing server projection digest',async t=>{
  const actual=new Map(resourceNames.filter(name=>name.endsWith('.json')&&name!=='app.microi.sys-log.json')
    .map(name=>[name,fs.readFileSync(path.join(root,'Microi.Server/OfficialApplications/Resource',name),'utf8')]));
  const f=resourceFixture(t,actual);fs.writeFileSync(f.proof,JSON.stringify(f.receipt));
  await f.session.seal('resources',[f.proof]);assert.equal(await f.session.decision('resources'),'reuse');
  assert.equal(Object.keys(f.receipt.projection.PackageHashes).length,9);
  t.diagnostic('Actual nine-package server VM: engines='+f.receipt.projection.VerifiedApiEngineCount+' ProjectionSha256='+f.receipt.projection.ProjectionSha256);
});
for(const scenario of [
 {name:'fresh deferred',defer:'1'}, {name:'legacy resume without flag',resume:'/original/session.json'},
 {name:'normal immediate'}, {name:'selected channel failure',defer:'1',channelFailure:true},
 {name:'publication failure',defer:'1',publishFailure:true}, {name:'offline success without receipt',defer:'1',noProof:true},
])test('actual resources caller orders and seals only proven publication: '+scenario.name,t=>{
  const {directory}=fixture(t), begin=entrySource.indexOf('# 后端发布产物会把 Resource'), end=entrySource.indexOf('# 前端优先于',begin);
  const deferredBegin=entrySource.indexOf('# 延后的官方资源必须在所有选定渠道完成后'), deferredEnd=entrySource.indexOf('# ─── 本地产物路径提示',deferredBegin);
  assert.ok(deferredBegin>=0&&deferredEnd>deferredBegin,'actual after-channel writeback is missing');
  const result=bashRun([
    'PUBLISH_BACKEND=true; MICROI_DOCKER_ONLY_HOTFIX=false',
    'MICROI_DEFER_OFFICIAL_RESOURCE_PUBLISH='+JSON.stringify(scenario.defer||''),
    'MICROI_RELEASE_RESUME='+JSON.stringify(scenario.resume||''),
    'MICROI_RELEASE_RESOURCES_RECEIPT='+JSON.stringify(path.join(directory,'proof.json').replaceAll('\\','/')),
    'print_phase(){ :; }; print_info(){ :; }; print_success(){ :; }',
    'print_fail(){ echo "REFUSED:$*" >&2; exit 7; }',
    'release_stage_needed(){ return 0; }',
    'run_release_command(){ echo VALIDATE; }',
    `publish_resources_with_readback(){ echo PUBLISH; ${scenario.noProof?'':`echo true > "$MICROI_RELEASE_RESOURCES_RECEIPT";`} return ${scenario.publishFailure?1:0}; }`,
    'release_stage_seal(){ [ -f "$2" ] || print_fail missing-online-receipt; echo SEALED; }',
    entrySource.slice(begin,end),
    'echo CHANNELS',scenario.channelFailure?'exit 9':'true',
    entrySource.slice(deferredBegin,deferredEnd), 'echo ALL_SUCCESS',
  ].join('\n'));
  assert.equal(result.status,scenario.channelFailure?9:scenario.publishFailure||scenario.noProof?7:0,result.stdout+result.stderr);
  if(scenario.channelFailure){assert.doesNotMatch(result.stdout,/PUBLISH|SEALED|ALL_SUCCESS/);return;}
  if(scenario.publishFailure||scenario.noProof){assert.doesNotMatch(result.stdout,/SEALED|ALL_SUCCESS/);return;}
  assert.equal(result.stdout.match(/PUBLISH/g)?.length,1);assert.equal(result.stdout.match(/SEALED/g)?.length,1);
  if(scenario.defer||scenario.resume){assert.ok(result.stdout.indexOf('CHANNELS')<result.stdout.indexOf('PUBLISH'));assert.ok(result.stdout.indexOf('VALIDATE')<result.stdout.indexOf('CHANNELS'));}
  else assert.ok(result.stdout.indexOf('PUBLISH')<result.stdout.indexOf('CHANNELS'));
});
test('actual online receipt writer is absent from offline, validate and prepare exits and refuses stale output',async t=>{
  const f=resourceFixture(t), start=resourceSource.indexOf('async function writePublicationReceipt('), end=resourceSource.indexOf('\nfunction printResource',start);
  assert.ok(start>=0&&end>start,'actual online-only receipt writer is missing');
  const context=vm.createContext({resourceNames,outputDirectory:path.join(f.directory,'Microi.Server/OfficialApplications/Resource'),resolve:path.resolve,readFile:fs.promises.readFile,writeFile:fs.promises.writeFile,createHash:(await import('node:crypto')).createHash,process:{env:{MICROI_RELEASE_CANDIDATE:f.candidate}}});
  vm.runInContext(resourceSource.slice(start,end),context);
  const remote=new Map([...f.contents].map(([name,content])=>[name,{content,sha256:sha256(content)}]));
  await context.writePublicationReceipt(f.proof,remote,f.receipt.projection);
  const r=JSON.parse(fs.readFileSync(f.proof,'utf8'));assert.equal(r.resources.length,14);
  await f.session.seal('resources',[f.proof]);
  const before=fs.readFileSync(f.proof);await assert.rejects(context.writePublicationReceipt(f.proof,remote,f.receipt.projection),/EEXIST/);assert.deepEqual(fs.readFileSync(f.proof),before);
  const tail=resourceSource.slice(resourceSource.lastIndexOf("const verifiedRemote = await downloadAllWithRetry('发布后回读')"));
  assert.ok(tail.indexOf('reconcilePublishedApiEngines(verifiedRemote)')<tail.indexOf('writePublicationReceipt('));
  assert.equal(resourceSource.match(/await writePublicationReceipt\(/g)?.length,1,'only the fully online publish tail can emit proof');
});

for(const recovery of ['controlRecovery','nugetResumeRecovery'])test('legacy resources cannot mutate existing fixed recovery binding: '+recovery,async t=>{
  const f=resourceFixture(t),state=f.session.load();state[recovery]={file:'original proof'};state.stages.resources={files:[]};f.session.save(state);
  const before=fs.readFileSync(f.session.file);await assert.rejects(f.session.decision('resources'),/control recovery binding/);
  fs.writeFileSync(f.proof,JSON.stringify(f.receipt));await assert.rejects(f.session.seal('resources',[f.proof]),/control recovery binding/);
  assert.deepEqual(fs.readFileSync(f.session.file),before);
});
for(const scenario of [
 {name:'session with spaces'}, {name:'no session with spaces',noSession:true},
 {name:'offline exit zero without session',noSession:true,offline:true}, {name:'offline exit zero with session',offline:true},
 {name:'source gate fails before remote',beforeFail:true}, {name:'source gate fails after remote',afterFail:true},
 {name:'definite remote failure',status:403}, {name:'ambiguous 524 recovered',status:524}, {name:'repeated 524',status:524,repeatFailure:true},
])test('actual publication helper and real stage sealer require fresh online proof: '+scenario.name,t=>{
  const f=resourceFixture(t),scratch=path.join(f.directory,'scratch with spaces');fs.mkdirSync(scratch);
  const input=path.join(f.gate,'input receipt.json'),emitter=path.join(f.directory,'write receipt.cjs');fs.writeFileSync(input,JSON.stringify(f.receipt));
  fs.writeFileSync(emitter,`const fs=require('node:fs');const args=process.argv.slice(2);if(args.length!==4||args[0]!=='--publish'||args[1]!=='--allow-verified-offline'||args[2]!=='--require-unchanged-candidate'||!args[3].startsWith('--publication-receipt='))throw Error('actual publish argv changed');fs.writeFileSync(args[3].slice('--publication-receipt='.length),fs.readFileSync(${JSON.stringify(input)}),{flag:'wx'});`);
  const quote=value=>"'"+value.replaceAll('\\','/').replaceAll("'","'\\''")+"'";
  const begin=entrySource.indexOf('publish_resources_with_readback() {'),end=entrySource.indexOf('\n# 后端发布产物',begin);
  const sealBegin=entrySource.indexOf('release_stage_seal() {'),sealEnd=entrySource.indexOf('\n}',sealBegin)+2;
  const result=bashRun([
   'cd '+quote(f.directory),
   'MICROI_RELEASE_CANDIDATE='+quote(f.candidate), 'MICROI_RELEASE_GATE_DIR='+quote(f.gate), 'MICROI_RELEASE_SCRATCH='+quote(scratch),
   'MICROI_RELEASE_SESSION='+quote(scenario.noSession?'':f.session.file), 'MICROI_RELEASE_SESSION_TOOL='+quote(path.join(root,'Microi.Server/tools/release-session.mjs')),
   'print_warning(){ :; }; print_fail(){ echo "REFUSED:$*" >&2; exit 7; }',
   `run_release_command(){
     if [ "$2" = Microi.Server/tools/release-candidate.mjs ]; then
       echo VERIFY >> verify-count; echo SOURCE_VERIFY;
       ${scenario.beforeFail?'return 23;':''}
       ${scenario.afterFail?'[ "$(wc -l < verify-count)" -lt 2 ] || return 23;':''}
       return 0;
     fi
     echo REFRESH >> refresh-count; echo REMOTE_CALL;
     ${scenario.status?`if [ "$(wc -l < refresh-count)" -eq 1 ] || [ ${scenario.repeatFailure?'true':'false'} = true ]; then echo 'HTTP ${scenario.status}'; return 1; fi;`:''}
     ${scenario.offline?'return 0;':`command node ${quote(emitter)} "\${@:3}";`}
   }`,
   entrySource.slice(begin,end), entrySource.slice(sealBegin,sealEnd),
   'if ! publish_resources_with_readback; then print_fail missing-online-publication; fi',
   'release_stage_seal resources "$MICROI_RELEASE_RESOURCES_RECEIPT"', 'echo ALL_SUCCESS',
  ].join('\n'));
  const fail=scenario.offline||scenario.beforeFail||scenario.afterFail||scenario.status===403||scenario.repeatFailure;
  assert.equal(result.status,fail?7:0,result.stdout+result.stderr);
  assert.equal(result.stdout.includes('ALL_SUCCESS'),!fail);
  const calls=fs.existsSync(path.join(f.directory,'refresh-count'))?fs.readFileSync(path.join(f.directory,'refresh-count'),'utf8').trim().split('\n').length:0;
  assert.equal(calls,scenario.beforeFail?0:scenario.status===524?2:1);
  if(!scenario.noSession)assert.equal(Boolean(f.session.load().stages.resources),!fail);
});

test('actual Windows candidate normalization and resume environment reach the receipt writer and session CLI',t=>{
  const f=resourceFixture(t), candidate=path.join(f.gate,'candidate with spaces.json'), sessionFile=path.join(f.gate,'session with spaces.json');
  fs.copyFileSync(f.candidate,candidate);
  const session=new ReleaseSession(sessionFile,{root:f.directory});
  session.init(f.directory,'8.7.3',1792959990,path.join(f.gate,'timing.jsonl'),f.gate,'all-channels');session.bind(candidate,'8.7.3');
  const input=path.join(f.directory,'online proof input.json'),writer=path.join(f.directory,'actual writer with spaces.mjs');
  fs.writeFileSync(input,JSON.stringify({resources:[...f.contents].map(([name,content])=>[name,{content,sha256:sha256(content)}]),projection:f.receipt.projection}));
  const start=resourceSource.indexOf('async function writePublicationReceipt('),end=resourceSource.indexOf('\nfunction printResource',start);
  fs.writeFileSync(writer,`import {readFile,writeFile} from 'node:fs/promises';import {resolve} from 'node:path';import {createHash} from 'node:crypto';const resourceNames=${JSON.stringify(resourceNames)}, outputDirectory=${JSON.stringify(path.join(f.directory,'Microi.Server/OfficialApplications/Resource'))};\n`+resourceSource.slice(start,end)+`\nconst input=JSON.parse(await readFile(process.argv[3],'utf8'));await writePublicationReceipt(process.argv[2],new Map(input.resources),input.projection);`);
  const quote=value=>"'"+value.replaceAll('\\','/').replaceAll("'","'\\''")+"'";
  const normalize=entrySource.split(/\r?\n/).find(line=>line.includes('if is_windows_shell; then MICROI_RELEASE_CANDIDATE=$(cygpath -m'));
  assert.ok(normalize,'actual Windows candidate normalization branch is missing');
  for(const mode of ['fresh-posix','resume-native']) {
    const proof=path.join(f.gate,'online receipt '+mode+'.json');
    const result=bashRun([
      'cd '+quote(f.directory),'is_windows_shell(){ return '+(process.platform==='win32'?0:1)+'; }',
      mode==='resume-native'?'MICROI_RELEASE_CANDIDATE=$(command node '+quote(path.join(root,'Microi.Server/tools/release-session.mjs'))+' get '+quote(sessionFile)+' candidate)':
        process.platform==='win32'?'MICROI_RELEASE_CANDIDATE=$(cygpath -u '+quote(candidate)+')':'MICROI_RELEASE_CANDIDATE='+quote(candidate),
      normalize,'export MICROI_RELEASE_CANDIDATE',
      'command node '+quote(writer)+' '+quote(proof)+' '+quote(input),
      'command node '+quote(path.join(root,'Microi.Server/tools/release-session.mjs'))+' seal '+quote(sessionFile)+' resources '+quote(proof),
    ].join('\n'));
    assert.equal(result.status,0,result.stdout+result.stderr);
    assert.equal(JSON.parse(fs.readFileSync(proof,'utf8')).candidate.file,session.load().candidate.file,'Node native candidate path must equal original session fingerprint');
  }
});
