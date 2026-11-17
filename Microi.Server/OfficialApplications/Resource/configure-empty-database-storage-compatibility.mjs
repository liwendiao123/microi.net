import { createHash } from 'node:crypto';

export function configureEmptyDatabaseStorageCompatibility(source) {
  if (source.includes('EMPTY_DATABASE_STORAGE_OPTIONS_V1')) {
    if (source.includes("prefix += 'DELETE FROM `mci_ai_trial_application`")) return source;
    const oldQuery = "AND LOWER(COALESCE(CREATE_OPTIONS,'')) LIKE '%row_format=%'";
    if (!source.includes(oldQuery)) throw new Error('EMPTY_DATABASE_STORAGE_BASELINE_CHANGED');
    return source.replace(oldQuery, "AND (LOWER(COALESCE(CREATE_OPTIONS,'')) LIKE '%row_format=%' OR TABLE_NAME='mci_ai_trial_application')")
      .replace("prefix += 'ALTER TABLE `' + tableName + '` ROW_FORMAT=DEFAULT;\\n';",
        "prefix += 'ALTER TABLE `' + tableName + '` ROW_FORMAT=DEFAULT;\\n';\n    if (tableName.toLowerCase() === 'mci_ai_trial_application') prefix += 'DELETE FROM `mci_ai_trial_application`;\\n';")
      .replace('Version: v1.1.2', 'Version: v1.1.3');
  }
  if (!source.includes('Version: v1.1.0')) throw new Error('EMPTY_DATABASE_WORKER_BASELINE_CHANGED');
  const helper = `
// EMPTY_DATABASE_STORAGE_OPTIONS_V1：旧转换器不理解物理行格式，仅在隔离副本恢复默认存储选项。
// 这里只读源库的物理元数据；ALTER 作为脱敏 SQL 返回，由既有宿主固定在临时库执行。
function portableStorageSql(sql) {
  var rows = V8.Db.FromSql("SELECT TABLE_NAME FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE() AND ENGINE='InnoDB' AND (LOWER(COALESCE(CREATE_OPTIONS,'')) LIKE '%row_format=%' OR TABLE_NAME='mci_ai_trial_application')").ToArray();
  var prefix = '';
  for (var rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    var tableName = String(rows[rowIndex].TABLE_NAME || rows[rowIndex].TableName || '');
    if (!/^[A-Za-z0-9_]+$/.test(tableName)) throw new Error('空库源表名称不符合安全标识规则。');
    prefix += 'ALTER TABLE \`' + tableName + '\` ROW_FORMAT=DEFAULT;\\n';
    if (tableName.toLowerCase() === 'mci_ai_trial_application') prefix += 'DELETE FROM \`mci_ai_trial_application\`;\\n';
  }
  return prefix + sql;
}
`;
  let updated = source.replace('Version: v1.1.0', 'Version: v1.1.1')
    .replace('function text(value)', helper + '\nfunction text(value)');
  for (const marker of ['prepareSanitizationSql', 'sanitizationSql']) {
    const assignment = new RegExp(`(var ${marker} = [\\s\\S]*?\\n\\s*: "";)(?=\\n)`);
    if (!assignment.test(updated)) throw new Error('EMPTY_DATABASE_SQL_ASSIGNMENT_MISSING:' + marker);
    updated = updated.replace(assignment, `$1\n    ${marker} = portableStorageSql(${marker});`);
  }
  return updated;
}

export function storageSourceHash(source) {
  return createHash('sha256').update(source).digest('hex');
}
