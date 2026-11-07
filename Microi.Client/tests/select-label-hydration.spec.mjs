import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { parse } from '@vue/compiler-sfc';
import { mergeCurrentSelectOptions, resolveCurrentSelectOption, resolveTextSelectValueKey } from '../src/utils/select-option-merge.js';
import { createSelectedOptionHydrator, mergeResolvedOptions } from '../src/utils/selected-option-hydration.js';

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

for (const source of ['Sql', 'Api', 'ApiEngine', 'DataSource']) {
    for (const multiple of [false, true]) for (const format of ['Text', 'Json']) for (const remote of [false, true]) {
        test(`${source}/${multiple ? 'multi' : 'single'}/${format}/${remote ? 'remote' : 'local'}: value assigned after mount resolves an off-page label without changing saved data`, async () => {
            const saved = format === 'Json' ? JSON.stringify(multiple ? [{ Key: 'outside', Value: 'outside', Snapshot: 'keep' }] : { Key: 'outside', Value: 'outside', Snapshot: 'keep' }) : multiple ? ['outside'] : 'outside';
            const f = editor(saved, { DataSource: source, SelectSaveField: 'Key', SelectLabel: 'Value', SelectSaveFormat: format,
                DataSourceSqlRemote: remote, SelectedValueLookup: true, Sql: 'select Key,Value from t limit 20', Api: '/options', DataSourceApiEngineKey: 'options', DataSourceId: 'options' }, multiple);
            f.field.Data = [{ Key: 'first-page', Value: 'Current page only' }];
            const requests = [];
            const hydrate = createSelectedOptionHydrator({ identity: () => 'tenant/user/session', sqlUrl: '/sql', engineUrl: () => '/engine', dataSourceUrl: '/data-source', request: async (_url, body) => {
                requests.push(body);
                const result = { Code: 1, Data: [{ Key: 'outside', Value: 'Readable name' }], DataAppend: { SelectedValuesResolved: true } };
                return source === 'Sql' ? { Code: 1, Data: [{ FieldId: f.field.Id, Result: result }] } : result;
            } });
            Object.assign(f.control.DiyCommon, { ResolveFieldsSelectedData: hydrate, MergeResolvedFieldOptions: mergeResolvedOptions,
                GetApiBase: () => '/api', GetOsClient: () => 'tenant', getToken: () => 'session' });
            const original = JSON.stringify(f.form);
            component.watch.modelValue.call(f.control, saved, 'old');
            while (f.ticks.length) await f.ticks.shift()();
            assert.equal(requests.length, 1, 'a newly assigned value needs an authorized selected-value lookup, not another candidate page');
            assert.equal(f.field.Data.find(item => item.Key === 'outside')?.Value, 'Readable name');
            assert.equal(JSON.stringify(f.form), original);
            assert.deepEqual(f.emissions, []);
        });
    }
}

for (const change of ['record', 'form', 'actor', 'config', 'selection', 'unmount']) {
    test(`selected-value lookup from a previous ${change} is discarded without changing saved data`, async () => {
        const f = editor('outside', { SelectedValueLookup: true });
        f.control.ModelValue = { Id: 'outside', Name: 'outside' };
        let finish, actor = 'session-a';
        Object.assign(f.control.DiyCommon, { GetApiBase: () => '/api', GetOsClient: () => 'tenant', getToken: () => actor,
            MergeResolvedFieldOptions: mergeResolvedOptions,
            ResolveFieldsSelectedData: ([projection]) => new Promise(resolve => { finish = () => {
                projection._SelectedOptionLabels = [{ Id: 'outside', Name: 'Old label' }]; resolve();
            }; }) });
        const work = f.control.HydrateSelectedOptions();
        if (change === 'record') f.form.Id = 'record-b';
        if (change === 'form') f.control.FormDiyTableModel = { ...f.form };
        if (change === 'actor') actor = 'session-b';
        if (change === 'config') f.field.Config.Sql = 'another source';
        if (change === 'selection') f.control.selectedValueEpoch++;
        if (change === 'unmount') component.beforeUnmount.call(f.control);
        finish(); await work;
        assert.equal(f.field.Data.some(item => item.Name === 'Old label'), false);
        assert.equal(f.form.Department, 'outside');
        assert.deepEqual(f.emissions, []);
    });
}

