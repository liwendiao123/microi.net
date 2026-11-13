import { readOfficialApiSource } from './official-api-source.mjs';

const tableName = 'diy_leftjoinrightview';
const lower = value => String(value || '').toLowerCase();
export const officialLeftTreeOptionKeys = Object.freeze(['platform-account-directory-tree-options', 'platform-account-directory-tree-hook']);
export const officialLeftTreeIds = Object.freeze({
  account: '01M6Q977R5PJZCCZPN8499P8MN',
  role: '01M0CZAY7TSGSTC2RK6CVQTM17',
  department: '01M0CZAYK3JW93QY0ZY3WD860G',
});

function upsert(rows, incoming, key) {
  const index = rows.findIndex(row => key(row) === key(incoming));
  if (index < 0) rows.push(structuredClone(incoming));
  else rows[index] = structuredClone(incoming);
}

export function validateOfficialLeftTreeOptionsPackage(model) {
  const rows = (model.SysApiEngines || []).filter(row => officialLeftTreeOptionKeys.includes(row.ApiEngineKey));
  if (!rows.length) return [];
  if (rows.length !== 2 || new Set(rows.map(row => row.ApiEngineKey)).size !== 2) throw Error('LeftTreeOptionsApiClosureIncomplete');
  for (const row of rows) {
    const hook = row.ApiEngineKey.endsWith('-hook'), policy = model.ResourcePolicies?.ApiEngines?.[row.ApiEngineKey];
    const expectedId = hook ? '01M79SHEHJ5GXQNMQFM16SMQ4W' : '01M79SHBZ5VMK7K162QSF4Z0KS';
    if (row.ApiV8Code !== readOfficialApiSource(row.ApiEngineKey) || row.Version !== 'v1.0.2'
      || row.Id !== expectedId || row.ApiAddress !== '/apiengine/' + row.ApiEngineKey
      || row.AllowAnonymous !== 0 || row.StopHttp !== (hook ? 1 : 0) || row.IsEnable !== 1 || row.IsDeleted !== 0
      || row.EnableLog !== 0 || policy?.Ownership !== (hook ? 'Tenant' : 'Platform')
      || policy?.UpgradePolicy !== (hook ? 'CreateIfMissing' : 'Managed')) throw Error('LeftTreeOptionsSourceOrPolicyDrift');
  }
  return [...officialLeftTreeOptionKeys];
}

/**
 * 只投影刚从官方母版标准导出的树表闭包及固定种子，保留包内其它资源。
 * 调用方负责冻结官方连接、导出正文与发布版本；本函数不联网、不执行安装或升版。
 */
