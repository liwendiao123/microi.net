import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import * as Vue from 'vue';
import { compile } from '@vue/compiler-dom';
import { parse, compileStyleAsync } from '@vue/compiler-sfc';
import path from '../src/utils/path.js';
import { resolveHybridNavigation } from '../src/utils/hybrid-navigation.js';

const sourceFile = process.env.MICROI_SIDEBAR_SOURCE || new URL('../src/layout/components/Sidebar/index.vue', import.meta.url);
const source = fs.readFileSync(sourceFile, 'utf8');
const descriptor = parse(source).descriptor;
const sandbox = {
    module: { exports: {} }, FrameworkStatusWidgets: {}, Logo: {}, SidebarItem: {}, MenuItem: {}, MenuBottom: {}, ArrowRight: {},
    path, generateTitle: title => title, isExternal: value => /^(https?:|mailto:|tel:)/i.test(value),
    window: { setTimeout: () => 1, clearTimeout() {}, open() {} }
};
vm.runInNewContext(descriptor.script.content.replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*/gm, '').replace('export default', 'module.exports ='), sandbox);
const sidebar = sandbox.module.exports;
const route = (path, title, children, extra = {}) => ({ path, meta: { title, Id: path, icon: 'User' }, ...(children ? { children } : {}), ...extra });
const rect = { left: 0, right: 64, top: 90, bottom: 130, width: 64, height: 40 };

function instance({ collapsed = true, right = false, routes = [] } = {}) {
    const context = { ...sidebar.data(), isCollapse: collapsed, useFlyoutMenu: collapsed || right, renderRoutes: routes, fitted: [], nextTicks: [],
        $nextTick(callback) { this.nextTicks.push(callback); }, $route: { path: '/current', fullPath: '/current' }, $router: { push: async () => {} } };
    for (const [name, method] of Object.entries(sidebar.methods)) context[name] = method.bind(context);
    context.fitCompactPanel = index => context.fitted.push(index);
    context.flush = () => { for (const callback of context.nextTicks.splice(0)) callback(); };
    return context;
}
function open(context, item) {
    context.openCompactMenu({ item, basePath: item.path, rootKey: item.meta.Id, rect });
    context.flush();
    return context.compactPanels;
}

test('TopSide projected single leaf and Side root both show one readable right-side item without rewriting routes', () => {
    const routes = [route('/system', '系统管理', [route('users', '系统帐号')])], original = JSON.stringify(routes);
    const projected = resolveHybridNavigation(routes, '/system/users').sidebarRoutes[0];
    for (const item of [projected, route('/users', '系统帐号')]) {
        const context = instance(), panels = open(context, item);
        assert.equal(panels.length, 1);
        assert.equal(panels[0].items.length, 1);
        assert.equal(panels[0].items[0].title, '系统帐号');
        assert.equal(panels[0].items[0].target, item.path);
        assert.equal(panels[0].items[0].hasChildren, false);
        assert.equal(panels[0].left, rect.right + 4);
        assert.equal(panels[0].leaf, true);
        assert.deepEqual(context.fitted, [0]);
    }
    assert.equal(JSON.stringify(routes), original);
});

test('expanded down and right modes do not add a duplicate leaf popup', () => {
    for (const right of [false, true]) {
        const context = instance({ collapsed: false, right });
        assert.equal(open(context, route('/users', '系统帐号')).length, 0);
    }
});

test('collapsed single-child wrapper uses its rendered child title and keeps its target and badge', () => {
    const item = route('/system', '系统管理', [route('users', '用户', undefined)]);
    item.children[0].meta.MenuBadgeConfig = '{"Enabled":true}';
    const context = instance(), node = open(context, item)[0].items[0];
    assert.equal(node.title, '用户');
    assert.equal(node.target, '/system/users');
    assert.equal(node.badgeConfig, item.children[0].meta.MenuBadgeConfig);
    assert.equal(node.menuId, item.children[0].meta.Id);
});

test('hidden and disabled-display roots never leave an old or replacement popup', () => {
    for (const extra of [{ hidden: true }, { Display: 0 }]) {
        const context = instance();
        open(context, route('/visible', '可见'));
        assert.equal(open(context, route('/hidden', '不可见', undefined, extra)).length, 0);
    }
});

