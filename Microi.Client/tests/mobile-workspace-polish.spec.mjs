import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'acorn';
import { compileString } from 'sass';
import { compileStyle } from '@vue/compiler-sfc';
import postcss from 'postcss';
import formUtils from '../src/views/form-engine/mixins/form-utils.mixin.js';

const read = name => readFileSync(new URL(`../src/views/form-engine/${name}`, import.meta.url), 'utf8');

function computedMethod(name) {
    const source = read('mixins/diy-table-state.mixin.js');
    const tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    const exported = tree.body.find(node => node.type === 'ExportDefaultDeclaration').declaration;
    const computed = exported.properties.find(property => property.key.name === 'computed').value;
    const method = computed.properties.find(property => property.key.name === name);
    return new Function(`return ({${source.slice(method.start, method.end)}}).${name}`)();
}

function mobileRules(name) {
    const result = compileStyle({ source: compileString(read(`styles/${name}.scss`)).css, id: 'data-v-polish', scoped: true });
    assert.deepEqual(result.errors, []);
    const rules = [];
    postcss.parse(result.code).walkRules(rule => {
        let scope = rule.parent;
        let phoneScoped = false;
        while (scope) {
            if (scope.type === 'atrule' && scope.name === 'media' && /max-width:\s*768px/.test(scope.params)) phoneScoped = true;
            scope = scope.parent;
        }
        assert.equal(phoneScoped, true);
        const declarations = Object.fromEntries(rule.nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.value]));
        rules.push({ selectors: rule.selector.replace(/\[data-v-polish\]/g, '').replace(/\s+/g, ' '), declarations });
    });
    return rules;
}

test('mobile summary excludes audit flags while preserving real zero amounts and query totals', () => {
    const result = computedMethod('MobileSummaryItems').call({
        ModuleMetricItems: [{ Key: 'AutoDataCount', Label: '筛选结果', Value: 75 }],
        secondaryTableReportItems: [
            { Key: 'IsDeleted', Label: '本页是否已删除', Value: 0 },
            { Key: 'Amount', Label: '合计金额', Value: 0 }
        ]
    });
    assert.deepEqual(result.map(item => item.Key), ['AutoDataCount', 'Amount']);
    assert.equal(result[1].Value, 0);
    assert.equal(result[1].Prefix, '¥');
});

test('mobile field descriptions remain accessible without crowded inline text; desktop keeps configured behavior', () => {
    const field = { Component: 'Text', Label: '角色级别', Description: '角色级别范围与管理员权限说明' };
    for (const phone of [true, false]) {
        for (const mode of ['inline', 'tooltip']) {
            const context = { diyStore: { IsPhoneView: phone }, shouldShowLabel: () => true, GetFieldDescriptionMode: () => mode };
            assert.equal(formUtils.methods.ShouldShowFieldDescriptionTooltip.call(context, field), phone || mode === 'tooltip');
            assert.equal(formUtils.methods.ShouldShowInlineFieldDescription.call(context, field), !phone && mode === 'inline');
        }
    }
    assert.equal(formUtils.methods.ShouldShowInlineFieldDescription.call({
        diyStore: { IsPhoneView: true }, shouldShowLabel: () => false, GetFieldDescriptionMode: () => 'inline'
    }, { Component: 'CollapseGroup', Description: '分组业务说明' }), true);
});

test('compact mobile styles compile within the phone breakpoint, keep touch actions and one-line section navigation', () => {
    const list = mobileRules('diy-mobile-list');
    const form = mobileRules('diy-mobile-form');
    const find = (rules, suffix) => rules.find(rule => rule.selectors.endsWith(suffix))?.declarations;
    assert.equal(find(list, '.mobile-list-summary')['min-height'], '28px');
    assert.equal(find(list, '.card-title-row')['min-height'], '32px');
    assert.equal(find(list, '.card-bottom-row')['min-height'], '28px');
    assert.equal(find(list, '.table-card-el-row').gap, '4px');
    assert.equal(find(list, '.table-card-el-row')['padding'], '0 8px 8px');
    assert.equal(find(list, '.box-card-table-row-list.mobile-box-card > .el-card__body').padding, '4px 0 0');
    const card = find(list, '.table-card-el-row .card-wrapper-mobile > .box-card');
    assert.equal(card.border, '1px solid var(--el-border-color-lighter)');
    assert.equal(card['border-radius'], 'var(--mci-radius-sm, 6px)');
    assert.equal(card.background, 'var(--el-bg-color)');
    assert.match(read('styles/diy-mobile-list.scss'), /&\.card-data-animate\.no-padding\s*\{\s*border-left:\s*1px solid var\(--el-border-color-lighter\) !important;/);
    assert.match(read('styles/diy-mobile-list.scss'), /&\.card-data-animate\.no-padding\.card-selected\s*\{\s*border-color:\s*var\(--mci-color-primary, var\(--el-color-primary\)\) !important;/);
    assert.equal(find(list, '.card-mobile-more')['min-height'], '44px');
    assert.equal(find(list, '.card-mobile-detail')['min-height'], '44px');
    assert.equal(find(list, '.table-card-el-row').background, 'transparent');
    assert.equal(find(list, '.card-create-time')['font-size'], 'var(--mci-mobile-caption-font, 12px)');
    assert.equal(find(list, '.card-create-time').color, 'var(--el-text-color-regular)');
    assert.equal(find(list, '.keyword-search .search-input-group .keyword-input')['--mci-keyword-action-width'], '44px');
    assert.equal(find(list, '.mobile-header-center')['margin-inline'], '4px 108px');
    assert.equal(find(form, '.diy-form-section-nav__items')['flex-flow'], 'row nowrap');
    assert.equal(find(form, '.diy-form-section-nav .diy-form-section-nav__item')['min-height'], '44px');
    assert.equal(find(form, '.diy-field-description-hint')['min-height'], '44px');
    assert.equal(find(form, '.field-form')['min-height'], '0');
    assert.equal(find(form, '.diy-form-presentation-main')['border-radius'], 'var(--mci-radius-sm, 6px)');
    assert.equal(find(form, '.diy-form-presentation-main').background, 'var(--el-bg-color)');
    assert.ok(form.some(rule => rule.selectors.includes('.diy-form--view-mode')
        && rule.declarations['grid-template-columns'] === 'minmax(100px, 36%) minmax(0, 1fr)'));
});

test('mobile directory navigation uses the neutral header style without losing its touch target', () => {
    const source = read('left-right/LeftTreeJoinRightForm.vue');
    const trigger = source.match(/<el-button\b[^>]*aria-label="打开项目目录"[^>]*>/)?.[0];
    assert.ok(trigger);
    assert.doesNotMatch(trigger, /type="primary"/);
    assert.match(source, /\.mobile-tree-toolbar \.el-button\s*\{[^}]*width:\s*var\(--mci-touch-target,\s*44px\)/);
});