export function configureOfficialLeftTreePackage(input, motherExport, owner) {
  if (!['sys_user', 'saas-engine'].includes(owner)) throw Error('LeftTreePackageOwnerRequired');
  const tables = (motherExport.DiyTables || []).filter(row => lower(row.Name) === tableName);
  if (tables.length !== 1) throw Error('LeftTreeMotherTableMustBeUnique');
  const table = tables[0];
  const fields = (motherExport.DiyFields || []).filter(row => row.TableId === table.Id);
  const enabled = fields.filter(row => row.Name === 'RightLoadDescendants');
  if (enabled.length !== 1 || enabled[0].Component !== 'Switch' || enabled[0].Type !== 'int'
      || String(enabled[0].DefaultValue) !== '0') throw Error('LeftTreeMotherSwitchIncomplete');
  const eventField = fields.find(row => row.Name === 'ShujieDDJSJ');
  if (!eventField || !['mediumtext', 'longtext'].includes(lower(eventField.Type))) throw Error('LeftTreeNodeEventNeedsTextColumn');
  const columns = (motherExport.PhysicalColumns || []).filter(row => lower(row.TABLE_NAME) === tableName);
  if (!columns.some(row => lower(row.COLUMN_NAME) === 'rightloaddescendants')
      || !columns.some(row => lower(row.COLUMN_NAME) === 'shujieddjsj'
        && ['mediumtext', 'longtext'].includes(lower(row.DATA_TYPE || row.COLUMN_TYPE)))) throw Error('LeftTreePhysicalClosureIncomplete');
  const create = (motherExport.DDLStatements || []).find(row => lower(row.TableName) === tableName && /^CREATE TABLE/i.test(row.DDL));
  if (!create || !/RightLoadDescendants/i.test(create.DDL)) throw Error('LeftTreeCreateDefinitionIncomplete');
  const sources = (motherExport.DataSets || []).filter(row => lower(row.TableName) === tableName);
  const sourceRows = sources.flatMap(row => row.Rows || []);
  const wantedIds = owner === 'sys_user' ? [officialLeftTreeIds.account] : Object.values(officialLeftTreeIds);
  const selected = wantedIds.map(id => {
    const matches = sourceRows.filter(row => row.Id === id);
    if (matches.length !== 1 || matches[0].GuanlianBD !== 'sys_dept') throw Error('LeftTreeMotherSeedMissingOrDuplicate');
    const row = matches[0];
    if (!/_OrderBy:'Sort',_OrderByType:'ASC'/.test(row.ChushiHDM || '')) throw Error('LeftTreeMotherSortMissing');
    if (id !== officialLeftTreeIds.department && (row.RightLoadDescendants !== 1
      || !/V8.TreeScope/.test(row.ShujieDDJSJ || '') || !/TreeScopeApplied/.test(row.ShujieDDJSJ || ''))) throw Error('LeftTreeMotherNodeScopeMissing');
    return row;
  });
  const model = structuredClone(input);
  for (const name of ['DiyTables', 'DiyFields', 'PhysicalColumns', 'DDLStatements', 'DataSets']) model[name] ||= [];
  const targetTable = model.DiyTables.find(row => lower(row.Name) === tableName);
  if (targetTable && targetTable.Id !== table.Id) throw Error('LeftTreeMotherIdentityChanged');
  upsert(model.DiyTables, table, row => lower(row.Name));
  for (const row of fields) upsert(model.DiyFields, row, item => `${item.TableId}:${lower(item.Name)}`);
  for (const row of columns) upsert(model.PhysicalColumns, row, item => `${lower(item.TABLE_NAME)}:${lower(item.COLUMN_NAME)}`);
  upsert(model.DDLStatements, create, row => /^CREATE TABLE/i.test(row.DDL) ? lower(row.TableName) : `other:${row.DDL}`);
  let dataSet = model.DataSets.find(row => lower(row.TableName) === tableName && row.ConflictPolicy === 'UpsertById');
  if (!dataSet) {
    dataSet = { ...structuredClone(sources[0]), Rows: [], RowIds: [], ConflictPolicy: 'UpsertById' };
    model.DataSets.push(dataSet);
  }
  for (const row of selected) {
    upsert(dataSet.Rows, row, item => item.Id);
    if (!dataSet.RowIds.includes(row.Id)) dataSet.RowIds.push(row.Id);
  }
  if (owner === 'sys_user') {
    model.SysApiEngines ||= [];
    model.ResourcePolicies ||= { SchemaVersion: 1, ApiEngines: {} };
    model.ResourcePolicies.ApiEngines ||= {};
    for (const key of officialLeftTreeOptionKeys) {
      const matches = (motherExport.SysApiEngines || []).filter(row => row.ApiEngineKey === key);
      if (matches.length !== 1) throw Error('LeftTreeOptionsMotherApiMissing');
      upsert(model.SysApiEngines, matches[0], row => row.ApiEngineKey);
      const hook = key.endsWith('-hook');
      model.ResourcePolicies.ApiEngines[key] = { Ownership: hook ? 'Tenant' : 'Platform', UpgradePolicy: hook ? 'CreateIfMissing' : 'Managed' };
    }
    validateOfficialLeftTreeOptionsPackage(model);
    model.PackageInfo.ApiEngineCount = model.SysApiEngines.length;
  }
  model.PackageInfo.RequiredPlatformCapabilities = [...new Set([...(model.PackageInfo.RequiredPlatformCapabilities || []),
    'ApiEngine:platform-account-directory-tree-options@v1.0.2', 'ServerField:diy_LeftJoinRightView.RightLoadDescendants'])];
  // 计数来自最终组合包，不能把局部导出的计数覆盖到完整应用。
  for (const [count, key] of Object.entries({ TableCount: 'DiyTables', FieldCount: 'DiyFields',
    DDLCount: 'DDLStatements', PhysicalColumnCount: 'PhysicalColumns', DataSetCount: 'DataSets' })) model.PackageInfo[count] = model[key].length;
  model.PackageInfo.DataRowCount = model.DataSets.reduce((sum, row) => sum + (row.Rows || []).length, 0);
  return model;
}
