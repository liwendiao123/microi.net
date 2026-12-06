import assert from 'node:assert/strict';
import test from 'node:test';
import { MciLoadingDirective, openMciLoading } from '../src/utils/mci-loading.js';

// 最小 DOM 只提供真实指令使用的能力；断言的是所有者/恢复行为，不重新实现加载器。
class Element {
    constructor(tag = 'div') {
        this.tagName = tag.toUpperCase();
        this.children = [];
        this.attributes = new Map();
        this.dataset = {};
        this.hidden = false;
        this.inert = false;
        this.className = '';
        const styles = new Map();
        this.style = {
            setProperty: (name, value) => styles.set(name, value),
            getPropertyValue: name => styles.get(name) || '',
            removeProperty: name => styles.delete(name)
        };
        this.classList = {
            add: (...names) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(' '); },
            remove: (...names) => { this.className = this.className.split(/\s+/).filter(name => !names.includes(name)).join(' '); },
            contains: name => this.className.split(/\s+/).includes(name)
        };
    }
    get firstElementChild() { return this.children[0]; }
    get lastElementChild() { return this.children.at(-1); }
    appendChild(child) { this.children.push(child); child.parentNode = child.parentElement = this; return child; }
    removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parentNode = child.parentElement = null; }
    replaceChildren() { while (this.children.length) this.removeChild(this.firstElementChild); }
    setAttribute(key, value) { this.attributes.set(key, String(value)); }
    getAttribute(key) { return this.attributes.get(key) ?? null; }
    removeAttribute(key) { this.attributes.delete(key); }
    querySelector(selector) {
        const name = selector.slice(1);
        for (const child of this.children) {
            if (child.classList.contains(name)) return child;
            const found = child.querySelector(selector);
            if (found) return found;
        }
        return null;
    }
}

function environment() {
    const previous = { document: globalThis.document, window: globalThis.window, MutationObserver: globalThis.MutationObserver };
    const observers = new Set();
    globalThis.document = { body: new Element('body'), createElement: tag => new Element(tag), querySelector: () => null };
    globalThis.window = { getComputedStyle: () => ({ position: 'static' }) };
    globalThis.MutationObserver = class {
        constructor(callback) { this.callback = callback; }
        observe(target) { this.target = target; observers.add(this); }
        disconnect() { observers.delete(this); }
    };
    return {
        body: document.body,
        flush: () => [...observers].forEach(observer => observer.callback([{ type: 'childList', target: observer.target }])),
        restore() { Object.assign(globalThis, previous); }
    };
}
const binding = (active, variant = 'form') => ({ value: active, arg: variant });
const overlays = host => host.children.filter(child => child.classList.contains('mci-loading-skeleton'));
const visibleOverlays = host => overlays(host).filter(child => !child.hidden);

test('native list skeleton follows live column widths and row heights and disconnects on teardown', () => {
    const env = environment();
    const previousResize = globalThis.ResizeObserver;
    const active = new Set();
    globalThis.ResizeObserver = class {
        constructor(notify) { this.notify = notify; }
        observe() { active.add(this); }
        disconnect() { active.delete(this); }
    };
    const host = env.body.appendChild(new Element());
    let headerHeight = 34;
    const header = {
        tHead: { getBoundingClientRect: () => ({ height: headerHeight }) },
        querySelectorAll: () => [55, 100, 142].map(width => ({ getBoundingClientRect: () => ({ width }) }))
    };
    const body = { tBodies: [{ rows: [33, 56].map(height => ({ getBoundingClientRect: () => ({ height }) })) }] };
    const find = host.querySelector.bind(host);
    host.matches = selector => selector === '.el-table.table-data';
    host.querySelector = selector => ({
        '.el-table__header-wrapper table': header,
        '.el-table__header-wrapper': header,
        '.el-table__body-wrapper table': body
    })[selector] || find(selector);
    try {
        MciLoadingDirective.mounted(host, binding(true, 'table'));
        const layout = visibleOverlays(host)[0].firstElementChild;
        assert.equal(layout.classList.contains('is-table-aligned'), true);
        assert.equal(layout.style.getPropertyValue('--mci-loading-table-columns'), '55px 100px 142px');
        assert.deepEqual(layout.children.map(row => row.style.getPropertyValue('--mci-loading-row-height')),
            ['34px', '33px', '56px']);
        assert.deepEqual(layout.children.map(row => row.children.length), [3, 3, 3]);
        headerHeight = 45;
        for (const observer of active) observer.notify();
        assert.equal(layout.firstElementChild.style.getPropertyValue('--mci-loading-row-height'), '45px');
        MciLoadingDirective.updated(host, binding(false, 'table'));
        assert.equal(active.size, 0);
        assert.equal(visibleOverlays(host).length, 0);
    } finally {
        MciLoadingDirective.beforeUnmount(host);
        globalThis.ResizeObserver = previousResize;
        env.restore();
    }
});

