import { compareSemanticVersions } from './application-store-replica-sync.mjs';
import { advanceOfficialPackageVersion } from './resource-sync-core.mjs';

const fieldName = 'PwdForceFirstChange';
const owners = new Set(['系统设置', 'SaaS引擎']);

// 只把当前官方母版经标准导出器读回的一项配置投影到两个责任包；
// 不复制母版新增的其它字段、事件或任何租户配置值。
export function configureFirstPasswordPolicyPackage(model, mother, release) {
  if (!owners.has(model?.PackageInfo?.Name)) throw new Error('FirstPasswordPolicyOwnerMismatch');
  const sourceTable = mother?.DiyTables?.find(t => String(t.Name).toLowerCase() === 'sys_config');
  const targetTable = model.DiyTables?.find(t => String(t.Name).toLowerCase() === 'sys_config');
  const sourceFields = mother?.DiyFields?.filter(f => f.TableId === sourceTable?.Id && f.Name === fieldName) || [];
  const sourceColumns = mother?.PhysicalColumns?.filter(c => String(c.TABLE_NAME).toLowerCase() === 'sys_config' && c.COLUMN_NAME === fieldName) || [];
  if (!sourceTable || !targetTable || sourceFields.length !== 1 || sourceColumns.length !== 1)
    throw new Error('FirstPasswordPolicyMotherIncomplete');
  const field = sourceFields[0], column = sourceColumns[0];
  const tab = JSON.parse(sourceTable.Tabs || '[]').find(t => t.Id === field.Tab);
  if (field.Component !== 'Switch' || field.Type !== 'int' || field.Visible !== 1 || field.AppVisible !== 1
      || field.Readonly !== 0 || field.DefaultValue !== '0' || field.FormWidth != null
      || !tab || tab.Name !== '密码强度' || tab.Display !== true
      || column.DATA_TYPE !== 'int' || column.IS_NULLABLE !== 'YES' || column.COLUMN_DEFAULT !== null)
    throw new Error('FirstPasswordPolicyMotherContractInvalid');
  if (!/^v\d+\.\d+\.\d+$/.test(release?.previous || '') || !/^v\d+\.\d+\.\d+$/.test(release?.version || '')
      || compareSemanticVersions(release.version, release.previous) <= 0
      || ![release.previous, release.version].includes(model.PackageInfo.Version)
      || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(release.time || ''))
    throw new Error('FirstPasswordPolicyFreshReleaseRequired');
  const output = structuredClone(model);
  const target = output.DiyTables.find(t => String(t.Name).toLowerCase() === 'sys_config');
  if (!JSON.parse(target.Tabs || '[]').some(t => t.Id === field.Tab)) throw new Error('FirstPasswordPolicyTargetTabMissing');
  const duplicates = output.DiyFields.filter(f => f.TableId === target.Id && f.Name === fieldName);
  if (duplicates.length > 1) throw new Error('FirstPasswordPolicyDuplicateField');
  const projected = { ...structuredClone(field), TableId: target.Id, TableName: target.Name };
  if (duplicates.length) Object.assign(duplicates[0], projected);
  else output.DiyFields.push(projected);
  const columns = output.PhysicalColumns.filter(c => String(c.TABLE_NAME).toLowerCase() === 'sys_config' && c.COLUMN_NAME === fieldName);
  if (columns.length > 1) throw new Error('FirstPasswordPolicyDuplicateColumn');
  if (columns.length) Object.assign(columns[0], structuredClone(column));
  else output.PhysicalColumns.push(structuredClone(column));
  const ddl = output.DDLStatements.filter(d => String(d.TableName).toLowerCase() === 'sys_config' && /^CREATE TABLE/i.test(d.DDL));
  if (ddl.length !== 1) throw new Error('FirstPasswordPolicyDdlMissing');
  if (!ddl[0].DDL.includes('`' + fieldName + '`')) {
    if (!/\n\) ENGINE=/.test(ddl[0].DDL)) throw new Error('FirstPasswordPolicyDdlShapeInvalid');
    ddl[0].DDL = ddl[0].DDL.replace(/\n\) ENGINE=/,
      ",\n  `PwdForceFirstChange` int NULL COMMENT '首次登录强制修改密码'\n) ENGINE=");
  }
  // 该开关只影响后续创建/重置密码，不给既有账号或配置行补值。
  const info = output.PackageInfo;
  info.FieldCount = output.DiyFields.length;
  info.PhysicalColumnCount = output.PhysicalColumns.length;
  info.RequiredPlatformCapabilities = [...new Set([...(info.RequiredPlatformCapabilities || []), 'SystemSettings:PwdForceFirstChange'])];
  if (compareSemanticVersions(info.ServerMinVersion || '0.0.0', '9.0.5') < 0) info.ServerMinVersion = '9.0.5';
  if (compareSemanticVersions(info.ClientMinVersion || '0.0.0', '9.0.5') < 0) info.ClientMinVersion = '9.0.5';
  info.ChangeLog = { Version: info.Version, Title: '补齐首次登录强制改密配置入口', ChangeType: 'Fix',
    Content: '在系统设置的密码强度中新增首次登录强制修改密码开关，默认关闭；开启后只标记新建账号和管理员重置的密码。同步可空物理列与字段说明，保留既有账号、租户策略及个性化Hook。需配套后端、PC及系统账号应用。', ReleaseTime: release.time };
  advanceOfficialPackageVersion(info, release.version, release.time);
  return output;
}
