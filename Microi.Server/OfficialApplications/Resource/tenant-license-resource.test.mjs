import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const saasPackage = JSON.parse(readFileSync(new URL('./app.microi.saas-engine.json', import.meta.url), 'utf8'));
const authorizationFields = saasPackage.DiyFields.filter(field => field.TableName === 'sys_osclients');
const product = authorizationFields.find(field => field.Name === 'LicenseProductType');
const expiry = authorizationFields.find(field => field.Name === 'LicenseExpirationDate');

test('子租户版本可清空，表单提示清楚说明开源版及付费到期时间', () => {
  assert.equal(product.NotEmpty, 0);
  assert.equal(product.Placeholder, '可留空');
  assert.match(product.Description, /空版本按开源版运行/);
  assert.deepEqual(JSON.parse(product.Data).map(option => option.Key), ['Personal', 'Enterprise']);
  assert.equal(JSON.parse(product.Config).SelectSaveField, 'Key');
  assert.equal(expiry.NotEmpty, 0);
  assert.match(expiry.Description, /开源版无需填写/);
});

test('清除子租户版本时同时清除到期时间', () => {
  assert.ok(product.V8Code?.trim());
  const onChange = new Function('V8', product.V8Code);
  for (const value of ['', null, undefined, { Key: '' }]) {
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
