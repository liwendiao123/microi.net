import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from '@vue/compiler-sfc';
import { compile } from '@vue/compiler-dom';
import * as Vue from 'vue';

const sourceUrl = path => new URL('../src/' + path, import.meta.url);
const read = path => readFileSync(sourceUrl(path), 'utf8');
const stripImports = source => source.replace(/^import\s+(?:[\s\S]*?\s+from\s+)?["'][^"']+["'];?\r?\n/gm, '');

// 执行仓库中的实际组件方法；只替换网络与无关组件，避免复制一套权限实现自证。
async function loadOptions(path, extra = {}) {
    const source = read(path);
    const script = path.endsWith('.vue') ? parse(source).descriptor.script.content : source;
    const bindings = { ...Vue, WorkflowResultDialog: {}, ...extra };
    const imports = [...script.matchAll(/^import\s+\{([^}]+)\}\s+from\s+["']([^"']+)["'];?/gm)];
    for (const [, names, specifier] of imports) {
        const target = specifier.startsWith('@/') ? sourceUrl(specifier.slice(2)) : new URL(specifier, sourceUrl(path));
        const imported = /workflow-field-permissions|form-open-mode/.test(specifier) && existsSync(target)
            ? await import(target.href) : {};
        for (const entry of names.split(',')) {
            const [name, alias] = entry.trim().split(/\s+as\s+/);
            if (!name) continue;
            bindings[alias || name] ??= imported[name] || {};
        }
    }
    const body = stripImports(script).replace('export default', 'return');
    return new Function('bindings', `with (bindings) { ${body} }`)(bindings);
}

const config = [
    { Name: 'Code', Display: true, Edit: false },
    { Name: 'Engineer', Display: true, Edit: true },
    { Name: 'PrivateNote', Display: false, Edit: false }
];
const permissionKeys = payload => ({
    enabled: payload.CurrentFieldsConfigEnabled,
    showFields: payload.CurrentShowFields,
    readonlyFields: payload.CurrentReadonlyFields,
    hideFields: payload.CurrentHideFields
});
const expected = { enabled: true, showFields: ['Code', 'Engineer'], readonlyFields: ['Code', 'PrivateNote'], hideFields: ['PrivateNote'] };

