import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
test('SaaS 配置文本使用离页类型，空库在 MySQL 8 严格行宽限制下可建表', () => {
  const model = read('./app.microi.saas-engine.json');
  const names = read('./saas-config-text-fields.json');
  const table = model.DiyTables.find(row => row.Name === 'sys_osclients');
  const ddl = model.DDLStatements.find(row => row.TableName === 'sys_osclients').DDL;
  for (const name of names) {
    const field = model.DiyFields.find(row => row.TableId === table.Id && row.Name === name);
    const column = model.PhysicalColumns.find(row => row.TABLE_NAME === table.Name && row.COLUMN_NAME === name);
    assert.equal(field?.Type?.toLowerCase(), 'mediumtext', `字段元数据 ${name}`);
    assert.equal(column?.DATA_TYPE?.toLowerCase(), 'mediumtext', `物理列 ${name}`);
    assert.match(ddl, new RegExp('`' + name + '` mediumtext\\b', 'i'), `建表 SQL ${name}`);
  }
  for (const name of ['Id', 'OsClient', 'OsClientType', 'OsClientNetwork']) {
    assert.match(ddl, new RegExp('`' + name + '` varchar\\(', 'i'), `租户标识 ${name} 保持有界文本`);
  }
  assert.ok(!names.includes('IsEnable'), '开关字段不能变成文本');
});

test('SaaS 包交付两项 PDF 限额的表单字段和可空物理列', () => {
  const model = read('./app.microi.saas-engine.json');
  const table = model.DiyTables.find(row => row.Name === 'sys_osclients');
  const ddl = model.DDLStatements.find(row => row.TableName === table.Name && /^CREATE TABLE/i.test(row.DDL)).DDL;
  const runtimeTab = 'aab748f2-870a-4d2c-9fe8-4c34c86c70c1';
  assert.ok(String(table.Tabs).includes(runtimeTab));
  for (const name of ['PdfMaxFileMB', 'PdfMaxPages']) {
    const fields = model.DiyFields.filter(row => row.TableId === table.Id && row.Name === name);
    const columns = model.PhysicalColumns.filter(row => row.TABLE_NAME === table.Name && row.COLUMN_NAME === name);
    assert.equal(fields.length, 1, `${name} 应有唯一的可编辑表单字段`);
    assert.equal(columns.length, 1, `${name} 应有唯一的增量升级物理列`);
    assert.equal(fields[0].Type, 'int');
    assert.equal(fields[0].Tab, runtimeTab);
    assert.equal(fields[0].Component, 'NumberText');
    assert.equal(fields[0].Visible, 1);
    assert.equal(columns[0].DATA_TYPE, 'int');
    assert.equal(columns[0].IS_NULLABLE, 'YES');
    assert.equal(columns[0].COLUMN_DEFAULT, null);
    assert.match(ddl, new RegExp('^\\s*`' + name + '` int(?:\\(\\d+\\))? (?:NULL|DEFAULT NULL)\\b', 'mi'));
  }
  assert.ok(!model.DataSets?.some(dataSet => dataSet.TableName === table.Name));
  assert.equal(model.PackageInfo.FieldCount, model.DiyFields.length);
  assert.equal(model.PackageInfo.PhysicalColumnCount, model.PhysicalColumns.length);
});

test('SaaS 包为旧 HTTPS 源站提供配置且不写入租户名单', () => {
  const model = read('./app.microi.saas-engine.json');
  const table = model.DiyTables.find(row => row.Name === 'sys_osclients');
  const field = model.DiyFields.filter(row => row.TableId === table.Id && row.Name === 'HttpLegacyTlsOrigins');
  const column = model.PhysicalColumns.filter(row => row.TABLE_NAME === table.Name && row.COLUMN_NAME === 'HttpLegacyTlsOrigins');
  const ddl = model.DDLStatements.find(row => row.TableName === table.Name && /^CREATE TABLE/i.test(row.DDL)).DDL;

  assert.equal(field.length, 1);
  assert.equal(field[0].Component, 'Textarea');
  assert.equal(field[0].Tab, 'aab748f2-870a-4d2c-9fe8-4c34c86c70c1');
  assert.equal(field[0].Type, 'mediumtext');
  assert.equal(column.length, 1);
  assert.equal(column[0].IS_NULLABLE, 'YES');
  assert.equal(column[0].COLUMN_DEFAULT, null);
  assert.match(ddl, /`HttpLegacyTlsOrigins` mediumtext (?:NULL|DEFAULT NULL)\b/i);
  assert.ok(!model.DataSets.some(dataSet => dataSet.TableName === table.Name));
  assert.equal(model.PackageInfo.FieldCount, model.DiyFields.length);
  assert.equal(model.PackageInfo.PhysicalColumnCount, model.PhysicalColumns.length);
});
