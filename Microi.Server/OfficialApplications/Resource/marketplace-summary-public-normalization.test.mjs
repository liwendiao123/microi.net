import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// 完整真实接口正文执行；仅外部数据库/网络使用受控夹具，不访问生产资源。
const source = readFileSync(process.env.MARKETPLACE_SUMMARY_MODEL_SOURCE || new URL('./get-microi-store-model.js', import.meta.url), 'utf8');
const run = new Function('V8', 'System', source);
const sha = s => createHash('sha256').update(s).digest('hex');
const plain = v => JSON.parse(JSON.stringify(v));
const system = { Text: { Encoding: { UTF8: { GetByteCount: s => Buffer.byteLength(String(s)), GetString: String } } } };
function fixture(value = null) {
  const content = JSON.stringify({ PackageInfo: { AppId: 'app.example.store', Version: 'v1.0.0' }, SysMenus: [] });
  const row = { Id: 'store-1', AppVersion: 'v1.0.0', IsPublic: value, AppPakcet: '', PackageStorageMode: 'HdfsPublic',
    PackageHdfsPath: '/itdos/microi-store/packages/store-1/exact.json', PackageSha256: sha(content), PackageSize: Buffer.byteLength(content) };
  const key = row.PackageHdfsPath.slice(1), primary = 'https://file.example.test', backup = 'https://nas.example.test:1120';
  const config = sha('target'), resource = sha('resource'), revision = sha('descriptor');
  const nas = backup + '/itdos/_microi-hotspot/public/v3/itdos/' + resource + '/' + revision + '/' + 'a'.repeat(32) + '/' + key;
  const route = { Code: 1, Data: { Protocol: 'GenericPublicResourceRoutes/1', TargetConfigHash: config,
    Binding: { StorageOwnerTenant: 'itdos', PrimaryBase: primary, BackupOrigin: backup, PublicBucket: 'itdos', TargetConfigHash: config },
    Routes: [{ ObjectKey: key, UseBackup: true, Url: nas, ResourceId: resource, SourceRevision: revision, TargetConfigHash: config,
      ExpiresAtUtc: Math.floor(Date.now() / 1000) + 120, VerifiedSha256: row.PackageSha256, VerifiedSize: row.PackageSize }] } };
  const calls = { get: [], native: [], private: 0, writes: 0 }, cache = new Map();
  let payload = content, snapshot = null;
  const v8 = { OsClient: 'iTdos', Param: { Id: row.Id, IncludePackage: false, IncludePackageSummary: true }, CurrentUser: null,
    SysConfig: { FileServer: primary }, EncryptHelper: { Sha256Hex: sha },
    Method: { GetCurrentToken: () => null, GetPublicResourceBackupUrls(p) { calls.native.push(plain(p)); return plain(route); },
      GetPrivateFileUrl() { calls.private++; return { Code: 1, Data: 'https://private.example.test/exact' }; } },
    Cache: { Get: k => cache.get(k), Set(k, v) { cache.set(k, v); } },
    Http: { GetResponse(p) { calls.get.push(plain(p)); return { StatusCode: p.Url === nas || p.Url === 'https://private.example.test/exact' ? 200 : 503, Content: payload }; } },
    FormEngine: { GetFormData(table) { return table === 'mic_data_version' ? { Code: 1, Data: { Data: JSON.stringify(snapshot) } } : { Code: 1, Data: row }; },
      GetTableData: () => ({ Code: 1, Data: [] }), UptFormData() { calls.writes++; throw Error('forbidden write'); } } };
  return { row, key, nas, primary, route, calls, v8, setPayload: v => payload = v, setSnapshot: v => snapshot = v,
    run: () => run(v8, system) };
}

