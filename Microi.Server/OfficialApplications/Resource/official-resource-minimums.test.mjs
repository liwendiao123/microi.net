import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('./official-resource-api.js', import.meta.url), 'utf8');
const library = source.slice(0, source.indexOf('var action = text(PARAM.Action)'));
const sha = value => createHash('sha256').update(String(value)).digest('hex');
function fixture(info, tamper) {
  const content = JSON.stringify({ PackageInfo: { Name: 'SSO 身份联邦', Version: 'v2.0.1', ...info } });
  const row = { Id: 'store', AppId: 'app.microi.sso', AppVersion: 'v2.0.0', AppPakcet: content,
    ServerMinVersion: '8.0.0', ClientMinVersion: '7.0.0', SelectApiEngine: '[]', SelectTable: '[]' };
  const writes = [];
  let stored = false;
  const V8 = { Param: {}, EncryptHelper: { Sha256Hex: sha }, Method: {
    GetPrivateFileText: () => ({ Code: 1, Data: content }),
  }, ApiEngine: { Run(key) {
    assert.equal(key, 'microi-store-package-storage'); stored = true;
    return { Code: 1, Data: { PackageHdfsPath: '/fixture/package', PackageStorageMode: 'HdfsPrivate',
      PackageSha256: sha(content), PackageSize: Buffer.byteLength(content) } };
  } }, FormEngine: {
    GetFormData(table, input) {
      assert.equal(table, 'sys_microistore');
      const selected = Object.fromEntries(input._SelectFields.map(key => [key, row[key]]));
      if (tamper && stored) selected[tamper] = '0.0.1';
      return { Code: 1, Data: selected };
    }, UptFormData(table, patch) {
      assert.equal(table, 'sys_microistore'); writes.push({ ...patch }); Object.assign(row, patch); return { Code: 1 };
    },
  } };
  const sandbox = { V8, System: { Convert: { ToBase64String: b => Buffer.from(b).toString('base64') },
    Text: { Encoding: { UTF8: { GetBytes: s => Buffer.from(s), GetByteCount: s => Buffer.byteLength(s) } } } }, DateNow: () => '' };
  const api = vm.runInNewContext('(function(){' + library + `
    validatePublishResource=function(name,value){return {Version:'v2.0.1',PackageModel:JSON.parse(value),ExactSelections:{SelectApiEngine:[],SelectTable:[]}};};
    ensurePackageChangeLog=function(){};
    return {publish:applyPublishResource,minimums:packageRuntimeMinimums};
  })()`, sandbox);
  return { writes, row, run: () => api.publish({ Name: 'app.microi.sso.json', Content: content }, { Data: { RowId: 'store', Sha256: '' } }), minimums: api.minimums };
}

test('published pointer atomically carries both runtime minimums from the exact package and verifies real read projection', () => {
  const f = fixture({ ServerMinVersion: '9.0.2', ClientMinVersion: 'v9.0.1' });
  assert.equal(f.run().Version, 'v2.0.1');
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].ServerMinVersion, '9.0.2');
  assert.equal(f.writes[0].ClientMinVersion, 'v9.0.1');
  assert.equal(f.row.AppVersion, 'v2.0.1');
});

test('a package without declared runtime minimums clears obsolete list promises', () => {
  const f = fixture({}); f.run();
  assert.equal(f.row.ServerMinVersion, ''); assert.equal(f.row.ClientMinVersion, '');
});

test('legacy optional v prefix and four-part compatibility versions retain their declared value', () => {
  const f = fixture({ ServerMinVersion: 'v9.0.2.1', ClientMinVersion: null }); f.run();
  assert.equal(f.row.ServerMinVersion, 'v9.0.2.1'); assert.equal(f.row.ClientMinVersion, '');
});

test('stale or lost runtime metadata write cannot pass publication readback', () => {
  for (const field of ['ServerMinVersion', 'ClientMinVersion']) {
    assert.throws(() => fixture({ ServerMinVersion: '9.0.2', ClientMinVersion: '9.0.1' }, field).run(), /最低版本元数据/);
  }
});

test('malformed compatibility versions fail before package storage or pointer mutation', () => {
  for (const field of ['ServerMinVersion', 'ClientMinVersion']) {
    for (const value of ['latest', '9.0', '9.0.2-beta', '9.0.2\nignored', '2147483648.0.0', '0'.repeat(49)+'.0.0', 9, {}, ['9.0.2']]) {
      const f = fixture({ [field]: value });
      assert.throws(() => f.run(), /最低版本格式/); assert.equal(f.writes.length, 0);
    }
  }
});
