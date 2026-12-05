import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { beginFormContentLoad, cancelFormContentLoad } from '../src/views/form-engine/form-content-load.js';
import { standardFormMetadataContext } from '../src/views/form-engine/form-metadata-cache.js';
import { listFormOpenMatches, makeListFormOpen } from '../src/views/form-engine/form-list-preview.js';

const source = fs.readFileSync(new URL('../src/views/form-engine/diy-form.vue', import.meta.url), 'utf8');
const method = source.slice(source.indexOf('GetAllData(param, callback) {'), source.indexOf('async GetAllDataAfter(')).trim();
const layoutMethods = source.slice(source.indexOf('PrepareListFormLayout(open) {'), source.indexOf('MatchesListFormOpen(context) {')).trim();
const formLayoutMethods = new Function(`return ({${layoutMethods}});`)();
const createGetAllData = (openMciLoading, cache) => new Function('beginFormContentLoad', 'openMciLoading', 'formTrace', '_',
    'standardFormMetadataContext', 'formMetadataCache', `return ({ ${method} }).GetAllData;`)(
    beginFormContentLoad, openMciLoading, () => {}, { sortBy: x => x }, standardFormMetadataContext, cache);

function fixture() {
    const calls = [], loaders = [], callbacks = [];
    const vm = {
        ...formLayoutMethods,
        TableId: 'table', TableName: 'Business', TableRowId: 'row-1', SysMenuId: 'menu',
        FormMode: 'View', LoadMode: 'Dialog', ApiReplace: {}, FixedTabs: [], renderedTabs: new Set(), currentTabIndex: 0,
        $el: {}, DiyApi: { GetDiyTableModel: '/table', GetDiyField: '/fields' },
        DiyCommon: {
            GetApiBase: () => 'https://api.example.test', GetOsClient: () => 'tenant',
            IsNull: value => value === undefined || value === null || value === '',
            Result: result => result?.Code === 1,
            DiyTableStrToJson() {}, Base64DecodeDiyTable() {}, DiyFieldConfigStrToJson() {}, Base64DecodeDiyField() {},
            PostAll: (params, success, failure) => calls.push({ params, success, failure })
        },
        $loading(options) { const handle = { options, closed: false, close() { this.closed = true; } }; loaders.push(handle); return handle; }
    };
    vm.GetAllData = createGetAllData(vm.$loading.bind(vm)).bind(vm);
    const start = () => vm.GetAllData(true, value => callbacks.push(value));
    return { vm, calls, loaders, callbacks, start };
}

test('actual form metadata denial releases the current instance loader and presents a recoverable error', async () => {
    const f = fixture(); f.start();
    assert.equal(f.loaders[0].options.target, f.vm.$el, 'a same-table sibling must not receive this form loading');
    await f.calls[0].success([{ Code: 0, Msg: '当前记录不可读取' }, { Code: 1, Data: [] }]);
    assert.equal(f.loaders[0].closed, true);
    assert.equal(f.vm.GetDiyTableRowModelFinish, false);
    assert.equal(f.vm.FormLoadError, '当前记录不可读取');
    assert.deepEqual(f.callbacks, [false], 'parent action loading must also stop after failure');
});

test('actual form transport rejection stops skeleton, keeps input and allows a fresh retry', () => {
    const f = fixture(); f.vm.FormDiyTableModel = { Name: '未提交内容' }; f.start();
    assert.equal(typeof f.calls[0].failure, 'function', 'transport rejection needs an owned completion callback');
    f.calls[0].failure(new Error('网络暂时不可达'));
    assert.equal(f.loaders[0].closed, true);
    assert.equal(f.vm.FormLoadError, '网络暂时不可达');
    assert.equal(f.vm.FormDiyTableModel.Name, '未提交内容');
    f.start();
    assert.equal(f.vm.FormLoadError, '');
    assert.equal(f.vm.GetDiyTableRowModelFinish, false);
});

test('an old metadata callback cannot fail the newly opened record or stop its busy callback', async () => {
    const f = fixture(); f.start(); f.vm.TableRowId = 'row-2'; f.start();
    await f.calls[0].success([{ Code: 0, Msg: '旧响应' }, { Code: 0 }]);
    assert.equal(f.vm.FormLoadError, '');
    assert.deepEqual(f.callbacks, []);
    assert.equal(f.loaders[0].closed, true);
    assert.equal(f.loaders[1].closed, false);
    f.calls[1].failure?.(new Error('当前响应'));
});

