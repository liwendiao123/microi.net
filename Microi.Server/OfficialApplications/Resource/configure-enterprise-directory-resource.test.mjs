import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { configureEnterpriseDirectoryPackage, configureEnterpriseDirectoryFoundation, enterpriseEngineIds } from './configure-enterprise-directory-resource.mjs';

const root = import.meta.dirname;
const load = name => JSON.parse(readFileSync(`${root}/${name}`, 'utf8'));
const sources = Object.fromEntries(Object.keys(enterpriseEngineIds).map(key =>
    [key, readFileSync(`${root}/${key}.js`, 'utf8')]));
const model = load('app.microi.sys_user.json');
const names = new Set(model.DiyTables.filter(table => table.Name.startsWith('mci_enterprise_directory_')).map(table => table.Name));
const tableIds = new Set(model.DiyTables.filter(table => names.has(table.Name)).map(table => table.Id));
const mother = {
    DiyTables: model.DiyTables.filter(table => tableIds.has(table.Id)),
    DiyFields: model.DiyFields.filter(field => tableIds.has(field.TableId) || field.Name === 'EnterpriseDirectoryOnly'),
    PhysicalColumns: model.PhysicalColumns.filter(column => names.has(column.TABLE_NAME) || column.COLUMN_NAME === 'EnterpriseDirectoryOnly'),
    DDLStatements: model.DDLStatements.filter(statement => names.has(statement.TableName)), DataSets: [], SysMenus: []
};

test('enterprise package retains all seven tables and separate unique/index DDL and ships no runtime rows', () => {
    assert.equal(names.size, 7);
    assert.equal(mother.DDLStatements.filter(statement => !statement.IndexName).length, 7);
    assert.equal(mother.DDLStatements.filter(statement => statement.IndexName).length, 12);
    assert.equal(mother.DDLStatements.filter(statement => /CREATE UNIQUE INDEX/.test(statement.DDL)).length, 4);
    assert.equal((model.DataSets || []).filter(set => names.has(set.TableName)).length, 0);
    for (const key of Object.keys(enterpriseEngineIds)) {
        const engine = model.SysApiEngines.find(engine => engine.ApiEngineKey === key);
        assert.equal(engine.ApiV8Code, sources[key]);
        assert.equal(engine.AllowAnonymous, key === 'platform-enterprise-session' ? 1 : 0);
        assert.equal(engine.EnableLog, 0);
        assert.equal(engine.StopHttp, key.endsWith('-worker') ? 1 : 0);
        assert.equal(model.ResourcePolicies.ApiEngines[key].UpgradePolicy, 'Managed');
    }
});

test('same verified mother and sources produce no version or changelog drift', () => {
    const output = configureEnterpriseDirectoryPackage(model, mother, sources, '2099-01-01 00:00:00', 'v99.0.0');
    assert.deepEqual(output, model);
});

// 历史导出索引没有 IndexName 元数据，但与 CREATE TABLE 同属一表；
// 增量企业目录不能在处理无关行时将这些原始 DDL 折叠成最后一条。
const legacyDdl = [
    { TableName: 'kept_legacy', DDL: 'CREATE TABLE IF NOT EXISTS `kept_legacy` (`Id` varchar(36), `State` int, `EndsAt` datetime);' },
    { TableName: 'kept_legacy', DDL: 'CREATE INDEX `ix_kept_state` ON `kept_legacy` (`State`);' },
    { TableName: 'kept_legacy', DDL: 'CREATE UNIQUE INDEX `ux_kept_id` ON `kept_legacy` (`Id`);' },
    { TableName: 'kept_legacy', DDL: 'CREATE INDEX `ix_kept_end` ON `kept_legacy` (`EndsAt`);' },
    { TableName: 'kept_legacy', DDL: 'CREATE INDEX ix_kept_unquoted ON kept_legacy (State,Id);' }
];
for (const kind of ['owner', 'foundation']) {
    const regenerate = baseline => kind === 'owner'
        ? configureEnterpriseDirectoryPackage(baseline, mother, sources, '2099-01-01 00:00:00', 'v99.0.0')
        : configureEnterpriseDirectoryFoundation(baseline, model, '2099-01-01 00:00:00', 'v99.0.0');

    test(`${kind} preserves every unrelated legacy CREATE TABLE and named index byte-for-byte on repeat`, () => {
        const baseline = structuredClone(kind === 'owner' ? model : load('app.microi.saas-engine.json'));
        baseline.DDLStatements.push(...structuredClone(legacyDdl));
        const before = JSON.stringify(baseline);
        const once = regenerate(baseline), twice = regenerate(once);
        assert.deepEqual(once.DDLStatements.filter(row => row.TableName === 'kept_legacy'), legacyDdl);
        assert.equal(JSON.stringify(once), before, 'an unrelated legacy DDL must not trigger a release or resource change');
        assert.equal(JSON.stringify(twice), before, 'second generation retains every original byte and version');
        assert.equal(JSON.stringify(baseline), before, 'the caller input remains untouched');
    });

    test(`${kind} refuses unknown or duplicate DDL identity without silently dropping original statements`, () => {
        for (const rows of [
            [{ TableName: 'kept_legacy', DDL: 'ALTER TABLE `kept_legacy` ADD COLUMN `Extra` int;' }],
            [legacyDdl[1], { ...legacyDdl[1], DDL: 'CREATE INDEX `ix_kept_state` ON `kept_legacy` (`EndsAt`);' }],
            [{ TableName: 'kept_legacy', DDL: 'CREATE INDEX `ix_kept_state` ON `another_table` (`State`);' }],
            [{ TableName: 'kept_legacy', DDL: 'CREATE INDEX `ix_kept_state` ON `kept_legacy` (`State`); DROP TABLE `other`;' }]
        ]) {
            const baseline = structuredClone(kind === 'owner' ? model : load('app.microi.saas-engine.json'));
            baseline.DDLStatements.push(...structuredClone(rows));
            const before = JSON.stringify(baseline);
            assert.throws(() => regenerate(baseline), /DDL|索引|身份|表名/);
            assert.equal(JSON.stringify(baseline), before, 'failed identity validation must not mutate the baseline');
        }
    });
}

