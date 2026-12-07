import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {verifyPlatformReleaseEvidence,inspectArchivedPlatformReleaseEvidence} from '../Microi.Tests/ReleaseGate/release-test-matrix.mjs';
import {inspectDockerRemote,inspectNugetPackage,nugetFlatBase} from './release-remote-collision.mjs';
import {verifyControlProof,regularRecoveryFile} from './release-control-proof.mjs';
import {archiveUnpublishedCandidate,nugetCollisionTransitionReason,verifyUnpublishedRepairHistory} from './release-unpublished-repair.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const officialNuget = 'https://api.nuget.org/v3/index.json';
const inside = (root, file) => { const relative = path.relative(root, file); return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)); };
function regular(file) {
  const full = path.resolve(file);
  for (let current = full; ; current = path.dirname(current)) {
    if (fs.lstatSync(current).isSymbolicLink()) throw Error('Release session paths cannot use links');
    if (path.dirname(current) === current) break;
  }
  if (!fs.statSync(full).isFile()) throw Error('Release evidence must be a regular file');
  return full;
}
function fingerprint(file) { return {file: regular(file), sha256: digest(fs.readFileSync(file))}; }
function readJson(file) {
  regular(file);
  if (fs.statSync(file).size > 16 * 1024 * 1024) throw Error('Release session JSON is too large');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// 资源阶段必须证明实际在线写回及第二次接口投影；离线校验或历史空 files 都不是发布证据。
function verifyResourcePublication(state, files) {
  if (files.length !== 1) throw Error('Official resource publication receipt is required');
  const proof = readJson(files[0]), candidate = readJson(state.candidate.file);
  if (fingerprint(state.candidate.file).sha256 !== state.candidate.sha256
    || proof.schema !== 'microi.release.official-resources-published.v1'
    || proof.candidate?.file !== state.candidate.file || proof.candidate?.sha256 !== state.candidate.sha256
    || !Number.isFinite(Date.parse(proof.completedAt))) throw Error('Official resource publication candidate mismatch');
  const names = ['export-package.js','import-package.js','ai-app-publish-store.js','official-resource-api.js',
    'app.microi.form-engine.json','app.microi.module-engine.json','app.microi.saas-engine.json','app.microi.sso.json',
    'app.microi.store.json','app.microi.sys_user.json','app.microi.sys-config.json','app.microi.message-notification.json',
    'app.microi.ai-engine.json','app.microi.sys-log.json'];
  if (!Array.isArray(proof.resources) || proof.resources.length !== names.length) throw Error('Official resource readback is incomplete');
  const keys = [], projectionRows = [], policies = {Managed: 0, CreateIfMissing: 0};
  for (const name of names) {
    const key = 'Microi.Server/OfficialApplications/Resource/' + name, expected = candidate.files?.[key];
    const rows = proof.resources.filter(row => row?.name === name);
    if (rows.length !== 1 || !/^[a-f0-9]{64}$/.test(expected || '')
      || rows[0].sourceSha256 !== expected || rows[0].verifiedSha256 !== expected
      || !/^[a-f0-9]{64}$/.test(rows[0].remoteSha256 || '')
      || fingerprint(path.join(state.root, key)).sha256 !== expected) throw Error('Official resource readback mismatch: ' + name);
    if (name.endsWith('.json') && name !== 'app.microi.sys-log.json') {
      const model = readJson(path.join(state.root, key));
      if (!Array.isArray(model.SysApiEngines)) throw Error('Official resource projection input is invalid');
      for (const engine of model.SysApiEngines) {
        const key = String(engine?.ApiEngineKey || '').trim(), policy = model.ResourcePolicies?.ApiEngines?.[key]?.UpgradePolicy;
        if (!key || !Object.hasOwn(policies, policy)) throw Error('Official resource projection policy is invalid');
        keys.push(key.toLowerCase()); policies[policy]++;
        // 与线上控制面同一协议：Managed 绑定源码/版本/路由/稳定 Id，租户 Hook 只证明存在。
        projectionRows.push([String(engine.ApiEngineKey ?? ''), policy, ...(policy === 'Managed'
          ? [digest(String(engine.ApiV8Code ?? '')), engine.Version, engine.ApiAddress, engine.ApiRoutes, engine.Id]
          : ['present'])].map(value => String(value ?? '')).join('|'));
      }
    }
  }
  const projection = proof.projection;
  const packageNames = names.filter(name => name.endsWith('.json') && name !== 'app.microi.sys-log.json');
  if (!projection?.PackageHashes || typeof projection.PackageHashes !== 'object' || Array.isArray(projection.PackageHashes)
    || Object.keys(projection.PackageHashes).length !== packageNames.length
    || packageNames.some(name => projection.PackageHashes[name] !== proof.resources.find(row => row.name === name).remoteSha256)) {
    throw Error('Official resource projection package hashes mismatch');
  }
  if (!projection || projection.PackageCount !== 9 || projection.ManagedCount !== policies.Managed
    || projection.CreateIfMissingCount !== policies.CreateIfMissing || projection.VerifiedApiEngineCount !== keys.length
    || new Set(keys).size !== keys.length || !Array.isArray(projection.ApiEngineKeys)
    || JSON.stringify(projection.ApiEngineKeys.map(key => String(key).toLowerCase()).sort()) !== JSON.stringify(keys.sort())
    || !/^[a-f0-9]{64}$/i.test(projection.ProjectionSha256 || '')
    || projection.ProjectionSha256.toLowerCase() !== digest(projectionRows.sort().join('\n'))) throw Error('Official resource live projection is incomplete');
}

// Windows 扫描器可能短暂占用刚读回的会话文件；仍用原子替换，不删除目标、不降级逐字节覆盖。
export function replaceSessionFile(source, target, {platform = process.platform, rename = fs.renameSync,
  wait = milliseconds => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds)} = {}) {
  for (let attempt = 0; ; attempt++) {
    try { rename(source, target); return; }
    catch (error) {
      if (platform !== 'win32' || !['EPERM','EBUSY','EACCES'].includes(error.code) || attempt >= 5) throw error;
      wait(50 * (attempt + 1));
    }
  }
}
function imageId(image) {
  // containerd 的实际 .Id 可以是 manifest digest；禁止从 build 日志猜 config digest。
  const id = execFileSync('docker', ['image', 'inspect', image, '--format', '{{.Id}}'], {encoding: 'utf8', windowsHide: true, timeout: 30000}).trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(id)) throw Error('Docker image identity is unavailable');
  return id;
}
function snapshotTree(directory) {
  const result = [];
  function walk(folder) {
    if (fs.lstatSync(folder).isSymbolicLink()) throw Error('Release artifact directory uses a link');
    for (const name of fs.readdirSync(folder).sort()) {
      const file = path.join(folder, name), stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) throw Error('Release artifact uses a link');
      if (stat.isDirectory()) walk(file);
      else if (stat.isFile()) result.push(fingerprint(file));
      else throw Error('Unsupported release artifact');
      if (result.length > 30000) throw Error('Release artifact inventory is too large');
    }
  }
  walk(directory);
  if (!result.length) throw Error('Release artifact directory is empty');
  return result;
}

