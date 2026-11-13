import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../../../package.json', import.meta.url));
const { parse, compileScript, compileTemplate, compileStyle } = require('@vue/compiler-sfc');
const esbuild = require('esbuild');
const filename = path.resolve(path.dirname(fileURLToPath(import.meta.url)), './LeftTreeJoinRightForm.vue');
const parsed = parse(fs.readFileSync(filename, 'utf8'), { filename });
assert.deepEqual(parsed.errors, []);
const script = compileScript(parsed.descriptor, { id: 'left-tree-905' });
const bundle = await esbuild.build({ stdin: { contents: script.content, resolveDir: path.dirname(filename), loader: 'js' },
    bundle: true, write: false, format: 'cjs', platform: 'node', external: ['vue', '@/*'] });
const compiledModule = { exports: {} };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(name => {
    if (name === 'vue') return { computed: value => value, defineAsyncComponent: factory => factory };
    if (name.startsWith('@/')) return {};
    throw new Error(`unexpected dependency: ${name}`);
}, compiledModule, compiledModule.exports);
const component = compiledModule.exports.default;
function context({ enabled = false, event = '', hidden = '' } = {}) {
    const calls = [], tips = [];
    const ctx = { ...component.data.call({ $route: { meta: { Id: 'menu' } } }), ...component.methods,
        RightViewType: '表格', ShowRightView: true, WhereType: '=', GetCurrentUser: { Id: 'current-user' },
        LeftTreeData: { Id: 'config', RightLoadDescendants: enabled, FubiaoGLZD: 'Id', ZibiaoGLZD: 'DeptId',
            GuanlianPPLJ: '=', ShujieDDJSJ: event, YincangBSF: hidden },
        DiyCommon: { PostAsync: async (url, body) => { calls.push({ url, body }); return reply(body.SelectedId); },
            Tips: (...args) => tips.push(args), InitV8Code: async () => {} }, $router: {}, $refs: {},
        $nextTick: fn => fn() };
    return { ctx, calls, tips };
}
function reply(id) { return { Code: 1, Data: { Protocol: 'LeftTreeScope/1', MenuId: 'menu', ConfigId: 'config',
    SelectedId: id, IncludeDescendants: true, RightField: 'DeptId', Comparison: '=', Values: [id, `${id}-child`] } }; }
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }

test('实际SFC template/script/scoped CSS都能编译，保持真实组件注册和手机抽屉', () => {
    const template = compileTemplate({ source: parsed.descriptor.template.content, filename, id: 'left-tree-905' });
    const style = compileStyle({ source: parsed.descriptor.styles[0].content, filename, id: 'data-v-left-tree-905', scoped: true });
    assert.deepEqual(template.errors, []); assert.deepEqual(style.errors, []);
    assert.ok(component.components.LeftView); assert.ok(component.components.DiyTableRowlist);
    assert.match(template.code, /MobileLeftViewClick/); assert.match(style.code, /max-width: 767px/);
});
test('实际LeftViewClick默认false无新请求，保留单节点条件及原隐藏标识语义', async () => {
    const { ctx, calls } = context({ hidden: 'HideChildren' });
    await ctx.LeftViewClick({ Id: 'parent', HideChildren: true });
    assert.equal(calls.length, 0); assert.equal(ctx.ShowRightView, false);
    assert.deepEqual(ctx.whereList, [{ Name: 'DeptId', Value: 'parent', Type: '=' }]);
});
test('实际LeftViewClick开启后采用服务端后代范围，保持本人右表新增父关联', async () => {
    const { ctx, calls } = context({ enabled: true }); await ctx.LeftViewClick({ Id: 'parent', Name: '一级' });
    assert.equal(calls.length, 1); assert.deepEqual(ctx.whereList, [{ Name: 'DeptId', Type: 'In', Value: '["parent","parent-child"]' }]);
    assert.equal(ctx.selectedParentValue, 'parent'); assert.equal(ctx.rightTableDataAppend.ParentValue, 'parent');
});
test('实际范围失败隐藏旧列表并允许原节点重试，不用空条件显示全部', async () => {
    const { ctx, tips } = context({ enabled: true }); ctx.whereList = [{ Name: 'DeptId', Value: 'old' }];
    ctx.DiyCommon.PostAsync = async () => { throw new Error('Unknown'); };
    await ctx.LeftViewClick({ Id: 'parent' }); assert.equal(ctx.ShowRightView, false);
    assert.deepEqual(ctx.LastClickNode, {}); assert.deepEqual(ctx.whereList, [{ Name: 'DeptId', Value: 'old' }]);
    assert.equal(tips.length, 1);
});
test('实际点击竞态：较晚返回的旧范围不覆盖新节点', async () => {
    const { ctx } = context({ enabled: true }); const a = deferred(), b = deferred();
    ctx.DiyCommon.PostAsync = (_, body) => body.SelectedId === 'A' ? a.promise : b.promise;
    const old = ctx.LeftViewClick({ Id: 'A' }); const latest = ctx.LeftViewClick({ Id: 'B' });
    b.resolve(reply('B')); await latest; a.resolve(reply('A')); await old;
    assert.equal(ctx.selectedParentValue, 'B'); assert.equal(ctx.whereList[0].Value, '["B","B-child"]');
});
test('实际异步节点事件旧错误不隐藏已成功的新节点', async () => {
    const { ctx, tips } = context({ enabled: true, event: 'V8.Result = V8.Form.Id === "A" ? self.oldEvent : { TreeScopeApplied: true, PropsWhere: [{ Name: "DeptId", Value: V8.Form.Id }] };' });
    const oldEvent = deferred(); ctx.oldEvent = oldEvent.promise;
    const old = ctx.LeftViewClick({ Id: 'A' }); await new Promise(resolve => setImmediate(resolve));
    await ctx.LeftViewClick({ Id: 'B' }); oldEvent.reject(new Error('old event failed')); await old;
    assert.equal(ctx.ShowRightView, true); assert.equal(ctx.selectedParentValue, 'B'); assert.equal(tips.length, 0);
});
test('实际自定义节点事件必须明确消费TreeScope，未升级旧事件failclosed', async () => {
    const { ctx } = context({ enabled: true, event: 'V8.Result = { PropsWhere: [{ Name: "DeptId", Value: V8.Form.Id }] };' });
    await ctx.LeftViewClick({ Id: 'parent' }); assert.equal(ctx.ShowRightView, false); assert.deepEqual(ctx.LastClickNode, {});
});
test('实际全部节点会取消在途旧范围，保持原全量权限路径', async () => {
    const { ctx } = context({ enabled: true }); const pending = deferred(); ctx.DiyCommon.PostAsync = () => pending.promise;
    const old = ctx.LeftViewClick({ Id: 'A' }); await ctx.LeftViewClick({ _IsAllCategory: true });
    pending.resolve(reply('A')); await old; assert.deepEqual(ctx.whereList, []);
    assert.equal(ctx.clickData.IsAllCategory, true); assert.equal(ctx.ShowRightView, true);
});
