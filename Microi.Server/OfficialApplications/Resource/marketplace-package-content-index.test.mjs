import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const importer = readFileSync(new URL('./import-package.js', import.meta.url), 'utf8');
const storage = readFileSync(new URL('./microi-store-package-storage.js', import.meta.url), 'utf8');
const indexName = 'ux_microistore_package_content';
const tableName = 'sys_microistore_package';
const contentKeys = ['OsClient', 'StoreId', 'Sha256', 'StorageMode'];
const duplicateError = () => Error(`Duplicate entry 'truncated' for key '${tableName}.${indexName}'`);
const slice = (start, end) => importer.slice(importer.indexOf(start), importer.indexOf(end, importer.indexOf(start)));
const ddlHelpers = slice('    // PACKAGE_DECLARED_INDEX_DEFINITION_V1', '    // MySQL 严格模式不允许');
const repair = slice('    var repairMarketplacePackageContentIndex =', '    // The bootstrap package is installed');
const ddlLoop = slice('    var ddlTablesChecked =', '        // 每张表只检查一次字段');

function ddlFixture(options = {}) {
  let hasSlot = options.hasSlot === true;
  let keys = options.indexKeys;
  let remainingConflicts = options.conflicts ?? 1;
  const writes = [];
  const item = { TableName: tableName, DDL: `CREATE UNIQUE INDEX ${indexName} ON ${tableName} (${contentKeys.join(',')})` };
  const info = { Kind: 'index', TableName: tableName, IndexName: indexName };
  const scope = {
    allDdlStatements: [item], ddlStatements: [item],
    ddlSkipped: 0, ddlExecuted: 0, debugLog: {},
    Package: { PackageInfo: { AppId: options.appId ?? 'app.microi.store' } },
    runtimeDatabaseType: 'mysql', runtimeIsSqlServer: false,
    trustedOfficialPlatformPackage: options.trusted !== false, trustedEmbeddedOfficialPackage: options.embedded === true,
    isSafeIdentifier: value => /^[a-z0-9_]+$/i.test(value),
    getScalarCount: row => row.ObjectCount,
    classifyDdlStatement: () => info,
    readTargetPhysicalColumns: () => hasSlot ? [
      { COLUMN_NAME: 'ContentIndexSlot', COLUMN_TYPE: 'tinyint(4)', IS_NULLABLE: 'YES', COLUMN_DEFAULT: '1', ...options.slotShape }
    ] : [],
    ensureDeclaredIndexTable() {}, ensureDeclaredIndexColumns() {},
    normalizePackageDdlNullability: ddl => ddl,
    repairBackgroundTaskIdempotencyDuplicates: () => -1,
    executePackageDdl() { throw options.originalError ?? duplicateError(); },
    requirePackageDdlObject(ddl, error) {
      if (!scope.ddlIndexExists(ddl.TableName, ddl.IndexName)) throw error ?? Error('missing index');
    },
    V8: { Db: { FromSql(sql) {
      return {
        AddInParameter() { return this; },
        ToArray() {
          if (sql.includes('COUNT(1)')) return [{ ObjectCount: keys ? 1 : 0 }];
          return (keys ?? []).map((ColumnName, index) => ({
            ColumnName, SeqInIndex: index + 1, NonUnique: 0, SubPart: null, IndexType: 'BTREE', SortOrder: 'A'
          }));
        },
        ExecuteNonQuery() {
          writes.push(sql);
          if (sql.startsWith('ALTER TABLE')) {
            hasSlot = true;
            if (options.concurrentColumn) throw Error('Duplicate column');
          } else if (sql.startsWith('UPDATE')) {
            return remainingConflicts;
          } else {
            if (--remainingConflicts > 0) throw duplicateError();
            if (!options.dropIndexWrite) keys = [...contentKeys, 'ContentIndexSlot'];
            if (options.concurrentIndex) throw Error('Duplicate key name');
          }
          return 0;
        }
      };
    } } }
  };
  vm.runInNewContext(ddlHelpers + repair + `\nfunction install() {\n${ddlLoop}\n}}\n`, scope);
  return { install: scope.install, scope, writes };
}

