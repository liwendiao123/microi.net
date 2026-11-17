import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { configureLicenseFilesPackage, licenseFilesSource } from './configure-license-files-resource.mjs';

const source = () => fs.readFileSync(new URL('./official-account-licenses.js', import.meta.url), 'utf8');
const run = V8 => new Function('V8', source())(V8);
function fixture({ edition = 'Enterprise', expiry = '', state = 1, record } = {}) {
  const queries = [];
  const user = { Id: 'owner', Account: 'owner-account', Name: '联系人', Phone: '123', LicenseType: edition, LicenseExpirationDate: expiry, State: state };
  const V8 = {
    CurrentUser: { Id: 'owner', LicenseType: 'Enterprise', Account: 'forged-cache' },
    Param: {}, Db: { FromSql(sql) {
      const values = [];
      queries.push({ sql, values });
      return { AddInParameter(key, value) { values.push([key, value]); return this; },
        First: () => sql.includes('FROM sys_user') ? user : record };
    } },
    FormEngine: { GetTableData: (table, params) => ({ Code: 1, Data: [], DataCount: 0, query: params }) },
  };
  return { V8, queries };
}

test('capabilities use the authoritative account and never cached edition or submitted identity', () => {
  for (const edition of ['Personal', 'Enterprise', 'OpenSource', '']) {
    const { V8, queries } = fixture({ edition });
    V8.Param = { Action: 'Capabilities', UserId: 'someone-else', LicenseType: 'Enterprise' };
    const result = run(V8);
    assert.equal(result.Code, 1);
    assert.equal(result.Data.CanGenerate, ['Personal', 'Enterprise'].includes(edition));
    assert.equal(result.Data.Account, 'owner-account');
    assert.deepEqual(queries[0].values, [['@userId', 'owner']]);
  }
});

test('expired, invalid and disabled account rights cannot download licenses', () => {
  for (const options of [{ expiry: '2020-01-01 00:00:00' }, { expiry: 'invalid' }, { state: 2 }, { edition: 'OpenSource' }]) {
    const { V8, queries } = fixture(options);
    V8.Param = { Action: 'Download', RecordId: 'record-1' };
    assert.notEqual(run(V8).Code, 1);
    assert.equal(queries.length, 1);
  }
});

test('download binds current owner, record and issued status on the primary database', () => {
  const record = { Id: 'record-1', LicenseContent: '{"signed":true}', Status: 'Issued', Revoked: 0, ExpirationDate: '2099-01-01 00:00:00' };
  const { V8, queries } = fixture({ record });
  V8.Param = { Action: 'Download', RecordId: 'record-1', ApplyUserId: 'other' };
  const result = run(V8);
  assert.equal(result.Code, 1);
  assert.equal(result.Data.LicenseContent, record.LicenseContent);
  assert.match(queries[1].sql, /ApplyUserId\s*=\s*@userId/);
  assert.deepEqual(queries[1].values, [['@recordId', 'record-1'], ['@userId', 'owner']]);
});

test('missing, revoked, pending, expired and empty records do not produce downloads', () => {
  for (const record of [null, { Status: 'Issued', Revoked: 1 }, { Status: 'Pending' },
    { Status: 'Issued', Revoked: 0, ExpirationDate: '2020-01-01', LicenseContent: 'old' },
    { Status: 'Issued', Revoked: 0, ExpirationDate: '2099-01-01', LicenseContent: '' }]) {
    const { V8 } = fixture({ record });
    V8.Param = { Action: 'Download', RecordId: 'record-1' };
    assert.notEqual(run(V8).Code, 1);
  }
});

test('legacy list stays paged, owner scoped and excludes license bytes', () => {
  const { V8 } = fixture();
  let query;
  V8.FormEngine.GetTableData = (table, params) => { query = params; return { Code: 1, Data: [], DataCount: 42 }; };
  V8.Param = { PageIndex: -1 };
  assert.equal(run(V8).Data.Total, 42);
  assert.equal(query._PageSize, 20);
  assert.equal(query._PageIndex, 1);
  assert.deepEqual(query._Where, [['ApplyUserId', '=', 'owner'], ['IsDeleted', '=', 0]]);
  assert.ok(!query._SelectFields.includes('LicenseContent'));
});

test('package projection preserves all unrelated resources and is idempotent', () => {
  const model = { PackageInfo: { Version: 'v8.8.39', ChangeHistory: 'previous', ServerMinVersion: '9.1.12' },
    SysApiEngines: [{ Id: 'stable', ApiEngineKey: 'official_account_licenses', ApiV8Code: 'old', AllowAnonymous: 0, ApiRole: 'owned-role' },
      { ApiEngineKey: 'unrelated', ApiV8Code: 'keep' }], ResourcePolicies: { ApiEngines: { official_account_licenses: { UpgradePolicy: 'Managed' } } },
    DDLStatements: [{ DDL: 'keep exact bytes' }], DataSets: [] };
  const unrelated = JSON.stringify([model.SysApiEngines[1], model.DDLStatements, model.DataSets]);
  assert.equal(configureLicenseFilesPackage(model, { version: 'v8.8.40', releaseTime: '2026-11-17 15:10:00' }), true);
  assert.equal(model.SysApiEngines[0].ApiV8Code, licenseFilesSource);
  assert.equal(model.SysApiEngines[0].ApiRole, 'owned-role');
  assert.equal(model.SysApiEngines[0].Id, 'stable');
  assert.equal(model.PackageInfo.ServerMinVersion, '9.1.12');
  assert.equal(JSON.stringify([model.SysApiEngines[1], model.DDLStatements, model.DataSets]), unrelated);
  assert.equal(configureLicenseFilesPackage(model), false);
});

