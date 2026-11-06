import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { beginFormContentLoad } from '../src/views/form-engine/form-content-load.js';

const source = fs.readFileSync(new URL('../src/views/form-engine/diy-form.vue', import.meta.url), 'utf8');
const method = source.slice(source.indexOf('GetAllData(param, callback) {'), source.indexOf('async GetAllDataAfter(')).trim();
const createGetAllData = openMciLoading => new Function('beginFormContentLoad', 'openMciLoading', 'formTrace', '_', `return ({ ${method} }).GetAllData;`)(beginFormContentLoad, openMciLoading, () => {}, { sortBy: x => x });

function fixture() {
    const calls = [], loaders = [], callbacks = [];
    const vm = {
        TableId: 'table', TableName: 'Business', TableRowId: 'row-1', SysMenuId: 'menu',
        FormMode: 'View', LoadMode: 'Dialog', ApiReplace: {}, FixedTabs: [], renderedTabs: new Set(),
        $el: {}, DiyApi: { GetDiyTableModel: '/table', GetDiyField: '/fields' },
        DiyCommon: {
            GetApiBase: () => 'https://api.example.test', GetOsClient: () => 'tenant',
            IsNull: value => value === undefined || value === null || value === '',
            Result: result => result?.Code === 1,
            DiyTableStrToJson() {}, Base64DecodeDiyTable() {},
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
