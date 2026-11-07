import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { parse } from '@babel/parser';
import * as bridge from '../src/views/micro-app/host-bridge.js';

const fullPath = '/micro-app/iTdos/ai-employee-center/employees';
const genericMeta = { title: '微服务', microAppFriendlyRoute: true, microAppHost: true };
const page = { PageTitle: 'AI 员工', RoutePath: '/employees' };
const view = (meta = {}) => ({ fullPath, title: '微服务', meta: { ...genericMeta, ...meta } });

// 提取真实宿主方法执行，确保 PageTitle 被接入实际 Resolve 链路，而非只测试新工具函数。
function loadHost() {
    const sfc = fs.readFileSync(new URL('../src/views/micro-app/host.vue', import.meta.url), 'utf8');
    const source = sfc.match(/<script>([\s\S]*?)<\/script>/)[1];
    const ast = parse(source, { sourceType: 'module' });
    const definition = ast.program.body.find(n => n.type === 'ExportDefaultDeclaration').declaration;
    const methods = definition.properties.find(n => n.key.name === 'methods').value.properties;
    const selected = ['resolveManagedRuntime', 'applyResolvedHostTabTitle', 'getCurrentVisitedView', 'setCurrentHostTabTitle'];
    const code = methods.filter(n => selected.includes(n.key.name)).map(n => source.slice(n.start, n.end)).join(',\n');
    let resolve;
    const context = { ...bridge, parseJsonObject: v => typeof v === 'string' ? JSON.parse(v) : v || {},
        getBundledMicroAppPageFallback: () => null, shouldUseBundledMicroAppPageFallback: () => false,
        shouldUseMicroAppResolveFallback: () => false,
        DiyCommon: { GetOsClient: () => 'iTdos', PostAsync: () => new Promise(r => { resolve = r; }) } };
    const implementation = vm.runInNewContext('({' + code + '})', context);
    const existing = view();
    const host = { ...implementation, resolveGeneration: 2, ownedRouteFullPath: fullPath,
        ownedRouteMeta: { ...genericMeta }, tagsViewStore: { visitedViews: [existing], updateVisitedView(v) { Object.assign(existing, v); } } };
    return { host, existing, finish: v => resolve({ Code: 1, Data: { EntryUrl: '/runtime/index.html', Version: 'v1.2.5', Page: v } }) };
}

test('真实 Resolve 链路用已有 PageTitle 更新友好深链页签，不改全局路由记录', async () => {
    const { host, existing, finish } = loadHost();
    const result = host.resolveManagedRuntime({ appKey: 'ai-employee-center', microRoutePath: '/employees' }, 2);
    finish(page); await result;
    assert.equal(existing.meta.title, 'AI 员工');
    assert.equal(existing.title, 'AI 员工');
    assert.equal(host.ownedRouteMeta.title, '微服务');
});

test('真实 Resolve 迟到、卸载或页签已关闭时不更新其它页签', async () => {
    for (const kind of ['generation', 'closed']) {
        const { host, existing, finish } = loadHost();
        const result = host.resolveManagedRuntime({ appKey: 'ai-employee-center', microRoutePath: '/employees' }, 2);
        if (kind === 'generation') host.resolveGeneration++;
        else host.tagsViewStore.visitedViews = [];
        finish(page); await result;
        assert.equal(existing.meta.title, '微服务', kind);
    }
});

test('菜单及自定义标题优先，连显式自定义“微服务”也不得被覆盖', async () => {
    for (const patch of [{ Id: 'menu', title: '我的员工中心' }, { title: '自定义任务' }, { microAppTabTitleSource: 'explicit', title: '微服务' }]) {
        const { host, existing, finish } = loadHost();
        Object.assign(existing.meta, patch); Object.assign(host.ownedRouteMeta, patch);
        const result = host.resolveManagedRuntime({ appKey: 'ai-employee-center', microRoutePath: '/employees' }, 2);
        finish(page); await result;
        assert.equal(existing.meta.title, patch.title);
    }
});

test('既有 setTabTitle bridge 保持回复合同并标记显式来源', () => {
    const { host, existing } = loadHost();
    const result = host.setCurrentHostTabTitle({ title: '  微服务\n' });
    assert.equal(result.title, '微服务');
    assert.equal(existing.meta.microAppTabTitleSource, 'explicit');
});

test('Resolve 等待期间发生的显式 bridge 标题不被迟到元数据覆盖', async () => {
    const { host, existing, finish } = loadHost();
    const result = host.resolveManagedRuntime({ appKey: 'ai-employee-center', microRoutePath: '/employees' }, 2);
    host.setCurrentHostTabTitle({ title: '用户正在看的任务' });
    finish(page); await result;
    assert.equal(existing.meta.title, '用户正在看的任务');
});

