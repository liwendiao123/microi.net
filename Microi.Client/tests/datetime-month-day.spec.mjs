import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { parse } from '@vue/compiler-sfc';

const source = fs.readFileSync(new URL('../src/views/form-engine/diy-field-component/diy-datetime.vue', import.meta.url), 'utf8');
const { descriptor } = parse(source);
// 执行真实 SFC 的方法，验证用户输入语义、保存格式与配置保存，而非只比对文本片段。
const options = new Function(descriptor.script.content.replace(/^import .*;\s*$/gm, '').replace('export default', 'return'))();

test('月日字段继续使用日期选择器，保存无年份的 MM-DD', () => {
  const field = { Config: { DateTimeType: 'MM-dd' } };
  assert.equal(options.methods.GetDateTimeType(field), 'date');
  assert.equal(options.methods.GetDateTimeFormat(field), 'MM-DD');
  assert.match(descriptor.template.content, /value="MM-dd"/);
});

test('日期精度保持历史契约，时分与月日不混用', () => {
  for (const [type, picker, format] of [
    ['date', 'date', 'YYYY-MM-DD'], ['datetime_HHmm', 'datetime', 'YYYY-MM-DD HH:mm'],
    ['HH:mm', '', 'HH:mm'], ['HH:mm:ss', '', 'HH:mm:ss'], ['month', 'month', 'YYYY-MM'], ['dates', 'dates', 'YYYY-MM-DD'],
  ]) {
    const field = { Config: { DateTimeType: type } };
    assert.equal(options.methods.GetDateTimeType(field), picker);
    assert.equal(options.methods.GetDateTimeFormat(field), format);
  }
});

test('设计器保存月日格式时保留既有事件和其它配置', () => {
  const field = { Config: { DateTimeType: 'date', V8Code: 'existing' } };
  const context = { field, configForm: { DateTimeType: 'MM-dd' }, configDialogVisible: true, DiyCommon: { Tips() {} } };
  options.methods.saveConfig.call(context);
  assert.equal(field.Config.DateTimeType, 'MM-dd');
  assert.equal(field.Config.V8Code, 'existing');
  assert.equal(context.configDialogVisible, false);
});
