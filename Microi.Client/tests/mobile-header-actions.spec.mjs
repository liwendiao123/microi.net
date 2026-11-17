import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse as parseScript } from 'acorn';
import { parse, compileTemplate } from '@vue/compiler-sfc';
import { baseParse } from '@vue/compiler-dom';
import { compileString } from 'sass';
import postcss from 'postcss';

const read = relative => readFileSync(new URL(`../src/${relative}`, import.meta.url), 'utf8');
const tableSource = read('views/form-engine/diy-table.vue');
const table = parse(tableSource).descriptor;

function elements(node, matches = []) {
    if (node.type === 1) matches.push(node);
    for (const child of node.children || []) elements(child, matches);
    return matches;
}

function byClass(root, className) {
    return elements(root).find(node => node.props.some(prop => prop.type === 6
        && prop.name === 'class' && prop.value?.content.split(/\s+/).includes(className)));
}

function computed(name) {
    const source = read('views/form-engine/mixins/diy-table-state.mixin.js');
    const exported = parseScript(source, { ecmaVersion: 'latest', sourceType: 'module' }).body
        .find(node => node.type === 'ExportDefaultDeclaration').declaration;
    const methods = exported.properties.find(property => property.key.name === 'computed').value;
    const method = methods.properties.find(property => property.key.name === name);
    assert.ok(method, `missing computed ${name}`);
    return new Function(`return ({${source.slice(method.start, method.end)}}).${name}`)();
}

function rules(relative) {
    const source = read(relative);
    const stylesheet = relative.endsWith('.vue') ? parse(source).descriptor.styles[0].content : source;
    const result = [];
    postcss.parse(compileString(stylesheet, { logger: { warn() {}, debug() {} } }).css).walkRules(rule => {
        result.push({
            selector: rule.selector,
            declarations: Object.fromEntries(rule.nodes.filter(node => node.type === 'decl')
                .map(node => [node.prop, node.value])),
            media: rule.parent.type === 'atrule' ? rule.parent.params : ''
        });
    });
    return result;
}

test('mobile primary add follows the original permission and parent-context gates', () => {
    const show = computed('ShowMobileAdd');
    const allowed = {
        diyStore: { IsPhoneView: true }, PropsEmbedded: false, ShowAddByRoute: true,
        IsTrashMode: false, _LimitAdd: true, CanAddInCurrentTableContext: true,
        PropsIsJoinTable: false, IsVisibleAdd: true, cardSelection: []
    };
    assert.equal(show.call(allowed), true);
    for (const denied of [
        { diyStore: { IsPhoneView: false } }, { PropsEmbedded: true }, { ShowAddByRoute: false },
        { IsTrashMode: true }, { _LimitAdd: false }, { CanAddInCurrentTableContext: false },
        { PropsIsJoinTable: true }, { IsVisibleAdd: false }, { cardSelection: [{ Id: 'selected' }] }
    ]) assert.equal(show.call({ ...allowed, ...denied }), false);
});

test('visible add reuses standard create and workflow actions without bypassing their pipeline', () => {
    const ast = baseParse(table.template.content);
    const button = byClass(ast, 'mobile-list-add');
    assert.ok(button);
    const condition = button.props.find(prop => prop.type === 7 && prop.name === 'if');
    assert.equal(condition.exp.content, 'ShowMobileAdd');
    const handler = button.props.find(prop => prop.type === 7 && prop.name === 'on'
        && prop.arg.content === 'click').exp.content;
    const calls = [];
    for (const workflow of [false, true]) {
        new Function('IsWorkFlowMenu', 'StartWorkFlow', 'OpenDetail', handler)(
            () => workflow, () => calls.push('workflow'),
            (record, mode) => calls.push({ record, mode })
        );
    }
    assert.deepEqual(calls, [{ record: null, mode: 'Add' }, 'workflow']);
    assert.deepEqual(compileTemplate({ source: table.template.content, filename: 'diy-table.vue', id: 'mobile-header' }).errors, []);
});

