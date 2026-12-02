import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import indexTableContract from './official-index-table-contract.cjs';
import { validateOfficialPackageInstallContracts, validateOfficialDataSetSchemaClosure } from './resource-sync-core.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const officialPackageNames = fs.readdirSync(directory)
  .filter(name => /^app\.microi\..+\.json$/.test(name));

function fixture(overrides = {}) {
  return JSON.stringify({
    PackageInfo: { Name: 'SaaS引擎' },
    PhysicalColumns: ['Id', 'JsonObj'].map(COLUMN_NAME => ({ TABLE_NAME: 'mic_page', COLUMN_NAME })),
    DiyTables: [{ Id: 'page-table', Name: 'mic_page' }],
    DiyFields: ['Id', 'JsonObj'].map(Name => ({ TableId: 'page-table', Name })),
    DDLStatements: [{ TableName: 'mic_page', DDL: 'CREATE TABLE `mic_page` (`Id` varchar(36), `JsonObj` mediumtext)' }],
    SysMenus: [],
    DataSets: [],
    ...overrides,
  });
}

function pageDataSet(widget) {
  return [{
    TableName: 'mic_page',
    Rows: [{
      Id: 'PAGE5',
      JsonObj: JSON.stringify({ wrapperList: [{ widgetList: [widget] }] }),
    }],
  }];
}

test('all official packages satisfy physical migration and PageEngine reference contracts', () => {
  for (const name of officialPackageNames) {
    assert.doesNotThrow(
      () => validateOfficialPackageInstallContracts(
        name,
        fs.readFileSync(path.join(directory, name), 'utf8'),
      ),
      name,
    );
  }
});

test('an official index requires its own table declaration even when the publisher has all the metadata', () => {
  const table = { TableName: 'mic_page', DDL: 'CREATE TABLE `MIC_PAGE` (`Id` varchar(36), `JsonObj` mediumtext)' };
  for (const sql of ['CREATE INDEX `ix_page` ON `mic_page` (`Id`)',
    'ALTER TABLE [mic_page] ADD UNIQUE KEY [ix_page] ([Id])']) {
    const index = { TableName: 'mic_page', DDL: sql };
    const validate = (...ddl) => validateOfficialPackageInstallContracts('app.microi.store.json', fixture({ DDLStatements: ddl }));
    assert.throws(() => validate(index), /mic_page.*建表/);
    assert.throws(() => validate({ ...table, DDL: 'CREATE TABLE `other` (`Id` varchar(36))' }, index), /真实目标与TableName不一致/);
    assert.throws(() => validate(table, index, table), /mic_page.*重复/);
    assert.doesNotThrow(() => validate(index, table));
  }
});