test('two and three-level groups retain their original child panels without adding the parent as a duplicate', () => {
    const item = route('/work', '工作', [route('daily', '日总结'), route('reports', '报表', [route('month', '月报'), route('year', '年报')])]);
    for (const collapsed of [false, true]) {
        const context = instance({ collapsed, right: !collapsed });
        const first = open(context, item)[0];
        assert.deepEqual(Array.from(first.items, node => node.title), ['日总结', '报表']);
        assert.equal(Boolean(first.leaf), false);
        context.openCompactChild(first.items[1], 0, { currentTarget: { getBoundingClientRect: () => ({ ...rect, right: 282 }) } });
        assert.equal(context.compactPanels.length, 2);
        assert.deepEqual(Array.from(context.compactPanels[1].items, node => node.title), ['月报', '年报']);
        assert.equal(context.compactPanels[1].items[0].target, '/work/reports/month');
    }
});

test('hover and keyboard focus resolve the same visible root; unrelated descendants cannot open a menu', () => {
    const item = route('/users', '系统帐号'), context = instance({ routes: [item] });
    const anchor = { dataset: { compactIndex: '0' }, getBoundingClientRect: () => rect };
    const event = { target: { closest: () => anchor }, currentTarget: { contains: value => value === anchor } };
    context.handleCompactMenuMouseOver(event);
    assert.equal(context.compactPanels[0].items[0].title, '系统帐号');
    context.closeCompactMenu();
    context.handleCompactMenuMouseOver({ ...event, currentTarget: { contains: () => false } });
    assert.equal(context.compactPanels.length, 0);
});

test('the original panel click preserves safe external links and internal routing exactly once', async () => {
    const context = instance(), navigated = [], opened = [];
    sandbox.window.open = (...args) => opened.push(args);
    context.$router.push = async value => navigated.push(value);
    let node = open(context, route('https://example.test/help', '帮助'))[0].items[0];
    context.handleCompactNodeClick(node, 0, {});
    assert.deepEqual(opened, [['https://example.test/help', '_blank', 'noopener,noreferrer']]);
    assert.equal(context.compactPanels.length, 0);
    node = open(context, route('/users', '用户', undefined, { UrlParam: 'state=active' }))[0].items[0];
    context.handleCompactNodeClick(node, 0, {});
    assert.deepEqual(navigated, ['/users']); // The root SidebarItem already resolves its route query before projection.
});


