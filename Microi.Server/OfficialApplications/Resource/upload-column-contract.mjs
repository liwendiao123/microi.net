// 上传控件保存的是附件描述 JSON；单图也可能超过 varchar 长度。只根据已回读的母版扩容，
// 不扫描/重建业务表、不改租户值，也不把已有 longtext 缩回 mediumtext。
export function reconcileUploadColumns(input, mother) {
  const model = structuredClone(input);
  const tableNames = new Map((mother.DiyTables || []).map(t => [t.Id, t.Name.toLowerCase()]));
  const physical = new Map((mother.PhysicalColumns || []).map(c => [key(c.TABLE_NAME, c.COLUMN_NAME), c]));
  const uploads = new Map();
  for (const field of mother.DiyFields || []) {
    if (!isUpload(field.Component)) continue;
    const table = tableNames.get(field.TableId);
    const column = physical.get(key(table, field.Name));
    if (!table || !column || !isLargeText(field.Type) || !isLargeText(column.COLUMN_TYPE)) {
      throw Error(`上传母版缺少已验证的大文本物理列：${table || field.TableId}.${field.Name}`);
    }
    uploads.set(key(table, field.Name), { field, column });
  }
  const ownTables = new Map((model.DiyTables || []).map(t => [t.Id, t.Name.toLowerCase()]));
  const changed = [];
  for (const field of model.DiyFields || []) {
    if (!isUpload(field.Component)) continue;
    const table = ownTables.get(field.TableId) || field.TableName?.toLowerCase();
    const source = uploads.get(key(table, field.Name));
    if (!source) {
      if (!isLargeText(field.Type)) throw Error(`上传字段没有母版证据：${table}.${field.Name}`);
      continue;
    }
    const target = maxType(field.Type, source.column.COLUMN_TYPE);
    if (field.Type !== target) { field.Type = target; changed.push(`field:${table}.${field.Name}`); }
  }
  for (const column of model.PhysicalColumns || []) {
    const source = uploads.get(key(column.TABLE_NAME, column.COLUMN_NAME));
    if (!source) continue;
    const target = maxType(column.COLUMN_TYPE, source.column.COLUMN_TYPE);
    if (column.COLUMN_TYPE !== target || column.DATA_TYPE !== target) {
      column.COLUMN_TYPE = target; column.DATA_TYPE = target;
      changed.push(`column:${column.TABLE_NAME}.${column.COLUMN_NAME}`);
    }
  }
  // 稀疏元数据包仍可能携带共享表物理列；同步它们和建表 DDL，避免新空库回落到旧长度。
  for (const ddl of model.DDLStatements || []) {
    if (!/^\s*CREATE TABLE/i.test(ddl.DDL || '')) continue;
    for (const [columnKey, source] of uploads) {
      if (!columnKey.startsWith(String(ddl.TableName).toLowerCase() + '.')) continue;
      const escaped = source.field.Name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp('(`' + escaped + '`\\s+)(varchar\\(\\d+\\)|text|mediumtext|longtext)(?=\\s|,|$)', 'ig');
      const before = ddl.DDL;
      ddl.DDL = ddl.DDL.replace(pattern, (_, prefix, type) => prefix + maxType(type, source.column.COLUMN_TYPE));
      if (before !== ddl.DDL) changed.push(`ddl:${columnKey}`);
    }
  }
  return { model, changed };
}

const isUpload = value => /^(ImgUpload|FileUpload)$/i.test(value || '');
const isLargeText = value => /^(mediumtext|longtext)$/i.test(value || '');
const key = (table, name) => `${String(table || '').toLowerCase()}.${String(name || '').toLowerCase()}`;
const maxType = (existing, incoming) => /^longtext$/i.test(existing || '') || /^longtext$/i.test(incoming || '') ? 'longtext' : 'mediumtext';
