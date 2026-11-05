import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { reconcileFormPresentation } from './configure-form-presentation-resource.mjs';

const mother = JSON.parse(fs.readFileSync(new URL('./fixtures/form-presentation-mother-20261105.json', import.meta.url), 'utf8'));
const fieldTable = mother.DiyTables.find(row => row.Name === 'diy_field');
const empty = () => ({ PackageInfo: { Version: 'v7.7.9' }, DiyTables: [], DiyFields: [], PhysicalColumns: [], DDLStatements: [] });

test('real mother metadata projects only to its owning table, retaining caller and tenant values', () => {
  const input = { ...empty(), DiyTables: [fieldTable], DataSets: [{ TableName: 'sys_config', Data: [{ NavigationLayout: 'Side', FieldDescriptionMode: 'inline' }] }],
    DDLStatements: [{ TableName: 'diy_field', DDL: 'CREATE TABLE `diy_field` (\n  `Id` varchar(50) NOT NULL\n) ENGINE=InnoDB;' }] };
  const original = structuredClone(input);
  const { model, changed } = reconcileFormPresentation(input, mother);
  assert.deepEqual(input, original);
  assert.deepEqual(model.DiyFields, mother.DiyFields.filter(row => row.TableId === fieldTable.Id));
  assert.deepEqual(model.PhysicalColumns, mother.PhysicalColumns.filter(row => row.TABLE_NAME === 'diy_field'));
  assert.match(model.DDLStatements[0].DDL, /`TableAlign` varchar\(20\) NULL/);
  assert.doesNotMatch(model.DDLStatements[0].DDL, /FieldDescriptionMode/);
  assert.deepEqual(model.DataSets, original.DataSets);
  assert.equal(model.PackageInfo.Version, original.PackageInfo.Version);
  assert.equal(model.PackageInfo.FieldCount, 1); assert.equal(model.PackageInfo.PhysicalColumnCount, 1);
  assert.equal(changed.length, 3);
  assert.deepEqual(reconcileFormPresentation(model, mother), { model, changed: [] });
});

test('shared physical snapshots receive nullable columns without gaining metadata ownership', () => {
  const input = { ...empty(), PhysicalColumns: ['diy_field', 'diy_table'].map(TABLE_NAME => ({ TABLE_NAME, COLUMN_NAME: 'Id' })) };
  const { model, changed } = reconcileFormPresentation(input, mother);
  assert.equal(model.DiyFields.length, 0); assert.equal(model.DiyTables.length, 0);
  assert.deepEqual(model.PhysicalColumns.slice(2), mother.PhysicalColumns);
  assert.equal(changed.length, 2);
  assert.deepEqual(reconcileFormPresentation(empty(), mother).changed, []);
});

test('unverifiable or incompatible mother data is rejected before a candidate can be delivered', () => {
  for (const mutate of [
    m => m.DiyFields.splice(0, 1),
    m => m.DiyFields.push(structuredClone(m.DiyFields[0])),
    m => { m.DiyFields[0].Data = '[{"Key":"inline","Value":"直接显示"}]'; },
    m => { m.DiyFields[0].Config = '{"DataSource":"Sql"}'; },
    m => { m.PhysicalColumns[0].IS_NULLABLE = 'NO'; },
    m => { m.PhysicalColumns[0].COLUMN_TYPE = 'int'; },
  ]) {
    const invalid = structuredClone(mother); mutate(invalid);
    assert.throws(() => reconcileFormPresentation(empty(), invalid));
  }
});
