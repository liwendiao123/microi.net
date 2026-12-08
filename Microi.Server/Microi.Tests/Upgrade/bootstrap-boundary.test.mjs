import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const upgrade = path.join(root, 'Microi.Server/Microi.Upgrade');

test('启动和自动升级只消费最小商城恢复包', () => {
  const project = fs.readFileSync(path.join(upgrade, 'Microi.Upgrade.csproj'), 'utf8');
  const resources = [...project.matchAll(/EmbeddedResource Include="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(resources.sort(), ['Resource\\app.microi.bootstrap.json', 'Resource\\import-package.js']);
  const source = fs.readFileSync(path.join(upgrade, 'Upgrade.cs'), 'utf8');
  for (const number of [8,14,16,17,18,20,23,24,26,28,29,30,31,34,35]) {
    assert.doesNotMatch(source, new RegExp(`new Upgrade${number}\\(\\)\\.Run`));
  }
});

test('恢复包涵盖普通登录和商城安装更新，不携带可选应用', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  const keys = pkg.SysApiEngines.map(x => x.ApiEngineKey);
  for (const key of ['platform-sys-user-session','platform-current-user','platform-sys-menu',
    'get-microi-store','get-microi-store-model','get-microi-store-versions',
    'import-microi-store-package','platform-background-task','platform-marketplace-source','platform-tenant-system-settings']) assert.ok(keys.includes(key), key);
  const settings = pkg.SysApiEngines.find(x => x.ApiEngineKey === 'platform-tenant-system-settings');
  for (const route of ['/api/TenantSystemSettings/List', '/api/TenantSystemSettings/Save']) assert.ok(settings.ApiRoutes.split(';').includes(route), `商城来源设置依赖：${route}`);
  for (const engine of pkg.SysApiEngines) {
    for (const [, dependency] of engine.ApiV8Code.matchAll(/V8\.ApiEngine\.Run\(\s*['"]([^'"]+)['"]/g))
      assert.ok(keys.includes(dependency), `${engine.ApiEngineKey} 缺少直接依赖 ${dependency}`);
  }
  for (const key of keys) assert.doesNotMatch(key, /^(sso_|ai_app_|database-backup-|platform-(ocr|translate|ai-|message|reminder|wechat|workflow))/);
  assert.equal(pkg.PackageInfo.AppId, 'app.microi.bootstrap');
  assert.equal(pkg.ScheduleJobs?.length || 0, 0);
  assert.equal(pkg.ApplicationBundles.length, 1);
  assert.ok(pkg.SysMenus.some(x => x.ModuleEngineKey === 'sys_microistore'));
  assert.ok(!fs.existsSync(path.join(upgrade, 'Resource/OfficialApiSources')));
});

test('冷启动接受登录前复用最小商城恢复，不能先开放空菜单', () => {
  const source = fs.readFileSync(path.join(upgrade, 'Upgrade.cs'), 'utf8');
  assert.match(source, /public Task<DosResult> EnsureStartupDependenciesAsync\([\s\S]*?=> EnsureStartupDependenciesAsync\(osClientSecret, true, cancellationToken\)/);
  assert.match(source, /public Task<DosResult> EnsureApiStartupDependenciesAsync\([\s\S]*?=> EnsureStartupDependenciesAsync\(osClientSecret, false, cancellationToken\)/);
  const start = source.indexOf('private async Task<DosResult> EnsureStartupDependenciesAsync(');
  const end = source.indexOf('public Task<DosResultList<MicroiUpgradeResult>> Upgrade(', start);
  assert.ok(start >= 0 && end > start);
  const gate = source.slice(start, end);
  assert.match(gate, /enginesReady && metadataReady && marketplaceReason == null/);
  assert.match(gate, /await UpgradeCore\(currentVersion, osClientSecret, forceMarketplaceRecovery: true\)/);
  assert.match(gate, /首次登录前商城入口仍未就绪/);
  assert.doesNotMatch(gate, /MaintainPlatformApplications|bulk-import-microi-store-packages\(/);
});

test('恢复文件由官方应用显式投影生成，冻结后不能漂移', async () => {
  const {bootstrapOutputs, bootstrapEngines, bootstrapTables} = await import('../../OfficialApplications/Resource/build-bootstrap-package.mjs');
  for (const [name, expected] of bootstrapOutputs()) assert.equal(fs.readFileSync(path.join(upgrade, 'Resource', name), 'utf8'), expected, name);
  const pkg = JSON.parse(bootstrapOutputs().get('app.microi.bootstrap.json'));
  assert.deepEqual(pkg.SysApiEngines.map(e => e.ApiEngineKey), bootstrapEngines);
  assert.deepEqual(pkg.DiyTables.map(t => t.Name.toLowerCase()).sort(), [...bootstrapTables].sort());
  assert.deepEqual(Object.keys(pkg.ResourcePolicies.ApiEngines).sort(), [...bootstrapEngines].sort());
  for (const engine of pkg.SysApiEngines) {
    assert.ok(engine.ApiV8Code && engine.Version);
    const policy = pkg.ResourcePolicies.ApiEngines[engine.ApiEngineKey];
    assert.ok(['Managed','CreateIfMissing'].includes(policy.UpgradePolicy));
  }
});

test('商城菜单祖先闭合且服务快照只启用商城页面', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  const ids = new Set(pkg.SysMenus.map(menu => menu.Id));
  for (const menu of pkg.SysMenus) assert.ok(!menu.ParentId || /^0+$/.test(menu.ParentId.replaceAll('-', '')) || ids.has(menu.ParentId));
  for (const bundle of pkg.ApplicationBundles) {
    assert.deepEqual(bundle.Routes.map(route => route.RoutePath), ['/marketplace']);
    assert.deepEqual(JSON.parse(bundle.MicroService.RouteSnapshotJson).map(route => route.RoutePath), ['/marketplace']);
    assert.equal(bundle.MicroService.RouteCount, 1);
  }
  assert.equal(pkg.DataSets.length, 0, '自动恢复不得写入租户配置默认值或业务数据');
  assert.equal(pkg.ScheduleJobs.length, 0);
});

test('恢复元数据、物理列和建表声明保持闭合', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  const tableIds = new Set(pkg.DiyTables.map(table => table.Id));
  for (const field of pkg.DiyFields) assert.ok(tableIds.has(field.TableId), field.Name);
  for (const ddl of pkg.DDLStatements) {
    if (!/^CREATE TABLE/i.test(ddl.DDL)) continue;
    const columns = new Set(pkg.PhysicalColumns.filter(c => c.TABLE_NAME.toLowerCase() === ddl.TableName.toLowerCase()).map(c => c.COLUMN_NAME.toLowerCase()));
    for (const [,name] of ddl.DDL.matchAll(/(?:^|[,\n(])\s*`([A-Za-z_][A-Za-z0-9_]*)`\s+[A-Za-z]/g)) assert.ok(columns.has(name.toLowerCase()), `${ddl.TableName}.${name}`);
  }
});

test('启动包保留 SaaS 物理兼容但不安装可选功能的配置界面', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  const table = pkg.DiyTables.find(row => row.Name.toLowerCase() === 'sys_osclients');
  assert.ok(table);
  const byName = new Map(pkg.DiyFields.filter(field => field.TableId === table.Id).map(field => [field.Name, field]));
  assert.equal(byName.size, 0, '完整 SaaS 管理界面由用户手动安装 SaaS 包获得');
  assert.deepEqual(Object.keys(table).sort(), ['Description', 'Id', 'Name']);
  for (const name of ['MqttEnable', 'TcpIngressEnable', 'TcpIngressPort', 'TcpIngressRulesJson', 'AuthSecret', 'DbConn']) {
    assert.ok(pkg.PhysicalColumns.some(column => column.TABLE_NAME.toLowerCase() === 'sys_osclients' && column.COLUMN_NAME === name));
  }
  assert.equal(pkg.DataSets.length, 0);
  assert.equal(pkg.DiyFieldRetirements?.length || 0, 0, '缩小恢复范围不能卸载既有应用的字段');
});

test('启动包仅排除企业目录可选界面元数据，保留身份状态物理列', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  const user = pkg.DiyTables.find(row => row.Name.toLowerCase() === 'sys_user');
  assert.ok(user);
  assert.equal(pkg.DiyFields.some(field => field.TableId === user.Id && field.Name === 'EnterpriseDirectoryOnly'), false);
  assert.equal(pkg.PhysicalColumns.filter(column =>
    column.TABLE_NAME.toLowerCase() === 'sys_user' && column.COLUMN_NAME === 'EnterpriseDirectoryOnly').length, 1);
  assert.ok(pkg.DDLStatements.some(row =>
    row.TableName.toLowerCase() === 'sys_user' && row.DDL.includes('`EnterpriseDirectoryOnly`')));
});

test('启动字段压缩保留当前控件、共享设置、未知扩展与显式空值', async () => {
  const {projectBootstrapField} = await import('../../OfficialApplications/Resource/build-bootstrap-package.mjs');
  const original = {Name:'Caption', Component:'Text', Config:JSON.stringify({
    TextShowPassword:true, ImgUpload:{Multiple:true}, NumberTextStep:3,
    SelectSaveFormat:'Text', Unique:{Type:'Alone'}, CustomExtension:{enabled:false}, MapVendorExtension:'preserve',
    Data:[], DataSource:'', DefaultValue:null, V8Code:'preserve()', Textarea:{DefaultRows:5}
  })};
  const before = structuredClone(original);
  const projected = JSON.parse(projectBootstrapField(original).Config);
  assert.deepEqual(projected, {TextShowPassword:true, SelectSaveFormat:'Text', Unique:{Type:'Alone'},
    CustomExtension:{enabled:false}, MapVendorExtension:'preserve', Data:[], DataSource:'', DefaultValue:null, V8Code:'preserve()'});
  assert.deepEqual(original, before, '不能修改官方完整应用包正文');
  const composite = {...original, Component:'JsonTable'};
  assert.deepEqual(projectBootstrapField(composite), composite);
  const legacy = {...original, Config:'{"V8Code":"line1\nline2"}'};
  assert.deepEqual(projectBootstrapField(legacy), legacy);
  const numeric = {...original, Component:'NumberText'};
  assert.equal(JSON.parse(projectBootstrapField(numeric).Config).NumberTextStep, 3);
  assert.equal(Object.hasOwn(JSON.parse(projectBootstrapField(numeric).Config), 'TextShowPassword'), false);
});

test('默认恢复资源有明确容量预算，可选应用增长不能自动扩大启动面', () => {
  const raw = fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json'));
  const pkg = JSON.parse(raw);
  assert.ok(raw.length < 4 * 1024 * 1024, `启动包超出 4 MiB 预算：${raw.length}`);
  assert.ok(pkg.DiyFields.length <= 800, `启动字段超出 800 条预算：${pkg.DiyFields.length}`);
  assert.ok(pkg.SysApiEngines.length <= 26, '新增接口必须先证明属于登录或商城依赖');
  assert.equal(pkg.ApplicationBundles.length, 1);
  assert.equal(pkg.DataSets.length, 0);
  assert.equal(pkg.ScheduleJobs.length, 0);
  for (const ddl of pkg.DDLStatements.filter(row => /^CREATE\s+(?:UNIQUE\s+)?INDEX/i.test(row.DDL))) {
    assert.equal(ddl.TableName.toLowerCase(), 'sys_microistore_package', '启动不得创建推广、邀请等可选功能索引');
  }
});

test('企业微信配置界面由系统设置应用交付，启动保留实体列且不退役存量字段', () => {
  const full = JSON.parse(fs.readFileSync(path.join(root, 'Microi.Server/OfficialApplications/Resource/app.microi.sys-config.json')));
  const boot = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  const fullTable = full.DiyTables.find(table => table.Name.toLowerCase() === 'sys_config');
  const bootTable = boot.DiyTables.find(table => table.Name.toLowerCase() === 'sys_config');
  for (const name of ['WeComLoginEnabled', 'WeComCorpId', 'WeComAgentId', 'DisableLoginWeCom']) {
    assert.equal(full.DiyFields.filter(field => field.TableId === fullTable.Id && field.Name === name).length, 1);
    assert.equal(boot.DiyFields.some(field => field.TableId === bootTable.Id && field.Name === name), false);
    assert.ok(boot.PhysicalColumns.some(column => column.TABLE_NAME.toLowerCase() === 'sys_config' && column.COLUMN_NAME === name));
    assert.ok(boot.DDLStatements.some(row => row.TableName.toLowerCase() === 'sys_config'
      && /^CREATE TABLE/i.test(row.DDL) && row.DDL.includes('`' + name + '`')));
  }
  assert.equal(boot.DiyFieldRetirements?.length || 0, 0);
});

test('钉钉和飞书的六个管理字段留在 SaaS 应用，启动恢复仍保留物理列', async () => {
  const {buildBootstrapPackage, isBootstrapApplicationOnlyField} = await import('../../OfficialApplications/Resource/build-bootstrap-package.mjs');
  const packageFile = path.join(root, 'Microi.Server/OfficialApplications/Resource/app.microi.saas-engine.json');
  const application = JSON.parse(fs.readFileSync(packageFile));
  const bootstrap = buildBootstrapPackage();
  const applicationTable = application.DiyTables.find(row => row.Name.toLowerCase() === 'sys_config');
  const bootstrapTable = bootstrap.DiyTables.find(row => row.Name.toLowerCase() === 'sys_config');
  for (const name of [
    'DingTalkLoginEnabled', 'DingTalkAppKey', 'DisableLoginDingTalk',
    'FeishuLoginEnabled', 'FeishuAppId', 'DisableLoginFeishu',
  ]) {
    assert.equal(isBootstrapApplicationOnlyField('sys_config', {Name:name}), true, name);
    assert.equal(isBootstrapApplicationOnlyField('sys_user', {Name:name}), false, name);
    if (!application.DiyFields.some(row => row.TableId === applicationTable.Id && row.Name === name)) continue;
    assert.equal(bootstrap.DiyFields.some(row => row.TableId === bootstrapTable.Id && row.Name === name), false, name);
    assert.ok(bootstrap.PhysicalColumns.some(row => row.TABLE_NAME.toLowerCase() === 'sys_config' && row.COLUMN_NAME === name), name);
  }
  assert.ok(bootstrap.DiyFields.length <= 800);
  assert.equal(bootstrap.DiyFieldRetirements?.length || 0, 0);
});

test('高级表单配置元数据归完整应用，启动仍保留新增实体列兼容', () => {
  const full = JSON.parse(fs.readFileSync(path.join(root, 'Microi.Server/OfficialApplications/Resource/app.microi.form-engine.json')));
  const boot = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  const advanced = [
    ['diy_field', 'TableAlign'], ['diy_table', 'FieldDescriptionMode'], ['diy_table', 'FormStyle'],
    ...['Log', 'Comment', 'Version'].flatMap(kind =>
      ['BeforeClient', 'BeforeServer', 'AfterServer', 'AfterClient'].map(stage => ['diy_table', `Data${kind}${stage}V8`]))
  ];
  for (const [tableName, name] of [...advanced, ['diy_comment', 'RequestHash']]) {
    const table = full.DiyTables.find(row => row.Name.toLowerCase() === tableName);
    assert.ok(table, `完整Form应用缺少表：${tableName}`);
    assert.equal(full.DiyFields.filter(field => field.TableId === table.Id && field.Name === name).length, 1,
      `完整Form应用必须唯一交付高级配置：${tableName}.${name}`);
    assert.ok(full.PhysicalColumns.some(column => column.TABLE_NAME.toLowerCase() === tableName && column.COLUMN_NAME === name),
      `完整Form应用缺少物理列：${tableName}.${name}`);
  }
  for (const [tableName, name] of advanced) {
    const table = boot.DiyTables.find(row => row.Name.toLowerCase() === tableName);
    assert.ok(table);
    assert.equal(boot.DiyFields.some(field => field.TableId === table.Id && field.Name === name), false,
      `可选表单设计配置不能扩大登录和商城恢复界面：${tableName}.${name}`);
    assert.ok(boot.PhysicalColumns.some(column => column.TABLE_NAME.toLowerCase() === tableName && column.COLUMN_NAME === name),
      `编译实体查询仍需启动物理列：${tableName}.${name}`);
    assert.ok(boot.DDLStatements.some(row => row.TableName.toLowerCase() === tableName
      && /^CREATE TABLE/i.test(row.DDL) && row.DDL.includes('`' + name + '`')),
      `空库启动建表仍需实体列：${tableName}.${name}`);
  }
  assert.equal(boot.DiyFieldRetirements?.length || 0, 0, '缩小启动界面不能删除已安装Form应用的高级配置');
});

test('模块表单搜索开关由模块应用交付，启动保留实体列和原配置', () => {
  const full = JSON.parse(fs.readFileSync(path.join(root, 'Microi.Server/OfficialApplications/Resource/app.microi.module-engine.json')));
  const boot = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  for (const [pkg, expected] of [[full, 1], [boot, 0]]) {
    const table = pkg.DiyTables.find(row => row.Name.toLowerCase() === 'sys_menu');
    assert.ok(table);
    for (const name of ['HideFormFieldSearch', 'HideFormRecordSearch']) {
      assert.equal(pkg.DiyFields.filter(field => field.TableId === table.Id && field.Name === name).length, expected);
      assert.ok(pkg.PhysicalColumns.some(column => column.TABLE_NAME.toLowerCase() === 'sys_menu' && column.COLUMN_NAME === name));
      assert.ok(pkg.DDLStatements.some(row => row.TableName.toLowerCase() === 'sys_menu'
        && /^CREATE TABLE/i.test(row.DDL) && row.DDL.includes('`' + name + '`')));
    }
  }
  assert.equal(boot.DiyFieldRetirements?.length || 0, 0);
});

test('模块记录总数开关的管理字段不会进入最小启动恢复包', async () => {
  const {buildBootstrapPackage, isBootstrapApplicationOnlyField} = await import('../../OfficialApplications/Resource/build-bootstrap-package.mjs');
  const field = {Name: 'HideFormRecordCount', Component: 'Switch', Type: 'int'};
  assert.equal(isBootstrapApplicationOnlyField('sys_menu', field), true);
  assert.equal(isBootstrapApplicationOnlyField('sys_config', field), false);

  const model = buildBootstrapPackage();
  const menu = model.DiyTables.find(row => row.Name.toLowerCase() === 'sys_menu');
  const full = JSON.parse(fs.readFileSync(path.join(root, 'Microi.Server/OfficialApplications/Resource/app.microi.module-engine.json')));
  assert.equal(model.DiyFields.some(row => row.TableId === menu.Id && row.Name === field.Name), false);
  assert.equal(model.PhysicalColumns.some(row => row.TABLE_NAME.toLowerCase() === 'sys_menu' && row.COLUMN_NAME === field.Name),
    full.PhysicalColumns.some(row => row.TABLE_NAME.toLowerCase() === 'sys_menu' && row.COLUMN_NAME === field.Name));
});

test('首次改密状态和运行卡片保留空库物理契约，管理界面由责任应用交付', () => {
  const boot = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  for (const [owner, table, fields] of [
    ['sys_user', 'sys_user', ['PwdRevision', 'PwdChangeRequired']],
    ['sys-config', 'sys_config', ['PwdForceFirstChange', 'FrameworkStatusWidgets']],
  ]) {
    const full = JSON.parse(fs.readFileSync(path.join(root, 'Microi.Server/OfficialApplications/Resource', 'app.microi.' + owner + '.json')));
    for (const [pkg, visible] of [[boot, false], [full, true]]) {
      const {Id} = pkg.DiyTables.find(row => row.Name.toLowerCase() === table);
      for (const name of fields) {
        assert.equal(pkg.DiyFields.filter(row => row.TableId === Id && row.Name === name).length, Number(visible), table + '.' + name);
        const column = pkg.PhysicalColumns.find(row => row.TABLE_NAME.toLowerCase() === table && row.COLUMN_NAME === name);
        assert.ok(column, table + '.' + name);
        // FrameworkStatusWidgets is a declared expand-only column; runtime restores it
        // from PhysicalColumns, rather than a second hand-maintained CREATE TABLE.
        if (name === 'FrameworkStatusWidgets') assert.equal(column.COLUMN_TYPE, 'longtext');
        else assert.ok(pkg.DDLStatements.some(row => row.TableName.toLowerCase() === table && /^CREATE TABLE/i.test(row.DDL) &&
          row.DDL.includes('`' + name + '`')), table + '.' + name);
      }
    }
  }
});

test('表单属性纯分隔元数据只由完整应用交付，启动过滤不触及实体结构', async () => {
  const {buildBootstrapPackage, isBootstrapApplicationOnlyField} = await import('../../OfficialApplications/Resource/build-bootstrap-package.mjs');
  const file = path.join(root, 'Microi.Server/OfficialApplications/Resource/app.microi.form-engine.json');
  const original = fs.readFileSync(file, 'utf8');
  const full = JSON.parse(original), table = full.DiyTables.find(row => row.Name.toLowerCase() === 'diy_table');
  const names = ['ActivityDataLogEventsDivider', 'ActivityDataCommentDivider', 'ActivityDataVersionDivider'];
  const boot = buildBootstrapPackage(), bootTable = boot.DiyTables.find(row => row.Name.toLowerCase() === 'diy_table');
  for (const name of names) {
    const fields = full.DiyFields.filter(field => field.TableId === table.Id && field.Name === name);
    assert.equal(fields.length, 1, `完整表单应用仍须交付事件分区：${name}`);
    assert.equal(fields[0].Component, 'Divider'); assert.equal(fields[0].Type, '');
    assert.equal(boot.DiyFields.some(field => field.TableId === bootTable.Id && field.Name === name), false);
    assert.equal(full.PhysicalColumns.some(column => column.TABLE_NAME.toLowerCase() === 'diy_table' && column.COLUMN_NAME === name), false);
    assert.equal(boot.PhysicalColumns.some(column => column.TABLE_NAME.toLowerCase() === 'diy_table' && column.COLUMN_NAME === name), false);
    assert.equal(boot.DDLStatements.some(row => row.TableName.toLowerCase() === 'diy_table' && row.DDL.includes('`' + name + '`')), false);
  }
  for (const type of [undefined, null, '', ' \t']) {
    const future = {Name: 'FutureEventDivider', Component: 'Divider', Type: type};
    assert.equal(isBootstrapApplicationOnlyField('diy_table', future), true, '后续属性分区不应继续扩大默认恢复界面');
    assert.equal(isBootstrapApplicationOnlyField('sys_user', future), false, '其它表的布局不得静默过滤');
    assert.equal(isBootstrapApplicationOnlyField('diy_field', future), false);
  }
  for (const component of ['Text', 'CodeEditor', 'CollapseGroup'])
    assert.equal(isBootstrapApplicationOnlyField('diy_table', {Name: 'CustomProperty', Component: component, Type: ''}), false);
  for (const type of ['varchar(20)', 'int', 0, false])
    assert.equal(isBootstrapApplicationOnlyField('diy_table', {Name: 'LegacyTypedDivider', Component: 'Divider', Type: type}), false);
  assert.equal(boot.DiyFieldRetirements?.length || 0, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), original, '投影不能修改完整表单包的元数据、物理列或DDL');
});

test('可选NAS大小配置保留完整应用元数据和物理兼容，不扩大最小启动界面', () => {
  const full = JSON.parse(fs.readFileSync(path.join(root, 'Microi.Server/OfficialApplications/Resource/app.microi.sys-config.json')));
  const boot = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  assert.ok(full.DiyFields.some(f => f.Name === 'FileServerBakSizeMiB'));
  assert.ok(full.PhysicalColumns.some(c => c.COLUMN_NAME === 'FileServerBakSizeMiB'));
  assert.ok(boot.PhysicalColumns.some(c => c.COLUMN_NAME === 'FileServerBakSizeMiB'));
  assert.equal(boot.DiyFields.some(f => f.Name === 'FileServerBakSizeMiB'), false);
});

test('角色权限分隔标题只由完整 SaaS 应用交付，最小启动不删除实体或既有元数据', () => {
  const file = path.join(root, 'Microi.Server/OfficialApplications/Resource/app.microi.saas-engine.json');
  const before = fs.readFileSync(file, 'utf8'), full = JSON.parse(before);
  const boot = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  const fullRole = full.DiyTables.find(t => t.Name.toLowerCase() === 'sys_role');
  const bootRole = boot.DiyTables.find(t => t.Name.toLowerCase() === 'sys_role');
  for (const name of ['RoleTablePermissionSection', 'RoleMcpPermissionSection']) {
    const fields = full.DiyFields.filter(f => f.TableId === fullRole.Id && f.Name === name);
    assert.equal(fields.length, 1); assert.equal(fields[0].Component, 'Divider');
    assert.ok(!fields[0].Type);
    assert.equal(boot.DiyFields.some(f => f.TableId === bootRole.Id && f.Name === name), false);
    assert.equal(boot.PhysicalColumns.some(c => c.TABLE_NAME.toLowerCase() === 'sys_role' && c.COLUMN_NAME === name), false);
  }
  assert.equal(boot.DiyFieldRetirements?.length || 0, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('个人壁纸偏好归完整应用，启动只保留物理兼容而不安装偏好界面或接口', () => {
  const resource = path.join(root, 'Microi.Server/OfficialApplications/Resource');
  const boot = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  const userTable = boot.DiyTables.find(table => table.Name.toLowerCase() === 'sys_user');
  for (const name of ['sys_user', 'saas-engine']) {
    const full = JSON.parse(fs.readFileSync(path.join(resource, `app.microi.${name}.json`)));
    const table = full.DiyTables.find(table => table.Name.toLowerCase() === 'sys_user');
    const fields = full.DiyFields.filter(field => field.TableId === table.Id && field.Name === 'LoginWallpaper');
    assert.equal(fields.length, 1, `${name} 必须完整交付个人壁纸元数据`);
    assert.equal(fields[0].Type, 'varchar(50)');
    assert.equal(fields[0].NotEmpty, 0);
  }
  assert.equal(boot.DiyFields.some(field => field.TableId === userTable.Id && field.Name === 'LoginWallpaper'), false);
  assert.ok(boot.PhysicalColumns.some(column => column.TABLE_NAME.toLowerCase() === 'sys_user'
    && column.COLUMN_NAME === 'LoginWallpaper' && column.IS_NULLABLE === 'YES'));
  assert.ok(boot.DDLStatements.some(row => row.TableName.toLowerCase() === 'sys_user'
    && /^CREATE TABLE/i.test(row.DDL) && row.DDL.includes('`LoginWallpaper` varchar(50) NULL')));
  assert.equal(boot.SysApiEngines.some(engine => engine.ApiEngineKey === 'platform-user-update-preferences'), false);
  assert.equal(boot.DiyFieldRetirements?.length || 0, 0, '缩小启动投影不得删除已安装应用的偏好字段');
});

test('空旧库先创建声明表，再执行其索引，包括首个 DDL 分片', async () => {
  const {buildBootstrapPackage} = await import('../../OfficialApplications/Resource/build-bootstrap-package.mjs');
  const pkg = buildBootstrapPackage();
  const created = new Set();
  let indexes = 0;
  for (const statement of pkg.DDLStatements) {
    const table = statement.TableName.toLowerCase();
    if (/^\s*CREATE\s+TABLE\b/i.test(statement.DDL)) created.add(table);
    else if (/^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(statement.DDL)) {
      assert.ok(created.has(table), `空库尚未创建索引依赖表：${table}`);
      indexes++;
    }
  }
  assert.ok(created.has('mic_data_version'));
  assert.ok(indexes > 0);
});

test('材质与弹窗高度归完整应用设计界面，启动仅保留实体物理兼容', () => {
  const resource = path.join(root, 'Microi.Server/OfficialApplications/Resource');
  const boot = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  for (const [application, tableName, name] of [
    ['sys_user', 'sys_user', 'ThemeMaterial'],
    ['sys-config', 'sys_config', 'ThemeMaterial'],
    ['form-engine', 'diy_table', 'FormOpenHeight'],
  ]) {
    const full = JSON.parse(fs.readFileSync(path.join(resource, `app.microi.${application}.json`)));
    const table = full.DiyTables.find(row => row.Name.toLowerCase() === tableName);
    const bootTable = boot.DiyTables.find(row => row.Name.toLowerCase() === tableName);
    assert.equal(full.DiyFields.filter(field => field.TableId === table.Id && field.Name === name).length, 1,
      `完整应用必须唯一交付 ${tableName}.${name}`);
    assert.equal(boot.DiyFields.some(field => field.TableId === bootTable.Id && field.Name === name), false,
      `可选配置不能扩大默认恢复界面：${tableName}.${name}`);
    for (const [scope, pkg] of [['完整应用', full], ['启动恢复', boot]]) {
      assert.ok(pkg.PhysicalColumns.some(column => column.TABLE_NAME.toLowerCase() === tableName && column.COLUMN_NAME === name),
        `${scope} 缺少实体物理列：${tableName}.${name}`);
      assert.ok(pkg.DDLStatements.some(row => row.TableName.toLowerCase() === tableName
        && /^CREATE TABLE/i.test(row.DDL) && row.DDL.includes('`' + name + '`')),
        `${scope} 缺少空库建表列：${tableName}.${name}`);
    }
  }
  assert.equal(boot.DiyFieldRetirements?.length || 0, 0);
});

test('企业微信配置留在完整设置应用，启动省去四个UI字段而保留实体和现有租户元数据', () => {
  const full = JSON.parse(fs.readFileSync(path.join(root, 'Microi.Server/OfficialApplications/Resource/app.microi.sys-config.json')));
  const boot = JSON.parse(fs.readFileSync(path.join(upgrade, 'Resource/app.microi.bootstrap.json')));
  const table = full.DiyTables.find(row => row.Name.toLowerCase() === 'sys_config');
  const projected = boot.DiyTables.find(row => row.Name.toLowerCase() === 'sys_config');
  for (const name of ['WeComLoginEnabled', 'WeComCorpId', 'WeComAgentId', 'DisableLoginWeCom']) {
    assert.equal(full.DiyFields.filter(row => row.TableId === table.Id && row.Name === name).length, 1);
    assert.equal(boot.DiyFields.some(row => row.TableId === projected.Id && row.Name === name), false);
    assert.ok(boot.PhysicalColumns.some(row => row.TABLE_NAME.toLowerCase() === 'sys_config' && row.COLUMN_NAME === name));
    assert.ok(boot.DDLStatements.some(row => row.TableName.toLowerCase() === 'sys_config'
      && /^CREATE TABLE/i.test(row.DDL) && row.DDL.includes('`' + name + '`')));
  }
  assert.equal(boot.DiyFieldRetirements?.length || 0, 0);
  assert.ok(boot.DiyFields.length <= 800);
});