test('the publication control and the installer agree on DDL identities, including historical ALTER syntax', () => {
  const read = name => fs.readFileSync(path.join(directory, name), 'utf8').replace(/\r\n/g, '\n');
  const installer = read('import-package.js');
  const control = read('official-resource-api.js');
  const { readDeclarativePackageDdl, validateOfficialIndexTableDependencies } = indexTableContract;
  // 函数源码来自实际检出的 CJS。与两个发行脚本使用相同的换行口径，逐字符核对正文。
  const ddl = readDeclarativePackageDdl.toString().replace(/\r\n/g, '\n');
  assert.ok(installer.includes(ddl));
  assert.ok(control.includes(ddl));
  assert.ok(control.includes(validateOfficialIndexTableDependencies.toString().replace(/\r\n/g, '\n')));
  const validateAt = control.indexOf('validateOfficialIndexTableDependencies(itemName, candidate.PackageModel)');
  const writeAt = control.indexOf('applyPublishResource(prepared[');
  assert.ok(validateAt > 0 && validateAt < writeAt);
  const store = JSON.parse(read('app.microi.store.json'));
  assert.equal(store.SysApiEngines.find(x => x.ApiEngineKey === 'get-microi-upgrade-resource').ApiV8Code, control);
  for (const folder of [directory, path.join(directory, 'StandaloneApplications')]) {
    for (const name of fs.readdirSync(folder).filter(x => /^app\..+\.json$/.test(x))) {
      const model = JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));
      validateOfficialIndexTableDependencies(name, model);
    }
  }
  // 直接走服务端批量发布分支；即使客户端漏检，同批中先出现的健康包也不能提前推进版本。
  const start = control.indexOf('if (action === "publish" || action === "publishbatch") {');
  const end = control.indexOf('\nif (!resourceName)', start);
  assert.ok(start >= 0 && end > start);
  const good = { DDLStatements: [{ TableName: 'log', DDL: 'CREATE TABLE log (Id int)' }] };
  const incomplete = { DDLStatements: [{ TableName: 'log', DDL: 'CREATE INDEX ix ON log (Id)' }] };
  const oldHash = 'a'.repeat(64);
  let writes = 0;
  const result = vm.runInNewContext('(function(){' + control.slice(start, end) + '})()', {
    action: 'publishbatch', V8: { Method: { AuthorizeOfficialResourcePublish: () => ({ Code: 1 }) } },
    result: (Code, Data, Msg) => ({ Code, Data, Msg }), text: String, lockPublishRows() {},
    parsePublishItems: () => [good, incomplete].map((body, i) => ({
      Name: 'fixture' + i, Content: JSON.stringify(body), ExpectedRemoteSha256: oldHash,
    })),
    validatePublishResource: (_, body) => ({ Version: 'v2.0.0', PackageModel: JSON.parse(body) }),
    validateOfficialIndexTableDependencies,
    readRawResource: () => ({ Code: 1, Data: { Sha256: oldHash, AppVersion: 'v1.0.0' } }),
    sha256: () => 'b'.repeat(64), getEngineKey: () => '', compareVersions: () => 1,
    applyPublishResource: () => { writes++; },
  });
  assert.equal(result.Code, 0);
  assert.match(result.Msg, /log.*建表.*ix/);
  assert.equal(writes, 0);
});

test('SaaS history index creates its missing table from the package and replays without creating it twice', () => {
  const model = JSON.parse(fs.readFileSync(path.join(directory, 'app.microi.saas-engine.json'), 'utf8'));
  const table = 'diy_schedule_job_log';
  const definitions = model.DDLStatements.filter(row => row.TableName === table);
  const [create] = definitions.filter(row => /^CREATE TABLE/i.test(row.DDL));
  const [index] = definitions.filter(row => /^CREATE INDEX/i.test(row.DDL));
  assert.equal(definitions.length, 2);
  assert.deepEqual(index.DDL.match(/\(([^)]+)\)/)[1].split(',').map(key => key.trim()), ['JobName', 'CreateTime', 'Id']);
  for (const column of ['JobName', 'CreateTime', 'Id']) assert.ok(create.DDL.includes('`' + column + '`'));
  const source = fs.readFileSync(path.join(directory, 'import-package.js'), 'utf8');
  const begin = source.indexOf('    var ensureDeclaredIndexTable =');
  const end = source.indexOf('    var ensureDeclaredIndexColumns =', begin);
  assert.ok(begin >= 0 && end > begin);
  const writes = [];
  const context = {
    debugLog: {}, allDdlStatements: [index], ddlTableExists: () => writes.length > 0,
    classifyDdlStatement: indexTableContract.readDeclarativePackageDdl,
    normalizePackageDdlNullability: ddl => ddl,
    executePackageDdl: item => writes.push(item.DDL),
    requirePackageDdlObject: info => assert.equal(info.TableName, table),
  };
  vm.runInNewContext(source.slice(begin, end), context);
  const info = context.classifyDdlStatement(index.DDL, table);
  assert.throws(() => context.ensureDeclaredIndexTable(info), /索引依赖表缺失且应用包未声明建表/);
  context.allDdlStatements.push(create);
  context.ensureDeclaredIndexTable(info);
  context.ensureDeclaredIndexTable(info);
  assert.deepEqual(writes, [create.DDL]);
});

