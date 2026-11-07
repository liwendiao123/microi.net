import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { activityEventGroups, activityEventMetadataSpecs, activityMetadataSpecs, projectActivityEvents } from './configure-activity-events-resource.mjs';

test('official candidate contains thirteen physical contracts, twelve event editors and three metadata-only dividers from the real MCP mother', () => {
  const mother = JSON.parse(fs.readFileSync(new URL('./fixtures/activity-events-mother-20261105.json', import.meta.url), 'utf8'));
  assert.equal(mother.Provenance.ApiBase, 'https://api.microi.net'); assert.equal(mother.Provenance.OsClient, 'iTdos');
  assert.equal(mother.DiyFields.length, 16); assert.equal(mother.PhysicalColumns.length, 13);
  const directory = new URL('.', import.meta.url);
  for (const name of fs.readdirSync(directory).filter(name => /^app\.microi\..*\.json$/.test(name)).concat('system-observability-package-source.json')) {
    const model = JSON.parse(fs.readFileSync(new URL(name, directory), 'utf8'));
    assert.deepEqual(projectActivityEvents(model, mother).changed, [], `${name}: real mother contract missing or stale`);
    if (name === 'app.microi.form-engine.json') {
      assert.equal(model.DiyFields.filter(field => mother.DiyFields.some(source => source.Id === field.Id)).length, 16);
      const hash = model.DiyFields.find(field => field.Name === 'RequestHash');
      assert.equal(hash.Visible, 0); assert.equal(hash.AppVisible, 0); assert.equal(hash.Readonly, 1);
      const table = model.DiyTables.find(table => table.Name === 'diy_table');
      const eventTab = JSON.parse(table.Tabs).find(tab => tab.Name === '事件');
      for (const spec of activityEventMetadataSpecs) assert.equal(model.DiyFields.find(field => field.Name === spec.field).Tab, eventTab.Id);
      for (const group of activityEventGroups) {
        const divider = model.DiyFields.find(field => field.Name === group.divider);
        assert.equal(divider.Component, 'Divider'); assert.equal(divider.Tab, eventTab.Id);
        assert.ok(!model.PhysicalColumns.some(column => column.COLUMN_NAME === group.divider));
        assert.ok(!model.DDLStatements.some(ddl => ddl.DDL.includes('`' + group.divider + '`')));
      }
    } else {
      assert.ok(!model.DiyFields.some(field => activityEventGroups.some(group => group.divider === field.Name)), `${name}: dependent package cannot own activity layout`);
    }
  }
});

// 合成夹具只验证投影行为；发布契约仍来自原生 MCP 的独立母版导出。
function fixture() {
  return { DiyTables: [{ Id: 'table-metadata', Name: 'diy_table', Tabs: JSON.stringify([{ Id: 'events-tab', Name: '事件' }]) }, { Id: 'comment-metadata', Name: 'diy_comment' }],
    DiyFields: activityMetadataSpecs.map((spec, index) => ({ Id: `event-${index}`, TableId: spec.table === 'diy_table' ? 'table-metadata' : 'comment-metadata', TableName: spec.table,
      Name: spec.field, Label: spec.label, Component: spec.component, Type: spec.type, FormWidth: 24,
      ...(spec.table === 'diy_table' ? { Tab: 'events-tab', Sort: index * 100 } : {}),
      ...(spec.field === 'RequestHash' ? { Visible: 0, AppVisible: 0, Readonly: 1 } : {}),
      Config: '{"CodeEditor":{"DisplayMode":"Dialog","Language":"javascript"}}' })).concat(activityEventGroups.map((group, index) => ({
        Id: `divider-${index}`, TableId: 'table-metadata', TableName: 'diy_table', Name: group.divider,
        Label: group.label, Component: 'Divider', Type: '', FormWidth: 24, Visible: 1, AppVisible: 1,
        Tab: 'events-tab', Sort: index * 400 - 10,
      }))),
    PhysicalColumns: activityMetadataSpecs.map(spec => ({ TABLE_NAME: spec.table, COLUMN_NAME: spec.field, COLUMN_TYPE: spec.type,
      DATA_TYPE: spec.type, IS_NULLABLE: 'YES', COLUMN_DEFAULT: null, COLUMN_COMMENT: spec.field })) };
}

