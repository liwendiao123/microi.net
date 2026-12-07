import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as Vue from 'vue';
import { renderToString } from '@vue/server-renderer';
import { buildFormPresentationSections, resolveFormPresentationConfig } from '../src/views/form-engine/form-presentation-runtime.js';
import { isWorkbenchPropertyTab, setFormDescriptionIconVisibility, setFormNavigationVisibility, setFormSectionDescriptionMode } from '../src/views/form-engine/form-navigation-settings.js';
import { formMetadataCache, formSessionKey } from '../src/views/form-engine/form-metadata-cache.js';
import schema from '../src/views/form-engine/mixins/diy-form-schema.mixin.js';

const source = fs.readFileSync(new URL('../src/views/form-engine/diy-form.vue', import.meta.url), 'utf8');
const navigationTemplate = source.slice(source.indexOf('<aside '), source.indexOf('</aside>') + '</aside>'.length);
const render = Vue.compile(navigationTemplate);
// 直接运行表单导航的生产方法，提示模式和计数开关共用与实际组件相同的判定。
const mixinSource = fs.readFileSync(new URL('../src/views/form-engine/mixins/diy-form-state.mixin.js', import.meta.url), 'utf8');
const formState = vm.runInNewContext(mixinSource.replace(/^import[\s\S]*?;\r?\n/gm, '').replace('export default', 'globalThis.formState ='));

async function renderNavigation(table) {
    const config = resolveFormPresentationConfig(table, {});
    const sections = buildFormPresentationSections({
        table, config, tabs: [{ Id: 'base', Name: '基本信息' }, { Id: 'contacts', Name: '联系人' }],
        groupedFields: { base: [{ Name: 'Name', Component: 'Text' }], contacts: [{ Name: 'Contacts', Component: 'TableChild' }] }
    });
    const app = Vue.createSSRApp({
        render,
        data: () => ({ ShowPresentationSectionNavigation: true, PresentationNavigationTitle: '表单分组',
            PresentationNavigationCountText: '2 项', PresentationSections: sections, FieldActiveTab: 'base',
            PresentationNavigationFooter: { Visible: false }, EffectivePresentationConfig: config,
            UseTabularFormStyle: table.FormStyle === 'Table' }),
        methods: { ActivatePresentationSection() {}, ShowPresentationNavigationHint: formState.methods.ShowPresentationNavigationHint }
    });
    app.component('fa-icon', { render: () => Vue.h('i') });
    app.directive('safe-html', { getSSRProps: ({ value }) => ({ innerHTML: value }) });
    return renderToString(app);
}

test('navigation switches independently hide subtitle and badge in the real form template', async () => {
    for (const FormStyle of ['Card', 'Table']) {
        for (const hideCount of [false, true]) for (const hideBadge of [false, true]) {
            const html = await renderNavigation({ FormStyle, FormPresentation: { Navigation: { HideCount: hideCount, HideBadge: hideBadge } } });
            const context = `${FormStyle} HideCount=${hideCount}, HideBadge=${hideBadge}`;
            assert.equal(/<small>1 项<\/small>/.test(html), !hideCount, context);
            assert.equal(html.includes('diy-form-section-nav__count'), !hideBadge, context);
            assert.ok(html.includes('联系人'));
            if (FormStyle === 'Card') assert.ok(html.includes('2 项'), '分组总数不受这两个开关影响');
        }
    }
});

test('V8 can hide, show and select the same runtime tabs, including FixedTabs', () => {
    const metadata = [{ Id: 'base', Name: '基本信息' }, { Id: 'files', Name: '附件' }];
    const rendered = [];
    const form = {
        ...schema.methods,
        DiyTableModel: { Tabs: metadata },
        FormTabs: structuredClone(metadata),
        FieldActiveTab: 'base',
        QueueTabRender(tabKey) { rendered.push(tabKey); }
    };
    form.HideFormTab('基本信息');
    assert.equal(form.FieldActiveTab, 'files');
    form.ClickFormTab('base');
    assert.equal(form.FieldActiveTab, 'files');
    form.ShowFormTab('base');
    assert.equal(form.FormTabs[0].Display, true);
    form.ClickFormTab('base');
    assert.equal(form.FieldActiveTab, 'base');
    assert.deepEqual(rendered, ['files', 'base']);
});

