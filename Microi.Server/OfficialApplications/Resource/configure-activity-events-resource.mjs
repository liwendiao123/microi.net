import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { exportOfficialPackageViaConfiguredMcp } from './mcp-resource-publisher.mjs';
import { reconcileFormPresentation } from './configure-form-presentation-resource.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const snapshotFile = path.join(directory, 'fixtures/activity-events-mother-20261105.json');
export const activityEventMetadataSpecs = ['DataLog', 'DataComment', 'DataVersion'].flatMap((kind, index) =>
  ['BeforeClient', 'BeforeServer', 'AfterServer', 'AfterClient'].map(stage => ({ table: 'diy_table', field: kind + stage + 'V8',
    label: (stage.endsWith('Client') ? '前端' : '后端') + ['数据日志', '数据评论', '数据版本'][index] + (stage.startsWith('Before') ? '写入前V8事件' : '写入后V8事件'),
    component: 'CodeEditor', type: 'mediumtext' })));
export const activityMetadataSpecs = [...activityEventMetadataSpecs,
  { table: 'diy_comment', field: 'RequestHash', label: '评论请求原文摘要', component: 'Text', type: 'varchar(64)', Visible: 0, AppVisible: 0, Readonly: 1 }];
export const activityEventGroups = Object.freeze([
  { kind: 'DataLog', divider: 'ActivityDataLogEventsDivider', label: '数据日志写入事件' },
  { kind: 'DataComment', divider: 'ActivityDataCommentDivider', label: '数据评论写入事件' },
  { kind: 'DataVersion', divider: 'ActivityDataVersionDivider', label: '数据版本写入事件' },
]);

function readTabs(value) {
  const tabs = typeof value === 'string' ? JSON.parse(value) : value;
  assert.ok(Array.isArray(tabs), '活动事件母版必须声明真实表级 Tabs');
  return tabs;
}

function readActivityLayout(mother) {
  const table = mother.DiyTables.find(item => item.Name.toLowerCase() === 'diy_table');
  assert.ok(table, '活动事件母版缺少 diy_table');
  const events = activityEventMetadataSpecs.map(spec => {
    const fields = mother.DiyFields.filter(field => field.TableId === table.Id && field.Name === spec.field);
    assert.equal(fields.length, 1, `活动事件母版字段不唯一：${spec.field}`);
    return fields[0];
  });
  const tabId = events[0].Tab;
  assert.ok(typeof tabId === 'string' && tabId.trim(), '活动事件必须归属真实事件 Tab');
  assert.ok(events.every(field => field.Tab === tabId), '十二个活动事件必须归属同一事件 Tab');
  const tabs = readTabs(table.Tabs).filter(tab => tab.Id === tabId);
  assert.equal(tabs.length, 1, '活动事件 Tab 身份缺失或重复');
  assert.equal(tabs[0].Name, '事件');
  const dividers = activityEventGroups.map(group => {
    const fields = mother.DiyFields.filter(field => field.TableId === table.Id && field.Name === group.divider);
    assert.equal(fields.length, 1, `活动事件分隔标题不唯一：${group.divider}`);
    const field = fields[0];
    assert.equal(field.Component, 'Divider'); assert.equal(field.Label, group.label);
    assert.equal(field.Tab, tabId); assert.equal(field.FormWidth, 24);
    assert.equal(field.Visible, 1); assert.equal(field.AppVisible, 1);
    assert.ok(!field.Type, '活动事件 Divider 只能是布局元数据');
    assert.ok(!mother.PhysicalColumns.some(column => column.TABLE_NAME.toLowerCase() === 'diy_table' && column.COLUMN_NAME === group.divider), 'Divider 禁止生成物理列');
    const ordered = events.filter(event => event.Name.startsWith(group.kind));
    assert.ok([field, ...ordered].every((item, index, list) => Number.isFinite(Number(item.Sort)) && (!index || Number(item.Sort) > Number(list[index - 1].Sort))), '活动事件必须按四阶段顺序排在分隔标题之后');
    return field;
  });
  return { table, tab: tabs[0], dividers };
}