test('标题回退仅适用通用 friendly 页面，空值/弹窗/普通菜单均保持原值', () => {
    for (const [meta, p] of [[{}, page], [{ microAppFriendlyRoute: false }, page], [{ Id: 'menu' }, page], [{}, { PageTitle: ' \n' }], [{}, { PageTitle: '\u0000\u007f' }], [{}, { PageName: '不可假设的字段' }]]) {
        const owned = { ...genericMeta, ...meta };
        if (Object.keys(meta).length === 0 && p === page) owned.microAppFriendlyRoute = false;
        assert.equal(bridge.getResolvedMicroAppTabTitle(view(meta), owned, p), '');
    }
    assert.equal(bridge.getResolvedMicroAppTabTitle(view(), genericMeta, page), 'AI 员工');
    assert.equal(bridge.getResolvedMicroAppTabTitle(view(), { ...genericMeta, title: '已配置的路由标题' }, page), '');
    assert.equal(bridge.getResolvedMicroAppTabTitle(view(), genericMeta, { PageTitle: ' A\u0000B\n ' }), 'AB');
});

test('语言/路由元数据刷新保留自动与显式标题，新增菜单元数据仍优先于自动值', () => {
    const automatic = bridge.withMicroAppTabTitle(view(), 'AI 员工', 'resolved-page');
    assert.equal(bridge.preserveMicroAppTabTitleMeta(genericMeta, automatic).title, 'AI 员工');
    assert.equal(bridge.preserveMicroAppTabTitleMeta({ ...genericMeta, Id: 'menu', title: '菜单标题' }, automatic).title, '菜单标题');
    const explicit = bridge.withMicroAppTabTitle(view(), '我的标题', 'explicit');
    assert.equal(bridge.preserveMicroAppTabTitleMeta({ ...genericMeta, Id: 'menu', title: '菜单标题' }, explicit).title, '我的标题');
    assert.equal(bridge.preserveMicroAppTabTitleMeta({ title: '常规页面' }, explicit).title, '常规页面');
});

test('自动标题只更新仍归该策略所有的值，外部改写的标题不被反写', () => {
    const automatic = bridge.withMicroAppTabTitle(view(), 'AI 员工', 'resolved-page');
    assert.equal(bridge.getResolvedMicroAppTabTitle(automatic, genericMeta, { PageTitle: '新版员工' }), '新版员工');
    automatic.meta.title = '用户刚设置';
    assert.equal(bridge.getResolvedMicroAppTabTitle(automatic, genericMeta, page), '');
    const refreshed = bridge.preserveMicroAppTabTitleMeta(genericMeta, automatic);
    assert.equal(refreshed.title, '用户刚设置');
    assert.equal(refreshed.microAppTabTitleSource, 'explicit');
});

test('TagsView 元数据刷新复用同一标题优先级，宿主 caller 传递真实世代', () => {
    const tags = fs.readFileSync(new URL('../src/layout/components/TagsView/index.vue', import.meta.url), 'utf8');
    const host = fs.readFileSync(new URL('../src/views/micro-app/host.vue', import.meta.url), 'utf8');
    assert.match(tags, /preserveMicroAppTabTitleMeta\(/);
    assert.match(host, /resolveManagedRuntime\(config, generation\)/);
    const source = tags.match(/<script>([\s\S]*?)<\/script>/)[1];
    const ast = parse(source, { sourceType: 'module' });
    const definition = ast.program.body.find(n => n.type === 'ExportDefaultDeclaration').declaration;
    const methods = definition.properties.find(n => n.key.name === 'methods').value.properties;
    const method = methods.find(n => n.key.name === 'refreshCurrentTagTitle');
    const implementation = vm.runInNewContext('({' + source.slice(method.start, method.end) + '})', { ...bridge, console });
    const current = bridge.withMicroAppTabTitle(view(), 'AI 员工', 'resolved-page');
    const updates = [];
    const component = { visitedViews: [current], $route: { fullPath, meta: genericMeta },
        $router: { resolve: () => ({ matched: [{ meta: genericMeta }] }) },
        tagsViewStore: { updateVisitedView: v => updates.push(v) } };
    implementation.refreshCurrentTagTitle.call(component);
    assert.equal(updates[0].meta.title, 'AI 员工');
    current.meta.title = '外部标题';
    implementation.refreshCurrentTagTitle.call(component);
    assert.equal(updates[1].meta.title, '外部标题');
    assert.equal(updates[1].meta.microAppTabTitleSource, 'explicit');
    assert.equal(component.activeTab, fullPath);
});