test('inline cells sharing field metadata resolve independently and retain both selected labels', async () => {
    const a = editor('a'), b = editor('b');
    b.control.field = a.field;
    const finishes = [];
    for (const f of [a, b]) {
        f.control.ModelValue = { Id: f.form.Department, Name: f.form.Department };
        Object.assign(f.control.DiyCommon, { MergeResolvedFieldOptions: mergeResolvedOptions,
            ResolveFieldsSelectedData: ([projection], selected) => new Promise(resolve => finishes.push(() => {
                projection._SelectedOptionLabels = [{ Id: selected.Department.Id, Name: 'Label ' + selected.Department.Id }]; resolve();
            })) });
    }
    const first = a.control.HydrateSelectedOptions(), second = b.control.HydrateSelectedOptions();
    finishes[1](); await second; finishes[0](); await first;
    assert.deepEqual(clone(a.field.Data).map(item => item.Id).sort(), ['a', 'b']);
    assert.equal(a.control.ModelValue.Name, 'Label a');
    assert.equal(b.control.ModelValue.Name, 'Label b');
    assert.equal(a.form.Department, 'a'); assert.equal(b.form.Department, 'b');
    assert.deepEqual(a.emissions, []); assert.deepEqual(b.emissions, []);
});

test('candidate page replacement replays cached selected labels without another lookup or event', async () => {
    const f = editor(['outside'], { DataSourceSqlRemote: true }, true);
    f.control.ModelValue = ['outside']; f.control.NeedResetDataSourse = false;
    let calls = 0;
    Object.assign(f.control.DiyCommon, { MergeResolvedFieldOptions: mergeResolvedOptions,
        ResolveFieldsSelectedData: async ([projection]) => { calls++; projection._SelectedOptionLabels = [{ Id: 'outside', Name: 'Resolved label' }]; } });
    await f.control.HydrateSelectedOptions();
    f.field.Data = [{ Id: 'another-page', Name: 'New candidates' }];
    component.watch['field.Data'].call(f.control, f.field.Data, []);
    while (f.ticks.length) await f.ticks.shift()();
    assert.equal(calls, 1);
    assert.equal(f.field.Data.find(item => item.Id === 'outside')?.Name, 'Resolved label');
    assert.deepEqual(f.form.Department, ['outside']);
    assert.deepEqual(f.emissions, []);
});

test('menu and parent-child authorization becoming available invalidate an unconfigured lookup', async () => {
    const f = editor('outside'); f.control.ModelValue = { Id: 'outside', Name: 'outside' };
    const contexts = [];
    f.control.DiyCommon.ResolveFieldsSelectedData = async (_fields, _rows, context) => { contexts.push(context); };
    await f.control.HydrateSelectedOptions();
    f.control.TableChildAuth = { ParentTableId: 'parent', ParentRowId: 'row', ChildFieldId: 'child' };
    f.control.SysMenuId = 'ready-menu';
    await f.control.HydrateSelectedOptions();
    assert.equal(contexts.length, 2);
    assert.equal(contexts[1].menuId, 'ready-menu');
    assert.deepEqual(clone(contexts[1].tableChildAuth), f.control.TableChildAuth);
});

test('concurrent selected lookups share a failure, keep the Id and allow a subsequent retry', async () => {
    const f = editor('outside'); f.control.ModelValue = { Id: 'outside', Name: 'outside' };
    let reject, calls = 0;
    Object.assign(f.control.DiyCommon, { MergeResolvedFieldOptions: mergeResolvedOptions,
        ResolveFieldsSelectedData: ([projection]) => {
            if (++calls === 1) return new Promise((_resolve, fail) => { reject = fail; });
            projection._SelectedOptionLabels = [{ Id: 'outside', Name: 'Recovered label' }];
            return Promise.resolve();
        } });
    const first = f.control.HydrateSelectedOptions(), duplicate = f.control.HydrateSelectedOptions();
    reject(new Error('offline')); await Promise.all([first, duplicate]);
    assert.equal(f.control.ModelValue.Name, 'outside');
    await f.control.HydrateSelectedOptions();
    assert.equal(calls, 2);
    assert.equal(f.control.ModelValue.Name, 'Recovered label');
    assert.equal(f.form.Department, 'outside'); assert.deepEqual(f.emissions, []);
});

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