function renderFormTag(tag, values) {
    const compiled = compile(tag.replace(/\s+v-(?:if|else-if|else)(?:="[^"]*")?/g, ''), { mode: 'function' });
    const render = new Function('Vue', compiled.code)({ ...Vue, resolveComponent: name => name, withDirectives: vnode => vnode });
    const context = new Proxy(values, {
        has: (_target, name) => !String(name).startsWith('_') && name !== 'undefined',
        get(target, name) {
            if (name === Symbol.unscopables) return undefined;
            if (name in target) return target[name];
            if (name === 'IsFormTopBannerHidden') return () => false;
            return undefined;
        }
    });
    return render(context, []);
}

async function handlerFixture(raw = JSON.stringify(config), deferred = false) {
    const options = await loadOptions('views/workflow/wf-work-handler.vue');
    const pending = [], events = [], callbacks = [];
    const current = Vue.reactive({
        ...options.data(),
        $refs: {},
        $nextTick: callback => { callback?.(); },
        $emit: (event, payload) => events.push({ event, payload }),
        DiyCommon: {
            IsNull: value => value === null || value === undefined || value === '',
            Result: result => result.Code === 1,
            Tips() {},
            Post(url, body, callback) {
                const response = url.endsWith('NewGuid') ? { Code: 1, Data: 'row-new' }
                    : { Code: 1, Data: { Id: body.NodeId || 'node-start', FieldsConfig: raw, NodeType: 'Approve' } };
                const release = () => callback(response);
                if (deferred) pending.push({ url, body, release }); else release();
            }
        }
    });
    for (const [name, fn] of Object.entries(options.methods)) current[name] = fn.bind(current);
    return { current, pending, events, callbacks, callback: payload => callbacks.push(payload) };
}
const sendParam = node => ({ CurrentFlowDesignId: 'design', CurrentNodeId: node || 'node-review', CurrentFlowId: 'flow', CurrentTableId: 'table', CurrentTableRowId: 'row', CurrentWorkModel: {}, OpenFormMode: 'Edit' });

for (const mode of ['InitStartWork', 'InitSendWork']) {
    test(`${mode} 把真实节点字段配置解析并传给调用表单`, async () => {
        const fixture = await handlerFixture();
        fixture.current[mode](sendParam(), fixture.callback);
        assert.equal(fixture.callbacks.length, 1);
        assert.deepEqual(permissionKeys(fixture.callbacks[0]), expected);
        assert.deepEqual(fixture.current.CurrentHideFields, ['PrivateNote']);
    });
    test(`${mode} 配置全部不可见时不能把空白名单解释为全部可见`, async () => {
        const fixture = await handlerFixture(JSON.stringify(config.map(field => ({ ...field, Display: false }))));
        fixture.current[mode](sendParam(), fixture.callback);
        assert.equal(fixture.callbacks[0].CurrentFieldsConfigEnabled, true);
        assert.deepEqual(fixture.callbacks[0].CurrentShowFields, []);
    });
}

test('节点配置兼容空值，显式空数组保持空白名单，并正确解析序列化布尔值', async () => {
    const { parseWorkflowFieldPermissions } = await import(sourceUrl('utils/workflow-field-permissions.js'));
    for (const raw of [undefined, null, '']) assert.equal(parseWorkflowFieldPermissions(raw).enabled, false);
    assert.deepEqual(parseWorkflowFieldPermissions('[]'), { enabled: true, showFields: [], readonlyFields: [], hideFields: [] });
    const actual = parseWorkflowFieldPermissions(JSON.stringify([
        { Name: 'Off', Display: 'false', Edit: '0' },
        { Name: 'On', Display: 'true', Edit: '1' },
        { Name: 'Numeric', Display: 1, Edit: 0 }
    ]));
    assert.equal(actual.enabled, true);
    assert.deepEqual(actual.showFields, ['On', 'Numeric']);
    assert.deepEqual(actual.hideFields, ['Off']);
    assert.deepEqual(actual.readonlyFields, ['Off', 'Numeric']);
});

test('旧版节点保存的字符串 null 按未配置兼容，不能误判成全部隐藏', async () => {
    const { parseWorkflowFieldPermissions } = await import(sourceUrl('utils/workflow-field-permissions.js'));
    assert.deepEqual(parseWorkflowFieldPermissions('null'), { enabled: false, showFields: [], readonlyFields: [], hideFields: [] });
    const fixture = await handlerFixture('null');
    fixture.current.InitSendWork(sendParam(), fixture.callback);
    assert.deepEqual(permissionKeys(fixture.callbacks[0]), { enabled: false, showFields: [], readonlyFields: [], hideFields: [] });
});

test('后打开节点先返回时，旧节点响应不能覆盖当前节点和字段权限', async () => {
    const fixture = await handlerFixture(JSON.stringify(config), true);
    fixture.current.InitSendWork(sendParam('old'), fixture.callback);
    fixture.current.InitSendWork(sendParam('new'), fixture.callback);
    fixture.pending[1].release();
    fixture.pending[0].release();
    assert.equal(fixture.current.CurrentNodeModel.Id, 'new');
    assert.equal(fixture.callbacks.length, 1);
    assert.deepEqual(permissionKeys(fixture.callbacks[0]), expected);
});

test('四个真实 DiyForm 模板分支都把节点白名单与只读列表传到字段表单', () => {
    const source = read('views/form-engine/diy-form-full.vue');
    const template = parse(source).descriptor.template.content;
    const tags = [...template.matchAll(/<DiyForm\b[\s\S]*?\/>/g)].map(match => match[0]);
    assert.equal(tags.length, 4, 'Page、Dialog、Drawer 和预览均需复核');
    const values = { WorkflowShowFields: ['Code'], WorkflowReadonlyFields: ['Code'], WorkflowFieldsRestricted: true };
    for (const [index, tag] of tags.entries()) {
        // 编译原标签的真实绑定表达式，再检查传给子组件的 VNode props。
        const vnode = renderFormTag(tag, values);
        assert.deepEqual(vnode.props.ShowFields, ['Code'], `分支 ${index + 1} 漏传可见字段`);
        assert.deepEqual(vnode.props.ReadonlyFields, ['Code'], `分支 ${index + 1} 漏传只读字段`);
        assert.equal(vnode.props.ShowFieldsEnabled, true, `分支 ${index + 1} 漏传白名单启用标记`);
    }
});

async function parentFixture() {
    const workflow = await loadOptions('views/form-engine/mixins/diy-form-full-workflow.mixin.js');
    const state = await loadOptions('views/form-engine/mixins/diy-form-full-state.mixin.js');
    const callbacks = [];
    const handler = {
        InitStartWork(param, callback) { callbacks.push({ param, callback }); },
        InitSendWork(param, callback) { callbacks.push({ param, callback }); }
    };
    const current = Vue.reactive({
        ...state.data(),
        TableId: 'table', TableRowId: 'row', SysMenuId: 'menu', FormMode: 'Edit',
        FieldFormHideFields: ['ExistingHidden'],
        diyStore: { IsPhoneView: false },
        $refs: { formRightPanel: { $refs: { refWfWorkHandler: handler } } },
        $nextTick: callback => callback?.(),
        DiyCommon: {
            IsNull: value => value === undefined || value === null || value === '',
            GetApiBase: () => 'https://fixture.example', GetOsClient: () => 'fixture',
            Tips() {}
        }
    });
    for (const [name, fn] of Object.entries(workflow.methods)) current[name] = fn.bind(current);
    return { current, callbacks };
}
const payload = {
    CurrentFieldsConfigEnabled: true,
    CurrentShowFields: ['Code', 'Engineer'],
    CurrentReadonlyFields: ['Code'], CurrentHideFields: ['PrivateNote']
};

for (const WorkType of ['StartWork', 'DoWork']) {
    test(`${WorkType} 初始化直接回调真正更新表单权限状态`, async () => {
        const fixture = await parentFixture();
        fixture.current.InitWorkFlow({ WorkType, FlowDesignId: 'design', CurrentNodeId: 'node', FormMode: 'Edit' });
        assert.equal(fixture.callbacks.length, 1);
        fixture.callbacks[0].callback(payload);
        assert.deepEqual(fixture.current.WorkflowShowFields, ['Code', 'Engineer']);
        assert.deepEqual(fixture.current.WorkflowReadonlyFields, ['Code']);
        assert.equal(fixture.current.WorkflowFieldsRestricted, true);
        assert.ok(fixture.current.FieldFormHideFields.includes('ExistingHidden'), '节点不能清除调用方隐藏条件');
    });
}

test('切节点后晚返回的 InitWorkFlow 回调不能覆盖新节点权限', async () => {
    const fixture = await parentFixture();
    fixture.current.InitWorkFlow({ WorkType: 'DoWork', FlowDesignId: 'design', CurrentNodeId: 'old' });
    fixture.current.InitWorkFlow({ WorkType: 'DoWork', FlowDesignId: 'design', CurrentNodeId: 'new' });
    fixture.callbacks[1].callback({ ...payload, CurrentShowFields: ['NewField'] });
    fixture.callbacks[0].callback({ ...payload, CurrentShowFields: ['OldField'] });
    assert.deepEqual(fixture.current.WorkflowShowFields, ['NewField']);
});

test('普通表单 Init 清除上一次审批权限并作废在途节点回调', async () => {
    const fixture = await parentFixture();
    const options = await loadOptions('views/form-engine/diy-form-full.vue');
    fixture.current.InitWorkFlow({ WorkType: 'DoWork', FlowDesignId: 'design', CurrentNodeId: 'old' });
    fixture.callbacks[0].callback(payload);
    // 普通 Init 的下一帧是菜单网络读取，留给该分支自己的回归；此处验证首帧重置边界。
    fixture.current.$nextTick = () => {};
    options.methods.Init.call(fixture.current, { TableId: 'other-table', Id: 'other-row', FormMode: 'Edit', HideFields: ['OrdinaryHidden'] });
    assert.equal(fixture.current.WorkflowFieldsRestricted, false);
    assert.deepEqual(fixture.current.WorkflowShowFields, []);
    assert.deepEqual(fixture.current.WorkflowReadonlyFields, []);
    assert.deepEqual(fixture.current.FieldFormHideFields, ['OrdinaryHidden']);
    fixture.callbacks[0].callback(payload);
    assert.equal(fixture.current.WorkflowFieldsRestricted, false);
    assert.deepEqual(fixture.current.WorkflowShowFields, []);
});

async function watchFieldFormOverlay(current) {
    const state = await loadOptions('views/form-engine/mixins/diy-form-full-state.mixin.js');
    const overlay = Vue.computed(() => state.computed.HasFieldFormOverlay.call(current));
    Object.defineProperty(current, 'HasFieldFormOverlay', { get: () => overlay.value });
    const { handler, flush } = state.watch.HasFieldFormOverlay;
    return Vue.watch(overlay, visible => handler.call(current, visible), { flush });
}

test('异步退出 V8 等待期间保留审批限制，弹窗卸载后再重置', async () => {
    const dialog = await loadOptions('views/form-engine/mixins/diy-form-full-dialog.mixin.js');
    for (const dialogId of ['ShowFieldForm', 'ShowFieldFormDrawer']) {
        const fixture = await parentFixture();
        const current = fixture.current;
        current.InitWorkFlow({ WorkType: 'DoWork', FlowDesignId: 'design', CurrentNodeId: 'old' });
        fixture.callbacks[0].callback(payload);
        let release;
        const exit = new Promise(resolve => { release = resolve; });
        Object.assign(current, {
            ...dialog.methods,
            [dialogId]: true,
            TrackDetailClose() {}, _cancelFieldFormOpen() {},
            _cleanupDialogPopstate() {}, _cleanupDrawerPopstate() {},
            $nextTick: Vue.nextTick
        });
        const stopWatch = await watchFieldFormOverlay(current);
        current.$refs.fieldForm = { FormOutAction: () => exit, SetDiyTableRowModelFinish() {}, Clear() {} };
        const close = dialog.methods.CloseFieldFormHandler.call(current, dialogId, 'Edit', 'row', false);
        assert.equal(current[dialogId], true);
        assert.equal(current.WorkflowFieldsRestricted, true);
        assert.deepEqual(current.WorkflowShowFields, ['Code', 'Engineer']);
        fixture.callbacks[0].callback({ ...payload, CurrentShowFields: ['LateField'] });
        assert.deepEqual(current.WorkflowShowFields, ['Code', 'Engineer'], '开始关闭即应作废在途节点回调');
        release();
        await close;
        await Vue.nextTick();
        assert.equal(current[dialogId], false);
        assert.equal(current.WorkflowFieldsRestricted, false);
        assert.deepEqual(current.WorkflowShowFields, []);
        assert.deepEqual(current.WorkflowReadonlyFields, []);
        stopWatch();
    }
});

test('关闭保活菜单的弹窗或抽屉会释放记录引用，且不修改父列表', async () => {
    const dialog = await loadOptions('views/form-engine/mixins/diy-form-full-dialog.mixin.js');
    const current = Vue.reactive({
        ...dialog.methods,
        ShowFieldForm: false,
        ShowFieldFormDrawer: false,
        _cleanupDialogPopstate() {},
        _cleanupDrawerPopstate() {},
        ResetWorkflowFieldPermissions() {}
    });
    const stopWatch = await watchFieldFormOverlay(current);
    for (let index = 0; index < 120; index++) {
        const row = { Id: `row-${index}` };
        const rows = [row];
        const showOverlay = index % 2 === 0 ? 'ShowFieldForm' : 'ShowFieldFormDrawer';
        Object.assign(current, {
            _fieldFormOverlayInitToken: index, _formFullInitRequestToken: index,
            [showOverlay]: true, CurrentRowModel: row, CurrentDiyTableModel: { Id: `table-${index}` },
            DiyFieldList: [{ Name: 'Name' }], DiyTableRowList: rows, ParentV8_Data: { Form: row },
            RecordNavigatorContext: { Rows: rows }, SysMenuModel: { Id: `menu-${index}` },
            DataAppend: { row }, DraftList: [row]
        });
        await Vue.nextTick();
        current[showOverlay] = false;
        await Vue.nextTick();
        assert.deepEqual(current.CurrentRowModel, {});
        assert.deepEqual(current.CurrentDiyTableModel, {});
        assert.deepEqual(current.DiyFieldList, []);
        assert.deepEqual(current.DiyTableRowList, []);
        assert.deepEqual(current.RecordNavigatorContext, {});
        assert.deepEqual(current.SysMenuModel, {});
        assert.equal(current.ParentV8_Data, null);
        assert.deepEqual(current.DataAppend, {});
        assert.deepEqual(current.DraftList, []);
        assert.deepEqual(rows, [row]);
    }
    stopWatch();
});

test('旧弹窗卸载时保留已经开始初始化的下一次打开上下文', async () => {
    const dialog = await loadOptions('views/form-engine/mixins/diy-form-full-dialog.mixin.js');
    const current = Vue.reactive({
        ...dialog.methods,
        ShowFieldForm: true, ShowFieldFormDrawer: false,
        _fieldFormOverlayInitToken: 1, _formFullInitRequestToken: 1,
        RecordNavigatorContext: { Rows: [{ Id: 'previous' }] },
        _cleanupDialogPopstate() {},
        _cleanupDrawerPopstate() {},
        ResetWorkflowFieldPermissions() {}
    });
    const stopWatch = await watchFieldFormOverlay(current);
    current.ShowFieldForm = false;
    current._formFullInitRequestToken = 2;
    current.RecordNavigatorContext = { Rows: [{ Id: 'next' }] };
    await Vue.nextTick();
    assert.deepEqual(current.RecordNavigatorContext.Rows, [{ Id: 'next' }]);
    stopWatch();
});

test('菜单淘汰时表单外壳只释放列表引用', async () => {
    const cleanup = await loadOptions('views/form-engine/mixins/diy-form-full-cleanup.mixin.js');
    const rows = [{ Id: 'row' }];
    const current = { DiyTableRowList: rows, RecordNavigatorContext: { Rows: rows } };
    cleanup.beforeUnmount.call(current);
    assert.deepEqual(rows, [{ Id: 'row' }]);
    assert.deepEqual(current.DiyTableRowList, []);
    assert.deepEqual(current.RecordNavigatorContext, {});
});

test('字段运行态遵守空白名单、保留已有模块限制，管理员显示隐藏字段也不能越过审批限制', async () => {
    const state = await loadOptions('views/form-engine/mixins/diy-form-state.mixin.js');
    const schema = await loadOptions('views/form-engine/mixins/diy-form-schema.mixin.js');
    const designer = await loadOptions('views/form-engine/mixins/diy-form-designer.mixin.js');
    const current = Vue.reactive({
        ShowFieldsEnabled: true, ShowFields: ['Code', 'Engineer'], HideFields: [], ReadonlyFields: ['Code'],
        ShowHideField: false, GetCurrentUser: { _IsAdmin: true },
        FormMode: 'Edit', LoadMode: 'Edit', DiyTableModel: {}, diyStore: { IsPhoneView: false },
        DiyCommon: { DefaultFieldNames: [], IsNull: value => value === undefined || value === null || value === '' },
        GetModuleFieldAccess: field => ({ visible: field.Name !== 'ModuleDenied', editable: field.Name !== 'ModuleDenied' })
    });
    for (const options of [state, schema, designer]) {
        for (const [name, fn] of Object.entries(options.methods)) current[name] = fn.bind(current);
    }
    const field = Name => ({ Name, Component: 'Text', Config: {}, Visible: 1, AppVisible: 1 });
    assert.equal(current.GetBaseFieldIsShow(field('Code')), true);
    assert.equal(current.GetFieldReadOnly(field('Code')), true);
    assert.equal(current.GetFieldReadOnly(field('Engineer')), false);
    assert.equal(current.GetBaseFieldIsShow(field('PrivateNote')), false);
    current.ShowFields.push('ModuleDenied');
    assert.equal(current.GetBaseFieldIsShow(field('ModuleDenied')), false);
    assert.equal(current.GetFieldReadOnly(field('ModuleDenied')), true);
    current.ShowFields = [];
    assert.equal(current.GetBaseFieldIsShow(field('Code')), false);
    current.ShowHideField = true;
    assert.equal(current.GetBaseFieldIsShow(field('Code')), false, '隐藏字段辅助开关不能解除工作流节点限制');
    current.ShowFieldsEnabled = false;
    assert.equal(current.GetBaseFieldIsShow(field('Code')), true, '未启用节点配置保持普通表单行为');
});

test('全部隐藏的审批节点不会被不可见必填项阻断，普通表单必填校验仍生效', async () => {
    const state = await loadOptions('views/form-engine/mixins/diy-form-state.mixin.js');
    const schema = await loadOptions('views/form-engine/mixins/diy-form-schema.mixin.js');
    const data = await loadOptions('views/form-engine/mixins/diy-form-data.mixin.js');
    const messages = [], returned = [];
    const current = Vue.reactive({
        ShowFieldsEnabled: true, ShowFields: [], HideFields: [], ReadonlyFields: [],
        ShowHideField: false, GetCurrentUser: { _IsAdmin: false }, FormMode: 'Edit', LoadMode: 'Edit', DiyTableModel: {},
        DiyFieldList: [{ Name: 'Required', Label: '必填项目', NotEmpty: true, Visible: 1, Component: 'Text', Config: {} }],
        FormDiyTableModel: { Required: '' },
        $refs: { FormDiyTableModel: [{ validate: callback => callback(true) }] },
        DiyCommon: { DefaultFieldNames: [], IsNull: value => value == null || value === '', Tips: message => messages.push(message) },
        GetModuleFieldAccess: () => ({ visible: true, editable: true }), FieldIsVisible: () => true
    });
    for (const options of [state, schema]) for (const [name, fn] of Object.entries(options.methods)) current[name] = fn.bind(current);
    data.methods.GetFormDataAndCheck.call(current, value => returned.push(value));
    assert.deepEqual(returned, [{ Required: '' }]);
    assert.deepEqual(messages, []);
    current.ShowFieldsEnabled = false;
    data.methods.GetFormDataAndCheck.call(current, value => returned.push(value));
    assert.equal(returned[1], undefined);
    assert.equal(messages.length, 1);
});

for (const mode of ['InitStartWork', 'InitSendWork']) {
    test(`${mode} 坏字段配置保持空白名单，不能降级成可编辑表单`, async () => {
        const fixture = await handlerFixture('{invalid');
        fixture.current[mode](sendParam(), fixture.callback);
        assert.deepEqual(permissionKeys(fixture.callbacks[0]), { enabled: true, showFields: [], readonlyFields: [], hideFields: [] });
    });
    test(`${mode} 初始化失败不能沿用上一节点的权限`, async () => {
        const fixture = await handlerFixture();
        Object.assign(fixture.current, { CurrentNodeModel: { Id: 'old' }, CurrentShowFields: ['OldField'], CurrentReadonlyFields: ['OldField'] });
        fixture.current.DiyCommon.Post = (_url, _body, callback) => callback({ Code: 0, Msg: 'fixture denied' });
        fixture.current[mode](sendParam(), fixture.callback);
        assert.equal(fixture.callbacks.length, 0);
        assert.deepEqual(fixture.current.CurrentNodeModel, {});
        assert.deepEqual(permissionKeys(fixture.current), { enabled: true, showFields: [], readonlyFields: [], hideFields: [] });
    });
}

test('旧发起请求的第一层 Guid 响应不能在新审批请求后发起旧节点读取', async () => {
    const fixture = await handlerFixture(JSON.stringify(config), true);
    fixture.current.InitStartWork(sendParam('old'), fixture.callback);
    fixture.current.InitSendWork(sendParam('new'), fixture.callback);
    fixture.pending[1].release();
    fixture.pending[0].release();
    assert.equal(fixture.pending.length, 2, '失效的 Guid 回包不能继续请求旧开始节点');
    assert.equal(fixture.callbacks.length, 1);
    assert.equal(fixture.current.CurrentNodeModel.Id, 'new');
});

for (const mode of ['InitStartWork', 'InitSendWork']) {
    test(`专用 diy-form-wf ${mode} 从加载态到节点回调均传递空白名单开关`, async () => {
        const path = 'views/workflow/diy-form-wf.vue';
        const options = await loadOptions(path);
        const callbacks = [], initialized = [];
        const current = Vue.reactive({
            ...options.data(),
            CurrentShowFields: ['OldField'], CurrentReadonlyFields: ['OldField'],
            $nextTick: callback => callback(),
            $refs: {
                refWfWorkHandler: {
                    InitStartWork(_param, callback) { callbacks.push(callback); },
                    InitSendWork(_param, callback) { callbacks.push(callback); }
                },
                diyFormWfWork: { Init: () => initialized.push(true) }
            }
        });
        options.methods[mode].call(current, sendParam());
        assert.equal(current.CurrentFieldsConfigEnabled, true);
        assert.deepEqual(current.CurrentShowFields, []);
        assert.deepEqual(current.CurrentReadonlyFields, []);
        callbacks[0]({ ...payload, CurrentShowFields: [], CurrentReadonlyFields: [], CurrentTableRowId: 'row' });
        assert.equal(current.CurrentFieldsConfigEnabled, true);
        assert.equal(initialized.length, 1);
        const tag = parse(read(path)).descriptor.template.content.match(/<DiyForm\b[\s\S]*?\/>/)[0];
        const vnode = renderFormTag(tag, current);
        assert.equal(vnode.props.ShowFieldsEnabled, true);
        assert.deepEqual(vnode.props.ShowFields, []);
        assert.deepEqual(vnode.props.ReadonlyFields, []);
        callbacks[0]({ ...payload, CurrentFieldsConfigEnabled: false });
        assert.equal(current.CurrentFieldsConfigEnabled, false, '旧节点未配置时保留原有表单行为');
    });
}