test('官方商城旧库恢复使用真实键列分组，只变更归档标记并回读唯一索引', () => {
  const fixture = ddlFixture();
  fixture.install();
  assert.equal(fixture.scope.ddlExecuted, 1);
  assert.equal(fixture.scope.debugLog.marketplace_package_content_archived, 1);
  assert.equal(fixture.writes.length, 3);
  assert.match(fixture.writes[0], /TINYINT NULL DEFAULT 1/);
  assert.match(fixture.writes[1], /GROUP BY `OsClient`,`StoreId`,`Sha256`,`StorageMode` HAVING COUNT\(\*\)>1/);
  assert.match(fixture.writes[1], /SET p\.`ContentIndexSlot`=NULL WHERE p\.`ContentIndexSlot`=1 AND p\.`Id`<>d\.KeepId$/);
  assert.doesNotMatch(fixture.writes.join('\n'), /\bDELETE\b|\bDROP\b/);
  fixture.install();
  assert.equal(fixture.scope.ddlSkipped, 1);
  assert.equal(fixture.writes.length, 3);
});

test('已有正常索引零写入，修复中断和并发创建均可接续', () => {
  const healthy = ddlFixture({ indexKeys: contentKeys });
  healthy.install();
  assert.equal(healthy.writes.length, 0);
  const resumed = ddlFixture({ hasSlot: true, conflicts: 2, concurrentIndex: true });
  resumed.install();
  assert.equal(resumed.writes.filter(sql => sql.startsWith('UPDATE')).length, 2);
  assert.doesNotMatch(resumed.writes.join('\n'), /ADD COLUMN/);
  const concurrent = ddlFixture({ concurrentColumn: true, concurrentIndex: true });
  concurrent.install();
  assert.equal(concurrent.scope.ddlExecuted, 1);
  const embedded = ddlFixture({ trusted: false, embedded: true, appId: 'app.microi.bootstrap' });
  embedded.install();
  assert.equal(embedded.scope.ddlExecuted, 1);
});

test('非受信包、不同索引错误、物理定义漂移和强回读失败不会报成功', () => {
  for (const options of [
    { trusted: false },
    { appId: 'app.custom.store' },
    { originalError: Error("Duplicate entry 'same' for key 'other_index'") },
    { originalError: Error('ALTER denied') },
    { indexKeys: [...contentKeys, 'OtherSlot'], hasSlot: true },
    { indexKeys: [...contentKeys, 'ContentIndexSlot'], hasSlot: true, slotShape: { COLUMN_DEFAULT: '0' } },
  ]) {
    const fixture = ddlFixture(options);
    assert.throws(fixture.install, /Duplicate entry|ALTER denied|定义冲突/);
    assert.equal(fixture.writes.length, 0);
  }
  assert.throws(ddlFixture({ dropIndexWrite: true }).install, /回读失败/);
});

