import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {
  advanceOfficialPackageVersion,
  validateOfficialPackageChangeLog,
  validateOfficialPackageInstallContracts,
  validateOfficialResourceEngineCandidate,
  validateReadableOfficialResource,
  getMessageNotificationContractKeys,
} from './resource-sync-core.mjs';
import { validatePaymentMetadataContract } from './configure-payment-channel-metadata-resource.mjs';
import { validateOfficialLeftTreeOptionsPackage } from './configure-official-left-tree-resource.mjs';
import { validateGeneratorAiTrialPackage } from './ai-trial-generator-contract.mjs';
import { choosePublishablePackageVersion, getEmbeddedEngineSource } from './application-store-replica-sync.mjs';
import { withoutReviewedTrial } from './fixtures/ai-trial-models.mjs';

const source = fs.readFileSync(new URL('./refresh-resources.mjs', import.meta.url), 'utf8');
const start = source.indexOf('function validateReleaseCandidate(name, content) {');
const end = source.indexOf('\nfunction normalizeDownloadedResource(', start);
assert.ok(start >= 0 && end > start, 'load the complete actual release validator, without its network/publish main');
const actualValidator = new vm.Script(source.slice(start, end) + '\nvalidateReleaseCandidate;', {
  filename: 'actual-refresh-release-validator.js',
}).runInNewContext({
  createHash,
  validateOfficialPackageChangeLog,
  validateOfficialPackageInstallContracts,
  validateOfficialResourceEngineCandidate,
  validateReadableOfficialResource,
  getMessageNotificationContractKeys,
  validatePaymentMetadataContract,
  validateOfficialLeftTreeOptionsPackage,
  validateGeneratorAiTrialPackage,
  getEmbeddedEngineSource,
}, { timeout: 1000 });
const load = name => JSON.parse(fs.readFileSync(new URL('./' + name, import.meta.url), 'utf8'));
const validate = (name, model) => actualValidator(name, JSON.stringify(model));
const aiName = 'app.microi.ai-engine.json';
const userName = 'app.microi.sys_user.json';
const key = 'platform-directory-batch-delete';
const versioned = (name, version) => {
  const model = name === aiName ? withoutReviewedTrial(load(name)) : load(name);
  advanceOfficialPackageVersion(model.PackageInfo, version, '2026-11-12 08:00:00');
  // 历史包不能携带 8.7.19 才引入的企业目录接口；新包仍须完整校验。
  if(name===userName && Number(version.replace(/^v/,'').split('.').map((x,i)=>Number(x)*[1000000,1000,1][i]).reduce((a,b)=>a+b,0))<8007019){
    const laterKeys=['platform-enterprise-directory','platform-enterprise-directory-worker','platform-enterprise-session'];
    model.SysApiEngines=model.SysApiEngines.filter(e=>!laterKeys.includes(e.ApiEngineKey));
    for(const laterKey of laterKeys)delete model.ResourcePolicies.ApiEngines[laterKey];
    model.PackageInfo.RequiredPlatformCapabilities=model.PackageInfo.RequiredPlatformCapabilities.filter(x=>!['EnterpriseDirectory/1','V8.Method.EnterpriseDirectoryAtom','V8.Method.EnterpriseDirectorySessionAtom'].includes(x));
    model.PackageInfo.ApiEngineCount=model.SysApiEngines.length;
  }
  // Historical pre8717 fixtures must not retain the subsequently added905 engine/capabilities.
  if(name===userName && Number(version.replace(/^v/,'').split('.').map((x,i)=>Number(x)*[1000000,1000,1][i]).reduce((a,b)=>a+b,0))<8007017){
    model.SysApiEngines=model.SysApiEngines.filter(e=>e.ApiEngineKey!=='platform-first-password-change');delete model.ResourcePolicies.ApiEngines['platform-first-password-change'];
    model.PackageInfo.RequiredPlatformCapabilities=model.PackageInfo.RequiredPlatformCapabilities.filter(x=>!['ApiEngine:platform-first-password-change@v1.0.0','V8.Method.ManageFirstPasswordChange'].includes(x));model.PackageInfo.ApiEngineCount=model.SysApiEngines.length;
  }
  if(name===userName && Number(version.replace(/^v/,'').split('.').map((x,i)=>Number(x)*[1000000,1000,1][i]).reduce((a,b)=>a+b,0))<8007018){
    const laterKeys=['platform-account-directory-tree-options','platform-account-directory-tree-hook'];
    model.SysApiEngines=model.SysApiEngines.filter(e=>!laterKeys.includes(e.ApiEngineKey));
    for(const laterKey of laterKeys)delete model.ResourcePolicies.ApiEngines[laterKey];
    model.PackageInfo.RequiredPlatformCapabilities=model.PackageInfo.RequiredPlatformCapabilities.filter(x=>!laterKeys.some(k=>x.startsWith('ApiEngine:'+k+'@')));
    model.PackageInfo.ApiEngineCount=model.SysApiEngines.length;
  }
  // 历史版本夹具不能携带后续9.0.6新增归档接口，保留旧四接口发布合同的负向验证。
  if(name===aiName && Number(version.replace(/^v/,'').split('.').map((x,i)=>Number(x)*[1000000,1000,1][i]).reduce((a,b)=>a+b,0))<9000006){
    model.SysApiEngines=model.SysApiEngines.filter(e=>e.ApiEngineKey!=='platform-mcp-conversation');
    delete model.ResourcePolicies.ApiEngines['platform-mcp-conversation'];
    model.PackageInfo.ApiEngineCount=model.SysApiEngines.length;
  }
  if(name===aiName && Number(version.replace(/^v/,'').split('.').map((x,i)=>Number(x)*[1000000,1000,1][i]).reduce((a,b)=>a+b,0))<9000008){
    model.SysApiEngines=model.SysApiEngines.filter(e=>e.ApiEngineKey!=='platform-local-media-limits');
    delete model.ResourcePolicies.ApiEngines['platform-local-media-limits'];
    model.PackageInfo.RequiredPlatformCapabilities=model.PackageInfo.RequiredPlatformCapabilities.filter(x=>!['ApiEngine:platform-local-media-limits@v1.0.0','V8.Method.RunPlatformApiRuntime:LocalMediaLimits'].includes(x));
    model.PackageInfo.ApiEngineCount=model.SysApiEngines.length;
  }
  return model;
};
const withoutBatch = model => {
  model.SysApiEngines = model.SysApiEngines.filter(row => row.ApiEngineKey !== key);
  delete model.ResourcePolicies.ApiEngines[key];
  model.PackageInfo.ApiEngineCount = model.SysApiEngines.length;
  return model;
};

