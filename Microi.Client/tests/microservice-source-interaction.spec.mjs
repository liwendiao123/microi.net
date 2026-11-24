import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { createRenderSourceDrag } from '../src/utils/render-source-drag.js';
import { canInspectMicroserviceSource, getMicroserviceSourceTarget, loadMicroserviceSourceDetails } from '../src/utils/microservice-source-details.js';

function dragFixture(t) {
    const previous = [globalThis.innerWidth, globalThis.innerHeight];
    globalThis.innerWidth = 1000; globalThis.innerHeight = 800;
    t.after(() => { [globalThis.innerWidth, globalThis.innerHeight] = previous; });
    let offset = { x: 0, y: 0 }, captures = new Set(), moves = 0;
    const host = { left: 100, top: 100, right: 500, bottom: 500 };
    const element = { getBoundingClientRect: () => ({ left: 380 + offset.x, top: 120 + offset.y, width: 100, height: 30 }) };
    const target = { setPointerCapture: id => captures.add(id), hasPointerCapture: id => captures.has(id), releasePointerCapture: id => captures.delete(id) };
    const controller = createRenderSourceDrag({ element, boundary: () => ({ getBoundingClientRect: () => host }), onMove: next => { offset = next; moves++; } });
    const event = (x, y, patch = {}) => ({ button: 0, pointerId: 1, isPrimary: true, clientX: x, clientY: y, currentTarget: target, preventDefault() {}, ...patch });
    t.after(() => controller.dispose());
    return { controller, event, host, captures, get offset() { return offset; }, get moves() { return moves; } };
}

test('pointer threshold distinguishes normal click and drag; keyboard activation remains usable', t => {
    const f = dragFixture(t), c = f.controller;
    c.start(f.event(400, 130)); c.move(f.event(402, 131)); c.end(f.event(402, 131));
    assert.equal(f.moves, 0); assert.equal(c.consumeClick({ detail: 1 }), false);
    c.start(f.event(400, 130)); c.move(f.event(300, 220)); c.end(f.event(300, 220));
    assert.deepEqual(f.offset, { x: -100, y: 90 });
    assert.equal(c.consumeClick({ detail: 1 }), true, 'releasing a drag cannot open details');
    assert.equal(c.consumeClick({ detail: 1 }), false);
    c.start(f.event(300, 220)); c.move(f.event(200, 220)); c.end(f.event(200, 220));
    assert.equal(c.consumeClick({ detail: 0 }), false, 'keyboard click is not a pointer drag');
    assert.equal(f.captures.size, 0);
});

test('drag stays inside host and viewport, reclamps on resize and cancellation releases capture', t => {
    const f = dragFixture(t), c = f.controller;
    c.start(f.event(400, 130)); c.move(f.event(4000, 4000));
    assert.deepEqual(f.offset, { x: 12, y: 342 });
    c.end(f.event(4000, 4000));
    f.host.right = 420; f.host.bottom = 300; c.constrain();
    assert.deepEqual(f.offset, { x: -68, y: 142 });
    c.start(f.event(300, 200)); c.move(f.event(-4000, -4000));
    assert.deepEqual(f.offset, { x: -272, y: -12 });
    c.cancel(f.event(-4000, -4000));
    assert.deepEqual(f.offset, { x: -68, y: 142 }); assert.equal(f.captures.size, 0);
    c.start(f.event(1, 1, { button: 2 })); c.move(f.event(300, 300));
    assert.equal(f.captures.size, 0, 'right clicks cannot start dragging');
});

test('selected tab identity preserves aliases and tenant path, and rejects ordinary or foreign tenant targets', () => {
    assert.equal(getMicroserviceSourceTarget({ fullPath: '/customers', meta: { title: 'Customers' } }, 'tenant'), null);
    const alias = getMicroserviceSourceTarget({ fullPath: '/settings?site=2', meta: { microAppHost: true, MicroServiceKey: 'platform', MicroServiceRoutePath: '/settings' } }, 'tenant');
    assert.equal(alias.appKey, 'platform'); assert.equal(alias.routePath, '/settings');
    const scoped = getMicroserviceSourceTarget({ fullPath: '/micro-app/tenant/right/selected?version=1.2.3', meta: { MicroServiceKey: 'wrong', MicroServiceRoutePath: '/wrong' } }, 'tenant');
    assert.equal(scoped.appKey, 'right'); assert.equal(scoped.routePath, '/selected'); assert.equal(scoped.version, '1.2.3');
    assert.equal(getMicroserviceSourceTarget({ fullPath: '/micro-app/other/right/selected', meta: { microAppRouteFormat: 'scoped' } }, 'tenant'), null);
    assert.equal(canInspectMicroserviceSource({ Level: 1, _IsAdmin: true }), false);
    assert.equal(canInspectMicroserviceSource({ Level: 9999, _AccessKeySession: true }), false);
});