const packageText = JSON.stringify({ PackageInfo: { Version: 'v1.0.0' } });
const sha = value => createHash('sha256').update(value).digest('hex');
const verifiedRow = {
  Id: 'original-package', Status: 'Verified', IsDeleted: 0, HdfsPath: '/test/old.json',
  StorageMode: 'HdfsPublic', Sha256: sha(packageText), Size: Buffer.byteLength(packageText)
};
function storageFixture({ initial = null, slot = false, readError = false, repairRace = false } = {}) {
  const calls = { upload: 0, add: 0, update: 0, reads: [] };
  let row = initial;
  const source = new vm.Script(`(function() { ${storage}\n})()`);
  const V8 = {
    Param: { StoreId: 'store', PackageJson: packageText }, OsClient: 'test',
    EncryptHelper: { Sha256Hex: sha }, Base64: { StringToBase64: value => Buffer.from(value).toString('base64') },
    Cache: { Remove() {}, Set() {} },
    Method: {
      NewUlid: () => 'inserted-package',
      GetPrivateFileText({ FilePathName }) {
        calls.reads.push(FilePathName);
        return { Code: 1, Data: FilePathName === '/test/corrupt.json' ? 'corrupted bytes' : packageText };
      },
      Upload() { calls.upload++; return { Code: 1, Data: [{ Path: '/test/new.json' }] }; }
    },
    FormEngine: {
      GetFormData: () => ({ Code: 1, Data: { AppKey: 'platform', IsPublic: 1 } }),
      AddFormData(_tableName, next) { calls.add++; row = next; return { Code: 1 }; }
    },
    Db: { FromSql(sql) {
      const params = {};
      return {
        AddInParameter(key, value) { params[key] = value; return this; },
        ToArray() {
          if (sql.includes("COLUMN_NAME='ContentIndexSlot'")) return slot ? [{ COLUMN_NAME: 'ContentIndexSlot' }] : [];
          if (sql.includes('INFORMATION_SCHEMA')) {
            return ['IsPublic', 'PackageId', 'PackageStorageMode', 'PackageHdfsPath', 'PackageSha256', 'PackageSize',
              'PackageContentType', 'PackageFormatVersion', 'PackageUploadedAt'].map(ColumnName => ({ ColumnName }));
          }
          assert.equal(sql.includes('ContentIndexSlot=1'), slot);
          assert.equal(params['@tenant'], 'test');
          assert.equal(params['@sha'], verifiedRow.Sha256);
          if (readError) throw Error('read unavailable');
          return row ? [row] : [];
        },
        ExecuteNonQuery() {
          calls.update++;
          assert.match(sql, /WHERE OsClient=@tenant AND StoreId=@store AND Sha256=@sha AND StorageMode=@mode/);
          assert.equal(params['@id'], row.Id);
          assert.equal(params['@oldPath'], row.HdfsPath);
          row = { ...row, Status: 'Verified', IsDeleted: 0, Size: params['@size'],
            HdfsPath: repairRace ? '/test/winner.json' : params['@path'] };
          return repairRace ? 0 : 1;
        }
      };
    } }
  };
  return { calls, run: () => source.runInNewContext({ V8, DateNow: () => '2026-11-28 12:00:00' }) };
}

test('同内容软删指针原位恢复，已验证文件保持原路径且不重传', () => {
  const fixture = storageFixture({ initial: { ...verifiedRow, IsDeleted: 1 }, slot: true });
  const result = fixture.run();
  assert.equal(result.Code, 1);
  assert.equal(result.Data.PackageId, verifiedRow.Id);
  assert.equal(result.Data.PackageHdfsPath, verifiedRow.HdfsPath);
  assert.deepEqual([fixture.calls.upload, fixture.calls.update, fixture.calls.add], [0, 1, 0]);
  assert.equal(fixture.run().DataAppend.Reused, true);
  assert.equal(fixture.calls.update, 1);
});

test('损坏内容由已校验对象原位替换，竞态读回胜出对象并独立验字节', () => {
  for (const repairRace of [false, true]) {
    const fixture = storageFixture({ initial: { ...verifiedRow, HdfsPath: '/test/corrupt.json' }, repairRace });
    const result = fixture.run();
    assert.equal(result.Code, 1);
    assert.equal(result.Data.PackageId, verifiedRow.Id);
    assert.equal(result.Data.PackageHdfsPath, repairRace ? '/test/winner.json' : '/test/new.json');
    assert.equal(result.DataAppend.Concurrent, repairRace);
    assert.deepEqual([fixture.calls.upload, fixture.calls.update, fixture.calls.add], [1, 1, 0]);
    if (repairRace) assert.equal(fixture.calls.reads.at(-1), '/test/winner.json');
  }
});

test('内容索引读取失败时禁止盲写，首次发布仍上传并保存一次', () => {
  const unavailable = storageFixture({ readError: true });
  assert.equal(unavailable.run().Code, 0);
  assert.deepEqual([unavailable.calls.upload, unavailable.calls.update, unavailable.calls.add], [0, 0, 0]);
  const fresh = storageFixture();
  assert.equal(fresh.run().Code, 1);
  assert.equal(fresh.run().DataAppend.Reused, true);
  assert.deepEqual([fresh.calls.upload, fresh.calls.update, fresh.calls.add], [1, 0, 1]);
});