test('missing, null and disabled flags preserve legacy navigation; switch strings are normalized', () => {
    for (const value of [undefined, null, '', 0, '0', false, 'false', 'invalid']) {
        const config = resolveFormPresentationConfig({ FormPresentation: { Navigation: { HideCount: value, HideBadge: value } } }, {});
        assert.equal(config.Navigation.HideCount, false);
        assert.equal(config.Navigation.HideBadge, false);
    }
    for (const value of [1, '1', true, 'true']) {
        const config = resolveFormPresentationConfig({ FormPresentation: { Navigation: { HideCount: value, HideBadge: value } } }, {});
        assert.equal(config.Navigation.HideCount, true);
        assert.equal(config.Navigation.HideBadge, true);
    }
});

test('stored table navigation wins over module config without hiding content header statistics', () => {
    const table = { FormPresentation: { Navigation: { HideCount: false, HideBadge: true } } };
    const config = resolveFormPresentationConfig(table, { Navigation: { HideCount: true, HideBadge: false } });
    assert.equal(config.Navigation.HideCount, false);
    assert.equal(config.Navigation.HideBadge, true);
    const [section] = buildFormPresentationSections({ table, config, tabs: [{ Id: 'base', Name: '基础' }],
        groupedFields: { base: [{ Name: 'Name', Component: 'Text', NotEmpty: 1 }] } });
    assert.equal(section.CountLabel, '1 项');
    assert.equal(section.RequiredCount, 1);
});

test('designer saves a partial switch into existing JSON and preserves other configuration', async () => {
    const table = { Id: 'table-1', FormPresentation: JSON.stringify({ Banner: { Icon: 'fa-user' },
        Navigation: { Title: '客户档案', HideBadge: true }, Sections: [{ Id: 'base', Title: '基础' }] }) };
    setFormNavigationVisibility(table, 'HideCount', true);
    const persisted = JSON.parse(table.FormPresentation);
    assert.deepEqual(persisted.Navigation, { Title: '客户档案', HideBadge: true, HideCount: true });
    assert.equal(persisted.Banner.Icon, 'fa-user');
    assert.equal(persisted.Sections[0].Title, '基础');
    assert.deepEqual(Object.keys(table).sort(), ['FormPresentation', 'Id']);
    assert.equal((await renderNavigation(JSON.parse(JSON.stringify(table)))).includes('diy-form-section-nav__count'), false);
    setFormNavigationVisibility(table, 'HideBadge', false);
    assert.equal(JSON.parse(table.FormPresentation).Navigation.HideCount, true);
    assert.equal(JSON.parse(table.FormPresentation).Navigation.HideBadge, false);
    for (const invalid of ['{bad json', '[]', 'true', '{"Navigation":[]}']) {
        const broken = { FormPresentation: invalid };
        assert.throws(() => setFormNavigationVisibility(broken, 'HideCount', true), /配置/);
        assert.equal(broken.FormPresentation, invalid);
    }
    assert.throws(() => setFormNavigationVisibility(table, 'Title', true), /开关/);
    assert.throws(() => setFormNavigationVisibility(table, 'HideCount', 'false'), /布尔/);
});

