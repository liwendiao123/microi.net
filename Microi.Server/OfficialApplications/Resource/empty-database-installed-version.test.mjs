import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const pkg = JSON.parse(fs.readFileSync(new URL('./app.microi.saas-engine.json', import.meta.url), 'utf8'));
const source = pkg.SysApiEngines.find(e => e.ApiEngineKey === 'admin_get_empty_database_sanitization_sql').ApiV8Code;
const coreClassifierSource = source.slice(source.indexOf('var corePlatformApplicationKeys ='), source.indexOf('\nfunction collectPackageTableNames'));
const functionSource = source.slice(source.indexOf('function buildInstalledVersionBaselineSql('), source.indexOf('\nvar installedVersionBaseline;'));
const hash = text => createHash('sha256').update(text).digest('hex');

function fixture(override = {}, packageOverrides = {}, engineRows = []) {
  const body = JSON.stringify({ PackageInfo: { Version: 'v8.2.1' }, ...packageOverrides });
  const store = { Id: 'saas', AppId: 'app.microi.store', AppKey: 'app.microi.store', AppVersion: 'v8.2.1', PackageHdfsPath: '/package', PackageSize: Buffer.byteLength(body), PackageSha256: hash(body), ApplicationType: 'Platform', ...override };
  let reads = 0;
  const context = vm.createContext({
    text: value => String(value ?? '').trim(),
    toArray: value => Array.from(value || []),
    System: { Text: { Encoding: { UTF8: { GetByteCount: value => Buffer.byteLength(value) } } } },
    V8: { OsClient: 'iTdos', Db: { FromSql: () => ({ ToArray: () => engineRows }) },
      Method: { GetPrivateFileText() { reads++; return { Code: 1, Data: body }; } }, EncryptHelper: { Sha256Hex: hash } }
  });
  vm.runInContext(coreClassifierSource + '\n' + functionSource, context);
  return { store, run: installed => context.buildInstalledVersionBaselineSql([store], installed), reads: () => reads };
}

test('empty database aligns existing installations to the verified catalog snapshot', () => {
  const f = fixture();
  const result = f.run([{ StoreId: 'saas', AppVersionInstall: 'v7.8.26' }]);
  assert.equal(result.Baselines[0].Version, 'v8.2.1');
  assert.equal(result.Baselines[0].PackageSha256, f.store.PackageSha256);
  assert.match(result.Sql, /v.AppVersionInstall=s.AppVersion/);
  assert.match(result.Sql, /WHERE s.AppVersion='v8.2.1' AND LOWER/);
  assert.equal(f.reads(), 1);
});

test('完整空库为无安装历史的平台母版建立可核验快照身份，业务应用仍不伪造安装', () => {
  const absent = fixture();
  assert.match(absent.run([]).Sql, /INSERT INTO sys_microistoreversion/);
  assert.equal(absent.reads(), 1);
  const business = fixture({ ApplicationType: 'Web' });
  assert.equal(business.run([{ StoreId: 'saas' }]).Sql, '');
  assert.equal(business.reads(), 0);
});

test('完整发行空库包含所有官方平台应用，安装基线逐包验签', () => {
  for (const key of ['app.microi.saas-engine','app.microi.ai-engine','app.microi.sso',
    'app.microi.message-notification','microi-wechat-content-security','app.microi.future-feature']) {
    const optional = fixture({AppId:key,AppKey:key});
    assert.equal(optional.run([{StoreId:'saas'}]).Baselines.length, 1, key);
    assert.equal(optional.reads(), 1, 'every retained platform package must be verified');
  }
});

test('母版接口缺失或禁用时拒绝生成虚假最新版基线，平台页面种子按声明保留',()=>{
  const resources={SysApiEngines:[{ApiEngineKey:'platform-notification',IsEnable:1}],
    DataSets:[{TableName:'mic_page',Rows:[{Id:'home-page',RoutePath:'/'}]}]};
  assert.throws(()=>fixture({},resources).run([]),/缺少有效接口/);
  assert.throws(()=>fixture({},resources,[{ApiEngineKey:'platform-notification',IsEnable:0}]).run([]),/缺少有效接口/);
  const valid=fixture({},resources,[{ApiEngineKey:'platform-notification',IsEnable:1}]).run([]);
  assert.deepEqual([...valid.PageIds],['home-page']);
  assert.deepEqual([...valid.Baselines[0].RequiredApiEngineKeys],['platform-notification']);
});

test('content corruption and catalog/package version disagreement fail closed', () => {
  for (const override of [{ PackageSha256: '0'.repeat(64) }, { PackageSize: 1 }, { AppVersion: 'v9.0.0' }]) {
    const f = fixture(override);
    assert.throws(() => f.run([{ StoreId: 'saas' }]));
  }
});
