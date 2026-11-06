import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { parse } from '@vue/compiler-sfc';
import { mergeCurrentSelectOptions, resolveCurrentSelectOption, resolveTextSelectValueKey } from '../src/utils/select-option-merge.js';

// Execute the real Select watcher/methods: options can arrive after the stored Id
// has already become an object whose label is only a placeholder.
const source = readFileSync(new URL('../src/views/form-engine/diy-field-component/diy-select.vue', import.meta.url), 'utf8');
const script = parse(source).descriptor.script.content.replace(/^import .*;\s*$/gm, '').replace('export default {', 'module.exports = {');
const sandbox = { module: { exports: {} }, markRaw: v => v, ArrowDown: {}, DiyDataSourceConfig: {},
    mergeCurrentSelectOptions, resolveCurrentSelectOption, resolveTextSelectValueKey, ensureFieldDataLoaded: () => false };
vm.runInNewContext(script, sandbox, { filename: 'diy-select.vue' });
const component = sandbox.module.exports;
const clone = value => JSON.parse(JSON.stringify(value));
const empty = value => value === null || value === undefined || value === '';
function editor(value, config = {}, multiple = false) {
    const field = { Id: 'department-field', Name: 'Department', Component: multiple ? 'MultipleSelect' : 'Select',
        Config: { DataSource: 'Sql', SelectSaveField: 'Id', SelectLabel: 'Name', SelectSaveFormat: 'Text', ...config }, Data: [] };
    const form = { Id: 'record-a', Department: structuredClone(value) };
    const emissions = [], ticks = [];
    const control = { field, FormDiyTableModel: form, modelValue: value, $emit: (...event) => emissions.push(event),
        $nextTick: callback => ticks.push(callback), $refs: { selectControl: { setSelected() {} } },
        DiyCommon: { IsNull: empty }, SysMenuId: 'area-menu', TableChildAuth: null };
    Object.assign(control, component.data.call(control), component.methods);
    return { control, field, form, emissions, ticks };
}

function remoteEditor() {
    const fixture = editor('department-id', { DataSourceSqlRemote: true });
    const pending = [];
    let actor = 'session-a';
    fixture.control.ModelValue = { Id: 'department-id', Name: 'department-id' };
    fixture.control.DiyApi = { GetDiyFieldSqlData: '/candidates' };
    fixture.control.DiyCommon = { IsNull: empty, MergeResolvedFieldOptions: (_field, values) => values,
        getToken: () => actor, GetOsClient: () => 'tenant', GetApiBase: () => '/api',
        Post: (_url, _data, complete) => pending.push(complete) };
    return { ...fixture, pending, changeActor: value => { actor = value; } };
}

for (const DataSource of ['Sql', 'Api', 'ApiEngine', 'DataSource']) {
    test(`${DataSource}: remote candidates replace an Id placeholder label even while resetting is disabled`, () => {
        const { control, field, form, emissions } = editor('department-id', { DataSource, DataSourceSqlRemote: true });
        control.ModelValue = { Id: 'department-id', Name: 'department-id' };
        control.FieldAllData = [{ Id: 'old', Name: 'Old page' }];
        control.NeedResetDataSourse = false;
        field.Data = [{ Id: 'department-id', Name: '信息部' }];
        component.watch['field.Data'].call(control, field.Data, []);
        assert.equal(control.ModelValue.Name, '信息部');
        assert.deepEqual(form, { Id: 'record-a', Department: 'department-id' });
        assert.deepEqual(emissions, [], 'display hydration must not trigger save or V8 events');
    });
}

test('model updates resolve already loaded labels instead of reinserting placeholder objects', () => {
    const { control, field, form, emissions } = editor('department-id');
    field.Data = [{ Id: 'department-id', Name: '信息部' }];
    component.watch.modelValue.call(control, { Id: 'department-id', Name: 'department-id' }, 'previous');
    assert.equal(control.ModelValue.Name, '信息部');
    assert.equal(form.Department, 'department-id');
    assert.deepEqual(emissions, []);
});