test('activity metadata projection delivers twelve real columns and editor definitions only to their owner without copying scripts or tenant values', () => {
  const mother = fixture(), input = { PackageInfo: { Version: 'v7.7.9' }, DiyTables: mother.DiyTables,
    DiyFields: [], PhysicalColumns: [], DDLStatements: [{ TableName: 'diy_table', DDL: 'CREATE TABLE `diy_table` (\n  `Id` varchar(50) NOT NULL\n) ENGINE=InnoDB;' }],
    DataSets: [{ TableName: 'diy_table', Rows: [{ Id: 'business-table', DataCommentBeforeServerV8: 'owned tenant script' }] }] };
  const before = structuredClone(input), { model } = projectActivityEvents(input, mother);
  assert.deepEqual(input, before); assert.equal(model.DiyFields.length, 16); assert.equal(model.PhysicalColumns.length, 13);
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
    m => { m.DiyFields[0].Tab = ''; }, m => { m.DiyTables[0].Tabs = '[]'; },
    m => { m.DiyFields.find(field => field.Component === 'Divider').Component = 'Text'; },
    m => { m.DiyFields.find(field => field.Component === 'Divider').Sort = 9999; },
    m => { m.PhysicalColumns.push({ TABLE_NAME: 'diy_table', COLUMN_NAME: activityEventGroups[0].divider }); },
  ]) { const mother = fixture(); mutate(mother); assert.throws(() => projectActivityEvents(input, mother)); }
});

test('activity layout remains metadata-only, preserves unrelated Tabs and tenant code, and rejects portable Id collisions', () => {
  const mother = fixture();
  const input = { PackageInfo: {}, DiyTables: [{ ...mother.DiyTables[0], InFormV8: 'existing table script', Tabs: JSON.stringify([{ Id: 'business', Name: '保留分组' }]) }],
    DiyFields: [{ Id: 'existing', TableId: 'table-metadata', Name: 'Existing', Tab: 'business', Config: '{"Keep":true}' }],
    PhysicalColumns: [], DDLStatements: [], DataSets: [{ Rows: [{ DataLogBeforeClientV8: 'tenant private event' }] }] };
  const { model } = projectActivityEvents(input, mother);
  assert.deepEqual(JSON.parse(model.DiyTables[0].Tabs)[0], JSON.parse(input.DiyTables[0].Tabs)[0]);
  assert.equal(model.DiyTables[0].InFormV8, input.DiyTables[0].InFormV8);
  assert.deepEqual(model.DiyFields[0], input.DiyFields[0]); assert.deepEqual(model.DataSets, input.DataSets);
  assert.equal(model.PhysicalColumns.length, 12); assert.equal(model.DiyFields.length, 16);
  assert.deepEqual(projectActivityEvents(model, mother).changed, []);
  const collision = structuredClone(input); collision.DiyFields.push({ Id: 'divider-0', TableId: 'another-table', Name: 'ExistingOwner' });
  assert.throws(() => projectActivityEvents(collision, mother), /Id 被其它资源占用/);
  const wrongTable = structuredClone(input); wrongTable.DiyTables[0].Id = 'another-table';
  assert.throws(() => projectActivityEvents(wrongTable, mother), /所属表身份/);
  const duplicateTab = structuredClone(input); duplicateTab.DiyTables[0].Tabs = JSON.stringify([{ Id: 'another-events-tab', Name: '事件' }]);
  assert.throws(() => projectActivityEvents(duplicateTab, mother), /其它身份占用/);
  const physicalDivider = structuredClone(input); physicalDivider.PhysicalColumns.push({ TABLE_NAME: 'diy_table', COLUMN_NAME: activityEventGroups[0].divider });
  assert.throws(() => projectActivityEvents(physicalDivider, mother), /物理列或 DDL/);
});

test('native export property ordering is not drift while every real metadata value remains part of the projection contract', () => {
  const mother = fixture();
  const input = { PackageInfo: {}, DiyTables: mother.DiyTables, DiyFields: [], PhysicalColumns: [], DDLStatements: [] };
  const model = projectActivityEvents(input, mother).model;
  const reordered = structuredClone(mother);
  for (const key of ['DiyFields', 'PhysicalColumns']) reordered[key] = reordered[key].map(item => Object.fromEntries(Object.entries(item).reverse()));
  assert.deepEqual(projectActivityEvents(model, reordered).changed, []);
  reordered.DiyFields.find(field => field.Name === 'DataLogBeforeClientV8').Description = '实际母版说明更新';
  const changed = projectActivityEvents(model, reordered);
  assert.deepEqual(changed.changed, ['diy_table.DataLogBeforeClientV8:metadata']);
  assert.equal(changed.model.DiyFields.find(field => field.Name === 'DataLogBeforeClientV8').Description, '实际母版说明更新');
});