test('mobile search actions explain filtering and whether card fields can expand', () => {
    const actions = byClass(baseParse(table.template.content), 'mobile-search-actions');
    const buttons = actions.children.filter(node => node.type === 1 && node.tag === 'button');
    assert.equal(buttons.length, 2);
    assert.ok(buttons.some(button => button.children.some(node => node.type === 2 && node.content.includes('更多'))));
    assert.ok(buttons.some(button => button.children.some(node => node.type === 5
        && node.content.content.includes('cardCompactMode') && /展开/.test(node.content.content) && /收缩/.test(node.content.content))));
    assert.ok(!elements(actions).some(node => node.tag === 'el-icon'));
});

test('collapsing a card hides the entire extra field row including its generated separator', () => {
    const row = byClass(baseParse(table.template.content), 'card-field-row');
    const binding = row.props.find(prop => prop.type === 7 && prop.name === 'bind' && prop.arg.content === 'class');
    assert.ok(binding);
    for (const compact of [true, false]) {
        for (const fieldIndex of [0, 1, 2]) {
            const result = new Function('cardCompactMode', 'fieldIndex', `return (${binding.exp.content})`)(compact, fieldIndex);
            assert.equal(result['card-field-row--collapsed'], compact && fieldIndex !== 0);
        }
    }
    assert.ok(rules('views/form-engine/styles/diy-mobile-list.scss').some(rule =>
        rule.selector.endsWith('.card-field-row.card-field-row--collapsed') && rule.declarations.display === 'none'));
});

test('mobile tabs remove the broad rail while the compact search keeps separate touch targets', () => {
    const list = rules('views/form-engine/styles/diy-mobile-list.scss');
    const latest = suffix => list.filter(rule => rule.selector.endsWith(suffix)).at(-1)?.declarations;
    assert.equal(latest('.mobile-header')['min-height'], '44px');
    assert.equal(latest('.keyword-search .search-input-group .keyword-input::before')['inset'], '4px 0');
    assert.equal(latest('.mobile-icon-btn')['min-height'], '44px');
    assert.equal(latest('.mobile-list-add')['min-height'], '44px');
    assert.ok(list.some(rule => rule.selector.includes('.el-tabs__active-bar') && rule.declarations.display === 'none'));
    assert.ok(list.some(rule => rule.selector.includes('.el-tabs__item.is-active') && rule.declarations.background === 'var(--el-color-primary-light-9)'));
});

test('phone fullscreen surfaces explicitly clear header corners and restore the themed circular form control', () => {
    const form = parse(read('views/form-engine/diy-form-full.vue')).descriptor;
    for (const tag of ['el-dialog', 'el-drawer']) {
        const overlay = elements(baseParse(form.template.content)).find(node => node.tag === tag);
        const binding = overlay.props.find(prop => prop.type === 7 && prop.name === 'bind' && prop.arg.content === 'class');
        assert.match(binding.exp.content, /'diy-form-mobile-fullscreen': diyStore\.IsPhoneView/);
    }
    const style = rules('views/form-engine/styles/diy-form-full.global.scss');
    assert.ok(style.some(rule => rule.selector.includes('.diy-form-mobile-fullscreen >')
        && rule.declarations['border-radius'] === '0' && rule.declarations['border-top'] === '0'));
    const fab = style.filter(rule => rule.selector.endsWith('.mobile-fab-btn.is-open')).at(-1)?.declarations;
    assert.equal(fab['border-radius'], '50%');
    assert.match(fab.background, /var\(--el-color-primary\)/);
    assert.notEqual(fab['box-shadow'], 'none');
    assert.ok(style.some(rule => rule.media.includes('prefers-reduced-motion')
        && rule.selector.includes('.mobile-fab') && rule.declarations.animation === 'none'));
});

test('the robot entry retains an accessible action with no visible AI caption', () => {
    const component = parse(read('components/MobileTabBar/index.vue')).descriptor;
    const entry = byClass(baseParse(component.template.content), 'mobile-ai-entry');
    assert.ok(entry.props.some(prop => prop.type === 6 && prop.name === 'aria-label' && prop.value.content === '打开AI助手'));
    assert.ok(elements(entry).some(node => node.tag === 'img'));
    assert.equal(byClass(entry, 'mobile-ai-entry__label'), undefined);
});
