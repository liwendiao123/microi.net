import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { beginFormContentLoad } from '../src/views/form-engine/form-content-load.js';

const source = fs.readFileSync(new URL('../src/views/form-engine/diy-form.vue', import.meta.url), 'utf8');
function actualMethod(start, end, globals = {}) {
    const body = source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start))).trim();
    return new Function(...Object.keys(globals), `return ({ ${body} })[${JSON.stringify(start.match(/(?:async )?(\w+)\(/)[1])}];`)(...Object.values(globals));
}
const after = actualMethod('async GetAllDataAfter(', 'CommonV8CodeChange(');
const prepareFields = actualMethod('PrepareFormFieldMetadata(fields) {', 'MatchesListFormOpen(context) {');
const prepareTable = actualMethod('ApplyFormTableMetadata(table) {', 'PrepareFormFieldMetadata(fields) {');
const template = actualMethod('async RunFieldTemplateEngine(', 'GetV8(field)');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const isNull = value => value === undefined || value === null || value === '';

function dataFixture() {
    const ticks = [], events = [];
    const vm = {
        TableId: 'table', TableRowId: 'old', FormDiyTableModel: { Name: 'original' },
        PrepareFormFieldMetadata: prepareFields,
        DiyCommon: { IsNull: isNull, GetOsClient: () => 'tenant', DiyFieldConfigStrToJson() {}, Base64DecodeDiyField() {}, DefaultFieldNames: ['Id'] },
        DiyFieldStrToJson() {}, $nextTick: fn => ticks.push(fn), StartProgressiveTabRender: () => events.push('render'),
        RunFieldTemplateEngine: template, SetV8DefaultValue(v8) { v8.signal = () => events.push('hook'); }, GetColValue: () => 'fallback'
    };
    return { vm, ticks, events };
}
const field = () => ({ Name: 'Name', Label: '名称', V8TmpEngineForm: 'V8.signal(); V8.Result="正常模板";', Config: {} });

test('actual GetAllDataAfter awaits templates and cancellation cannot write a result into a new form', async () => {
    const f = dataFixture(), gate = deferred();
    f.vm.RunFieldTemplateEngine = () => gate.promise;
    const request = beginFormContentLoad(f.vm);
    const work = after.call(f.vm, { Data: [field()] }, { Id: 'old' }, () => f.events.push('data'), request.current);
    try {
        await Promise.resolve(); await Promise.resolve();
        assert.equal(f.vm.GetDiyTableRowModelFinish, false, 'pending template is not a ready form');
        f.vm.FormLoadGeneration += 1;
        f.vm.FormDiyTableModel = { Name: 'new record' };
    } finally { gate.resolve('late old template'); await work; }
    assert.deepEqual(f.vm.FormDiyTableModel, { Name: 'new record' });
    assert.equal(f.vm.GetDiyTableRowModelFinish, false);
    for (const tick of f.ticks) await tick();
    assert.deepEqual(f.events, []);
});

test('template V8 cannot start after its InitV8Code await crosses tenant or reopen generation', async () => {
    for (const switchContext of [vm => { vm.DiyCommon.GetOsClient = () => 'another'; }, vm => { vm.FormLoadGeneration += 1; }]) {
        const f = dataFixture(), gate = deferred();
        f.vm.DiyCommon.InitV8Code = () => gate.promise;
        const request = beginFormContentLoad(f.vm);
        const work = template.call(f.vm, field(), f.vm.FormDiyTableModel, request.current);
        switchContext(f.vm); gate.resolve({});
        await work;
        assert.deepEqual(f.events, [], 'late context must not start a template hook');
    }
});

test('a template already executing may finish its own JS but its late return is not accepted as current', async () => {
    const f = dataFixture(), gate = deferred(), entered = deferred();
    f.vm.DiyCommon.InitV8Code = async () => ({});
    f.vm.SetV8DefaultValue = v8 => { v8.wait = () => { entered.resolve(); return gate.promise; }; };
    const request = beginFormContentLoad(f.vm);
    const work = template.call(f.vm, { ...field(), V8TmpEngineForm: 'await V8.wait(); V8.Result="late";' }, f.vm.FormDiyTableModel, request.current);
    await entered.promise; f.vm.FormLoadGeneration += 1; gate.resolve();
    assert.equal(await work, undefined);
});

test('normal template rendering, audit field copy and the ready callback still complete once', async () => {
    const f = dataFixture();
    f.vm.DiyCommon.InitV8Code = async () => ({});
    const request = beginFormContentLoad(f.vm);
    await after.call(f.vm, { Data: [field()] }, { Id: 'record' }, () => f.events.push('data'), request.current);
    for (const tick of f.ticks) await tick();
    assert.equal(f.vm.FormDiyTableModel.Name_TmpEngineResult, '正常模板');
    assert.equal(f.vm.FormDiyTableModel.Id, 'record');
    assert.equal(f.vm.GetDiyTableRowModelFinish, true);
    assert.deepEqual(f.events, ['hook', 'data', 'render']);
});

