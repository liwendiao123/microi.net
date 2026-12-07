import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import formData from '../src/views/form-engine/mixins/diy-form-data.mixin.js';
import { isEmptyFormFieldValue } from '../src/views/form-engine/form-field-validation.js';

test('空集合、空富文本和全空格是必填空值，文本、日期和业务零值有效', () => {
    for (const value of [null, undefined, '', '   ', [], {}, 'null']) {
        assert.equal(isEmptyFormFieldValue({ Component: 'Text' }, value), true);
    }
    for (const value of [0, false, '0', '{}', new Date(2025, 0, 1)]) {
        assert.equal(isEmptyFormFieldValue({ Component: 'Text' }, value), false);
    }
    assert.equal(isEmptyFormFieldValue({ Component: 'MultipleSelect' }, '[ ]'), true);
    assert.equal(isEmptyFormFieldValue({ Component: 'FileUpload' }, '{}'), true);
    assert.equal(isEmptyFormFieldValue({ Component: 'RichText' }, '<p><br></p>'), true);
    assert.equal(isEmptyFormFieldValue({ Component: 'RichText' }, '<p><img src="/example.png"></p>'), false);
});

function submitFixture() {
    const names = ['First', 'OtherTab', 'Hidden', 'Number', 'Flag', 'Multi'];
    const values = { First: '', OtherTab: '', Hidden: '', Number: 0, Flag: false, Multi: [] };
    const messages = [];
    const form = {
        DiyFieldList: names.map(Name => ({ Name, Label: Name, NotEmpty: true, Component: 'Text' })),
        FormDiyTableModel: values,
        FormValidationErrors: {},
        FormTabs: [{ Id: 'first' }, { Id: 'other' }],
        ShowFieldsEnabled: false, ShowFields: [], HideFields: ['Hidden'],
        FieldIsVisible: () => true, GetFieldReadOnly: () => false, GetBaseFieldIsShow: () => true,
        DiyCommon: { IsNull: value => value == null || value === '', Tips: message => messages.push(message) },
        GetPleaseInputText: () => '请输入'
    };
    form.DiyFieldList[1].Tab = 'other';
    for (const [key, method] of Object.entries(formData.methods)) form[key] = method.bind(form);
    return { form, messages, values };
}

test('保存检查所有分组的必填项，汇总所有错误，并保留 0 和 false', () => {
    const { form, messages, values } = submitFixture();
    const results = [];
    form.GetFormDataAndCheck(value => results.push(value));
    assert.deepEqual(results, [undefined]);
    assert.deepEqual({ ...form.FormValidationErrors }, {
        First: '请输入[First]', OtherTab: '请输入[OtherTab]', Multi: '请输入[Multi]'
    });
    assert.equal(messages.length, 1);
    const first = form.DiyFieldList[0];
    form.SetFormFieldValue(first, '有效名称');
    form.SetFormFieldValue(first, '');
    assert.equal(form.GetFormFieldError(first), '');
    form.SetFormFieldValue(first, '有效名称');
    Object.assign(values, { OtherTab: '完整数据', Multi: ['value'] });
    form.GetFormDataAndCheck(value => results.push(value));
    assert.equal(results[1], values);
    assert.deepEqual({ ...form.FormValidationErrors }, {});
});

test('保存以外的字段回调不会触发必填校验', () => {
    const source = readFileSync(new URL('../src/views/form-engine/diy-form.vue', import.meta.url), 'utf8');
    const method = source.slice(source.indexOf('        CallbackFormValueChange('), source.indexOf('        GetBusinessTranslateFields('));
    assert.doesNotMatch(method, /validateChangedField|validateField/);
    assert.match(method, /\$emit\("CallbackFormValueChange"/);
});
