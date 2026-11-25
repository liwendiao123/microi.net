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

function fixture(override = {}, packageOverrides = {}, engineRows = [], physicalTables = {diy_leftjoinrightview:'diy_LeftJoinRightView',mci_ai_data_domain:'mci_ai_data_domain'}) {
  const body = JSON.stringify({ PackageInfo: { Version: 'v8.2.1' }, ...packageOverrides });
  const store = { Id: 'saas', AppId: 'app.microi.saas-engine', AppKey: 'app.microi.saas-engine', AppVersion: 'v8.2.1', PackageHdfsPath: '/package', PackageSize: Buffer.byteLength(body), PackageSha256: hash(body), ApplicationType: 'Platform', IsApprove: 1, ...override };
  let reads = 0;
  const context = vm.createContext({
    text: value => String(value ?? '').trim(),
    toArray: value => Array.from(value || []),
    allPhysicalTableMap: physicalTables,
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

test('已下架未审批旧平台包不伪造安装身份也不读取旧包',()=>{
  const retired=fixture({AppKey:'app.microi.sys-monitor',IsApprove:0});
  assert.equal(retired.run([]).Baselines.length,0);
  assert.equal(retired.reads(),0);
});

test('软删除已审批旧包的废弃运行依赖不会阻断在售平台基线',()=>{
  const deleted=fixture({AppKey:'app.microi.vision',IsApprove:1,IsDeleted:1},
    {ApplicationBundles:[{Application:{AppKey:'microi-vision'}}]});
  assert.equal(deleted.run([]).Baselines.length,0);
  assert.equal(deleted.reads(),0);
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

test('已验签的平台布局和内置数据域按包默认值恢复，运行配置与业务数据不进入种子 SQL',()=>{
  const result=fixture({}, {DataSets:[
    {TableName:'diy_LeftJoinRightView',Rows:[{Id:'layout',Name:"a'b",Enabled:true,ParentId:null}]},
    {TableName:'mci_ai_data_domain',Rows:[{Id:'domain',Name:'系统域'}]},
    {TableName:'mci_system_setting',Rows:[{Id:'secret',ConfigValue:'source-private-value'}]},
    {TableName:'customer_order',Rows:[{Id:'order',Amount:42}]}
  ]}).run([]);
  assert.match(result.PlatformSeedSql,/INSERT INTO diy_LeftJoinRightView/);
  assert.match(result.PlatformSeedSql,/INSERT INTO mci_ai_data_domain/);
  assert.match(result.PlatformSeedSql,/'a''b',1,NULL/);
  assert.match(result.PlatformSeedSql,/ON DUPLICATE KEY UPDATE/);
  assert.doesNotMatch(result.PlatformSeedSql,/source-private-value|customer_order/);
  assert.ok(source.lastIndexOf('${installedVersionBaseline.PlatformSeedSql}')>source.lastIndexOf('${cleanupOperationalResidueSql}'));
});

test('种子缺少稳定 Id 或含非法字段名时拒绝生成',()=>{
  for(const row of [{Name:'missing-id'},{Id:'seed','bad-column;DROP':1}])
    assert.throws(()=>fixture({}, {DataSets:[{TableName:'mci_ai_data_domain',Rows:[row]}]}).run([]),/种子/);
  assert.throws(()=>fixture({}, {DataSets:[{TableName:'mci_ai_data_domain',Rows:[{Id:'seed'}]}]},[],{}).run([]),/物理表/);
});