test('content loading replaces the stale presentation and restores existing accessibility state', () => {
    const env = environment();
    const host = env.body.appendChild(new Element());
    const oldContent = host.appendChild(new Element());
    oldContent.setAttribute('aria-hidden', 'false');
    host.setAttribute('aria-busy', 'false');
    try {
        MciLoadingDirective.mounted(host, binding(true));
        assert.equal(oldContent.inert, true, 'stale form/buttons must be unavailable while data is pending');
        assert.equal(oldContent.getAttribute('aria-hidden'), 'true');
        assert.equal(host.getAttribute('aria-busy'), 'true');
        assert.equal(visibleOverlays(host).length, 1);
        MciLoadingDirective.updated(host, binding(false));
        assert.equal(oldContent.inert, false);
        assert.equal(oldContent.getAttribute('aria-hidden'), 'false');
        assert.equal(host.getAttribute('aria-busy'), 'false');
        assert.equal(visibleOverlays(host).length, 0);
    } finally { MciLoadingDirective.beforeUnmount(host); env.restore(); }
});

test('ancestor loading owns the region; a still-pending child takes over immediately after it finishes', () => {
    const env = environment();
    const parent = env.body.appendChild(new Element());
    const child = parent.appendChild(new Element());
    child.appendChild(new Element());
    try {
        MciLoadingDirective.mounted(child, binding(true, 'table'));
        MciLoadingDirective.mounted(parent, binding(true, 'page'));
        assert.equal(visibleOverlays(parent).length, 1);
        assert.equal(visibleOverlays(child).length, 0, 'nested queries must not paint a second grey skeleton');
        assert.equal(child.getAttribute('aria-busy'), 'true', 'suppression must not pretend that the child request completed');
        MciLoadingDirective.updated(parent, binding(false, 'page'));
        assert.equal(visibleOverlays(child).length, 1);
        MciLoadingDirective.updated(child, binding(false, 'table'));
        assert.equal(visibleOverlays(child).length, 0);
    } finally { MciLoadingDirective.beforeUnmount(child); MciLoadingDirective.beforeUnmount(parent); env.restore(); }
});

test('concurrent loading services on the same target share one visual owner and independently release it', () => {
    const env = environment();
    const content = env.body.appendChild(new Element());
    let first, second;
    try {
        first = openMciLoading({ fullscreen: true });
        second = openMciLoading({ fullscreen: true });
        assert.equal(visibleOverlays(env.body).length, 1, 'a second request is a lease, not another overlay');
        first.close(); first.close();
        assert.equal(visibleOverlays(env.body).length, 1);
        assert.equal(content.inert, true);
        assert.equal(env.body.classList.contains('mci-loading-service-active'), true);
        second.close();
        assert.equal(visibleOverlays(env.body).length, 0);
        assert.equal(content.inert, false);
        assert.equal(env.body.getAttribute('aria-busy'), null);
        assert.equal(env.body.classList.contains('mci-loading-service-active'), false);
    } finally { first?.close(); second?.close(); env.restore(); }
});

test('directive and service cooperate on one target without clearing another active request', () => {
    const env = environment();
    const host = env.body.appendChild(new Element());
    let service;
    try {
        MciLoadingDirective.mounted(host, binding(true));
        service = openMciLoading({ target: host, variant: 'detail' });
        assert.equal(visibleOverlays(host).length, 1);
        MciLoadingDirective.updated(host, binding(false));
        assert.equal(visibleOverlays(host).length, 1);
        assert.equal(host.getAttribute('aria-busy'), 'true');
        service.close();
        assert.equal(host.getAttribute('aria-busy'), null);
    } finally { service?.close(); MciLoadingDirective.beforeUnmount(host); env.restore(); }
});

test('new content created during loading is inert and failure/cancellation restores original inert values', () => {
    const env = environment();
    const host = env.body.appendChild(new Element());
    const originallyInert = host.appendChild(new Element());
    originallyInert.inert = true;
    try {
        MciLoadingDirective.mounted(host, binding(true));
        const lateContent = host.appendChild(new Element());
        env.flush();
        assert.equal(lateContent.inert, true);
        MciLoadingDirective.updated(host, binding(false));
        assert.equal(lateContent.inert, false);
        assert.equal(lateContent.getAttribute('aria-hidden'), null);
        assert.equal(originallyInert.inert, true, 'loading completion cannot grant interaction to a previously inert section');
    } finally { MciLoadingDirective.beforeUnmount(host); env.restore(); }
});

test('independent sibling regions retain their own loading state and teardown does not leak ownership', () => {
    const env = environment();
    const a = env.body.appendChild(new Element());
    const b = env.body.appendChild(new Element());
    try {
        MciLoadingDirective.mounted(a, binding(true));
        MciLoadingDirective.mounted(b, binding(true));
        assert.equal(visibleOverlays(a).length + visibleOverlays(b).length, 2);
        MciLoadingDirective.beforeUnmount(a);
        assert.equal(visibleOverlays(a).length, 0);
        assert.equal(visibleOverlays(b).length, 1);
        MciLoadingDirective.updated(a, binding(true));
        assert.equal(visibleOverlays(a).length, 1);
    } finally { MciLoadingDirective.beforeUnmount(a); MciLoadingDirective.beforeUnmount(b); env.restore(); }
});
