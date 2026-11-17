import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { configureAiTrialPublishContract, trialPackageContract } from './configure-ai-trial-publish-contract.mjs';

const source = readFileSync(new URL('./official-resource-api.js', import.meta.url), 'utf8');
const invoke = new Function('asArray', 'findEngine', 'compareVersions', 'text', 'sha256', 'model',
  trialPackageContract + ';return validateOfficialAiTrialPackage(model);');
const compare = (left, right) => {
  const first = String(left).replace(/^v/, '').split('.').map(Number);
  const second = String(right).replace(/^v/, '').split('.').map(Number);
  for (let index = 0; index < 3; index++) if (first[index] !== second[index]) return first[index] - second[index];
  return 0;
};
function validate(model, digest = '49e3d443bb2bf19a16be069cadfd2d1fae5370adec0afbb026b4b1cbb24b6b33') {
  return invoke(value => value || [], (value, key) => value.SysApiEngines.find(row => row.ApiEngineKey === key),
    compare, value => String(value ?? ''), () => digest, model);
}
function packageModel() {
  const key = 'platform-ai-trial-apply';
  return { PackageInfo: { Version: 'v9.0.10', ServerMinVersion: '9.1.11',
    RequiredPlatformCapabilities: ['ServerFeature:OfficialAiTrialGrantV1', 'V8.Method.GetTrustedClientIP', `ApiEngine:${key}@v1.0.2`] },
  SysApiEngines: [{ ApiEngineKey: key, Id: '01M7KVT5VWPEV480WH3N18JH2R', Version: 'v1.0.2',
    ApiAddress: '/apiengine/' + key, AllowAnonymous: 1, IsEnable: 1, IsDeleted: 0,
    StopHttp: 0, EnableLog: 0, ResponseType: 'HTTP', ApiV8Code: 'fixture' }],
  ResourcePolicies: { ApiEngines: { [key]: { Ownership: 'Platform', UpgradePolicy: 'Managed' } } },
  DiyTables: [{ Name: 'mci_ai_trial_application' }],
  DDLStatements: ['request', 'ip_day', 'key'].map(name => ({ TableName: 'mci_ai_trial_application', IndexName: 'uk_ai_trial_' + name })),
  DataSets: [] };
}

test('historical package closures remain exact and the new version must declare its protocol', () => {
  for (const version of ['v9.0.6', 'v9.0.8', 'v9.0.9', 'v9.1.0']) {
    assert.deepEqual(validate({ PackageInfo: { Version: version }, SysApiEngines: [] }), []);
  }
  assert.throws(() => validate({ PackageInfo: { Version: 'v9.0.10' }, SysApiEngines: [] }));
  assert.deepEqual(validate(packageModel()), ['platform-ai-trial-apply']);
});

test('new public issuer rejects source drift, enabled logging, missing quota indexes and runtime data', () => {
  assert.throws(() => validate(packageModel(), '0'.repeat(64)));
  const logging = packageModel(); logging.SysApiEngines[0].EnableLog = 1;
  assert.throws(() => validate(logging));
  const index = packageModel(); index.DDLStatements.pop();
  assert.throws(() => validate(index));
  const records = packageModel(); records.DataSets.push({ TableName: 'mci_ai_trial_application', Rows: [{ Id: 'credential-record' }] });
  assert.throws(() => validate(records));
});

test('control-plane transformation is idempotent and preserves the original exact-closure assertion', () => {
  const candidate = configureAiTrialPublishContract(source);
  assert.equal(configureAiTrialPublishContract(candidate), candidate);
  assert.match(candidate, /assertExactEngineKeys\(packageModel, expectedAiEngineKeys, name\)/);
  assert.throws(() => configureAiTrialPublishContract('unrelated'));
});