test('可信当前历史公开 null/空值的详情摘要走 NAS，匿名访问不修改 FormEngine 行', () => {
  for (const value of [null, undefined, '']) {
    const f = fixture(value), before = JSON.stringify(f.row); Object.freeze(f.row);
    const r = f.run(); assert.equal(r.Code, 1, r.Msg);
    assert.equal(r.DataAppend.PackageSummary.SchemaVersion, 1); assert.equal(f.calls.get[0].Url, f.nas);
    assert.deepEqual(f.calls.native[0], { ObjectKeys: [f.key] }); assert.equal(r.Data.IsPublic, 1);
    assert.equal(f.calls.private, 0); assert.equal(f.calls.writes, 0); assert.equal(JSON.stringify(f.row), before);
  }
});
test('null 当前公开包的正文指针路径仍只返回 NAS，不下载正文或改写权威指针', () => {
  const f = fixture(), before = plain(f.row); Object.freeze(f.row);
  f.v8.Param = { Id: f.row.Id, IncludePackage: true, PackagePointerMode: 'HdfsV1', IsPublic: 0 };
  const r = f.run(); assert.equal(r.Code, 1, r.Msg); assert.equal(r.Data.PackageDownloadUrl, f.nas);
  assert.equal(f.calls.get.length, 0); assert.deepEqual(f.row, before);
  for (const name of ['PackageHdfsPath', 'PackageSha256', 'PackageSize', 'AppVersion']) assert.equal(r.Data[name], before[name]);
});
test('详情和正文同一次请求保持精确摘要/版本，只取一次已验正文', () => {
  const f = fixture(); f.v8.Param.IncludePackage = true; f.v8.Param.PackagePointerMode = 'HdfsV1';
  const r = f.run(); assert.equal(r.Code, 1, r.Msg); assert.equal(f.calls.get.length, 1);
  assert.equal(f.calls.get[0].Url, f.nas); assert.equal(r.Data.PackageDownloadUrl, f.nas);
  assert.equal(r.DataAppend.PackageSummary.PackageVersion, f.row.AppVersion);
});
test('显式私有或未知权限值不接受请求参数冒充公开；匿名无查询副本和正文', () => {
  for (const value of [0, '0', false, 'private', 'unknown']) {
    const f = fixture(value); f.v8.Param.IsPublic = 1; f.v8.Param.Visibility = 'Public';
    assert.equal(f.run().Code, 2); assert.equal(f.calls.native.length, 0); assert.equal(f.calls.get.length, 0); assert.equal(f.calls.private, 0);
  }
});
test('已授权私有摘要继续原私有签名路径，不调用公开 NAS resolver', () => {
  const f = fixture(0); f.row.PackageStorageMode = 'HdfsPrivate'; f.v8.CurrentUser = { Id: 'authorized-user' };
  const r = f.run(); assert.equal(r.Code, 1, r.Msg); assert.equal(f.calls.native.length, 0);
  assert.equal(f.calls.get[0].Url, 'https://private.example.test/exact'); assert.equal(r.Data.IsPublic, 0);
});
test('精确历史快照沿用当前公开权限，摘要和正文不偷偷切换最新指针', () => {
  const f = fixture(), snapshot = plain(f.row); snapshot.AppVersion = 'v0.9.0'; snapshot.IsPublic = null;
  f.setSnapshot(snapshot); f.v8.Param = { Id: f.row.Id, StoreVersionId: 'historical-1', ExpectedAppVersion: 'v0.9.0',
    IncludePackage: true, IncludePackageSummary: true, PackagePointerMode: 'HdfsV1' };
  const r = f.run(); assert.equal(r.Code, 1, r.Msg); assert.equal(r.Data.AppVersion, 'v0.9.0');
  assert.equal(r.Data.StoreVersionId, 'historical-1'); assert.equal(f.calls.get[0].Url, f.nas);
  assert.equal(f.row.AppVersion, 'v1.0.0'); assert.equal(f.row.IsPublic, null); assert.equal(snapshot.IsPublic, null);
});
test('当前撤为私有后，不因历史快照公开标记而允许匿名读取', () => {
  const f = fixture(0), snapshot = plain(f.row); snapshot.IsPublic = 1; f.setSnapshot(snapshot);
  f.v8.Param.StoreVersionId = 'historical-1'; assert.equal(f.run().Code, 2);
  assert.equal(f.calls.native.length, 0); assert.equal(f.calls.get.length, 0);
});
test('NAS 原始字节摘要不匹配仍拒绝，不因公开规范化放宽校验', () => {
  const f = fixture(); f.setPayload('tampered'); const r = f.run();
  assert.equal(r.Code, 0); assert.match(r.Msg, /下载校验失败/); assert.equal(f.calls.get[0].Url, f.nas);
});
test('非当前租户对象键不能因 null 规范化查询公开副本', () => {
  const f = fixture(); f.row.PackageHdfsPath = '/other/microi-store/packages/store-1/exact.json';
  const r = f.run(); assert.equal(r.Code, 0); assert.equal(f.calls.native.length, 0);
});
