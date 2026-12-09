import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const saasPackage = JSON.parse(readFileSync(new URL('./app.microi.saas-engine.json', import.meta.url), 'utf8'));
const authorizationFields = saasPackage.DiyFields.filter(field => field.TableName === 'sys_osclients');
const product = authorizationFields.find(field => field.Name === 'LicenseProductType');
const expiry = authorizationFields.find(field => field.Name === 'LicenseExpirationDate');
const saasTable = saasPackage.DiyTables.find(table => table.Name === 'sys_osclients');

test('授权表单区分默认继承、显式开源版与付费期限', () => {
  assert.equal(product.NotEmpty, 0);
  assert.equal(product.Placeholder, '留空继承主授权');
  assert.match(product.Description, /留空继承主租户/);
  assert.deepEqual(JSON.parse(product.Data).map(option => option.Key), ['Personal', 'Enterprise', 'OpenSource']);
  assert.equal(JSON.parse(product.Config).SelectSaveField, 'Key');
  assert.equal(expiry.NotEmpty, 0);
  assert.match(expiry.Description, /继承或选择开源版时留空/);
});

test('恢复继承或显式选择开源版时同时清除到期时间', () => {
  assert.ok(product.V8Code?.trim());
  const onChange = new Function('V8', product.V8Code);
  for (const value of ['', null, undefined, { Key: '' }, 'OpenSource', { Key: 'OpenSource' }]) {
    const changes = [];
    onChange({ LoadMode: 'View', ThisValue: value, FormSet: (...change) => changes.push(change) });
    assert.deepEqual(changes, [['LicenseExpirationDate', '']]);
  }
});

test('选择付费版本或在设计模式中操作时保留已填写的到期时间', () => {
  assert.ok(product.V8Code?.trim());
  const onChange = new Function('V8', product.V8Code);
  for (const [mode, value] of [['View', 'Personal'], ['View', { Key: 'Enterprise' }], ['Design', '']]) {
    onChange({ LoadMode: mode, ThisValue: value, FormSet: () => assert.fail('不应清除到期时间') });
  }
});

test('主租户进入配置时隐藏子租户授权页签，子租户仍可设置授权', () => {
  const onOpen = new Function('V8', saasTable.InFormV8 || '');
  const hidden = [];
  for (const tenant of ['master', ' MASTER ', 'tenant-a']) {
    onOpen({
      LoadMode: 'View', FormMode: 'Edit', OsClient: 'Master', Form: { OsClient: tenant },
      HideFormTab: tab => hidden.push(tab)
    });
  }
  assert.deepEqual(hidden, ['租户授权', '租户授权']);
});

test('主租户普通保存忽略子租户授权字段，保留其他设置和已加载的原值', () => {
  const beforeSave = new Function('V8', saasTable.SubmitFormV8 || '');
  const original = { OsClient: 'master', LicenseProductType: '', LicenseExpirationDate: null };
  for (const osClient of [' MASTER ', undefined]) {
    const form = { Id: 'main', OsClient: osClient, ClientName: '新名称',
      LicenseProductType: 'Enterprise', licenseExpirationDate: '2030-01-01 00:00:00' };
    beforeSave({ LoadMode: 'View', FormMode: 'Edit', OsClient: 'master', Form: form, OldForm: original });
    assert.deepEqual(form, { Id: 'main', OsClient: osClient, ClientName: '新名称' });
  }
  assert.deepEqual(original, { OsClient: 'master', LicenseProductType: '', LicenseExpirationDate: null });
});

test('子租户授权编辑和清空仍提交原字段，设计预览保留表单配置', () => {
  const beforeSave = new Function('V8', saasTable.SubmitFormV8 || '');
  const onOpen = new Function('V8', saasTable.InFormV8 || '');
  for (const [mode, rowTenant, oldTenant, edition, expiry] of [
    ['View', 'tenant-a', 'tenant-a', 'Enterprise', '2030-01-01 00:00:00'],
    ['View', 'tenant-a', 'tenant-a', '', ''],
    ['Design', 'master', 'master', 'Personal', '2030-01-01 00:00:00']
  ]) {
    const patch = { OsClient: rowTenant, LicenseProductType: edition, LicenseExpirationDate: expiry };
    const form = { ...patch };
    const V8 = { LoadMode: mode, FormMode: 'Edit', OsClient: 'master', Form: form,
      OldForm: { OsClient: oldTenant }, HideFormTab: () => assert.fail('不应隐藏授权页签') };
    onOpen(V8);
    beforeSave(V8);
    assert.deepEqual(form, patch);
  }
});

test('新增或复制租户仍使用已有上下文初始化登记坐标', () => {
  const onOpen = new Function('V8', saasTable.InFormV8 || '');
  const form = {};
  const defaults = { OsClient: 'tenant-a', OsClientType: 'Product', OsClientNetwork: 'Internal' };
  onOpen({ LoadMode: 'View', FormMode: 'Add', OsClient: 'master', Form: form, DataAppend: defaults,
    FormSet: (field, value) => { form[field] = value; },
    HideFormTab: () => assert.fail('子租户仍需设置授权') });
  assert.deepEqual(form, defaults);
});
