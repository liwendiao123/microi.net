import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse, compileTemplate } from '@vue/compiler-sfc';

const source = readFileSync(new URL('../src/views/workflow/component/designer.vue', import.meta.url), 'utf8');
const descriptor = parse(source).descriptor;
const stripImports = value => value.replace(/^import\s+(?:[\s\S]*?\s+from\s+)?["'][^"']+["'];?\r?\n/gm, '');
// 执行真实 SFC 方法，只替换网络与无关组件，确保旧版孤立节点删除确实失败。
const options = new Function('bindings', `with (bindings) { ${stripImports(descriptor.script.content).replace('export default', 'return')} }`)({
    defineAsyncComponent: () => ({}), easyFlowMixin: {}, draggable: {}, flowNode: {}, nodeMenu: {}, FlowInfo: {}, DiyForm: {}
});
const settle = async () => { for (let index = 0; index < 6; index++) await new Promise(resolve => setImmediate(resolve)); };
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

function fixture({ nodes = ['node-a', 'node-b', 'node-c'], lines = [], select, responses = [], confirm, request } = {}) {
    const calls = [], tips = [], removedEndpoints = [], removedConnections = [];
    const current = {
        ...options.data(),
        DiyTableRowId_Flow: 'flow-owned',
        WF_Node_List: nodes.map(Id => ({ Id })),
        WF_Line_List: lines,
        CurrentNodeOrLine: select || { Type: 'Node', NodeId: 'node-a' },
        DefaultValues_Node: { Id: 'node-a' }, DiyTableRowId_Node: 'node-a', NodeOrLineType: 'Node',
        DiyApi: { DelDiyTableRow: '/delete' },
        $confirm: confirm || (() => Promise.resolve()),
        $nextTick: callback => { callback?.(); return Promise.resolve(); },
        $message: { success: value => tips.push({ value, ok: true }), warning: value => tips.push({ value, ok: false }), error: value => tips.push({ value, ok: false }) },
        jsPlumb: {
            removeAllEndpoints: id => removedEndpoints.push(id),
            getConnections: query => [{ query }], deleteConnection: value => removedConnections.push(value)
        }
    };
    const post = async (url, param) => { calls.push({ url, param }); return request ? request(url, param) : responses.shift() || { Code: 1 }; };
    current.DiyCommon = {
        Post: (url, param, callback) => post(url, param).then(callback),
        PostAsync: post,
        GetApiBase: () => 'https://owned.invalid', GetOsClient: () => 'owned-tenant',
        Result: result => result?.Code === 1,
        Tips: (value, ok) => tips.push({ value, ok })
    };
    for (const [name, method] of Object.entries(options.methods)) current[name] = method.bind(current);
    return { current, calls, tips, removedEndpoints, removedConnections };
}

test('isolated node disappears on the first successful deletion and clears its stale properties', async () => {
    const f = fixture();
    await f.current.DelCurrentNodeOrLine(); await settle();
    assert.deepEqual(f.current.WF_Node_List.map(x => x.Id), ['node-b', 'node-c']);
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.removedEndpoints, ['node-a']);
    assert.equal(f.current.CurrentNodeOrLine.Type, undefined);
    assert.equal(f.current.NodeOrLineType, 'Flow');
    assert.equal(f.current.DiyTableRowId_Node, '');
    assert.ok(f.tips.some(x => /删除成功/.test(x.value)));
});

test('deleting a connected node cleans both incoming/outgoing lines and preserves unrelated graph', async () => {
    const f = fixture({ lines: [
        { Id: 'in', FromNodeId: 'node-b', ToNodeId: 'node-a' },
        { Id: 'out', FromNodeId: 'node-a', ToNodeId: 'node-c' },
        { Id: 'keep', FromNodeId: 'node-b', ToNodeId: 'node-c' }
    ] });
    await f.current.DelCurrentNodeOrLine(); await settle();
    assert.deepEqual(f.current.WF_Line_List.map(x => x.Id), ['keep']);
    assert.deepEqual(f.calls[1].param, { TableName: 'WF_Line', Ids: ['in', 'out'] });
    assert.deepEqual(f.current.WF_Node_List.map(x => x.Id), ['node-b', 'node-c']);
});

test('confirmed deletion remains bound to its original node after selection changes', async () => {
    const confirmation = deferred(); const f = fixture({ confirm: () => confirmation.promise });
    const run = f.current.DelCurrentNodeOrLine();
    f.current.CurrentNodeOrLine = { Type: 'Node', NodeId: 'node-b' };
    f.current.DefaultValues_Node = { Id: 'node-b' };
    confirmation.resolve(); await run; await settle();
    assert.equal(f.calls[0].param.Id, 'node-a');
    assert.deepEqual(f.current.WF_Node_List.map(x => x.Id), ['node-b', 'node-c']);
    assert.equal(f.current.CurrentNodeOrLine.NodeId, 'node-b');
    assert.equal(f.current.DefaultValues_Node.Id, 'node-b');
});

