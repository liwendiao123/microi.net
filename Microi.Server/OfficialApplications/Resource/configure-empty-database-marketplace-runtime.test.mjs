import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
import test from 'node:test';
import { buildEmptyDatabaseMarketplaceSql } from './configure-empty-database-marketplace-runtime.mjs';

const sha256 = value => createHash('sha256').update(value).digest('hex');

function runtimePackage() {
  const body = Buffer.from('<!doctype html><title>应用商城</title>');
  const version = 'v2.0.52';
  const asset = { Path: 'index.html', FileByteBase64: body.toString('base64'), Size: body.length, Sha256: sha256(body) };
  const fingerprint = sha256(`${asset.Path}\t${asset.Sha256}\t${asset.Size}`);
  const bundle = {
    Application: { AppKey: 'microi-platform-service', CurrentVersion: 110 },
    AssetStoragePolicy: { Build: 'DatabaseOnly' }, VersionNo: version,
    MicroService: {
      Runtime: 'micro-app', StorageMode: 'db', MsUrl: 'db', EntryPath: 'index.html',
      BuildVersion: version, DistHash: fingerprint, AssetManifestJson: JSON.stringify({
        BuildVersion: version, StorageMode: 'db', SourceManifestHash: '0'.repeat(64), RuntimeManifestHash: fingerprint
      }),
    },
    BuildAssets: [asset],
    Routes: [{ RoutePath: '/marketplace', BuildVersion: version, EntryPath: 'index.html', IsEnable: 1,
      RouteMetaJson: '{"_MicroiV3":{"CommittedPublishVersionId":"source-only"},"BuiltIn":true}' }],
  };
  return { ApplicationBundles: [bundle] };
}

function compress(value) {
  const bytes = Buffer.from(value);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(bytes.length);
  return Buffer.concat([size, deflateSync(bytes)]).toString('base64');
}

test('空库落盘实际内联资产、匹配页面版本并清除源发布指针', () => {
  const model = runtimePackage();
  const sql = buildEmptyDatabaseMarketplaceSql(model, compress, sha256);
  const embedded = Buffer.from(sql.match(/UNCOMPRESS\(FROM_BASE64\('([^']+)'\)\)/)[1], 'base64');
  const assets = JSON.parse(inflateSync(embedded.subarray(4)));
  assert.equal(assets[0].ContentBase64, model.ApplicationBundles[0].BuildAssets[0].FileByteBase64);
  assert.equal(sha256(Buffer.from(assets[0].ContentBase64, 'base64')), assets[0].Hash);
  assert.match(sql, /StorageMode='db',MsUrl='db',EntryPath='index.html',BuildVersion='v2\.0\.52'/);
  assert.match(sql, /CASE p\.RoutePath WHEN '\/marketplace' THEN 1 ELSE 0 END/);
  assert.match(sql, /'BuiltIn'|"BuiltIn":true/);
  assert.doesNotMatch(sql, /source-only|_MicroiV3/);
  assert.match(sql, /WHERE Url='\/mic-form-engine'/);
});

test('文件运行时、损坏清单及缺少商城入口的包停止制作', () => {
  for (const change of [
    bundle => { bundle.MicroService.StorageMode = 'file'; },
    bundle => { bundle.BuildAssets[0].FileByteBase64 = ''; },
    bundle => { bundle.MicroService.DistHash = 'f'.repeat(64); },
    bundle => { bundle.Routes[0].IsEnable = 0; },
    bundle => { bundle.Routes.push({ ...bundle.Routes[0] }); },
  ]) {
    const model = runtimePackage();
    change(model.ApplicationBundles[0]);
    assert.throws(() => buildEmptyDatabaseMarketplaceSql(model, compress, sha256));
  }
});
