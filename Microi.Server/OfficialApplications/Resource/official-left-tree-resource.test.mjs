import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { configureOfficialLeftTreePackage, officialLeftTreeIds } from './configure-official-left-tree-resource.mjs';
import { readOfficialApiSource } from './official-api-source.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(name, import.meta.url), 'utf8'));
const legacy = read('./app.microi.sys_user.json');
const plan = read('./fixtures/platform905-left-tree-plan.json');
const table = legacy.DiyTables.find(row => row.Name.toLowerCase() === 'diy_leftjoinrightview');
// 纯合并器的最小结构夹具，不用于发布；真实发行输入必须由官方标准导出器获取。
function mother() {
  const value = structuredClone(legacy);
  value.DiyFields = value.DiyFields.filter(row => row.TableId === table.Id && row.Name !== 'RightLoadDescendants');
  value.DiyFields.push({ Id: 'unit-switch', TableId: table.Id, Name: 'RightLoadDescendants', Type: 'int', Component: 'Switch', DefaultValue: '0' });
  value.DiyFields.find(row => row.Name === 'ShujieDDJSJ').Type = 'longtext';
  value.PhysicalColumns = value.PhysicalColumns.filter(row => row.TABLE_NAME.toLowerCase() === 'diy_leftjoinrightview' && row.COLUMN_NAME !== 'RightLoadDescendants');
  value.PhysicalColumns.push({ TABLE_NAME: table.Name, COLUMN_NAME: 'RightLoadDescendants', DATA_TYPE: 'int', COLUMN_TYPE: 'int' });
  value.PhysicalColumns.find(row => row.COLUMN_NAME === 'ShujieDDJSJ').DATA_TYPE = 'longtext';
  value.DDLStatements = [{ TableName: table.Name, DDL: 'CREATE TABLE diy_LeftJoinRightView (RightLoadDescendants int, ShujieDDJSJ longtext)' }];
  value.DataSets = [{ TableId: table.Id, TableName: table.Name, ConflictPolicy: 'UpsertById', RowIds: Object.values(officialLeftTreeIds),
    Rows: plan.ExactRecordChanges.map(change => ({ Id: change.Id, GuanlianBD: 'sys_dept', ...change.Set })) }];
  value.SysApiEngines = ['platform-account-directory-tree-options', 'platform-account-directory-tree-hook'].map(key => ({
    Id: key.endsWith('-hook') ? '01M79SHEHJ5GXQNMQFM16SMQ4W' : '01M79SHBZ5VMK7K162QSF4Z0KS',
    ApiAddress: '/apiengine/' + key, ApiEngineKey: key, ApiV8Code: readOfficialApiSource(key), Version: 'v1.0.2', AllowAnonymous: 0,
    StopHttp: key.endsWith('-hook') ? 1 : 0, IsEnable: 1, IsDeleted: 0, EnableLog: 0
  }));
  return value;
}

test('旧包缺少开关/后代种子时，标准母版投影补完整字段、物理结构与账号行', () => {
  const input = structuredClone(legacy);
  input.DiyFields = input.DiyFields.filter(row => row.Name !== 'RightLoadDescendants');
  input.DataSets.find(row => row.TableName.toLowerCase() === 'diy_leftjoinrightview').Rows[0].RightLoadDescendants = 0;
  assert.equal(input.DiyFields.some(row => row.Name === 'RightLoadDescendants'), false);
  const result = configureOfficialLeftTreePackage(input, mother(), 'sys_user');
  assert.equal(result.DiyFields.find(row => row.Name === 'RightLoadDescendants').DefaultValue, '0');
  const rows = result.DataSets.find(row => row.TableName.toLowerCase() === 'diy_leftjoinrightview').Rows;
  assert.equal(rows.find(row => row.Id === officialLeftTreeIds.account).RightLoadDescendants, 1);
  assert.equal(rows.some(row => row.Id === officialLeftTreeIds.role), false);
  const unrelated = rows => rows.filter(row => !row.ApiEngineKey.startsWith('platform-account-directory-tree-'));
  assert.deepEqual(unrelated(result.SysApiEngines), unrelated(input.SysApiEngines));
  assert.equal(result.ResourcePolicies.ApiEngines['platform-account-directory-tree-hook'].UpgradePolicy, 'CreateIfMissing');
  assert.deepEqual(result.SysMenus, input.SysMenus);
  assert.deepEqual(configureOfficialLeftTreePackage(result, mother(), 'sys_user'), result);
});

test('SaaS投影三条默认树且保留非归属种子与其它表', () => {
  const input = structuredClone(legacy);
  input.DataSets.push({ TableName: 'customer_extension', Rows: [{ Id: 'keep', Value: 3 }] });
  const result = configureOfficialLeftTreePackage(input, mother(), 'saas-engine');
  const rows = result.DataSets.find(row => row.TableName.toLowerCase() === 'diy_leftjoinrightview').Rows;
  for (const id of Object.values(officialLeftTreeIds)) assert.equal(rows.filter(row => row.Id === id).length, 1);
  assert.deepEqual(result.DataSets.at(-1), input.DataSets.at(-1));
  assert.equal(result.PackageInfo.DataRowCount, result.DataSets.reduce((sum, row) => sum + row.Rows.length, 0));
});

test('字段、物理列、排序、后代确认和唯一身份缺失均拒绝，不发布半配置', () => {
  for (const mutate of [
    value => value.DiyFields = value.DiyFields.filter(row => row.Name !== 'RightLoadDescendants'),
    value => value.PhysicalColumns = value.PhysicalColumns.filter(row => row.COLUMN_NAME !== 'RightLoadDescendants'),
    value => value.DataSets[0].Rows[0].ChushiHDM = '',
    value => value.DataSets[0].Rows[0].ShujieDDJSJ = 'V8.Result={PropsWhere:[]}'
  ]) {
    const value = mother(); mutate(value);
    assert.throws(() => configureOfficialLeftTreePackage(legacy, value, 'sys_user'));
  }
  const duplicate = mother(); duplicate.DataSets[0].Rows.push(structuredClone(duplicate.DataSets[0].Rows[0]));
  assert.throws(() => configureOfficialLeftTreePackage(legacy, duplicate, 'sys_user'), /Duplicate/);
});