test('pending deletion cannot submit a duplicate node request', async () => {
    const response = deferred(); const f = fixture({ request: () => response.promise });
    const first = f.current.DelCurrentNodeOrLine(); await settle();
    const second = f.current.DelCurrentNodeOrLine(); await settle();
    assert.equal(f.calls.length, 1);
    response.resolve({ Code: 1 }); await Promise.all([first, second]); await settle();
    assert.equal(f.current.DeleteLoading, false);
});

test('a known server rejection preserves the node and releases delete state', async () => {
    const f = fixture({ responses: [{ Code: 0, Msg: 'Rejected' }] });
    await f.current.DelCurrentNodeOrLine(); await settle();
    assert.equal(f.current.WF_Node_List.length, 3);
    assert.equal(f.calls.length, 1);
    assert.equal(f.removedEndpoints.length, 0);
    assert.equal(f.current.DeleteLoading, false);
});

test('line deletion updates both the canvas and serialized line list', async () => {
    const f = fixture({ lines: [
        { Id: 'line-a', FromNodeId: 'node-a', ToNodeId: 'node-b' },
        { Id: 'line-b', FromNodeId: 'node-b', ToNodeId: 'node-c' }
    ], select: { Type: 'Line', LineId: 'line-a', sourceId: 'node-a', targetId: 'node-b' } });
    await f.current.DelCurrentNodeOrLine(); await settle();
    assert.deepEqual(f.current.WF_Line_List.map(x => x.Id), ['line-b']);
    assert.equal(f.removedConnections.length, 1);
    assert.equal(f.current.CurrentNodeOrLine.Type, undefined);
    assert.ok(f.tips.some(x => /删除成功/.test(x.value)));
});

test('partial node/line failure reflects the already deleted node and requires refresh before saving', async () => {
    const f = fixture({ lines: [{ Id: 'line-a', FromNodeId: 'node-a', ToNodeId: 'node-b' }], responses: [{ Code: 1 }, { Code: 0 }] });
    await f.current.DelCurrentNodeOrLine(); await settle();
    assert.deepEqual(f.current.WF_Node_List.map(x => x.Id), ['node-b', 'node-c']);
    assert.equal(f.current.DeletionNeedsReload, true);
    assert.ok(f.tips.some(x => /节点已删除/.test(x.value) && /刷新/.test(x.value)));
    const count = f.calls.length; await f.current.DelCurrentNodeOrLine();
    assert.equal(f.calls.length, count);
    assert.match(options.methods.SaveWF.toString(), /DeletionNeedsReload/);
});

test('confirmation cancellation and changed workflow do not send deletion requests', async () => {
    const f = fixture({ confirm: () => Promise.reject('cancel') });
    await f.current.DelCurrentNodeOrLine(); await settle();
    assert.equal(f.calls.length, 0);
    assert.equal(f.current.DeleteLoading, false);
    const confirmation = deferred(); const changed = fixture({ confirm: () => confirmation.promise });
    const run = changed.current.DelCurrentNodeOrLine(); changed.current.DiyTableRowId_Flow = 'other-flow';
    confirmation.resolve(); await run; await settle();
    assert.equal(changed.calls.length, 0);
});

test('designer template compiles and exposes pending/partial deletion controls', () => {
    const compiled = compileTemplate({ source: descriptor.template.content, filename: 'designer.vue', id: 'workflow-delete' });
    assert.deepEqual(compiled.errors, []);
    assert.match(descriptor.template.content, /:loading="DeleteLoading"/);
    assert.match(descriptor.template.content, /DeletionNeedsReload/);
});

test('network failure leaves the deletion outcome unknown and never exposes exception text', async () => {
    const f = fixture({ request: async () => { throw new Error('private-server-detail'); } });
    await f.current.DelCurrentNodeOrLine();
    assert.equal(f.current.DeletionNeedsReload, true);
    assert.equal(f.current.DeleteLoading, false);
    assert.equal(f.current.WF_Node_List.length, 3);
    assert.ok(f.tips.some(x => /结果未确认/.test(x.value)));
    assert.ok(f.tips.every(x => !x.value.includes('private-server-detail')));
    const count = f.calls.length;
    await f.current.DelCurrentNodeOrLine();
    f.current.SaveWF();
    assert.equal(f.calls.length, count);
});