test('details project only descriptor fields, keep selected route and match its cached mount state', async () => {
    const target = getMicroserviceSourceTarget({ fullPath: '/micro-app/tenant/app/second', meta: {} }, 'tenant');
    let request;
    const info = await loadMicroserviceSourceDetails(target, async value => { request = value; return { Code: 1, Data: {
        Version: '2.0.0', EntryUrl: '/entry', Token: 'must-not-project', Page: { PageKey: 'second', RouteMetaJson: '{"sourceFile":"src/Second.vue"}' }
    } }; }, { runtimeEntries: [{ appKey: 'app', routeFullPath: target.fullPath, state: 'hidden' }] });
    assert.equal(request.AppKey, 'app'); assert.equal(request.RoutePath, '/second');
    assert.equal(info.frameworkRoute, target.fullPath); assert.equal(info.sourceFile, 'src/Second.vue'); assert.equal(info.mountState, 'hidden');
    assert.equal('Token' in info, false);
    await assert.rejects(() => loadMicroserviceSourceDetails(target, async () => ({ Code: 0, Msg: 'denied' })), /denied/);
});

test('legacy runtime metadata fallback keeps the selected app/page and preserves the verified runtime', async () => {
    const target = getMicroserviceSourceTarget({ fullPath: '/micro-app/tenant/app/second', meta: {} }, 'tenant'), calls = [];
    const info = await loadMicroserviceSourceDetails(target, async request => {
        calls.push(request);
        return request.RequirePage
            ? { Code: 1, Data: { Page: { PageKey: 'second', SourceFile: 'src/Second.vue' }, PrivateSourcePath: 'private/source' } }
            : { Code: 1, Data: { Version: '1.0.0', EntryUrl: '/runtime' } };
    });
    assert.equal(calls.length, 2);
    assert.ok(calls.every(item => item.AppKey === 'app' && item.RoutePath === '/second'));
    assert.equal(info.sourceFile, 'src/Second.vue'); assert.equal(info.version, '1.0.0'); assert.equal(info.entryUrl, '/runtime');
});

function tagsMethods() {
    const source = readFileSync(new URL('../src/layout/components/TagsView/index.vue', import.meta.url), 'utf8');
    const { descriptor } = parse(source);
    const script = descriptor.script.content.replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\r?\n/gm, '').replace('export default', 'globalThis.component =');
    const context = vm.createContext({ ScrollPane: {}, MciAiConnectionDialog: {}, MciRenderSourceBadge: {}, MicroserviceSourceIcon: {}, Item: {}, AppMain: {}, defineAsyncComponent() {}, generateTitle: value => value, canInspectMicroserviceSource, getMicroserviceSourceTarget, loadMicroserviceSourceDetails, getMicroAppRuntimeCacheSnapshot: () => [] });
    vm.runInContext(script, context);
    return { methods: context.component.methods, descriptor };
}

test('right-clicking an inactive tab reads its page without navigation, and late responses cannot replace the latest target', async () => {
    const { methods } = tagsMethods(), pending = [];
    const state = { diyStore: { GetCurrentUser: { Level: 9999 } }, sourceDetailsGeneration: 0, microserviceSourceInfo: null,
        DiyCommon: { GetOsClient: () => 'tenant', GetApiBase: () => 'https://api.example', getToken: () => 'runtime-only',
            PostAsync: (_url, params) => new Promise(resolve => pending.push({ params, resolve })), Tips: assert.fail },
        closeMenu() {}, $nextTick: async () => {}, $refs: { refMicroserviceDetails: { openDetails() { state.opens = (state.opens || 0) + 1; } } } };
    state.canShowMicroserviceDetails = methods.canShowMicroserviceDetails.bind(state);
    const tag = page => ({ fullPath: '/micro-app/tenant/app/' + page, meta: {} });
    const first = methods.openMicroserviceDetails.call(state, tag('first'));
    const second = methods.openMicroserviceDetails.call(state, tag('second'));
    assert.equal(pending[0].params.RoutePath, '/first'); assert.equal(pending[1].params.RoutePath, '/second');
    pending[1].resolve({ Code: 1, Data: { Page: { PageKey: 'second' } } }); await second;
    pending[0].resolve({ Code: 1, Data: { Page: { PageKey: 'first' } } }); await first;
    assert.equal(state.microserviceSourceInfo.pageKey, 'second'); assert.equal(state.opens, 1);
    state.diyStore.GetCurrentUser.Level = 1;
    assert.equal(state.canShowMicroserviceDetails(tag('second')), false);
});

test('badge/host/TagsView compile and only the trigger owns pointer gestures', () => {
    for (const file of ['../src/components/MciRenderSourceBadge/index.vue', '../src/layout/components/TagsView/index.vue', '../src/views/micro-app/host.vue']) {
        const { descriptor } = parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
        assert.doesNotThrow(() => compileScript(descriptor, { id: file }));
        assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: file, id: file }).errors, []);
    }
    const badge = readFileSync(new URL('../src/components/MciRenderSourceBadge/index.vue', import.meta.url), 'utf8');
    assert.match(badge, /@pointerdown="drag\?\.start\(\$event\)"/);
    assert.doesNotMatch(badge.slice(badge.indexOf('data-render-source-dismiss'), badge.indexOf('</button>', badge.indexOf('data-render-source-dismiss'))), /pointerdown/);
});