test('single selection resolves persisted JSON delivered after mounting, including a legacy one-item array', () => {
    for (const value of ['{"Id":"department-id","Name":"department-id"}', '["department-id"]']) {
        const { control, field, form, emissions } = editor(value);
        field.Data = [{ Id: 'department-id', Name: '信息部' }];
        component.watch.modelValue.call(control, value, 'previous');
        assert.equal(control.ModelValue.Name, '信息部');
        assert.equal(form.Department, value);
        assert.deepEqual(emissions, []);
    }
});

test('JSON multi-selection refreshes custom-key labels and preserves extra saved properties', () => {
    const saved = [{ Code: 'a', Caption: 'a', Snapshot: 'original' }, { Code: 'missing', Caption: 'Historical name' }];
    const { control, field, form, emissions } = editor(saved, { SelectSaveFormat: 'Json', SelectSaveField: 'Code', SelectLabel: 'Caption' }, true);
    control.ModelValue = structuredClone(saved);
    field.Data = [{ Code: 'a', Caption: 'Current label' }];
    component.watch['field.Data'].call(control, field.Data, []);
    assert.equal(control.ModelValue[0].Caption, 'Current label');
    assert.equal(control.ModelValue[0].Snapshot, 'original');
    assert.equal(control.ModelValue[1].Caption, 'Historical name');
    assert.deepEqual(form.Department, saved);
    assert.deepEqual(emissions, []);
});

test('KeyValue single and multiple placeholders refresh without losing zero or false keys', () => {
    for (const multiple of [false, true]) {
        const saved = multiple ? [0, false] : 0;
        const { control, field, form, emissions } = editor(saved, { DataSource: 'KeyValue', SelectSaveField: 'Key', SelectLabel: 'Value' }, multiple);
        control.ModelValue = multiple ? [{ Key: 0, Value: 0 }, { Key: false, Value: false }] : { Key: 0, Value: 0 };
        field.Data = [{ Key: 0, Value: 'Zero' }, { Key: false, Value: 'False' }];
        component.watch['field.Data'].call(control, field.Data, []);
        assert.deepEqual(clone(control.ModelValue), multiple ? field.Data : field.Data[0]);
        assert.deepEqual(form.Department, saved);
        assert.deepEqual(emissions, []);
    }
});

test('Text multi-selection keeps scalar keys and empty values remain empty', () => {
    const { control, field, form, emissions } = editor([0, false, 'missing'], {}, true);
    control.ModelValue = [0, false, 'missing'];
    field.Data = [{ Id: 0, Name: 'Zero' }, { Id: false, Name: 'False' }];
    component.watch['field.Data'].call(control, field.Data, []);
    assert.deepEqual(clone(control.ModelValue), [0, false, 'missing']);
    assert.deepEqual(form.Department, [0, false, 'missing']);
    for (const value of ['', null, undefined, []]) {
        assert.equal(control._isEmptySelectValue(value), true);
    }
    assert.deepEqual(emissions, []);
});

test('single Text scalar zero and false match distinct options; direct stored labels use the configured key', () => {
    for (const value of [0, false]) {
        const { control, field } = editor(value);
        field.Data = [{ Id: 0, Name: 'Zero' }, { Id: false, Name: 'False' }];
        const option = control._resolveTextFormatValue(value);
        assert.equal(option.Name, value === 0 ? 'Zero' : 'False');
        assert.equal(option.Id, value);
    }
    const { control, field, form, emissions } = editor('信息部', { SelectSaveField: '', SelectLabel: 'Caption' });
    field.Data = [{ Id: 'department-id', Caption: '信息部' }];
    control.ModelValue = { Caption: '信息部' };
    component.watch['field.Data'].call(control, field.Data, []);
    assert.equal(control.ModelValue.Caption, '信息部');
    assert.equal(control.GetSelectValueKey(field), 'Caption');
    assert.equal(form.Department, '信息部');
    assert.deepEqual(emissions, []);
});

