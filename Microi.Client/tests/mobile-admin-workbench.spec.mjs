import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'acorn';
import { baseParse } from '@vue/compiler-dom';
import { parse as parseSfc } from '@vue/compiler-sfc';
import tableUi from '../src/views/form-engine/mixins/diy-table-ui.mixin.js';

test('mobile card tags explain their real field while respecting explicit label settings', () => {
    const source = readFileSync(new URL('../src/views/form-engine/mixins/diy-table-presentation.mixin.js', import.meta.url), 'utf8');
    const tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    const exported = tree.body.find(node => node.type === 'ExportDefaultDeclaration').declaration;
    const methods = exported.properties.find(property => property.key.name === 'methods').value;
    const method = methods.properties.find(property => property.key.name === 'GetMobileCardTagLabel');
    assert.ok(method);
    const label = new Function(`return ({${source.slice(method.start, method.end)}}).GetMobileCardTagLabel`)();
    const phone = { diyStore: { IsPhoneView: true } };
    const desktop = { diyStore: { IsPhoneView: false } };
    assert.equal(label.call(phone, { Label: '角色级别' }), '角色级别');
    assert.equal(label.call(phone, { Label: '状态', ShowLabel: true }), '状态');
    for (const hidden of [false, 0, '0', 'false', 'False']) {
        assert.equal(label.call(phone, { Label: '状态', ShowLabel: hidden }), '');
    }
    assert.equal(label.call(phone, { Label: ' ' }), '');
    assert.equal(label.call(desktop, { Label: '角色级别' }), '');
});

test('a docked list action becomes draggable only after a real pointer move', () => {
    const previous = { document: globalThis.document, window: globalThis.window,
        requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
    const handlers = {};
    const removed = [];
    const container = { style: {}, classList: { contains: value => value === 'is-docked' && !removed.includes(value), remove: value => removed.push(value) } };
    const button = { closest: () => container,
        getBoundingClientRect: () => ({ right: 350, bottom: 300, width: 56, height: 44 }) };
    let saved = 0;
    const context = { fabPosition: null, SaveFabPosition() { saved++; } };
    try {
        globalThis.document = {
            querySelector: () => null,
            addEventListener: (name, handler) => { handlers[name] = handler; },
            removeEventListener: name => { delete handlers[name]; }
        };
        globalThis.window = { innerWidth: 390, innerHeight: 844 };
        globalThis.requestAnimationFrame = callback => { callback(); return 1; };
        globalThis.cancelAnimationFrame = () => {};
        tableUi.methods.OnFabPointerDown.call(context, {
            type: 'mousedown', button: 0, currentTarget: button, clientX: 100, clientY: 100
        });
        handlers.mousemove({ clientX: 102, clientY: 102 });
        assert.equal(container.style.position, undefined);
        handlers.mousemove({ clientX: 120, clientY: 120 });
        assert.equal(container.style.position, 'fixed');
        assert.deepEqual(removed, ['is-docked']);
        handlers.mouseup();
        assert.deepEqual(context.fabPosition, { right: 20, bottom: 524 });
        assert.equal(saved, 1);
    } finally {
        Object.assign(globalThis, previous);
    }
});

test('mobile list action is attached to the summary area and retains original menu actions', () => {
    const source = readFileSync(new URL('../src/views/form-engine/diy-table.vue', import.meta.url), 'utf8');
    assert.match(source, /class="mobile-workbench-meta"[\s\S]*?class="mobile-list-summary"[\s\S]*?class="mobile-fab-container"/);
    assert.match(source, /class="mobile-fab-container"[\s\S]*?is-docked[\s\S]*?GetFabContainerStyle/);
    assert.match(source, /class="mobile-fab-btn"[\s\S]*?aria-label="列表操作"[\s\S]*?@click="OnFabClick"/);
    assert.match(source, /showMobileFabMenu = false; OpenDetail\(null, 'Add'\)/);
    assert.match(source, /showMobileFabMenu = false; RunMoreBtn\(btn\)/);
});

test('desktop statistics stay outside the phone-only workbench wrapper', () => {
    const source = readFileSync(new URL('../src/views/form-engine/diy-table.vue', import.meta.url), 'utf8');
    const parsed = parseSfc(source);
    assert.deepEqual(parsed.errors, []);
    const ast = baseParse(parsed.descriptor.template.content);
    const matches = [];
    const visit = (node, ancestors = []) => {
        if (node.type === 1) {
            const classes = node.props.find(prop => prop.type === 6 && prop.name === 'class')?.value?.content || '';
            if (classes.split(/\s+/).includes('table-report-panel')) matches.push({ node, ancestors });
            for (const child of node.children || []) visit(child, [...ancestors, classes]);
        } else {
            for (const child of node.children || []) visit(child, ancestors);
        }
    };
    visit(ast);
    assert.equal(matches.length, 1);
    assert.ok(!matches[0].ancestors.some(classes => classes.split(/\s+/).includes('mobile-workbench-meta')));
    assert.match(matches[0].node.props.find(prop => prop.type === 7 && prop.name === 'if')?.exp?.content || '', /!diyStore\.IsPhoneView/);
});