// Imported child is isolated just like Logo/MenuBottom; its real source and host binding remain checked.
test('framework status child keeps its real import, registration and collapsed sidebar binding', () => {
    assert.match(descriptor.script.content, /^import FrameworkStatusWidgets from ['"]@\/components\/FrameworkStatusWidgets\.vue['"];?$/m);
    const child = parse(fs.readFileSync(new URL('../src/components/FrameworkStatusWidgets.vue', import.meta.url), 'utf8')).descriptor;
    assert.ok(child.template && (child.script || child.scriptSetup), 'real status SFC must exist and parse');
    assert.equal(sidebar.components.FrameworkStatusWidgets, sandbox.FrameworkStatusWidgets);
    const hostBindings = [...descriptor.template.content.matchAll(/<FrameworkStatusWidgets\b([^>]+)\/>/g)];
    assert.equal(hostBindings.length, 1);
    assert.match(hostBindings[0][1], /placement="sidebar"/);
    assert.match(hostBindings[0][1], /:collapsed="isCollapse"/);
});

const render = new Function('Vue', compile(descriptor.template.content, { mode: 'function', prefixIdentifiers: true }).code)(Vue);
function vnodeTree(node, all = []) {
    if (!node || typeof node !== 'object') return all;
    all.push(node);
    if (Array.isArray(node.children)) for (const child of node.children) vnodeTree(child, all);
    return all;
}
test('the actual template shares hover/focus handling, emits one full accessible leaf label, and Escape closes it', () => {
    const title = '具有很长名称的组织机构和系统帐号维护菜单', context = instance();
    open(context, route('/users', title));
    Object.assign(context, { ShowStar: () => false, showLogo: false, showBrand: false, isRightChildExpandMode: false, menuChildExpandMode: 'Right', variables: {}, sidebarRenderKey: 0 });
    const warnings = [], previous = console.warn;
    console.warn = message => warnings.push(message);
    let nodes;
    try { nodes = vnodeTree(render(context, [])); } finally { console.warn = previous; }
    const root = nodes.find(node => node.props?.onMouseover);
    assert.equal(root.props.onMouseover, context.handleCompactMenuMouseOver);
    assert.equal(root.props.onFocusin, context.handleCompactMenuMouseOver);
    const panel = nodes.find(node => node.props?.role === 'menu');
    assert.equal(panel.props['aria-label'], title);
    const item = nodes.find(node => node.props?.role === 'menuitem');
    assert.equal(item.props['aria-label'], title);
    assert.equal(item.props.tabindex, '0');
    assert.equal(nodes.filter(node => node.props?.role === 'menuitem').length, 1);
    panel.props.onKeydown({ key: 'Escape', stopPropagation() {}, preventDefault() {} });
    assert.equal(context.compactPanels.length, 0);
});

test('keyboard focus crossing from the sidebar into its teleported panel keeps the menu open, leaving closes it', () => {
    const context = instance(); let closes = 0;
    context.scheduleCompactClose = () => closes++;
    context.handleCompactFocusOut({ relatedTarget: { closest: selector => selector.includes('mci-sidebar-compact-flyout') ? {} : null }, currentTarget: { contains: () => false } });
    assert.equal(closes, 0);
    context.handleCompactFocusOut({ relatedTarget: null, currentTarget: { contains: () => false } });
    assert.equal(closes, 1);
});
test('hover-only leaf closes with Escape while focus remains outside Sidebar and listener retires on unmount', () => {
    const listeners=new Map();sandbox.window.addEventListener=(key,callback)=>listeners.set(key,callback);sandbox.window.removeEventListener=(key,callback)=>{if(listeners.get(key)===callback)listeners.delete(key);};
    const context=instance();sidebar.mounted.call(context);context.flush();
    const handler=listeners.get('keydown');assert.equal(handler,context.handleCompactEscape);
    open(context,route('/users','系统账号'));
    handler({key:'Escape',defaultPrevented:true});assert.equal(context.compactPanels.length,1);
    handler({key:'Enter'});assert.equal(context.compactPanels.length,1);
    handler({key:'Escape'});assert.equal(context.compactPanels.length,0);
    sidebar.beforeUnmount.call(context);assert.equal(listeners.size,0);
});

test('expanding the sidebar, changing route and leaving flyout mode retire the old leaf panel', () => {
    const context = instance();
    for (const [name, value] of [['isCollapse', false], ['$route.fullPath', '/other'], ['useFlyoutMenu', false]]) {
        open(context, route('/users', '用户'));
        sidebar.watch[name].call(context, value);
        assert.equal(context.compactPanels.length, 0);
    }
});

test('compiled leaf styles allow complete long names without changing the existing group panel selector', async () => {
    const style = descriptor.styles[0];
    const compiled = await compileStyleAsync({ source: style.content, filename: String(sourceFile), id: 'data-v-leaf-test', scoped: true, preprocessLang: style.lang });
    assert.deepEqual(compiled.errors, []);
    const leaf = compiled.code.match(/\.mci-sidebar-compact-flyout\.mci-sidebar-compact-flyout--leaf \.menu-title\s*\{([^}]+)\}/)?.[1];
    assert.ok(leaf, 'Teleport selector must survive actual scoped Sass compilation');
    assert.match(leaf, /white-space:\s*normal/);
    assert.match(leaf, /overflow-wrap:\s*anywhere/);
    const item = compiled.code.match(/\.mci-sidebar-compact-flyout\.mci-sidebar-compact-flyout--leaf \.mci-sidebar-flyout-item\s*\{([^}]+)\}/)?.[1];
    assert.match(item, /height:\s*auto/);
    assert.match(item, /min-height:\s*40px/);
});