test('explicit and legacy index metadata share their actual identity without duplicating or rewriting the package', () => {
    const legacyMother = structuredClone(mother);
    for (const row of legacyMother.DDLStatements) if (row.IndexName) delete row.IndexName;
    assert.deepEqual(configureEnterpriseDirectoryPackage(model, legacyMother, sources, '2099-01-01 00:00:00', 'v99.0.0'), model);
    const mismatch = structuredClone(mother);
    mismatch.DDLStatements.find(row => row.IndexName).IndexName = 'wrong_metadata_name';
    assert.throws(() => configureEnterpriseDirectoryPackage(model, mismatch, sources, '', 'v99.0.0'), /DDL|索引|身份/);
});

test('mother export cannot introduce actual memberships or an extra navigation page', () => {
    assert.throws(() => configureEnterpriseDirectoryPackage(model,
        { ...mother, DataSets: [{ TableName: 'mci_enterprise_directory_membership', Rows: [{ Id: 'real' }] }] },
        sources, '2026-11-17 00:00:00', 'v8.7.20'));
    assert.throws(() => configureEnterpriseDirectoryPackage(model, { ...mother, SysMenus: [{ Id: 'duplicate-page' }] },
        sources, '2026-11-17 00:00:00', 'v8.7.20'));
});

test('SaaS foundation receives the same empty schema without duplicating managed engines or changing unrelated resources', () => {
    const baseline = load('app.microi.saas-engine.json');
    baseline.DiyTables = baseline.DiyTables.filter(table => !names.has(table.Name));
    baseline.DiyFields = baseline.DiyFields.filter(field => !tableIds.has(field.TableId) && field.Name !== 'EnterpriseDirectoryOnly');
    baseline.PhysicalColumns = baseline.PhysicalColumns.filter(column => !names.has(column.TABLE_NAME) && column.COLUMN_NAME !== 'EnterpriseDirectoryOnly');
    baseline.DDLStatements = baseline.DDLStatements.filter(statement => !names.has(statement.TableName));
    const userDdl = baseline.DDLStatements.find(statement => String(statement.TableName).toLowerCase() === 'sys_user' && !statement.IndexName);
    userDdl.DDL = userDdl.DDL.replace(/,\n\s*`EnterpriseDirectoryOnly`[^\r\n]*/m, '');
    const next = configureEnterpriseDirectoryFoundation(baseline, model, '2026-11-17 00:00:00', 'v99.0.0');
    assert.equal(next.DiyTables.filter(table => names.has(table.Name)).length, 7);
    assert.equal(next.DDLStatements.filter(statement => names.has(statement.TableName)).length, 19);
    assert.equal(next.DiyFields.filter(field => field.Name === 'EnterpriseDirectoryOnly').length, 1);
    assert.match(next.DDLStatements.find(statement => String(statement.TableName).toLowerCase() === 'sys_user' && !statement.IndexName).DDL,
        /`EnterpriseDirectoryOnly` int/);
    for (const property of ['SysMenus', 'SysApiEngines', 'ResourcePolicies', 'ApplicationBundles', 'DataSets'])
        assert.deepEqual(next[property], baseline[property], property);
    assert.deepEqual(configureEnterpriseDirectoryFoundation(next, model, '2099-01-01 00:00:00', 'v99.0.1'), next);
});

test('SaaS foundation refuses runtime data, duplicate engine ownership and incomplete identity schema', () => {
    const baseline = load('app.microi.saas-engine.json');
    const dirty = structuredClone(baseline);
    dirty.DataSets.push({ TableName: 'mci_enterprise_directory_membership', Rows: [{ Id: 'real-person' }] });
    assert.throws(() => configureEnterpriseDirectoryFoundation(dirty, model, '', 'v99.0.0'), /运行记录/);
    const duplicate = structuredClone(baseline);
    duplicate.SysApiEngines.push(model.SysApiEngines.find(engine => engine.ApiEngineKey === 'platform-enterprise-directory'));
    assert.throws(() => configureEnterpriseDirectoryFoundation(duplicate, model, '', 'v99.0.0'), /重复拥有/);
    assert.throws(() => configureEnterpriseDirectoryFoundation(baseline,
        { ...model, PhysicalColumns: model.PhysicalColumns.filter(column => column.COLUMN_NAME !== 'EnterpriseDirectoryOnly') },
        '', 'v99.0.0'), /身份字段/);
});
