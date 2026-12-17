import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=new URL('./',import.meta.url);
test('comments declare parent binding and indexed primary reads without changing scheduler history policy',()=>{
  const p=JSON.parse(fs.readFileSync(new URL('app.microi.form-engine.json',source),'utf8'));
  const table=p.DiyTables.find(x=>x.Name==='diy_comment');
  assert.equal(table.ReadPrimary,1);
  assert.ok(p.DiyFields.some(x=>x.TableId===table.Id&&x.Name==='ParentTableId'&&x.Type==='varchar(36)'));
  assert.ok(p.PhysicalColumns.some(x=>x.TABLE_NAME==='diy_comment'&&x.COLUMN_NAME==='ParentTableId'&&x.IS_NULLABLE==='YES'));
  assert.ok(p.DDLStatements.some(x=>x.DDL==='CREATE INDEX `ix_diy_comment_parent_row_time` ON `diy_comment` (`ParentTableId`,`TableRowId`,`CreateTime`);'));
  assert.ok(p.DDLStatements.some(x=>x.DDL==='CREATE INDEX `ix_mic_data_version_table_row_time` ON `mic_data_version` (`TableId`,`TableRowId`,`CreateTime`);'));
  assert.equal(p.PackageInfo.FieldCount,p.DiyFields.length);
  assert.equal(p.PackageInfo.DDLCount,p.DDLStatements.length);
});

test('FormEngine ships one ordered, non-unique data log index with its table and physical columns', () => {
  const p = JSON.parse(fs.readFileSync(new URL('app.microi.form-engine.json', source), 'utf8'));
  const log = p.DiyTables.find(t => t.Name === 'microi_datalog');
  const rows = p.DDLStatements.filter(d => d.TableName === log.Name);
  const keys = ['TableId', 'DataId', 'IsDeleted', 'CreateTime'];
  const physical = p.PhysicalColumns.filter(c => c.TABLE_NAME === log.Name).map(c => c.COLUMN_NAME);
  assert.ok(keys.every(k => physical.includes(k)));
  assert.equal(rows.filter(d => /^CREATE TABLE/i.test(d.DDL)).length, 1);
  const indexes = rows.filter(d => d.DDL.includes('ix_microi_datalog_table_row_time'));
  assert.equal(indexes.length, 1);
  assert.equal(indexes[0].TableId, log.Id);
  assert.equal(indexes[0].DDL, 'CREATE INDEX `ix_microi_datalog_table_row_time` ON `microi_datalog` (`TableId`,`DataId`,`IsDeleted`,`CreateTime`);');
  assert.equal(p.PackageInfo.DDLCount, p.DDLStatements.length);
});