test('水波实际贝塞尔振幅清晰可见，周期首尾切线连续且不产生斜线接缝',()=>{
    const css=descriptor.styles[0].content,svg=decodeURIComponent(css.match(/mask-image:url\("data:image\/svg\+xml,([^\"]+)"\)/)[1]);
    assert.match(svg,/preserveAspectRatio='none'/);
    const d=svg.match(/<path d='([^']+)'/)[1],start=d.match(/^M(-?\d+) (-?\d+)/).slice(1).map(Number),segments=[...d.matchAll(/C(-?\d+) (-?\d+) (-?\d+) (-?\d+) (-?\d+) (-?\d+)/g)].map(m=>m.slice(1).map(Number));
    let previous=start,previousSlope=null,firstSlope=null;const ys=[];
    for(const [x1,y1,x2,y2,x3,y3]of segments){
        const slope=(y1-previous[1])/(x1-previous[0]);if(firstSlope===null)firstSlope=slope;if(previousSlope!==null)assert.equal(slope,previousSlope);
        for(let i=0;i<=100;i++){const t=i/100,u=1-t;ys.push(u*u*u*previous[1]+3*u*u*t*y1+3*u*t*t*y2+t*t*t*y3);}
        previousSlope=(y3-y2)/(x3-x2);assert.equal(x3-previous[0],240);previous=[x3,y3];
    }
    assert.equal(segments.length,3);assert.equal(previous[1],start[1]);assert.equal(previousSlope,firstSlope);
    const amplitude=Math.max(...ys)-Math.min(...ys);assert(amplitude>=26&&amplitude<=30,`实绘峰谷差必须明显可见，实际${amplitude}`);assert(Math.min(...ys)>=0&&Math.max(...ys)<=48);
    assert.match(css,/border-radius:0 0 var\(--mci-shape-panel/);assert.match(css,/animation-play-state:paused/);
});

test('the footer waves resume when a visible page is restored', () => {
    const listeners = new Map();
    const mountCallbacks = [];
    const unmountCallbacks = [];
    const events = {
        addEventListener(name, callback) { listeners.set(name, callback); },
        removeEventListener(name, callback) {
            if (listeners.get(name) === callback) listeners.delete(name);
        }
    };
    Object.assign(sandbox, {
        window: events,
        document: { ...events, hidden: true },
        ref: value => ({ value }),
        computed: getter => ({ get value() { return getter(); } }),
        onMounted: callback => mountCallbacks.push(callback),
        onUnmounted: callback => unmountCallbacks.push(callback),
        useDiyStore: () => ({}), usePermissionStore: () => ({}),
        useAppStore: () => ({}), useSettingsStore: () => ({}), variables: {}
    });
    const { pageVisible } = sidebar.setup();
    sandbox.document.hidden = false;
    mountCallbacks.forEach(callback => callback());
    assert.equal(pageVisible.value, true);
    sandbox.document.hidden = true;
    listeners.get('visibilitychange')();
    assert.equal(pageVisible.value, false);
    sandbox.document.hidden = false;
    listeners.get('pageshow')();
    assert.equal(pageVisible.value, true);
    unmountCallbacks.forEach(callback => callback());
    assert.equal(listeners.size, 0);
});

test('footer waves run without a playback toggle or a system motion preference', async () => {
    const style = descriptor.styles[0];
    const compiled = await compileStyleAsync({ source: style.content, filename: String(sourceFile), id: 'data-v-wave-test', scoped: true, preprocessLang: style.lang });
    assert.deepEqual(compiled.errors, []);
    assert.match(compiled.code, /animation:\s*mci-sidebar-water-wave-test var\(--mci-wave-duration\) linear infinite/);
    assert.doesNotMatch(compiled.code, /prefers-reduced-motion|is-wave-enabled|wave-toggle/);
    assert.doesNotMatch(descriptor.template.content, /wave-toggle|waveEnabled/);
    const globalStyles = fs.readFileSync(new URL('../src/styles/mci-design.scss', import.meta.url), 'utf8');
    assert.doesNotMatch(globalStyles, /prefers-reduced-motion/);
});