// 日志只保存公开版本、路径与指纹，不保存发布密码、Token 或进程环境。
// 断点只决定是否执行某一步；原候选、TRX/TAP、加密、冒烟与远端门禁仍须独立验证。
export class ReleaseSession {
  constructor(file, {root = process.cwd(), verifyTests = verifyPlatformReleaseEvidence, inspectRemote = inspectDockerRemote, inspectImage = imageId,
    verifyArchivedTests = inspectArchivedPlatformReleaseEvidence, archiveCopyFile = fs.copyFileSync,
    inspectOfficialPackage = inspectNugetPackage, readOfficialFlatBase = nugetFlatBase} = {}) {
    this.file = path.resolve(file); this.root = root;
    this.adapters = {verifyTests, inspectRemote, inspectImage, verifyArchivedTests, archiveCopyFile, inspectOfficialPackage, readOfficialFlatBase};
  }
  load(root = this.root) {
    const state = readJson(this.file);
    if (state.schema !== 'microi.release.session.v1' || state.root !== fs.realpathSync(root)
      || !/^\d+\.\d+\.\d+$/.test(state.version) || !Number.isSafeInteger(state.started)
      || state.started <= 0 || !inside(state.gateDir, this.file) || !state.stages || Array.isArray(state.stages)) throw Error('Release session identity does not match this workspace');
    verifyUnpublishedRepairHistory(state,this.file);
    return state;
  }
  save(state, fresh = false) {
    const temp = this.file + '.' + randomUUID() + '.tmp';
    if (fs.existsSync(this.file)) regular(this.file);
    if (fresh && fs.existsSync(this.file)) throw Error('Release session already exists; use --resume');
    fs.writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', {flag: 'wx', mode: 0o600});
    try { replaceSessionFile(temp, this.file); } catch (error) { fs.unlinkSync(temp); throw error; }
  }
  init(root, version, started, timingFile, gateDir, plan) {
    const state = {schema: 'microi.release.session.v1', root: fs.realpathSync(root), version, started: Number(started),
      timingFile: path.resolve(timingFile), gateDir: fs.realpathSync(gateDir), planHash: digest(plan), stages: {}};
    if (!inside(state.gateDir, this.file) || !/^\d+\.\d+\.\d+$/.test(version) || !Number.isSafeInteger(state.started) || state.started <= 0) throw Error('Invalid release session');
    this.save(state, true); return state;
  }
  plan(value) {
    const state=this.load(),last=state.credentialRotations?.at(-1);
    if(last){
      this.verifyCredentialRotation(state);
      if(last.newPlanHash!==digest(value))throw Error('Release channels or configuration changed; do not resume a different plan');
    }else if(state.planHash!==digest(value))throw Error('Release channels or configuration changed; do not resume a different plan');
  }
  verifyCredentialRotation(state=this.load()){
    const rows=state.credentialRotations;
    if(!Array.isArray(rows)||rows.length!==1||!state.controlRecovery)throw Error('Invalid credential-only rotation chain');
    const row=rows[0];
    if(row.originalPlanHash!==state.planHash||row.oldPlanHash!==state.planHash||row.changedPath!=='/ApiKey'||!row.apiKeyChanged
      ||fingerprint(row.controlProof.file).sha256!==row.controlProof.sha256||JSON.stringify(row.controlProof)!==JSON.stringify(state.controlRecovery)
      ||fingerprint(row.snapshot.file).sha256!==row.snapshot.sha256||fingerprint(regularRecoveryFile(row.configFile,state.root)).sha256!==row.newConfigSha256)
      throw Error('Credential-only rotation evidence changed');
    verifyControlProof(row.controlProof.file,{root:state.root});
    return row;
  }
  rotateNugetCredential(comparison,currentPlan,{configFile,snapshotFile,controlProof,dryRun=false}){
    const state=this.load();
    if(!comparison||comparison.schema!=='microi.release.credential-comparison.v1'||['oldConfigSha256','newConfigSha256','nonCredentialSha256','oldKeySha256','newKeySha256'].some(key=>!/^[a-f0-9]{64}$/.test(comparison[key]||'')))throw Error('Invalid credential comparison');
    if(typeof currentPlan!=='string'||!currentPlan.startsWith(comparison.newConfigSha256+'|'))throw Error('Current private config is not bound to this plan');
    const oldPlan=comparison.oldConfigSha256+currentPlan.slice(64);
    if(digest(oldPlan)!==state.planHash)throw Error('DPAPI snapshot is not the original release configuration and channel plan');
    verifyControlProof(controlProof,{root:state.root});
    const newPlanHash=digest(currentPlan);
    if(state.credentialRotations?.length){
      const last=this.verifyCredentialRotation(state);
      if(last.newPlanHash!==newPlanHash||last.oldConfigSha256!==comparison.oldConfigSha256||last.newConfigSha256!==comparison.newConfigSha256)throw Error('A different credential rotation is already registered');
      return {schema:'microi.release.credential-recovery.v1',dryRun,registered:true,idempotent:true,credentialsReady:true};
    }
    if(Object.keys(state.stages).some(key=>/^(?:nuget:|docker:)/.test(key)))throw Error('Credential recovery is limited to the pre-channel checkpoint');
    if(!comparison.apiKeyChanged){
      if(!dryRun)throw Error('The new NuGet credential has not been saved yet');
      return {schema:'microi.release.credential-recovery.v1',dryRun:true,registered:false,credentialsReady:false};
    }
    if(comparison.oldKeySha256===comparison.newKeySha256||comparison.oldConfigSha256===comparison.newConfigSha256)throw Error('NuGet credential must be the only actual configuration change');
    if(fingerprint(regularRecoveryFile(configFile,state.root)).sha256!==comparison.newConfigSha256)throw Error('Private config changed during rotation validation');
    const rotation={...comparison,changedPath:'/ApiKey',originalPlanHash:state.planHash,oldPlanHash:state.planHash,newPlanHash,configFile:path.resolve(configFile),snapshot:fingerprint(regularRecoveryFile(snapshotFile,state.gateDir)),controlProof:fingerprint(regularRecoveryFile(controlProof,state.gateDir)),recordedAt:new Date().toISOString()};
    if(!dryRun){state.credentialRotations=[rotation];state.controlRecovery=rotation.controlProof;this.save(state);}
    return {schema:'microi.release.credential-recovery.v1',dryRun,registered:!dryRun,credentialsReady:true,oldPlanHash:state.planHash,newPlanHash};
  }
  async registerNugetResumeRecovery(controlProof,currentPlan){
    const state=this.load();
    this.plan(currentPlan);
    if(state.credentialRotations?.length||state.controlRecovery)throw Error('NuGet resume control cannot combine credential recovery');
    const {proof}=verifyControlProof(controlProof,{root:state.root});
    if(proof.schema!=='microi.release.nuget-resume-control.v1'||path.resolve(proof.sessionFile)!==this.file)throw Error('Invalid NuGet resume control identity');
    const original=readJson(state.candidate.file);
    const {snapshotCandidate,changedReleaseCandidate}=await import('./release-candidate.mjs');
    const current=await snapshotCandidate(state.root,undefined,{testPolicy:'PlatformRelease',includeDocumentation:Boolean(original.documentationIncluded)});
    if(changedReleaseCandidate(original,current,{root:state.root,controlProof}).length)throw Error('Product changed during NuGet resume recovery');
    if(state.nugetResumeRecovery){
      if(state.nugetResumeRecovery.sha256!==fingerprint(controlProof).sha256)throw Error('A different NuGet resume control is already registered');
      return {registered:true,idempotent:true};
    }
    if(Object.keys(state.stages).some(key=>key==='docs'||key.startsWith('image:')||key.startsWith('docker:')))throw Error('NuGet resume repair is limited to the pre-Docker checkpoint');
    if(!Object.keys(state.stages).some(key=>key.startsWith('nuget:')))throw Error('NuGet resume repair requires accepted packages');
    for(const key of ['tests','client','backend'])if(!state.stages[key])throw Error('Required accepted release stage missing: '+key);
    const previous=process.env.MICROI_RELEASE_NUGET_RESUME_RECOVERY;
    process.env.MICROI_RELEASE_NUGET_RESUME_RECOVERY=path.resolve(controlProof);
    try{
      for(const key of Object.keys(state.stages))if(await this.decision(key)!=='reuse')throw Error('Original accepted evidence cannot be reused: '+key);
    }finally{if(previous===undefined)delete process.env.MICROI_RELEASE_NUGET_RESUME_RECOVERY;else process.env.MICROI_RELEASE_NUGET_RESUME_RECOVERY=previous;}
    state.nugetResumeRecovery=fingerprint(regularRecoveryFile(controlProof,state.gateDir));
    this.save(state);
    return {registered:true,idempotent:false,acceptedNuget:Object.keys(proof.acceptedNuget).length};
  }
  versionTransition(state, version, previousPlan, nextPlan, reason) {
    if (state.versionTransitions !== undefined && (!Array.isArray(state.versionTransitions) || state.versionTransitions.length))
      throw Error('Only one explicit unaccepted version transition is permitted');
    if (state.controlRecovery || state.nugetResumeRecovery || state.credentialRotations)
      throw Error('Control or credential recovery cannot be combined with a version transition');
    const parse = value => {
      if (typeof value !== 'string' || !/^\d+\.\d+\.\d+$/.test(value)) throw Error('Invalid final release version');
      const parts = value.split('.').map(Number);
      if (!parts.every(Number.isSafeInteger)) throw Error('Invalid final release version');
      return parts;
    };
    const oldParts = parse(state.version), newParts = parse(version);
    const changedPart = oldParts.findIndex((part, index) => part !== newParts[index]);
    if (changedPart < 0 || newParts[changedPart] <= oldParts[changedPart]) throw Error('Final release version must advance');
    const planParts = String(previousPlan).split('|');
    // Docker 方案本身也含竖线；除版本外，整份原计划作为不透明字节保持不变。
    if (digest(previousPlan) !== state.planHash || planParts.length < 7 || planParts[1] !== state.version)
      throw Error('Original release plan does not match');
    planParts[1] = version;
    if (planParts.join('|') !== nextPlan) throw Error('Version transition cannot change credentials, channels or test scope');
    const history = state.candidateHistory || [];
    for (const entry of [...history, ...(state.candidate ? [{candidate: state.candidate}] : [])]) {
      if (!entry?.candidate || this.checked(state, entry.candidate.file).sha256 !== entry.candidate.sha256)
        throw Error('Original candidate evidence changed');
    }
    return {from: state.version, to: version, previousPlanHash: state.planHash,
      nextPlanHash: digest(nextPlan), changedAt: new Date().toISOString(), reason};
  }
  retargetUnacceptedVersion(version, previousPlan, nextPlan) {
    const state = this.load();
    // 普通顺延仍要求没有已接受阶段。碰撞恢复须单独核对远端和归档原始证据。
    if (Object.keys(state.stages).length || state.testReceipt || state.unpublishedRepairs)
      throw Error('Accepted release stages prevent version transition');
    const transition = this.versionTransition(state, version, previousPlan, nextPlan, 'ExplicitUnacceptedVersionTransition');
    const history = state.candidateHistory || [];
    if (state.candidate) state.candidateHistory = [...history, {candidate: state.candidate,
      clientVersion: state.clientVersion, invalidatedAt: transition.changedAt, reason: transition.reason}];
    state.version = version; state.planHash = transition.nextPlanHash; state.versionTransitions = [transition];
    delete state.candidate; delete state.clientVersion;
    this.save(state); return transition;
  }
  async retargetOfficialNugetCollision(version, previousPlan, nextPlan, configFile) {
    const state = this.load();
    const transition = this.versionTransition(state, version, previousPlan, nextPlan, nugetCollisionTransitionReason);
    const stages = Object.keys(state.stages).sort();
    if (JSON.stringify(stages) !== '["backend","client","tests"]' || !state.testReceipt)
      throw Error('NuGet collision recovery requires only the three sealed internal stages');
    if (fs.readdirSync(state.gateDir).some(name => name.startsWith(`nuget-remote-${state.version}-`)))
      throw Error('A successful NuGet preflight may have enabled uploads; version transition refused');
    const config = this.checked(state, configFile);
    const settings = JSON.parse(fs.readFileSync(config.file, 'utf8').replace(/^\uFEFF/, ''));
    if (config.sha256 !== previousPlan.split('|')[0] || (settings.Source || officialNuget) !== officialNuget)
      throw Error('Original official NuGet configuration does not match');
    const packages = state.stages.backend.files.filter(item => item.file.endsWith(`.${state.version}.nupkg`));
    if (!packages.length) throw Error('Sealed NuGet inventory is missing');
    const flatBase = await this.adapters.readOfficialFlatBase(officialNuget);
    let collision;
    for (const item of packages) {
      const file = this.checked(state, item.file);
      if (file.sha256 !== item.sha256) throw Error('Sealed NuGet artifact changed');
      try {
        await this.adapters.inspectOfficialPackage(file.file, officialNuget, {flatBase});
      } catch (error) {
        if (error.code !== 'nuget-package-collision') throw error;
        collision = {package: path.basename(file.file), localSha256: file.sha256};
        break;
      }
    }
    if (!collision) throw Error('Official NuGet package collision could not be confirmed');
    return archiveUnpublishedCandidate(this, state, previousPlan, {
      verifyArchivedTests: this.adapters.verifyArchivedTests, copyFile: this.adapters.archiveCopyFile,
      transition: {...transition, collision},
    });
  }
  invalidateUnacceptedCandidate() {
    const state = this.load();
    // 仅修复尚未取得任何成功阶段的失败候选；一旦有测试/产物/渠道回执就保持原来的严格拒绝。
    // 旧候选和 TRX/TAP 不删除、不改签；同一会话的版本、渠道和累计起点始终保留。
    if (Object.keys(state.stages).length || state.testReceipt) throw Error('Accepted release stages prevent refreezing this candidate');
    if (!state.candidate || fingerprint(state.candidate.file).sha256 !== state.candidate.sha256)
      throw Error('Original candidate evidence changed');
    state.candidateHistory = [...(state.candidateHistory || []), {
      candidate: state.candidate, clientVersion: state.clientVersion,
      invalidatedAt: new Date().toISOString(), reason: 'ExplicitUnacceptedSourceRepair'
    }];
    delete state.candidate; delete state.clientVersion;
    this.save(state);
  }
  async repairUnpublishedCandidate(currentPlan) {
    return archiveUnpublishedCandidate(this,this.load(),currentPlan,{
      verifyArchivedTests:this.adapters.verifyArchivedTests,copyFile:this.adapters.archiveCopyFile});
  }
  async repairUnpublishedCandidateAfterCredentialChange(currentPlan,comparison) {
    const state=this.load();
    if(comparison?.schema!=='microi.release.credential-comparison.v1'||comparison.apiKeyChanged!==true||
      !/^[a-f0-9]{64}$/.test(comparison.oldConfigSha256||'')||!/^[a-f0-9]{64}$/.test(comparison.newConfigSha256||'')||
      comparison.oldConfigSha256===comparison.newConfigSha256||
      typeof currentPlan!=='string'||!currentPlan.startsWith(comparison.newConfigSha256+'|'))
      throw Error('The original and replacement NuGet configurations must differ only by ApiKey');
    const originalPlan=comparison.oldConfigSha256+currentPlan.slice(64);
    // 产品源码已变化，必须归档旧测试及产物。凭据轮换只改配置摘要，不授予复用旧门禁的权利。
    return archiveUnpublishedCandidate(this,state,originalPlan,{
      verifyArchivedTests:this.adapters.verifyArchivedTests,copyFile:this.adapters.archiveCopyFile,
      credentialChange:{changedPath:'/ApiKey',previousPlanHash:state.planHash,nextPlanHash:digest(currentPlan)}});
  }
  bind(candidateFile, clientVersion) {
    const state = this.load(), candidate = readJson(candidateFile);
    const scope = process.env.MICROI_RELEASE_TEST_POLICY === 'Guance' ? 'Guance' : 'PlatformRelease';
    if (candidate.scope !== scope || clientVersion !== state.version) throw Error('Frozen release version or scope mismatch');
    if (state.candidate && (state.candidate.sha256 !== fingerprint(candidateFile).sha256 || state.clientVersion !== clientVersion)) throw Error('Cannot replace a frozen release candidate');
    state.candidate = fingerprint(candidateFile); state.clientVersion = clientVersion; this.save(state);
  }
  checked(state, file) {
    const full = path.resolve(file);
    if (!inside(state.root, full) && !inside(state.gateDir, full)) throw Error('Release evidence is outside the workspace and gate directory');
    return fingerprint(full);
  }
  async decision(key) {
    const state = this.load(), stage = Object.hasOwn(state.stages, key) ? state.stages[key] : null;
    if (key === 'resources' && (!stage || Array.isArray(stage.files) && stage.files.length === 0)
      && (state.controlRecovery || state.nugetResumeRecovery) && !this.deferredResourcesAllowed(state)) throw Error('Resource writeback would change the original control recovery binding; refusing recovery');
    if (!stage) return 'run';
    if (key === 'resources' && Array.isArray(stage.files) && stage.files.length === 0) return 'run';
    for (const proof of stage.files) if (this.checked(state, proof.file).sha256 !== proof.sha256) throw Error('Completed release evidence changed: ' + key);
    if (stage.tree && JSON.stringify(snapshotTree(stage.tree.directory)) !== JSON.stringify(stage.tree.files)) throw Error('Completed release artifact changed: ' + key);
    if (key === 'tests') await this.adapters.verifyTests(state.testReceipt, state.candidate.file);
    if (key === 'resources') verifyResourcePublication(state, stage.files.map(proof => proof.file));
    if (stage.image && this.adapters.inspectImage(stage.image) !== stage.image) throw Error('Completed release image is missing or changed');
    if (stage.tag) {
      const current = this.adapters.inspectRemote(stage.tag.tag);
      if (current.state !== 'present' || current.digest !== stage.tag.digest) throw Error('Published Docker tag changed; refusing to overwrite it');
    }
    return 'reuse';
  }
  deferredResourcesAllowed(state) {
    // 只接续原生流程尚未首次发布的资源。旧空占位、已有成功回执、凭据恢复仍不可改签。
    if(state.controlRecovery||!state.nugetResumeRecovery||Object.hasOwn(state.stages,'resources'))return false;
    const {proof}=verifyControlProof(state.nugetResumeRecovery.file,{root:state.root});
    return !Object.hasOwn(proof.originalSession.stages,'resources');
  }
  async seal(key, files = [], {tree, image, tagReceipt} = {}) {
    const state = this.load();
    if (!/^(?:tests|resources|client|backend|docs|image:[a-z0-9_-]+|nuget:[A-Za-z0-9_.-]+|docker:[A-Za-z0-9.:/_-]+)$/.test(key)) throw Error('Invalid release stage');
    if (key === 'resources' && (state.controlRecovery || state.nugetResumeRecovery) && !this.deferredResourcesAllowed(state)) throw Error('Resource writeback cannot reseal an existing control recovery binding');
    if (!state.candidate || this.checked(state, state.candidate.file).sha256 !== state.candidate.sha256) throw Error('Frozen candidate receipt changed');
    const stage = {completedAt: new Date().toISOString(), files: files.map(file => this.checked(state, file))};
    if (key === 'resources') verifyResourcePublication(state, files);
    if (key === 'tests') {
      if (files.length !== 1) throw Error('Original test evidence is required');
      await this.adapters.verifyTests(path.resolve(files[0]), state.candidate.file);
      state.testReceipt = path.resolve(files[0]);
    }
    if (tree) { if (!inside(state.root, path.resolve(tree))) throw Error('Artifact tree is outside workspace'); stage.tree = {directory: path.resolve(tree), files: snapshotTree(tree)}; }
    if (image) stage.image = this.adapters.inspectImage(image);
    if (tagReceipt) {
      const proof = readJson(tagReceipt);
      if (proof.schema !== 'microi.release.docker-published-tag.v1' || proof.published !== true || key !== 'docker:' + proof.tag
        || !/^sha256:[a-f0-9]{64}$/.test(proof.digest)) throw Error('Docker publication is not independently confirmed');
      stage.files.push(this.checked(state, tagReceipt)); stage.tag = {tag: proof.tag, digest: proof.digest};
    }
    state.stages[key] = stage; this.save(state); return stage;
  }
}