test('row read failure is not converted to an empty successfully loaded record', async () => {
    const f = fixture(); f.vm.DiyCommon.PostAsync = async () => ({ Code: 0, Msg: '记录已不可用' });
    f.vm.GetAllDataAfter = async () => assert.fail('denied record must not enter data/V8 initialization');
    f.start();
    await f.calls[0].success([{ Code: 1, Data: { Name: 'Business', Tabs: [], ApiReplace: {} } }, { Code: 1, Data: [] }]);
    assert.equal(f.vm.GetDiyTableRowModelFinish, false);
    assert.equal(f.vm.FormLoadError, '记录已不可用');
    assert.deepEqual(f.callbacks, [false]);
});

function warmFixture() {
    const f = fixture();
    const detailCalls = [];
    const invalidated = [];
    const events = [];
    const painted = [];
    const vm = f.vm;
    Object.assign(vm, {
        DiyCommon: {
            ...vm.DiyCommon,
            getToken: () => 'session',
            PostAsync: (url, data, _callback, _error, _format, options) =>
                new Promise(resolve => detailCalls.push({ url, data, resolve, signal: options.signal })),
            EnsureFieldProperties() {},
            SetFieldsData() {},
            ResolveFieldsSelectedData() {}
        },
        GetCurrentUser: { Id: 'reader' },
        DefaultValues: {},
        FormData: {},
        FormDiyTableModel: { Id: 'old', Obsolete: 'old value' },
        DiyFieldList: [],
        $emit: (event, value) => events.push({ event, value }),
        $nextTick: callback => Promise.resolve().then(callback),
        GetAllDataAfter: async (_fields, data, notify) => {
            painted.push(data);
            Object.assign(vm.FormDiyTableModel, data);
            vm.GetDiyTableRowModelFinish = true;
            notify({ CurrentRowModel: data });
        },
        GetShowTabs: () => [],
        RefreshDiyFieldRuntimeState() {}
    });
    const context = standardFormMetadataContext(vm);
    const metadata = {
        table: { Code: 1, Data: { Id: 'table', Name: 'Business', Tabs: [{ Id: 'main', Name: '基本信息' }], ApiReplace: {} } },
        fields: { Code: 1, Data: [{ Name: 'Name', Label: '名称', Component: 'Text', Visible: 1 }] },
        menu: { Code: 1, Data: { Id: 'menu' } }
    };
    vm.ListFormOpen = makeListFormOpen(context, metadata, 'row-1', { Id: 'row-1', Name: '列表名称' });
    vm.MatchesListFormOpen = candidate => listFormOpenMatches(vm.ListFormOpen, candidate, vm.TableRowId);
    vm.GetAllData = createGetAllData(vm.$loading.bind(vm), { invalidate: value => invalidated.push(value.key) }).bind(vm);
    return { ...f, detailCalls, invalidated, events, painted };
}

test('warm open uses its metadata and the form receives only the fresh full record', async () => {
    const f = warmFixture();
    f.vm._preparedListFormLayout = f.vm.PrepareListFormLayout(f.vm.ListFormOpen);
    const firstFields = f.vm.DiyFieldList;
    assert.equal(f.vm.FieldActiveTab, 'main');
    assert.deepEqual([...f.vm.renderedTabs], ['main']);
    assert.equal(f.vm.ListFormOpen.preview.values.Name, '列表名称');
    assert.equal(f.vm.FormDiyTableModel.Name, undefined, 'preview values stay outside the writable model');
    assert.equal(f.detailCalls.length, 0);
    f.vm.GetAllData(true);
    assert.equal(f.vm.DiyFieldList, firstFields, 'the mounted layout is used to load the record');
    assert.equal(f.vm.ListFormOpen.preview.title, '列表名称');
    assert.equal(f.loaders.length, 0);
    assert.equal(f.calls.length, 0);
    assert.equal(f.vm.GetDiyTableRowModelFinish, false);
    assert.deepEqual(f.painted, []);
    assert.equal(f.detailCalls.length, 1);
    assert.equal(f.detailCalls[0].url, '/api/FormEngine/GetFormData-business');
    assert.equal(f.detailCalls[0].data._SysMenuId, 'menu');
    f.detailCalls[0].resolve({ Code: 1, Data: { Id: 'row-1', Name: '最新名称', DetailOnly: 0 } });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(f.painted, [{ Id: 'row-1', Name: '最新名称', DetailOnly: 0 }]);
    assert.deepEqual(f.vm.FormDiyTableModel, f.painted[0]);
    assert.equal(f.vm.DiyFieldList, firstFields, 'the detailed result uses the same field objects');
    assert.equal(f.events.filter(event => event.event === 'CallbackSetFormData').length, 1);
    f.vm.GetAllData(true);
    assert.equal(f.calls.length, 1, 'explicit refresh must read the metadata again');
});