export function projectActivityEvents(input, mother) {
  const layout = readActivityLayout(mother);
  const { model, changed } = reconcileFormPresentation(input, mother, activityMetadataSpecs);
  const owner = model.DiyTables?.find(table => table.Name.toLowerCase() === 'diy_table');
  // 事件编辑器及布局只归拥有表单属性表的包；共享物理快照不能因此接管元数据或租户事件代码。
  if (owner) {
    assert.equal(owner.Id, layout.table.Id, '活动事件所属表身份与母版不一致');
    const tabs = owner.Tabs == null || owner.Tabs === '' ? [] : readTabs(owner.Tabs);
    const matching = tabs.filter(tab => tab.Id === layout.tab.Id);
    assert.ok(matching.length <= 1, '候选事件 Tab 身份重复');
    assert.ok(!tabs.some(tab => tab.Name === layout.tab.Name && tab.Id !== layout.tab.Id), '候选事件 Tab 名称被其它身份占用');
    if (!matching.length) { tabs.push(structuredClone(layout.tab)); changed.push('diy_table:activity-event-tab'); }
    else if (!isDeepStrictEqual(matching[0], layout.tab)) {
      Object.assign(matching[0], structuredClone(layout.tab)); changed.push('diy_table:activity-event-tab');
    }
    if (changed.includes('diy_table:activity-event-tab')) owner.Tabs = typeof owner.Tabs === 'object' && owner.Tabs !== null ? tabs : JSON.stringify(tabs);
    for (const source of layout.dividers) {
      assert.ok(!model.PhysicalColumns.some(column => column.TABLE_NAME.toLowerCase() === 'diy_table' && column.COLUMN_NAME === source.Name)
        && !model.DDLStatements?.some(ddl => ddl.DDL.includes('`' + source.Name + '`')), '候选 Divider 不能携带物理列或 DDL');
      const existing = model.DiyFields.filter(field => field.TableId === owner.Id && field.Name === source.Name);
      assert.ok(existing.length <= 1, `候选活动事件标题重复：${source.Name}`);
      assert.ok(!model.DiyFields.some(field => field.Id === source.Id && (field.Name !== source.Name || field.TableId !== owner.Id)), '活动事件标题 Id 被其它资源占用');
      if (!existing.length) { model.DiyFields.push(structuredClone(source)); changed.push(`diy_table.${source.Name}:metadata`); }
      else if (!isDeepStrictEqual(existing[0], source)) {
        Object.assign(existing[0], structuredClone(source)); changed.push(`diy_table.${source.Name}:metadata`);
      }
    }
    model.PackageInfo.FieldCount = model.DiyFields.length;
  }
  return { model, changed };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  assert.ok(process.argv.includes('--refresh-mother') || process.argv.includes('--write') || process.argv.includes('--check'));
  if (process.argv.includes('--refresh-mother')) {
    const exported = await exportOfficialPackageViaConfiguredMcp({ TableIds: ['39bc4abe-98ee-46a7-b9d1-a7d649691193', '508775ab-58db-404f-b812-ea5934f8572e'] });
    const names = new Set([...activityMetadataSpecs.map(spec => `${spec.table}.${spec.field}`),
      ...activityEventGroups.map(group => `diy_table.${group.divider}`)]);
    const mother = { Provenance: { ApiBase: 'https://api.microi.net', OsClient: 'iTdos', CapturedAtUtc: new Date().toISOString(),
      SerializedExportSha256: crypto.createHash('sha256').update(JSON.stringify(exported)).digest('hex') },
      DiyTables: exported.DiyTables.filter(table => ['diy_table', 'diy_comment'].includes(table.Name.toLowerCase())).map(table => ({ Id: table.Id, Name: table.Name,
        ...(table.Name.toLowerCase() === 'diy_table' ? { Tabs: table.Tabs } : {}) })),
      // 无物理列的布局控件，原生导出可能省略空 Type；发布包固定为空串，避免仅字段缺省产生摘要漂移。
      DiyFields: exported.DiyFields.filter(field => names.has(`${field.TableName?.toLowerCase()}.${field.Name}`))
        .map(field => field.Component === 'Divider' ? { ...field, Type: field.Type || '' } : field),
      PhysicalColumns: exported.PhysicalColumns.filter(column => names.has(`${column.TABLE_NAME.toLowerCase()}.${column.COLUMN_NAME}`)) };
    projectActivityEvents({ PackageInfo: {}, DiyTables: [], DiyFields: [], PhysicalColumns: [], DDLStatements: [] }, mother);
    fs.writeFileSync(snapshotFile, JSON.stringify(mother, null, 2) + '\n');
    console.log(JSON.stringify({ MotherReadback: true, fields: mother.DiyFields.map(field => ({ Id: field.Id, Name: field.Name })), columns: mother.PhysicalColumns.length }));
  }
  if (process.argv.includes('--write') || process.argv.includes('--check')) {
    const mother = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
    for (const name of fs.readdirSync(directory).filter(n => /^app\.microi\..*\.json$/.test(n)).concat('system-observability-package-source.json')) {
      const file = path.join(directory, name), before = fs.readFileSync(file, 'utf8');
      const { model, changed } = projectActivityEvents(JSON.parse(before), mother);
      if (process.argv.includes('--check')) assert.equal(changed.length, 0, `${name} 活动事件母版未同步`);
      else if (changed.length) { assert.equal(fs.readFileSync(file, 'utf8'), before, '候选并发变化'); fs.writeFileSync(file, JSON.stringify(model, null, 2) + '\n'); }
      console.log(JSON.stringify({ name, changed, LocalCandidateOnly: true, version: model.PackageInfo.Version }));
    }
  }
}
