import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { configurePackageModel, packageDefinitions } from './configure-v8-first-platform-packages.mjs';
import { historicalAiModel } from './fixtures/ai-trial-models.mjs';
const load = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const definition = packageDefinitions.find(row => row.file === 'app.microi.ai-engine.json');
const schema = load('./ai-trial-native-schema.source.json');
const key = 'platform-ai-trial-apply', table = 'mci_ai_trial_application';
const capabilities = ['ApiEngine:' + key + '@v1.0.2', 'ServerFeature:OfficialAiTrialGrantV1', 'V8.Method.GetTrustedClientIP'];
const identity = {
  DiyTables: row => row.Name, DiyFields: row => row.TableId + ':' + row.Name,
  PhysicalColumns: row => row.TABLE_NAME + ':' + row.COLUMN_NAME,
  DDLStatements: row => row.TableName + ':' + (row.IndexName || ''),
  SysMenus: row => row.Id, SysApiEngines: row => row.ApiEngineKey,
};

// 用完整新包剥离已审核增量，复原真实旧包；不是把当前七引擎断言全部换成七。
export function historicalAi() {
  return historicalAiModel();
}
function trialAi() {
  const model = historicalAi();
  for (const name of Object.keys(identity)) model[name].push(...structuredClone(schema[name]));
  model.ResourcePolicies.ApiEngines[key] = { Ownership: 'Platform', UpgradePolicy: 'Managed' };
  model.PackageInfo.RequiredPlatformCapabilities.push(...capabilities);
  for (const [count, name] of Object.entries({ TableCount: 'DiyTables', FieldCount: 'DiyFields',
    DDLCount: 'DDLStatements', PhysicalColumnCount: 'PhysicalColumns', MenuCount: 'SysMenus', ApiEngineCount: 'SysApiEngines' }))
    model.PackageInfo[count] = model[name].length;
  return model;
}
test('historical six-engine AI model remains exact and never receives an unrequested trial issuer', () => {
  const model = historicalAi();
  assert.equal(createHash('sha256').update(JSON.stringify(model, null, 2) + '\n').digest('hex'),
    '0f18ad0edfdd1569bd5d63304c836bc2ead56b1689e02adbb1dbf47ef55ae5ff');
  assert.equal(model.SysApiEngines.length, 6);
  assert.deepEqual(configurePackageModel(structuredClone(model), definition), model);
});
test('complete independently published trial extension preserves every declaration and is byte-idempotent', () => {
  const model = trialAi();
  assert.equal(model.SysApiEngines.length, 7);
  for (let attempt = 0; attempt < 3; attempt++)
    assert.deepEqual(configurePackageModel(structuredClone(model), definition), model);
});
for (const [name, change] of [
  ['missing physical table', model => model.DiyTables = model.DiyTables.filter(row => row.Name !== table)],
  ['missing field', model => model.DiyFields = model.DiyFields.filter(row => row.Name !== 'IpDayKey')],
  ['missing physical column', model => model.PhysicalColumns = model.PhysicalColumns.filter(row => row.COLUMN_NAME !== 'ApiKeyHash')],
  ['missing quota index', model => model.DDLStatements = model.DDLStatements.filter(row => row.IndexName !== 'uk_ai_trial_ip_day')],
  ['changed quota index', model => model.DDLStatements.find(row => row.IndexName === 'uk_ai_trial_ip_day').DDL += '\n-- changed'],
  ['missing administrator menu', model => model.SysMenus = model.SysMenus.filter(row => row.Id !== schema.SysMenus[0].Id)],
  ['missing issuer', model => model.SysApiEngines = model.SysApiEngines.filter(row => row.ApiEngineKey !== key)],
  ['missing protocol declaration', model => model.PackageInfo.RequiredPlatformCapabilities = model.PackageInfo.RequiredPlatformCapabilities.filter(row => row !== 'ServerFeature:OfficialAiTrialGrantV1')],
  ['old version with new issuer', model => model.PackageInfo.Version = 'v9.0.9'],
  ['unsupported host', model => model.PackageInfo.ServerMinVersion = '9.1.10'],
  ['secret logging enabled', model => model.SysApiEngines.find(row => row.ApiEngineKey === key).EnableLog = 1],
  ['changed trusted source', model => model.SysApiEngines.find(row => row.ApiEngineKey === key).ApiV8Code += '\nreturn V8.Param;'],
  ['tenant ownership', model => model.ResourcePolicies.ApiEngines[key].UpgradePolicy = 'CreateIfMissing'],
  ['credentials seed', model => model.DataSets.push({ TableName: table, Rows: [{ ApiKeyCipher: 'must-never-ship' }] })],
]) test('incomplete trial extension fails before mutation: ' + name, () => {
  const model = trialAi(); change(model); const before = structuredClone(model);
  assert.throws(() => configurePackageModel(model, definition), /Trial/i);
  assert.deepEqual(model, before);
});
