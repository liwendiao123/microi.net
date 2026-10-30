import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { reconcileUploadColumns } from './upload-column-contract.mjs';

const mother = JSON.parse(fs.readFileSync(new URL('./fixtures/upload-column-mother-20261030.json', import.meta.url)));
const fixture = () => ({
  DiyTables: [{ Id: 'c8570fa6-c10f-4014-8cb4-4b046e7ba69c', Name: 'Sys_Config' }],
  DiyFields: [{ TableId: 'c8570fa6-c10f-4014-8cb4-4b046e7ba69c', Name: 'FaviconIco', Type: 'varchar(255)', Component: 'ImgUpload', Config: '{"ImgUpload":{"Limit":false}}' }],
  PhysicalColumns: [{ TABLE_NAME: 'sys_config', COLUMN_NAME: 'FaviconIco', COLUMN_TYPE: 'varchar(255)', DATA_TYPE: 'varchar', IS_NULLABLE: 'YES', COLUMN_COMMENT: '图标' }],
  DDLStatements: [{ TableName: 'Sys_Config', DDL: "CREATE TABLE `Sys_Config` (\n `FaviconIco` varchar(255) NULL COMMENT '图标',\n `Title` varchar(255) NULL\n)" }],
  DataSets: [{ TableName: 'sys_config', Data: [{ FaviconIco: 'preserve existing value' }] }]
});

test('single-image JSON exceeds the old varchar limit and repair expands metadata, column and empty-database DDL', () => {
  const payload = JSON.stringify([{ Name: '站点图标.png', Path: '/public/' + 'x'.repeat(240) + '.png', Size: 1000 }]);
  assert.ok(payload.length > 255);
  const old = fixture();
  const { model, changed } = reconcileUploadColumns(old, mother);
  assert.equal(model.DiyFields[0].Type, 'mediumtext');
  assert.equal(model.PhysicalColumns[0].COLUMN_TYPE, 'mediumtext');
  assert.match(model.DDLStatements[0].DDL, /`FaviconIco` mediumtext NULL COMMENT '图标'/);
  assert.match(model.DDLStatements[0].DDL, /`Title` varchar\(255\)/);
  assert.deepEqual(model.DataSets, old.DataSets);
  assert.equal(model.DiyFields[0].Config, old.DiyFields[0].Config);
  assert.ok(changed.length >= 3);
  assert.equal(old.DiyFields[0].Type, 'varchar(255)');
});

test('repair is idempotent and preserves existing longtext and unrelated columns', () => {
  const first = reconcileUploadColumns(fixture(), mother).model;
  assert.deepEqual(reconcileUploadColumns(first, mother).changed, []);
  first.DiyFields[0].Type = first.PhysicalColumns[0].COLUMN_TYPE = first.PhysicalColumns[0].DATA_TYPE = 'longtext';
  first.DDLStatements[0].DDL = first.DDLStatements[0].DDL.replace('mediumtext', 'longtext');
  assert.deepEqual(reconcileUploadColumns(first, mother).changed, []);
});

test('missing mother physical evidence fails before producing a candidate', () => {
  const invalid = structuredClone(mother); invalid.PhysicalColumns = [];
  assert.throws(() => reconcileUploadColumns(fixture(), invalid), /缺少已验证/);
  const wrong = fixture(); wrong.DiyFields[0].Name = 'UnverifiedUpload';
  assert.throws(() => reconcileUploadColumns(wrong, mother), /没有母版证据/);
});

test('all official package upload fields and their physical columns use mediumtext or longtext', () => {
  for (const name of fs.readdirSync(new URL('.', import.meta.url)).filter(n => /^app\.microi\..+\.json$/.test(n))) {
    const model = JSON.parse(fs.readFileSync(new URL(name, import.meta.url)));
    for (const field of model.DiyFields || []) {
      if (!/^(ImgUpload|FileUpload)$/i.test(field.Component)) continue;
      assert.match(field.Type, /^(mediumtext|longtext)$/i, `${name}:${field.Name}`);
      const table = model.DiyTables.find(t => t.Id === field.TableId);
      const column = model.PhysicalColumns.find(c => c.TABLE_NAME.toLowerCase() === table.Name.toLowerCase() && c.COLUMN_NAME.toLowerCase() === field.Name.toLowerCase());
      // 历史稀疏包可能只交付字段；已有物理定义时必须与上传元数据同为大文本。
      if (column) assert.match(column.COLUMN_TYPE, /^(mediumtext|longtext)$/i);
    }
  }
});
