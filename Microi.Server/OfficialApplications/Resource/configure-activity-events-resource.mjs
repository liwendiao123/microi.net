import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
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

export function projectActivityEvents(input, mother) {
  return reconcileFormPresentation(input, mother, activityMetadataSpecs);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  assert.ok(process.argv.includes('--refresh-mother') || process.argv.includes('--write') || process.argv.includes('--check'));
  if (process.argv.includes('--refresh-mother')) {
    const exported = await exportOfficialPackageViaConfiguredMcp({ TableIds: ['39bc4abe-98ee-46a7-b9d1-a7d649691193', '508775ab-58db-404f-b812-ea5934f8572e'] });
    const names = new Set(activityMetadataSpecs.map(spec => `${spec.table}.${spec.field}`));
    const mother = { Provenance: { ApiBase: 'https://api.microi.net', OsClient: 'iTdos', CapturedAtUtc: new Date().toISOString(),
      SerializedExportSha256: crypto.createHash('sha256').update(JSON.stringify(exported)).digest('hex') },
      DiyTables: exported.DiyTables.filter(table => ['diy_table', 'diy_comment'].includes(table.Name.toLowerCase())).map(table => ({ Id: table.Id, Name: table.Name })),
      DiyFields: exported.DiyFields.filter(field => names.has(`${field.TableName?.toLowerCase()}.${field.Name}`)),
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