test('changing the stored scalar from zero to false is a real selection change', () => {
    const { control, field, form, emissions } = editor(false);
    field.Data = [{ Id: 0, Name: 'Zero' }, { Id: false, Name: 'False' }];
    control.ModelValue = { Id: 0, Name: 'Zero' };
    component.watch.modelValue.call(control, false, 0);
    assert.equal(control.ModelValue.Id, false);
    assert.equal(control.ModelValue.Name, 'False');
    assert.equal(form.Department, false);
    assert.deepEqual(emissions, []);
});

test('plain local data still normalizes legacy JSON without mutating stored form values', () => {
    for (const value of ['Local', '["Local"]', { Name: 'Local' }, 0, false]) {
        const { control, field, form, emissions } = editor(value, { DataSource: 'Data' });
        field.Data = ['Local', '0', 'false'];
        component.watch.modelValue.call(control, value, 'other');
        assert.equal(control.ModelValue, value === 0 ? '0' : value === false ? 'false' : 'Local');
        assert.deepEqual(form.Department, value);
        assert.deepEqual(emissions, []);
    }
});

test('newer keyword results and unmount invalidate older remote requests', () => {
    const { control, field, pending } = remoteEditor();
    control.SelectRemoteMethod('a', field);
    control.SelectRemoteMethod('b', field);
    pending[1]({ Code: 1, Data: [{ Id: 'new', Name: 'New result' }] });
    pending[0]({ Code: 1, Data: [{ Id: 'old', Name: 'Old result' }] });
    assert.equal(field.Data.some(option => option.Id === 'new'), true);
    assert.equal(field.Data.some(option => option.Id === 'old'), false);
    control.SelectRemoteMethod('c', field);
    component.beforeUnmount.call(control);
    pending[2]({ Code: 1, Data: [{ Id: 'closed', Name: 'Closed result' }] });
    assert.equal(field.Data.some(option => option.Id === 'closed'), false);
});

test('a form that becomes non-serializable while fetching fails closed and ends loading', () => {
    const { control, field, form, pending } = remoteEditor();
    control.SelectRemoteMethod('', field);
    form.Circular = form;
    assert.doesNotThrow(() => pending[0]({ Code: 1, Data: [{ Id: 'stale', Name: 'Stale response' }] }));
    assert.equal(field.Config.DataSourceSqlRemoteLoading, false);
    assert.deepEqual(field.Data, []);
});

for (const change of ['record', 'form', 'actor', 'config', 'selection']) {
    test(`remote candidates from a previous ${change} cannot replace current options`, () => {
        const { control, field, form, pending, changeActor } = remoteEditor();
        control.SelectRemoteMethod('', field);
        if (change === 'record') form.Id = 'record-b';
        if (change === 'form') control.FormDiyTableModel = { ...form };
        if (change === 'actor') changeActor('session-b');
        if (change === 'config') field.Config.Sql = 'select Id,Name from another_source';
        if (change === 'selection') form.Department = 'other';
        pending[0]({ Code: 1, Data: [{ Id: 'stale', Name: 'Stale response' }] });
        assert.equal(field.Data.some(option => option.Id === 'stale'), false);
        assert.equal(field.Config.DataSourceSqlRemoteLoading, false);
    });
}

test('same remote keyword reloads after switching records instead of reusing the previous record cache', () => {
    const { control, field, form, pending } = remoteEditor();
    control.SelectRemoteMethod('', field);
    pending[0]({ Code: 1, Data: [{ Id: 'department-id', Name: 'Record A' }] });
    form.Id = 'record-b';
    control.SelectRemoteMethod('', field);
    assert.equal(pending.length, 2);
    pending[1]({ Code: 1, Data: [{ Id: 'department-id', Name: 'Record B' }] });
    assert.equal(field.Data.find(option => option.Id === 'department-id').Name, 'Record B');
});