async function main() {
  const [mode, file, ...args] = process.argv.slice(2), session = new ReleaseSession(file);
  if (mode === 'init') { const [root, version, started, timing, gate, ...plans] = args; session.init(root, version, started, timing, gate, plans.join('\n')); }
  else if (mode === 'plan') session.plan(args.join('\n'));
  else if (mode === 'get') {
    const state = session.load(), fields = {version: state.version, started: state.started, timing: state.timingFile, gate: state.gateDir,
      candidate: state.candidate?.file || '', clientVersion: state.clientVersion || '', tests: state.testReceipt || '',controlRecovery:state.controlRecovery?.file||'',nugetResumeRecovery:state.nugetResumeRecovery?.file||'',credentialConfigSha256:state.credentialRotations?.at(-1)?.newConfigSha256||''};
    if (!Object.hasOwn(fields, args[0])) throw Error('Unknown release session field');
    process.stdout.write(String(fields[args[0]]));
  }
  else if (mode === 'decision') process.stdout.write(await session.decision(args[0]));
  else if (mode === 'bind') session.bind(args[0], args[1]);
  else if (mode === 'invalidate-unaccepted-candidate') session.invalidateUnacceptedCandidate();
  else if (mode === 'repair-unpublished-candidate') await session.repairUnpublishedCandidate(args[0]);
  else if (mode === 'retarget-unaccepted-version') {
    if (args[3] && Object.keys(session.load().stages).length) {
      await session.retargetOfficialNugetCollision(args[0], args[1], args[2], args[3]);
    } else {
      session.retargetUnacceptedVersion(args[0], args[1], args[2]);
    }
  }
  else if (mode === 'seal') await session.seal(args[0], args.slice(1));
  else if (mode === 'seal-tree') await session.seal(args[0], [], {tree: args[1], ...(args[2] ? {image: args[2]} : {})});
  else if (mode === 'seal-image') await session.seal(args[0], [], {image: args[1]});
  else if (mode === 'seal-backend') {
    const packages = fs.readFileSync(regular(args[1]), 'utf8').split('\0').filter(Boolean);
    if (!packages.length) throw Error('Backend package inventory is empty');
    await session.seal('backend', [args[0], ...packages]);
  }
  else if (mode === 'pending-packages') {
    const state = session.load(), output = path.resolve(args[1]);
    if (!inside(state.gateDir, output)) throw Error('Pending package list must be in release gate');
    const pending = [];
    for (const pkg of fs.readFileSync(regular(args[0]), 'utf8').split('\0').filter(Boolean))
      if (await session.decision('nuget:' + path.basename(pkg)) !== 'reuse') pending.push(pkg);
    fs.writeFileSync(output, pending.length ? pending.join('\0') + '\0' : '');
  }
  else if (mode === 'image') { const state = session.load(); if (await session.decision(args[0]) !== 'reuse' || !state.stages[args[0]].image) throw Error('Release image checkpoint missing'); process.stdout.write(state.stages[args[0]].image); }
  else if (mode === 'seal-tag') await session.seal('docker:' + args[0], [], {tagReceipt: args[1]});
  else throw Error('Unknown release session operation');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error('Release session refused: ' + error.message); process.exitCode = 2; });