test('a denied fresh read clears the warm presentation and permits a cold retry', async () => {
    const f = warmFixture();
    f.start();
    f.detailCalls[0].resolve({ Code: 0, Msg: '拒绝访问' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.vm.GetDiyTableRowModelFinish, false);
    assert.equal(f.vm.FormLoadError, '拒绝访问');
    assert.deepEqual(f.painted, []);
    assert.deepEqual(f.callbacks, [false]);
    assert.deepEqual(f.events.map(event => event.event), ['CallbackFormLoadFailed']);
    assert.equal(f.invalidated.length, 1);
    f.start();
    assert.equal(f.calls.length, 1);
});

test('a slow warm detail response cannot paint a different record', async () => {
    const f = warmFixture();
    f.start();
    f.vm.TableRowId = 'row-2';
    f.start();
    assert.equal(f.detailCalls[0].signal.aborted, true);
    f.detailCalls[0].resolve({ Code: 1, Data: { Id: 'row-1', Name: '旧记录' } });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(f.events, []);
    assert.deepEqual(f.painted, []);
    assert.equal(f.calls.length, 1);
});

test('closing the form aborts the outstanding detail and drops a late result', async () => {
    const f = warmFixture();
    f.start();
    cancelFormContentLoad(f.vm);
    assert.equal(f.detailCalls[0].signal.aborted, true);
    assert.equal(f.vm._formContentAbortController, null);
    f.detailCalls[0].resolve({ Code: 1, Data: { Id: 'row-1', Name: '关闭后的详情' } });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(f.painted, []);
    assert.deepEqual(f.callbacks, []);
});

test('warm initialization rejects a detail response carrying another row id', async () => {
    const f = warmFixture();
    f.start();
    f.detailCalls[0].resolve({ Code: 1, Data: { Id: 'other-row' } });
    await new Promise(resolve => setImmediate(resolve));
    assert.match(f.vm.FormLoadError, /详情响应与当前记录不一致/);
    assert.deepEqual(f.painted, []);
    assert.deepEqual(f.callbacks, [false]);
});

test('generation invalidation and tenant switches make late failures harmless, without inventing ready', () => {
    const vm = { FormLoadGeneration: 0, TableId: 'table', DiyCommon: { GetOsClient: () => 'one' } };
    const events = [];
    const request = beginFormContentLoad(vm, x => events.push(x));
    vm.DiyCommon.GetOsClient = () => 'two'; request.fail('old tenant');
    assert.equal(vm.FormLoadError, ''); assert.deepEqual(events, []);
    const current = beginFormContentLoad(vm, x => events.push(x)); current.fail('失败'); current.fail('重复');
    assert.equal(vm.FormLoadError, '失败'); assert.deepEqual(events, [false]);
    const canceled = beginFormContentLoad(vm); vm.FormLoadGeneration += 1; canceled.fail('已关闭');
    assert.equal(vm.FormLoadError, ''); assert.equal(vm.GetDiyTableRowModelFinish, false);
});

test('session and parent delegation changes also discard the previous loading result', () => {
    for (const mutate of [vm => vm.GetCurrentUser.Id = 'second', vm => vm.diyStore.Token = 'second-session', vm => vm.TableChildAuth.ParentTableRowId = 'second-parent']) {
        const vm = { GetCurrentUser: { Id: 'first' }, diyStore: { Token: 'first-session' }, TableChildAuth: { ParentTableRowId: 'first-parent' } };
        const request = beginFormContentLoad(vm);
        mutate(vm); request.fail('previous context');
        assert.equal(request.current(), false);
        assert.equal(vm.FormLoadError, '');
    }
});

test('native token renewal in the same session keeps a healthy form request current', () => {
    const vm = { GetCurrentUser: { Id: 'user' }, diyStore: { Token: 'first' }, DiyCommon: { GetOsClient: () => 'tenant', DecodeJwtPayload: () => ({ UserId: 'user', OsClient: 'tenant', MicroiSessionId: 'session' }) } };
    const request = beginFormContentLoad(vm);
    vm.diyStore.Token = 'renewed';
    assert.equal(request.current(), true);
    vm.DiyCommon.DecodeJwtPayload = () => ({ UserId: 'user', OsClient: 'tenant', MicroiSessionId: 'another-session' });
    assert.equal(request.current(), false);
});
