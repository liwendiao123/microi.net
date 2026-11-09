import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('./import-package.js', import.meta.url), 'utf8');
const helper = source.slice(source.indexOf('function ensureGeneratedEntityPhysicalPrerequisites('),
    source.indexOf('var physicalBootstrapTaskId ='));
const columnNames = [...helper.matchAll(/\['([A-Za-z_][A-Za-z_0-9]*)',/g)].map(match => match[1]);

function fixture(options = {}) {
    const formats = {sys_menu: 'Compact', diy_table: 'Redundant', ...(options.formats || {})};
    const writes = [], reads = [];
    const state = {V8: {OsClientModel: {DbType: options.type || 'MySql'}, Db: {FromSql(sql) {
        let table;
        return {
            AddInParameter(_key, value) { table = value; return this; },
            ToArray() {
                reads.push(sql);
                if (sql.includes('ENGINE AS StorageEngine')) {
                    if (options.missingReadback && writes.includes(table)) return [];
                    return formats[table] ? [{StorageEngine: options.engine || 'InnoDB', RowFormat: formats[table]}] : [];
                }
                return columnNames.map(ColumnName => ({ColumnName}));
            },
            ExecuteNonQuery() {
                if (options.denied) throw Error('ALTER command denied');
                const match = /^ALTER TABLE `([a-z_]+)` ROW_FORMAT=DYNAMIC$/.exec(sql);
                assert.ok(match, 'No column rewrites or DML are permitted: ' + sql);
                writes.push(match[1]);
                if (!options.badReadback) formats[match[1]] = 'Dynamic';
                return 0;
            }
        };
    }}}};
    vm.runInNewContext(helper + '\nrun=ensureGeneratedEntityPhysicalPrerequisites;', state);
    return {run: n => state.run(n), writes, reads, formats};
}

test('legacy platform storage is fixed one table per slice before menu inserts; retries are idempotent', () => {
    const f = fixture();
    let result = f.run(1);
    assert.equal(result.ChangedTableCount, 1);
    assert.equal(result.RemainingTableCount, 1);
    assert.deepEqual(f.writes, ['sys_menu']);
    result = f.run(1);
    assert.equal(result.ChangedTableCount, 1);
    assert.equal(result.RemainingTableCount, 0);
    result = f.run(1);
    assert.equal(result.ChangedTableCount, 0);
    assert.deepEqual(f.writes, ['sys_menu', 'diy_table']);
});

test('legacy MySQL configuration names retain the same storage repair while OceanBase dynamic tables remain unchanged', () => {
    for (const type of ['MySql5.7', 'MySql8']) {
        const f = fixture({type});
        assert.equal(f.run(999).ChangedTableCount, 2);
        assert.deepEqual(f.writes, ['sys_menu', 'diy_table']);
    }
    const ob = fixture({type: 'OceanBase', formats: {sys_menu: 'Dynamic', diy_table: 'Dynamic'}});
    assert.equal(ob.run(999).ChangedTableCount, 0);
    assert.equal(ob.writes.length, 0);
});

test('DDL errors and missing/unchanged physical readback fail closed', () => {
    for (const options of [{denied: true}, {badReadback: true}, {missingReadback: true}])
        assert.throws(() => fixture(options).run(1), /denied|回读/);
});

test('modern storage, other engines and non-MySQL providers are never rewritten', () => {
    for (const options of [{formats: {sys_menu: 'Dynamic', diy_table: 'Compressed'}},
        {engine: 'OceanBase'}, {type: 'SqlServer'}, {type: 'Oracle'}]) {
        const f = fixture(options);
        assert.equal(f.run(999).ChangedTableCount, 0);
        assert.equal(f.writes.length, 0);
    }
});

test('first installation normalizes validated InnoDB storage options without rewriting literals or other engines', () => {
    const parser = source.slice(source.indexOf('function readDeclarativePackageDdl('), source.indexOf('function validateDeclarativePackageDdl('));
    const normalize = source.match(/    var normalizePackageDdlNullability = function[\s\S]*?\n    \};/)[0];
    const c = {runtimeIsSqlServer:false, runtimeIsOracle:false};
    vm.runInNewContext(parser + '\n' + normalize + '\nrun=normalizePackageDdlNullability;', c);
    for (const option of ['', ' ROW_FORMAT=COMPACT', ' ROW_FORMAT=REDUNDANT']) {
        const sql = "CREATE TABLE `fixture` (`Id` varchar(36) NOT NULL PRIMARY KEY, `Text` mediumtext COMMENT 'ROW_FORMAT=COMPACT') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4" + option + " COMMENT='keep ''text''';";
        const result = c.run(sql, 'fixture');
        assert.match(result, /ROW_FORMAT = DYNAMIC/);
        assert.match(result, /COMMENT 'ROW_FORMAT=COMPACT'/);
        assert.match(result, /COMMENT = 'keep ''text'''/);
        assert.match(result, /`Id` varchar\(36\) NOT NULL PRIMARY KEY/);
    }
    const compressed = 'CREATE TABLE `fixture` (`Id` varchar(36) PRIMARY KEY) ENGINE=InnoDB ROW_FORMAT=COMPRESSED;';
    assert.match(c.run(compressed, 'fixture'), /ROW_FORMAT = COMPRESSED/);
    const other = 'CREATE TABLE `fixture` (`Id` varchar(36) PRIMARY KEY) ENGINE=MyISAM;';
    assert.equal(c.run(other, 'fixture'), other);
    c.runtimeIsOracle=true;
    assert.equal(c.run(compressed, 'fixture'), compressed);
});
