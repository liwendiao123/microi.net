import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { activityEventMetadataSpecs, activityMetadataSpecs, projectActivityEvents } from './configure-activity-events-resource.mjs';

test('official candidate contains the complete thirteen-item real MCP mother contract and no misplaced metadata ownership', () => {
  const mother = JSON.parse(fs.readFileSync(new URL('./fixtures/activity-events-mother-20261105.json', import.meta.url), 'utf8'));
  assert.equal(mother.Provenance.ApiBase, 'https://api.microi.net'); assert.equal(mother.Provenance.OsClient, 'iTdos');
  assert.equal(mother.DiyFields.length, 13); assert.equal(mother.PhysicalColumns.length, 13);
  const directory = new URL('.', import.meta.url);
  for (const name of fs.readdirSync(directory).filter(name => /^app\.microi\..*\.json$/.test(name)).concat('system-observability-package-source.json')) {
    const model = JSON.parse(fs.readFileSync(new URL(name, directory), 'utf8'));
    assert.deepEqual(projectActivityEvents(model, mother).changed, [], `${name}: real mother contract missing or stale`);
    if (name === 'app.microi.form-engine.json') {
      assert.equal(model.DiyFields.filter(field => mother.DiyFields.some(source => source.Id === field.Id)).length, 13);
      const hash = model.DiyFields.find(field => field.Name === 'RequestHash');
      assert.equal(hash.Visible, 0); assert.equal(hash.AppVisible, 0); assert.equal(hash.Readonly, 1);
    }
  }
});

// Synthetic projection fixture only; publication uses the separately captured real MCP mother export.
function fixture() {
  return { DiyTables: [{ Id: 'table-metadata', Name: 'diy_table' }, { Id: 'comment-metadata', Name: 'diy_comment' }],
    DiyFields: activityMetadataSpecs.map((spec, index) => ({ Id: `event-${index}`, TableId: spec.table === 'diy_table' ? 'table-metadata' : 'comment-metadata', TableName: spec.table,
      Name: spec.field, Label: spec.label, Component: spec.component, Type: spec.type, FormWidth: 24,
      ...(spec.field === 'RequestHash' ? { Visible: 0, AppVisible: 0, Readonly: 1 } : {}),
      Config: '{"CodeEditor":{"DisplayMode":"Dialog","Language":"javascript"}}' })),
    PhysicalColumns: activityMetadataSpecs.map(spec => ({ TABLE_NAME: spec.table, COLUMN_NAME: spec.field, COLUMN_TYPE: spec.type,
      DATA_TYPE: spec.type, IS_NULLABLE: 'YES', COLUMN_DEFAULT: null, COLUMN_COMMENT: spec.field })) };
}

test('activity metadata projection delivers twelve real columns and editor definitions only to their owner without copying scripts or tenant values', () => {
  const mother = fixture(), input = { PackageInfo: { Version: 'v7.7.9' }, DiyTables: mother.DiyTables,
    DiyFields: [], PhysicalColumns: [], DDLStatements: [{ TableName: 'diy_table', DDL: 'CREATE TABLE `diy_table` (\n  `Id` varchar(50) NOT NULL\n) ENGINE=InnoDB;' }],
    DataSets: [{ TableName: 'diy_table', Rows: [{ Id: 'business-table', DataCommentBeforeServerV8: 'owned tenant script' }] }] };
  const before = structuredClone(input), { model } = projectActivityEvents(input, mother);
  assert.deepEqual(input, before); assert.equal(model.DiyFields.length, 13); assert.equal(model.PhysicalColumns.length, 13);
  assert.deepEqual(model.DataSets, input.DataSets); assert.equal(model.PackageInfo.Version, 'v7.7.9');
  for (const spec of activityEventMetadataSpecs) assert.ok(model.DDLStatements[0].DDL.includes('`' + spec.field + '` mediumtext NULL'));
  assert.deepEqual(projectActivityEvents(model, mother).changed, []);
  const dependent = { PackageInfo: {}, DiyTables: [], DiyFields: [], DDLStatements: [], PhysicalColumns: [{ TABLE_NAME: 'diy_table', COLUMN_NAME: 'Id' }] };
  const shared = projectActivityEvents(dependent, mother).model;
  assert.equal(shared.DiyFields.length, 0); assert.equal(shared.PhysicalColumns.length, 13);
});

test('missing, duplicate, wrong editor or nonnullable official definitions stop candidate preparation', () => {
  const input = { PackageInfo: {}, DiyTables: [], DiyFields: [], DDLStatements: [], PhysicalColumns: [] };
  for (const mutate of [
    m => m.DiyFields.pop(), m => m.PhysicalColumns.pop(),
    m => m.DiyFields.push(structuredClone(m.DiyFields[0])),
    m => { m.DiyFields[0].Component = 'Text'; }, m => { m.PhysicalColumns[0].IS_NULLABLE = 'NO'; },
    m => { m.DiyFields.find(field => field.Name === 'RequestHash').Visible = 1; },
  ]) { const mother = fixture(); mutate(mother); assert.throws(() => projectActivityEvents(input, mother)); }
});