test('designer renders both switches only inside workbench properties and changes the current form', async () => {
    const designer = fs.readFileSync(new URL('../src/views/form-engine/diy-design.vue', import.meta.url), 'utf8');
    const slot = designer.indexOf('#tab-header');
    const start = designer.lastIndexOf('<DiyForm', slot);
    assert.ok(start > 0, 'the settings must belong to the property form, rather than its outer header');
    const template = designer.slice(start, designer.indexOf('</DiyForm>', slot) + '</DiyForm>'.length);
    const table = { Id: 'table-1', FormPresentation: null };
    const events = new Map();
    const tabs = ['表单信息', '工作台与分组', '事件', '标题、说明与记录切换', '表单 Banner'];
    const app = Vue.createSSRApp({ render: Vue.compile(template), data: () => ({ CurrentDiyTableModel: table, TableId: 'table-1' }),
        computed: {
            FormPresentationSettings() { return resolveFormPresentationConfig(this.CurrentDiyTableModel, {}); },
            FormNavigationVisibility() { return this.FormPresentationSettings.Navigation; }
        },
        methods: { CallbackForm_Table() {}, CallbackFormValueChange_DiyTable() {}, IsWorkbenchPropertyTab: isWorkbenchPropertyTab,
            SetFormNavigationVisibility(key, value) { setFormNavigationVisibility(this.CurrentDiyTableModel, key, value); },
            SetFormSectionDescriptionMode(value) { setFormSectionDescriptionMode(this.CurrentDiyTableModel, value); },
            SetFormDescriptionIconVisibility(value) { setFormDescriptionIconVisibility(this.CurrentDiyTableModel, value); } } });
    app.component('DiyForm', { render() {
        return Vue.h('div', tabs.map(Name => Vue.h('article', { 'data-tab': Name }, this.$slots['tab-header']?.({ tab: { Name }, fields: [] }))));
    } });
    app.component('el-switch', { props: ['modelValue'], emits: ['update:modelValue'], render() {
        events.set(this.$attrs['aria-label'], () => this.$emit('update:modelValue', !this.modelValue));
        return Vue.h('button', { role: 'switch', 'aria-checked': String(this.modelValue) });
    } });
    const html = await renderToString(app);
    assert.ok(html.includes('隐藏分组项数说明'));
    assert.ok(html.includes('隐藏分组数字角标'));
    for (const tab of tabs) {
        const content = html.match(new RegExp(`<article data-tab="${tab}">([^]*?)</article>`))[1];
        assert.equal(content.includes('diy-form-navigation-settings'), tab === '工作台与分组');
    }
    assert.ok(source.includes('<slot name="tab-header" :tab="tab" :fields="DiyFieldListGrouped[tab.Id || tab.Name] || []" />'));
    assert.equal(isWorkbenchPropertyTab({ Id: 'A1B2C3D4-1111-4A11-8111-000000000001', Name: 'Workbench' }), true);
    assert.equal(isWorkbenchPropertyTab({ Id: 'tenant-tab', Name: '重命名的分组' }, [{ Name: 'FormPresentationMode' }]), true);
    assert.equal(isWorkbenchPropertyTab({ Name: '表单信息' }, [{ Name: 'Name' }]), false);
    assert.deepEqual([...events.keys()].sort(), ['隐藏分组数字角标', '隐藏分组项数说明', '默认不显示说明图标'].sort());
    events.get('隐藏分组项数说明')(); events.get('隐藏分组数字角标')();
    assert.deepEqual(JSON.parse(table.FormPresentation).Navigation, { HideCount: true, HideBadge: true });
});

test('actual designer handler and save path send only the existing presentation column', () => {
    const designer = fs.readFileSync(new URL('../src/views/form-engine/diy-design.vue', import.meta.url), 'utf8');
    const method = (start, end) => designer.slice(designer.indexOf(`        ${start}(`), designer.indexOf(`        ${end}(`)).trim().replace(/,$/, '');
    const methods = new Function('setFormNavigationVisibility', 'lodash', 'formSessionKey', 'formMetadataCache', `return ({
        ${method('SetFormNavigationVisibility', 'CallbackFormValueChange_DiyTable')},
        ${method('UptDiyTable', 'SaveAllDiyField')},
        ${method('DiyTableJsonToStr', 'DiyFieldJsonToStr')}
    });`)(setFormNavigationVisibility, { cloneDeep: structuredClone }, formSessionKey, formMetadataCache);
    const table = { Id: 't1', OsClient: 'old-tenant', FormPresentation: '{"Navigation":{"Title":"档案"}}' };
    const propertyModel = { ...table };
    const writes = [];
    const tips = [];
    const host = { ...methods, CurrentDiyTableModel: table, $refs: { diyform_diy_table: { FormDiyTableModel: propertyModel } },
        DiyApi: { FormEngine: { UptFormData: '/existing-form-update' } }, DiyCommon: {
            IsNull: value => value == null || value === '', Base64EncodeDiyTable() {}, GetOsClient: () => 'current-tenant',
            Post: (url, payload) => writes.push({ url, payload }), Tips: (...args) => tips.push(args)
        } };
    host.SetFormNavigationVisibility('HideCount', true);
    host.SetFormNavigationVisibility('HideBadge', true);
    assert.equal(table.FormPresentation, propertyModel.FormPresentation);
    host.UptDiyTable();
    assert.equal(writes[0].url, '/existing-form-update');
    assert.equal(writes[0].payload.OsClient, 'current-tenant');
    assert.equal(writes[0].payload.FormEngineKey, 'Diy_Table');
    assert.deepEqual(JSON.parse(writes[0].payload.FormPresentation).Navigation, { Title: '档案', HideCount: true, HideBadge: true });
    assert.equal(Object.hasOwn(writes[0].payload, 'FormHideNavigationCount'), false);
    const saved = table.FormPresentation;
    host.SetFormNavigationVisibility('HideCount', 'false');
    assert.equal(table.FormPresentation, saved);
    assert.equal(tips.length, 1);
});
