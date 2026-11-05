import assert from 'node:assert/strict';
import test from 'node:test';
import { observeActionColumnWidth } from '../src/views/form-engine/utils/table-action-column-width.js';

function fixture() {
    const frames = new Map(); let frame = 0, resize, mutate, visible = true, disconnected = 0;
    const view = {
        getComputedStyle: () => ({}), requestAnimationFrame: callback => { frames.set(++frame, callback); return frame; },
        cancelAnimationFrame: id => frames.delete(id), addEventListener() {}, removeEventListener() {},
        ResizeObserver: class { constructor(callback) { resize = callback; } observe() {} unobserve() {} disconnect() { disconnected++; } },
        MutationObserver: class { constructor(callback) { mutate = callback; } observe() {} disconnect() { disconnected++; } }
    };
    const root = { clientWidth: 600, clientHeight: 300, getClientRects: () => visible ? [{}] : [], querySelectorAll: () => [],
        ownerDocument: { defaultView: view, documentElement: {}, fonts: { addEventListener() {}, removeEventListener() {} } } };
    const measured = [], observer = observeActionColumnWidth(root, width => measured.push(width));
    const flush = () => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback()); };
    return { root, measured, observer, flush, resize: () => resize(), mutate: () => mutate(), hide: () => { visible = false; }, show: () => { visible = true; }, disconnected: () => disconnected };
}

test('a nested table container resize requests layout even when action button width stays unchanged', () => {
    const f = fixture(); f.flush(); assert.equal(f.measured.length, 1);
    f.root.clientWidth = 420; f.resize(); f.flush();
    assert.equal(f.measured.length, 2, 'fixed-column layout must refresh when the parent drawer/tab changes width');
    assert.equal(f.measured[0], f.measured[1], 'container layout and button intrinsic width are separate facts');
    f.resize(); f.mutate(); f.flush(); assert.equal(f.measured.length, 2, 'unchanged geometry must not loop doLayout');
    f.observer.stop(); assert.equal(f.disconnected(), 2);
});

test('a table hidden in a form tab requests fresh layout when visible again at the same size', () => {
    const f = fixture(); f.flush(); f.hide(); f.mutate(); f.flush(); assert.equal(f.measured.length, 1);
    f.show(); f.resize(); f.flush(); assert.equal(f.measured.length, 2);
    f.observer.stop(); f.resize(); f.flush(); assert.equal(f.measured.length, 2, 'unmounted or paused tables never schedule layout');
});
