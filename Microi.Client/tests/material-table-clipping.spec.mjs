import assert from 'node:assert/strict';
import test from 'node:test';
import { computeMaterialTableClip, observeMaterialTableClipping } from '../src/utils/material-table-clipping.js';

// 小型DOM/observer调度夹具；真实生产manager直接运行，几何、原style及事件排队由测试独立给定。
function fixture(material = 'glass') {
    const log = [], frames = new Map(), mutations = [], observers = [], resizers = [];
    let sequence = 0, scans = 0;
    const listeners = () => new Map();
    const add = (map, name, fn) => { if (!map.has(name)) map.set(name, new Set()); map.get(name).add(fn); };
    const remove = (map, name, fn) => map.get(name)?.delete(fn);
    const viewListeners = listeners(), docListeners = listeners();
    let doc;
    const queue = record => { if (observers.some(observer => observer.active)) mutations.push(record); };
    class Node {
        constructor(name, classes = '', rect = [0, 0]) {
            this.name = name; this.nodeType = 1; this.children = []; this.parentElement = null; this.classes = new Set(classes.split(' ').filter(Boolean)); this.attrs = new Map();
            this.rect = { left: rect[0], right: rect[0] + rect[1], width: rect[1], top: 0, bottom: 30, height: 30 };
            this.classList = { contains: value => this.classes.has(value), add: value => { const oldValue = this.getAttribute('class'); this.classes.add(value); queue({ type: 'attributes', target: this, attributeName: 'class', oldValue }); } };
            const styles = new Map();
            this.style = {
                getPropertyValue: key => styles.get(key)?.value || '', getPropertyPriority: key => styles.get(key)?.priority || '',
                setProperty: (key, value, priority = '') => { const oldValue = this.getAttribute('style'); styles.set(key, { value, priority }); log.push(`${this.name}:write`); queue({ type: 'attributes', target: this, attributeName: 'style', oldValue }); },
                removeProperty: key => { const oldValue = this.getAttribute('style'); styles.delete(key); log.push(`${this.name}:write`); queue({ type: 'attributes', target: this, attributeName: 'style', oldValue }); }
            };
            this.cssText = () => [...styles].map(([key, item]) => `${key}: ${item.value}${item.priority ? ' !' + item.priority : ''};`).join(' ');
        }
        get isConnected() { return doc.documentElement.contains(this); }
        getAttribute(key) { return key === 'style' ? this.cssText() : key === 'class' ? [...this.classes].join(' ') : this.attrs.get(key) ?? null; }
        setAttribute(key, value) { const oldValue = this.getAttribute(key); this.attrs.set(key, value); queue({ type: 'attributes', target: this, attributeName: key, oldValue }); }
        matches(selector) { return selector.split(',').some(raw => { const part = raw.trim(); return part.startsWith('.') ? this.classes.has(part.slice(1)) : part === this.name; }); }
        closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
        contains(node) { return this === node || this.children.some(child => child.contains(node)); }
        querySelectorAll(selector) { scans++; return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
        append(node) { node.remove(); this.children.push(node); node.parentElement = this; queue({ type: 'childList', target: this, addedNodes: [node], removedNodes: [] }); return node; }
        remove() { if (!this.parentElement) return; const parent = this.parentElement; parent.children.splice(parent.children.indexOf(this), 1); this.parentElement = null; queue({ type: 'childList', target: parent, addedNodes: [], removedNodes: [this] }); }
        getBoundingClientRect() { log.push(`${this.name}:read`); return { ...this.rect }; }
    }
    const view = {
        requestAnimationFrame(fn) { const id = ++sequence; frames.set(id, fn); return id; }, cancelAnimationFrame(id) { frames.delete(id); },
        addEventListener: (name, fn) => add(viewListeners, name, fn), removeEventListener: (name, fn) => remove(viewListeners, name, fn),
        MutationObserver: class {
            constructor(callback) { this.callback = callback; observers.push(this); }
            observe() { this.active = true; } disconnect() { this.active = false; }
        },
        ResizeObserver: class {
            constructor(callback) { this.callback = callback; this.targets = new Set(); resizers.push(this); }
            observe(target) { this.targets.add(target); } unobserve(target) { this.targets.delete(target); } disconnect() { this.targets.clear(); this.disconnected = true; }
        }
    };
    doc = {
        defaultView: view,
        addEventListener: (name, fn) => add(docListeners, name, fn), removeEventListener: (name, fn) => remove(docListeners, name, fn),
        querySelectorAll: selector => doc.documentElement.querySelectorAll(selector)
    };
    doc.documentElement = new Node('html'); doc.body = doc.documentElement.append(new Node('body')); doc.documentElement.setAttribute('data-mci-material', material);
    function deliver() {
        for (let loop = 0; mutations.length && loop < 10; loop++) {
            const records = mutations.splice(0);
            for (const observer of observers) if (observer.active) observer.callback(records);
        }
        assert.equal(mutations.length, 0, 'style写入不能让observer无限自激');
    }
    function frame() { const callbacks = [...frames.values()]; frames.clear(); for (const callback of callbacks) callback(); deliver(); }
    function emit(name, target = doc) { for (const fn of docListeners.get(name) || []) fn({ target }); }
    function resize(target) { for (const observer of resizers) if (observer.targets.has(target)) observer.callback([{ target }]); }
    function table(name, parent = doc.body, left = 0, width = 500) {
        const root = parent.append(new Node(name, 'el-table', [left, width]));
        const header = root.append(new Node(`${name}-header`, 'el-table__header-wrapper', [left, width]));
        const body = root.append(new Node(`${name}-body`, 'el-table__body-wrapper', [left, width]));
        const cell = (section, name, x, w, classes = '') => section.append(new Node(name, classes, [x, w]));
        return { root, header, body, cell };
    }
    // 测试中Node的name保留可读性，tag匹配由此增加权威tag字段而不与几何断言绑死。
    const oldMatches = Node.prototype.matches;
    Node.prototype.matches = function (selector) { return selector.split(',').some(part => ['th', 'td'].includes(part.trim()) && this.tag === part.trim()) || oldMatches.call(this, selector); };
    function td(table, section, name, x, width, classes = '') { const cell = table.cell(section, name, x, width, classes); cell.tag = section === table.header ? 'th' : 'td'; return cell; }
    return { doc, view, log, frames, mutations, observers, resizers, table, td, deliver, frame, emit, resize, Node, get scans() { return scans; }, docListeners, viewListeners };
}

test('水平裁剪真实相交区：双边、单边、完整可见、完全移出、空区及亚像素，不出现负inset', () => {
    assert.equal(computeMaterialTableClip({ left: 20, right: 220, width: 200 }, 80, 180), 'inset(0 40.000px 0 60.000px)');
    assert.equal(computeMaterialTableClip({ left: 80, right: 180, width: 100 }, 80, 180), null);
    assert.equal(computeMaterialTableClip({ left: 10, right: 70, width: 60 }, 80, 180), 'inset(0 0px 0 60.000px)');
    assert.equal(computeMaterialTableClip({ left: 10, right: 210, width: 200 }, 180, 80), 'inset(0 0px 0 200.000px)');
    assert.equal(computeMaterialTableClip({ left: 0.1, right: 100.1, width: 100 }, 0.5, 99.5), 'inset(0 0.600px 0 0.400px)');
    assert.equal(computeMaterialTableClip({ left: NaN, right: 1, width: 1 }, 0, 1), null);
    assert.equal(computeMaterialTableClip({ left: 0, right: 0, width: 0 }, 0, 1), null);
});

test('header/body独立sticky边界，普通cell可见部分裁剪；fixed不改，Solid和stop恢复原inline值及priority', () => {
    const f = fixture(), t = f.table('main');
    const left = f.td(t, t.header, 'left', 0, 60, 'el-table-fixed-column--left');
    f.td(t, t.header, 'right', 430, 70, 'el-table-fixed-column--right');
    const header = f.td(t, t.header, 'header-cell', 20, 460);
    f.td(t, t.body, 'body-right', 400, 100, 'el-table-fixed-column--right');
    const body = f.td(t, t.body, 'body-cell', 350, 130);
    header.style.setProperty('clip-path', 'circle(40%)', 'important');
    const stop = observeMaterialTableClipping(f.doc); f.frame();
    assert.equal(header.style.getPropertyValue('clip-path'), 'inset(0 50.000px 0 40.000px)');
    assert.equal(body.style.getPropertyValue('clip-path'), 'inset(0 80.000px 0 0.000px)');
    assert.equal(left.style.getPropertyValue('clip-path'), '');
    assert.equal(f.frames.size, 0, 'own style mutation不应排下一帧');
    f.doc.documentElement.setAttribute('data-mci-material', 'solid'); f.deliver();
    assert.equal(header.style.getPropertyValue('clip-path'), 'circle(40%)');
    assert.equal(header.style.getPropertyPriority('clip-path'), 'important');
    assert.equal(body.style.getPropertyValue('clip-path'), '');
    f.doc.documentElement.setAttribute('data-mci-material', 'liquid'); f.deliver(); f.frame();
    assert.equal(body.style.getPropertyPriority('clip-path'), 'important');
    stop(); stop();
    assert.equal(header.style.getPropertyValue('clip-path'), 'circle(40%)');
    assert.equal(body.style.getPropertyValue('clip-path'), '');
    assert.equal(f.docListeners.get('scroll').size, 0); assert.equal(f.viewListeners.get('resize').size, 0);
    assert.ok(f.observers.every(observer => !observer.active)); assert.ok(f.resizers.every(observer => observer.disconnected));
});

test('rAF批量先读后写；局部scroll只重算所属表格，不逐帧扫描document', () => {
    const f = fixture(), a = f.table('a'), b = f.table('b');
    const ac = f.td(a, a.body, 'ac', 450, 100), bc = f.td(b, b.body, 'bc', 450, 100);
    const stop = observeMaterialTableClipping(f.doc); f.log.length = 0; f.frame();
    const firstWrite = f.log.findIndex(item => item.endsWith(':write')), lastRead = f.log.findLastIndex(item => item.endsWith(':read'));
    assert.ok(firstWrite > lastRead, f.log.join(','));
    f.log.length = 0; ac.rect.left = 470; ac.rect.right = 570;
    const scans = f.scans;
    f.emit('scroll', a.body); f.emit('scroll', a.body); assert.equal(f.frames.size, 1); f.frame();
    assert.ok(f.log.includes('ac:read')); assert.ok(!f.log.includes('bc:read'));
    assert.ok(f.scans - scans < scans, '局部更新不能再次执行全document发现');
    assert.equal(ac.style.getPropertyValue('clip-path'), 'inset(0 70.000px 0 0.000px)');
    assert.equal(bc.style.getPropertyValue('clip-path'), 'inset(0 50.000px 0 0.000px)'); stop();
});

test('动态新增/移除及嵌套table各自管理，变成fixed会恢复，移除元素不留clip或RO引用', () => {
    const f = fixture(), outer = f.table('outer');
    f.td(outer, outer.body, 'outer-fixed', 400, 100, 'el-table-fixed-column--right');
    const outerCell = f.td(outer, outer.body, 'outer-cell', 350, 120);
    const stop = observeMaterialTableClipping(f.doc); f.frame();
    const inner = f.table('inner', outerCell, 350, 120);
    const innerCell = f.td(inner, inner.body, 'inner-cell', 440, 60);
    f.deliver(); f.frame();
    assert.equal(innerCell.style.getPropertyValue('clip-path'), 'inset(0 30.000px 0 0.000px)', '嵌套table不能借外表right=400的边界');
    assert.equal(outerCell.style.getPropertyValue('clip-path'), 'inset(0 70.000px 0 0.000px)');
    innerCell.classList.add('el-table-fixed-column--right'); f.deliver(); f.frame(); assert.equal(innerCell.style.getPropertyValue('clip-path'), '');
    inner.root.remove(); f.deliver();
    assert.ok(!f.resizers[0].targets.has(inner.root)); assert.ok(!f.resizers[0].targets.has(inner.body));
    outerCell.remove(); f.deliver(); f.frame(); assert.equal(outerCell.style.getPropertyValue('clip-path'), ''); stop();
});

test('resize、密度/root style、非clip宽度style变化触发布局；Solid初始不裁剪，停止取消待执行帧', () => {
    const f = fixture('solid'), t = f.table('main'), cell = f.td(t, t.body, 'cell', 450, 100);
    const headerCell = f.td(t, t.header, 'header-cell', 450, 100);
    const stop = observeMaterialTableClipping(f.doc); assert.equal(f.frames.size, 0);
    f.doc.documentElement.setAttribute('data-mci-material', 'frosted'); f.deliver(); f.frame();
    t.body.rect.right = 480; t.body.rect.width = 480; f.resize(t.body); f.frame();
    assert.equal(cell.style.getPropertyValue('clip-path'), 'inset(0 70.000px 0 0.000px)');
    t.header.rect.right = 470; t.header.rect.width = 470; f.resize(t.header); f.frame();
    assert.equal(headerCell.style.getPropertyValue('clip-path'), 'inset(0 80.000px 0 0.000px)');
    f.doc.documentElement.style.setProperty('--density', '90'); f.deliver(); assert.equal(f.frames.size, 1); f.frame();
    cell.style.setProperty('width', '80px'); f.deliver(); assert.equal(f.frames.size, 1); f.frame();
    stop.refresh(); assert.equal(f.frames.size, 1); stop(); assert.equal(f.frames.size, 0); stop.refresh(); assert.equal(f.frames.size, 0);
    assert.equal(cell.style.getPropertyValue('clip-path'), ''); assert.equal(cell.style.getPropertyValue('width'), '80px');
    const noop = observeMaterialTableClipping(null); assert.doesNotThrow(() => { noop.refresh(); noop(); });
});