test('queued metadata callbacks and progressive render are discarded after a form is reopened', async () => {
    const f = dataFixture(), request = beginFormContentLoad(f.vm);
    await after.call(f.vm, { Data: [] }, { Id: 'old' }, () => f.events.push('data'), request.current);
    f.vm.FormLoadGeneration += 1;
    for (const tick of f.ticks) await tick();
    assert.deepEqual(f.events, []);
});

test('legacy template and metadata callers without a load guard retain their normal behavior', async () => {
    const f = dataFixture();
    f.vm.DiyCommon.InitV8Code = async () => ({});
    await after.call(f.vm, { Data: [field()] }, { Id: 'record' }, () => f.events.push('data'));
    for (const tick of f.ticks) await tick();
    assert.equal(f.vm.FormDiyTableModel.Name_TmpEngineResult, '正常模板');
    assert.equal(f.vm.GetDiyTableRowModelFinish, true);
    assert.deepEqual(f.events, ['hook', 'data', 'render']);
});

function pipelineFixture(inFormCode) {
    const ticks = [], initGates = [], events = [], calls = [];
    let success;
    const vm = {
        TableId: 'table', TableName: 'Business', TableRowId: 'record', SysMenuId: 'menu',
        FormMode: 'Add', LoadMode: 'Dialog', ApiReplace: {}, FixedTabs: [], renderedTabs: new Set(), currentTabIndex: 0,
        ApplyFormTableMetadata: prepareTable,
        DefaultValues: {}, FormData: {}, DiyFieldList: [], FormDiyTableModel: {}, IsFirstLoadForm: true,
        DiyApi: { GetDiyTableModel: '/table', GetDiyField: '/fields' }, $el: {},
        DiyCommon: {
            IsNull: isNull, GetOsClient: () => 'tenant', Result: result => result?.Code === 1,
            DiyTableStrToJson() {}, Base64DecodeDiyTable() {}, EnsureFieldProperties() {}, SetFieldsData() {}, ResolveFieldsSelectedData() {},
            PostAll: (_params, fn) => { success = fn; },
            InitV8Code: () => { const gate = deferred(); initGates.push(gate); return gate.promise; }
        },
        $nextTick: fn => ticks.push(fn), $emit() {}, GetShowTabs: () => [], RefreshDiyFieldRuntimeState() {},
        SetV8DefaultValue(v8) { v8.signal = () => events.push('in-form'); },
        async GetAllDataAfter() { this.GetDiyTableRowModelFinish = true; }
    };
    const get = actualMethod('GetAllData(param, callback) {', 'async GetAllDataAfter(', {
        beginFormContentLoad, openMciLoading: () => ({ close() {} }), formTrace() {}, _: { sortBy: x => x }
    });
    async function start() {
        get.call(vm, true, value => calls.push(value));
        await success([{ Code: 1, Data: { Name: 'Business', Tabs: [], ApiReplace: {}, InFormV8: inFormCode } }, { Code: 1, Data: [] }]);
        const pending = [];
        while (ticks.length) { const work = ticks.shift()(); if (work?.then) pending.push(work); }
        return pending;
    }
    return { vm, initGates, events, calls, start };
}

test('deferred InFormV8 initialization cannot run after closing the form', async () => {
    const f = pipelineFixture('V8.signal();'), pending = await f.start();
    assert.equal(f.initGates.length, 2);
    f.vm.FormLoadGeneration += 1;
    f.initGates.forEach(gate => gate.resolve({})); await Promise.all(pending);
    assert.deepEqual(f.events, []);
    assert.deepEqual(f.calls, []);
    assert.equal(f.vm.IsFirstLoadForm, true);
});

test('final callback after InitV8Code cannot report old ready data into a changed tenant', async () => {
    const f = pipelineFixture(''), pending = await f.start();
    assert.equal(f.initGates.length, 1);
    f.vm.DiyCommon.GetOsClient = () => 'another-tenant';
    f.initGates.forEach(gate => gate.resolve({})); await Promise.all(pending);
    assert.deepEqual(f.calls, []);
});

test('normal InFormV8 and final completion callback retain their order and run once', async () => {
    const f = pipelineFixture('V8.signal();'), pending = await f.start();
    f.initGates.forEach(gate => gate.resolve({})); await Promise.all(pending);
    assert.deepEqual(f.events, ['in-form']);
    assert.equal(f.calls.length, 1);
    assert.equal(f.vm.IsFirstLoadForm, false);
});

test('an already running InFormV8 cannot mark a reopened form initialized after its await', async () => {
    const f = pipelineFixture('await V8.wait(); V8.signal();'), wait = deferred(), entered = deferred();
    f.vm.SetV8DefaultValue = v8 => {
        v8.wait = () => { entered.resolve(); return wait.promise; };
        v8.signal = () => f.events.push('already-running-hook');
    };
    const pending = await f.start();
    f.initGates.forEach(gate => gate.resolve({}));
    await entered.promise;
    f.vm.FormLoadGeneration += 1;
    wait.resolve(); await Promise.all(pending);
    // 用户已经启动的任意 JS 不强行中断；平台不能据其迟到完成修改新表单的初始化状态。
    assert.deepEqual(f.events, ['already-running-hook']);
    assert.equal(f.vm.IsFirstLoadForm, true);
});