test('dataset closure rejects missing tables, fields, physical columns and DDL before publication', () => {
  const complete = JSON.parse(fixture({ DataSets: [{ TableName: 'mic_page', Rows: [{ Id: '1', JsonObj: '{}' }], ConflictFields: ['Id'] }] }));
  assert.doesNotThrow(() => validateOfficialDataSetSchemaClosure('fixture', complete));
  for (const key of ['DiyTables', 'DiyFields', 'DDLStatements', 'PhysicalColumns']) {
    assert.throws(() => validateOfficialDataSetSchemaClosure('fixture', { ...complete, [key]: [] }), /缺少完整建表资源/);
  }
  for (const key of ['DiyFields', 'PhysicalColumns']) {
    const incomplete = structuredClone(complete);
    incomplete[key] = incomplete[key].slice(0, 1);
    assert.throws(() => validateOfficialDataSetSchemaClosure('fixture', incomplete), /mic_page.jsonobj/);
  }
  const missingDdlField = structuredClone(complete);
  missingDdlField.DDLStatements[0].DDL = 'CREATE TABLE `mic_page` (`Id` varchar(36))';
  assert.throws(() => validateOfficialDataSetSchemaClosure('fixture', missingDdlField), /mic_page.jsonobj/);
});

test('official package gate rejects a dangling PageEngine diytable reference', () => {
  assert.throws(
    () => validateOfficialPackageInstallContracts('app.microi.saas-engine.json', fixture({
      DataSets: pageDataSet({
        type: 'diytable',
        widgetParams: [{ value: 'table-1' }, { value: 'menu-1' }],
      }),
    })),
    /未闭包 diytable 引用/,
  );
});

test('official package gate accepts an intentional optional PageEngine reference', () => {
  assert.doesNotThrow(
    () => validateOfficialPackageInstallContracts('app.microi.saas-engine.json', fixture({
      DataSets: pageDataSet({
        type: 'diytable',
        referencePolicy: {
          onMissing: 'RemoveWidget',
          reason: 'The announcement module is optional on legacy tenants.',
        },
        widgetParams: [{ value: 'table-1' }, { value: 'menu-1' }],
      }),
    })),
  );
});

test('official package gate requires target-tenant backfill for NOT NULL OsClient', () => {
  const column = {
    TABLE_NAME: 'sys_microistore_changelog',
    COLUMN_NAME: 'OsClient',
    COLUMN_TYPE: 'varchar(50)',
    IS_NULLABLE: 'NO',
    COLUMN_DEFAULT: null,
  };
  assert.throws(
    () => validateOfficialPackageInstallContracts('app.microi.store.json', fixture({
      PackageInfo: { Name: '应用商城' },
      PhysicalColumns: [column],
    })),
    /BACKFILL_VALUE_SOURCE=TargetOsClient/,
  );
  assert.doesNotThrow(
    () => validateOfficialPackageInstallContracts('app.microi.store.json', fixture({
      PackageInfo: { Name: '应用商城' },
      PhysicalColumns: [{ ...column, BACKFILL_VALUE_SOURCE: 'TargetOsClient' }],
    })),
  );
});

test('Unicode overrides are limited to owned text columns and require an explicit boolean', () => {
  const column = {TABLE_NAME:'diy_lang', COLUMN_NAME:'ZhCN', COLUMN_TYPE:'varchar(2000)', SQLSERVER_UNICODE:true};
  const model = {DiyTables:[{Id:'lang',Name:'diy_lang'}], PhysicalColumns:[column]};
  assert.doesNotThrow(() => validateOfficialPackageInstallContracts('app.microi.saas-engine.json', fixture(model)));
  for (const extra of [{SQLSERVER_UNICODE:'true'}, {COLUMN_TYPE:'int'}, {TABLE_NAME:'customer'}]) {
    assert.throws(() => validateOfficialPackageInstallContracts('app.microi.saas-engine.json', fixture({...model,PhysicalColumns:[{...column,...extra}]})), /SQLSERVER_UNICODE/);
  }
});

test('official language and form presentation columns retain their Unicode upgrade contracts', () => {
  for (const [name, tableName, fields] of [
    ['saas-engine','diy_lang',['Key','Code','ZhCN','En','ZhTW','vi','My','Ja','Ko']],
    ['form-engine','diy_table',['FormNavigationTitle','FormNavigationCountText','FormRequiredCountText','FormNavigationFooterTitle','FormRecordSelectorPlaceholder','FormSectionEyebrow','FormWorkbenchEyebrow','FormWorkbenchDescription']]
  ]) {
    const p=JSON.parse(fs.readFileSync(path.join(directory,'app.microi.'+name+'.json'),'utf8'));
    for(const field of fields) assert.equal(p.PhysicalColumns.find(c=>c.TABLE_NAME.toLowerCase()===tableName&&c.COLUMN_NAME===field)?.SQLSERVER_UNICODE,true,tableName+'.'+field);
  }
});