test('actual release version preference promotes changed AI package without importing directory ownership', () => {
  const selected = choosePublishablePackageVersion('v7.8.2', 'v7.8.2', '9.0.3');
  assert.equal(selected, 'v9.0.3');
  const model = versioned(aiName, selected);
  assert.equal(model.SysApiEngines.some(row => row.ApiEngineKey === key), false);
  assert.equal(model.SysApiEngines.length, 4);
  assert.doesNotThrow(() => validate(aiName, model));
});

test('actual AI release validator still rejects foreign directory engine even with a matching count/policy', () => {
  const model = versioned(aiName, 'v9.0.3');
  const row = load(userName).SysApiEngines.find(item => item.ApiEngineKey === key);
  assert.ok(row);
  model.SysApiEngines.push(structuredClone(row));
  model.ResourcePolicies.ApiEngines[key] = { Ownership: 'Platform', UpgradePolicy: 'Managed' };
  model.PackageInfo.ApiEngineCount = model.SysApiEngines.length;
  assert.throws(() => validate(aiName, model), /接口引擎唯一归属清单不正确/);
});

test('actual AI release validator accepts only the protected v9.0.8 media limits contract', () => {
  const model = load(aiName);
  assert.doesNotThrow(() => validate(aiName, model));
  for (const mutate of [
    value => { value.PackageInfo.ServerMinVersion = '9.1.9'; },
    value => { value.SysApiEngines.find(row => row.ApiEngineKey === 'platform-local-media-limits').AllowAnonymous = 1; },
    value => { value.SysApiEngines.find(row => row.ApiEngineKey === 'platform-local-media-limits').ApiRole = ''; },
    value => { value.SysApiEngines.find(row => row.ApiEngineKey === 'platform-local-media-limits').ApiV8Code += '\n// extra'; },
    value => { value.ResourcePolicies.ApiEngines['platform-local-media-limits'].Ownership = 'Tenant'; },
    value => { value.PackageInfo.RequiredPlatformCapabilities = []; },
  ]) {
    const invalid = structuredClone(model);
    mutate(invalid);
    assert.throws(() => validate(aiName, invalid));
  }
});

for (const version of ['v8.7.13', 'v9.0.3']) {
  test('actual system-account validator accepts its complete protected batch contract at ' + version, () => {
    assert.doesNotThrow(() => validate(userName, versioned(userName, version)));
  });
  test('actual system-account validator rejects missing batch engine at ' + version, () => {
    assert.throws(() => validate(userName, withoutBatch(versioned(userName, version))), /接口引擎唯一归属清单不正确/);
  });
}

for (const marker of [
  'AuthorizeMcpRoleManagement',
  'input.Ids.length > 50',
  'platform-sys-user-admin',
  'FailedCount',
  'V8.CurrentUser.Id',
  'Number(row.Level) >= 9999',
]) {
  test('actual system-account validator refuses removal of batch safety predicate ' + marker, () => {
    const model = versioned(userName, 'v9.0.3');
    const row = model.SysApiEngines.find(item => item.ApiEngineKey === key);
    assert.ok(row.ApiV8Code.includes(marker));
    row.ApiV8Code = row.ApiV8Code.replaceAll(marker, 'removed_safety_predicate');
    assert.throws(() => validate(userName, model), /缺少系统目录批量删除的可信身份、边界或逐项回执/);
  });
}

test('pre-threshold system-account fixture keeps the original nine-engine compatibility contract', () => {
  const model = withoutBatch(versioned(userName, 'v8.7.12'));
  assert.equal(model.SysApiEngines.length, 9);
  assert.doesNotThrow(() => validate(userName, model));
});

test('pre-threshold system-account fixture does not silently accept an undeclared tenth engine', () => {
  assert.throws(() => validate(userName, versioned(userName, 'v8.7.12')), /接口引擎唯一归属清单不正确/);
});