test('node deletion remains reflected when the separate line request has a transport failure', async () => {
    const f = fixture({ lines: [{ Id: 'line-a', FromNodeId: 'node-a', ToNodeId: 'node-b' }], request: async (_url, param) => {
        if (param.TableName === 'WF_Line') throw new Error('offline');
        return { Code: 1 };
    } });
    await f.current.DelCurrentNodeOrLine();
    assert.deepEqual(f.current.WF_Node_List.map(x => x.Id), ['node-b', 'node-c']);
    assert.equal(f.current.CurrentNodeOrLine.Type, undefined);
    assert.equal(f.current.DeletionNeedsReload, true);
    assert.ok(f.tips.some(x => /节点已删除/.test(x.value) && /刷新/.test(x.value)));
});

test('late response updates only the captured target and preserves newly selected node properties', async () => {
    const response = deferred(); const f = fixture({ request: () => response.promise });
    const run = f.current.DelCurrentNodeOrLine(); await settle();
    f.current.CurrentNodeOrLine = { Type: 'Node', NodeId: 'node-b' };
    f.current.DefaultValues_Node = { Id: 'node-b', NodeName: 'Keep new selection' };
    f.current.DiyTableRowId_Node = 'node-b';
    response.resolve({ Code: 1 }); await run;
    assert.deepEqual(f.removedEndpoints, ['node-a']);
    assert.equal(f.current.CurrentNodeOrLine.NodeId, 'node-b');
    assert.equal(f.current.DiyTableRowId_Node, 'node-b');
    assert.equal(f.current.DefaultValues_Node.NodeName, 'Keep new selection');
});

test('a late response cannot mutate another workflow graph', async () => {
    const response = deferred(); const f = fixture({ request: () => response.promise });
    const run = f.current.DelCurrentNodeOrLine(); await settle();
    f.current.DiyTableRowId_Flow = 'new-flow';
    f.current.WF_Node_List = [{ Id: 'node-a', NodeName: 'Different graph' }];
    response.resolve({ Code: 1 }); await run;
    assert.equal(f.current.WF_Node_List[0].NodeName, 'Different graph');
    assert.equal(f.removedEndpoints.length, 0);
    assert.equal(f.current.DeleteLoading, false);
});

test('rejected line deletion preserves the serialized graph and current selection', async () => {
    const f = fixture({ lines: [{ Id: 'line-a', FromNodeId: 'node-a', ToNodeId: 'node-b' }],
        select: { Type: 'Line', LineId: 'line-a' }, responses: [{ Code: 0 }] });
    await f.current.DelCurrentNodeOrLine();
    assert.equal(f.current.WF_Line_List[0].Id, 'line-a');
    assert.equal(f.current.CurrentNodeOrLine.LineId, 'line-a');
    assert.equal(f.removedConnections.length, 0);
    assert.equal(f.current.DeleteLoading, false);
});

test('line removal with no rendered connection still removes its saved data and save is guarded while pending', async () => {
    const f = fixture({ lines: [{ Id: 'line-a', FromNodeId: 'node-a', ToNodeId: 'node-b' }], select: { Type: 'Line', LineId: 'line-a' } });
    f.current.jsPlumb.getConnections = () => [];
    await f.current.DelCurrentNodeOrLine();
    assert.deepEqual(f.current.WF_Line_List, []);
    assert.equal(f.current.DeletionNeedsReload, false);
    f.current.DeleteLoading = true;
    const count = f.calls.length; f.current.SaveWF();
    assert.equal(f.calls.length, count);
});

test('a pending or uncertain deletion cannot create new lines pointing at its target', () => {
    const f = fixture(); const bindings = new Map();
    f.current.loadEasyFlow = () => {};
    f.current.$refs = { itdos_flowchart: {}, form_diy_flow_designer: { Init() {} } };
    Object.assign(f.current.jsPlumb, { ready: callback => callback(), importDefaults() {}, setSuspendDrawing() {}, setContainer() {}, bind: (name, callback) => bindings.set(name, callback) });
    f.current.jsPlumbInit();
    f.current.DeleteLoading = true;
    assert.equal(bindings.get('beforeDrop')({ sourceId: 'node-a', targetId: 'node-b' }), false);
    f.current.DeleteLoading = false; f.current.DeletionNeedsReload = true;
    assert.equal(bindings.get('beforeDrop')({ sourceId: 'node-a', targetId: 'node-b' }), false);
    assert.equal(f.calls.length, 0);
});

test('node creation is stopped before reading drag input while deletion needs confirmation', () => {
    const f = fixture(); f.current.DeletionNeedsReload = true;
    assert.equal(f.current.addNode({}, {}, {}), false);
    assert.equal(f.calls.length, 0);
});
