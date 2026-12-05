import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { exportOfficialPackageViaConfiguredMcp } from './mcp-resource-publisher.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const snapshotFile = path.join(directory, 'fixtures/form-presentation-mother-20261105.json');
const requirements = [{ table: 'diy_field', field: 'TableAlign', values: ['auto', 'left', 'center', 'right'] },
  { table: 'diy_table', field: 'FieldDescriptionMode', values: ['inline', 'tooltip'] }];
const sameTable = (a, b) => String(a || '').toLowerCase() === b;

/** 只投影这两项已在官方母版建立的元数据与可空物理列，不携带母版表事件或租户值。 */
export function reconcileFormPresentation(input, mother, specs = requirements) {
  const model = structuredClone(input), changed = [];
  for (const spec of specs) {
    const tables = mother.DiyTables.filter(t => sameTable(t.Name, spec.table));
    assert.equal(tables.length, 1, `母版表不唯一：${spec.table}`);
    const fields = mother.DiyFields.filter(f => f.TableId === tables[0].Id && f.Name === spec.field);
    const columns = mother.PhysicalColumns.filter(c => sameTable(c.TABLE_NAME, spec.table) && c.COLUMN_NAME === spec.field);
    assert.equal(fields.length, 1, `母版字段不唯一：${spec.field}`); assert.equal(columns.length, 1, `母版物理列不唯一：${spec.field}`);
    const expectedType = spec.type || 'varchar(20)';
    const physicalType = spec.physicalType || expectedType;
    assert.equal(fields[0].Component, spec.component || 'Radio'); assert.equal(fields[0].Type.toLowerCase(), expectedType);
    if (spec.label) assert.equal(fields[0].Label, spec.label, '母版事件中文名称与协议不一致');
    for (const property of ['Visible', 'AppVisible', 'Readonly']) if (spec[property] !== undefined) assert.equal(fields[0][property], spec[property], `母版字段 ${property} 与协议不一致`);
    if (spec.values) {
      const config = typeof fields[0].Config === 'string' ? JSON.parse(fields[0].Config) : fields[0].Config;
      assert.equal(config.DataSource, 'KeyValue'); assert.equal(config.SelectSaveField, 'Key'); assert.equal(config.SelectLabel, 'Value');
      const options = typeof fields[0].Data === 'string' ? JSON.parse(fields[0].Data) : fields[0].Data;
      assert.deepEqual(options.map(x => x.Key), spec.values);
    }
    assert.equal(columns[0].IS_NULLABLE, 'YES'); assert.equal(columns[0].COLUMN_TYPE.toLowerCase(), physicalType);
    const ownsTable = model.DiyTables?.some(t => sameTable(t.Name, spec.table));
    if (ownsTable) {
      const existing = model.DiyFields.filter(f => f.TableId === tables[0].Id && f.Name === spec.field);
      assert.ok(existing.length <= 1, `候选字段不唯一：${spec.field}`);
      assert.ok(!model.DiyFields.some(f => f.Id === fields[0].Id && (f.Name !== spec.field || f.TableId !== tables[0].Id)), '字段 Id 被其它资源占用');
      const field = structuredClone(fields[0]);
      if (!existing.length) { model.DiyFields.push(field); changed.push(`${spec.table}.${spec.field}:metadata`); }
      // MCP 导出与已发布包的对象键顺序可能不同；仍精确比较全部键和值，不能把排序差异当作资源变更。
      else if (!isDeepStrictEqual(existing[0], field)) { Object.assign(existing[0], field); changed.push(`${spec.table}.${spec.field}:metadata`); }
    }
    // 所有已经快照共享表的包都必须带同一物理列；不把原本没有该表的包扩展为新所有者。
    if (ownsTable || model.PhysicalColumns?.some(c => sameTable(c.TABLE_NAME, spec.table))) {
      const existing = model.PhysicalColumns.filter(c => sameTable(c.TABLE_NAME, spec.table) && c.COLUMN_NAME === spec.field);
      assert.ok(existing.length <= 1, `候选物理列重复：${spec.field}`);
      const column = structuredClone(columns[0]);
      if (!existing.length) { model.PhysicalColumns.push(column); changed.push(`${spec.table}.${spec.field}:physical`); }
      else if (!isDeepStrictEqual(existing[0], column)) { Object.assign(existing[0], column); changed.push(`${spec.table}.${spec.field}:physical`); }
    }
    for (const ddl of model.DDLStatements || []) {
      if (!sameTable(ddl.TableName, spec.table) || !/^CREATE TABLE\b/i.test(ddl.DDL) || ddl.DDL.includes('`' + spec.field + '`')) continue;
      const at = ddl.DDL.lastIndexOf('\n) ENGINE'); assert.ok(at > 0, '无法定位建表声明结尾');
      const comment = String(columns[0].COLUMN_COMMENT || fields[0].Label).replaceAll("'", "''");
      ddl.DDL = ddl.DDL.slice(0, at).replace(/,?\s*$/, '') + `,\n  \`${spec.field}\` ${physicalType} NULL COMMENT '${comment}'` + ddl.DDL.slice(at);
      changed.push(`${spec.table}.${spec.field}:ddl`);
    }
  }
  model.PackageInfo.FieldCount = model.DiyFields.length; model.PackageInfo.PhysicalColumnCount = model.PhysicalColumns.length;
  assert.deepEqual(model.DataSets, input.DataSets, '不能回填租户设置或个人值');
  return { model, changed };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  assert.ok(process.argv.includes('--refresh-mother') || process.argv.includes('--write') || process.argv.includes('--check'), '显式选择 --refresh-mother / --write / --check');
  if (process.argv.includes('--refresh-mother')) {
    const exported = await exportOfficialPackageViaConfiguredMcp({ TableIds: ['32c49fd3-54e9-4bb3-b9aa-cb9ea6032653', '39bc4abe-98ee-46a7-b9d1-a7d649691193'] });
    const mother = { Provenance: { ApiBase: 'https://api.microi.net', OsClient: 'iTdos', CapturedAtUtc: new Date().toISOString(),
      SerializedExportSha256: crypto.createHash('sha256').update(JSON.stringify(exported)).digest('hex') },
      DiyTables: exported.DiyTables.filter(t => requirements.some(s => sameTable(t.Name, s.table))).map(t => ({ Id: t.Id, Name: t.Name })),
      DiyFields: exported.DiyFields.filter(f => requirements.some(s => f.Name === s.field && sameTable(f.TableName, s.table))),
      PhysicalColumns: exported.PhysicalColumns.filter(c => requirements.some(s => c.COLUMN_NAME === s.field && sameTable(c.TABLE_NAME, s.table))) };
    reconcileFormPresentation({ PackageInfo: {}, DiyTables: [], DiyFields: [], PhysicalColumns: [], DDLStatements: [] }, mother);
    fs.writeFileSync(snapshotFile, JSON.stringify(mother, null, 2) + '\n');
    console.log(JSON.stringify({ MotherReadback: true, Fields: mother.DiyFields.map(f => ({ Id: f.Id, Name: f.Name })), PhysicalColumns: mother.PhysicalColumns.length }));
  }
  if (process.argv.includes('--write') || process.argv.includes('--check')) {
    const mother = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
    for (const name of fs.readdirSync(directory).filter(n => /^app\.microi\..*\.json$/.test(n)).concat('system-observability-package-source.json')) {
      const file = path.join(directory, name), before = fs.readFileSync(file, 'utf8');
      const { model, changed } = reconcileFormPresentation(JSON.parse(before), mother);
      if (process.argv.includes('--check')) assert.equal(changed.length, 0, `${name} 未同步母版呈现属性`);
      else if (changed.length) { assert.equal(fs.readFileSync(file, 'utf8'), before, '候选并发变化'); fs.writeFileSync(file, JSON.stringify(model, null, 2) + '\n'); }
      console.log(JSON.stringify({ name, changed, LocalCandidateOnly: true, Version: model.PackageInfo.Version }));
    }
  }
}
