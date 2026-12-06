import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse, compileTemplate } from "@vue/compiler-sfc";
import { compileString } from "sass";
import postcss from "postcss";

const filename = new URL("../src/views/form-engine/diy-form-full.vue", import.meta.url);
const source = readFileSync(filename, "utf8");
const descriptor = parse(source).descriptor;

test("all three form modes use a suggestion combobox that locates a field", () => {
    const result = compileTemplate({ source: descriptor.template.content, filename: filename.pathname, id: "workspace-tools" });
    assert.deepEqual(result.errors, []);
    assert.equal((descriptor.template.content.match(/<el-autocomplete\b/g) || []).length, 6);
    assert.equal((descriptor.template.content.match(/@select="SelectFormFieldSuggestion"/g) || []).length, 6);
    assert.match(source, /revealFormField\(/);
});

test("各类表单工具栏分别遵循模块的字段搜索与记录切换开关", () => {
    const template = descriptor.template.content;
    assert.equal((template.match(/v-if="ShowWorkspaceFieldSearch[^"]*" class="diy-form-(?:header-search|field-search-toolbar)/g) || []).length, 6);
    assert.equal((template.match(/v-if="[^"]*ShowWorkspaceRecordSelector"/g) || []).length, 4);
    assert.match(source, /ShowWorkspaceFieldSearch\(\)[\s\S]*?normalizeFormSwitchValue\(this\.SysMenuModel\?\.HideFormFieldSearch\)/);
    assert.match(source, /ShowWorkspaceRecordSelector\(\)[\s\S]*?normalizeFormSwitchValue\(this\.SysMenuModel\?\.HideFormRecordSearch\)/);
});

test("隐藏总数只关闭计数，各种表单打开方式继续使用同一记录切换控件", async () => {
    const { normalizeFormSwitchValue } = await import("../src/utils/form-switch-value.js");
    const start = source.indexOf("        WorkspaceRecordCount() {");
    const end = source.indexOf("        WorkspaceRecordSelectorPlaceholder()", start);
    const { WorkspaceRecordCount } = new Function("normalizeFormSwitchValue",
        `return ({${source.slice(start, end)}});`)(normalizeFormSwitchValue);
    const vm = { EffectiveRecordNavigator: { RowCount: 88 }, WorkspaceRecordOptions: [1], SysMenuModel: {} };
    for (const value of [undefined, null, 0, "0", false]) {
        vm.SysMenuModel.HideFormRecordCount = value;
        assert.equal(WorkspaceRecordCount.call(vm), 88);
    }
    for (const value of [1, "1", true]) {
        vm.SysMenuModel.HideFormRecordCount = value;
        assert.equal(WorkspaceRecordCount.call(vm), null);
    }
    assert.equal((descriptor.template.content.match(/v-if="WorkspaceRecordCount !== null" class="diy-form-record-count"/g) || []).length, 4);
});

test("page workspace puts primary save before injected business actions", () => {
    const start = source.indexOf('class="form-actions diy-form-dialog-actions diy-form-toolbar"');
    const end = source.indexOf('<!--移动端底部固定操作条', start);
    const toolbar = source.slice(start, end);
    assert.ok(toolbar.indexOf('SaveDiyTableCommonPage(!IsEmbeddedMode)') < toolbar.indexOf('name="workspace-actions"'));
});

test("record navigator shares readable record headings and uses a friendly ordinal fallback", () => {
    const start = source.indexOf("        GetWorkspaceRecordLabel(record) {");
    const method = source.slice(start, source.indexOf("async SwitchWorkspaceRecord", start));
    assert.match(method, /getFormRecordDisplayTitle/);
    assert.doesNotMatch(method, /id\.slice\(/);
    assert.match(method, /第.*条记录/);
});

test("AutoNumber uses explicit radio choices without changing persisted rule values", () => {
    const auto = parse(readFileSync(new URL("../src/views/form-engine/diy-field-component/diy-autonumber.vue", import.meta.url), "utf8")).descriptor.template.content;
    assert.match(auto, /<el-radio-group v-model="configForm.DataRule"/);
    assert.match(auto, /<el-radio-group v-model="configForm.CreateRule"/);
    assert.match(auto, /<el-radio value="NoDeleted"/);
    assert.match(auto, /<el-radio value="MaxValueAdd1"/);
    assert.equal((auto.match(/<el-radio value=""/g) || []).length, 2);
});

test("fuzzy field suggestions include collapsed business fields and exclude access-hidden fields", async () => {
    const { getFormFieldSuggestions } = await import("../src/views/form-engine/form-field-search.js");
    const fields = [
        { Id: "name", Name: "ProjectName", Label: "项目名称", _baseIsShow: true, _isShow: false, _collapseHidden: true },
        { Id: "secret", Name: "PrivateName", Label: "项目私密名称", _baseIsShow: false, _isShow: false },
        { Id: "title", Name: "Title", Label: "标题", _isShow: true }
    ];
    assert.deepEqual(getFormFieldSuggestions(fields, "项名").map(item => item.fieldId), ["name"]);
    assert.deepEqual(getFormFieldSuggestions(fields, "proj name").map(item => item.fieldId), ["name"]);
});

test("field location opens its section and groups, scopes DOM lookup and refuses hidden fields", async () => {
    const { revealFormField } = await import("../src/views/form-engine/form-field-search.js");
    let scrolled = 0, focused = 0;
    const node = { dataset: { fieldId: "target" }, scrollIntoView() { scrolled++; }, querySelector() { return { focus() { focused++; } }; } };
    const target = { Id: "target", Name: "Title", Tab: "details", _baseIsShow: true, _isShow: false, _collapseHidden: true, _collapsedByFieldId: "group" };
    const form = { DiyFieldList: [target], FormTabs: [{ Id: "details", Name: "详细信息" }], FieldActiveTab: "base", CollapseGroupState: {}, FieldTabsState: {}, renderedTabs: new Set(), renderedFieldCounts: {}, DiyFieldListGrouped: { details: [target] }, $el: { querySelectorAll() { return [node]; } }, $nextTick: async () => {}, tabClickField(tab) { this.FieldActiveTab = tab.name; }, RefreshDiyFieldRuntimeState() { target._isShow = true; } };
    assert.equal(await revealFormField(form, "target"), true);
    assert.equal(form.FieldActiveTab, "details");
    assert.equal(form.CollapseGroupState.group, false);
    assert.equal(scrolled, 1); assert.equal(focused, 1);
    target._baseIsShow = false;
    assert.equal(await revealFormField(form, "target"), false);
    assert.equal(scrolled, 1);
});

test("locating a never-opened tab resolves fresh group membership before expanding", async () => {
    const { revealFormField } = await import("../src/views/form-engine/form-field-search.js");
    const target = { Id: "target", Name: "Name", Tab: "other", _baseIsShow: true };
    const form = {
        DiyFieldList: [target], FormTabs: [{ Id: "other" }], FieldActiveTab: "first", CollapseGroupState: {},
        DiyFieldListGrouped: { other: [target] }, renderedFieldCounts: {}, $nextTick: async () => {},
        tabClickField(tab) { this.FieldActiveTab = tab.name; },
        RefreshDiyFieldRuntimeState() {
            target._collapseHidden = this.CollapseGroupState.group !== false;
            target._collapsedByFieldId = target._collapseHidden ? "group" : "";
            target._isShow = !target._collapseHidden;
        },
        $el: { querySelectorAll: () => [{ dataset: { fieldId: "target" }, scrollIntoView() {}, querySelector: () => null }] }
    };
    assert.equal(await revealFormField(form, "target"), true);
    assert.equal(form.CollapseGroupState.group, false);
});

test("all toolbar controls share one density height and compact form spacing keeps phone targets", () => {
    const css = compileString(readFileSync(new URL("../src/views/form-engine/styles/diy-form-full.global.scss", import.meta.url), "utf8")).css;
    const root = postcss.parse(css);
    const controls = [".el-button", ".el-input__wrapper", ".el-select__wrapper", ".diy-form-record-count"];
    for (const control of controls) {
        let found = false;
        root.walkRules(rule => {
            if (!rule.selector.includes(".diy-form-toolbar") || !rule.selector.includes(control)) return;
            rule.walkDecls("height", declaration => { if (declaration.value.includes("--mci-form-toolbar-height")) found = true; });
        });
        assert.ok(found, `${control} must share the save toolbar density height`);
    }
    for (const selector of [".diy-standard-form-banner__content", ".diy-form-section-head", ".diy-modern-field-card", ".diy-collapse-group__header", ".el-tabs__item"]) {
        let compact = false;
        root.walkRules(rule => { if (rule.selector.includes('data-mci-ui-density="90"') && rule.selector.includes(selector)) compact = true; });
        assert.ok(compact, `${selector} must have explicit compact geometry`);
    }
    const sharedTabs = readFileSync(new URL("../src/styles/mci-design.scss", import.meta.url), "utf8");
    assert.match(sharedTabs, /\.mci-tabs:is\(\.mci-tabs--module, \.mci-tabs--right-panel, \.mci-tabs--form\)[\s\S]*?\.el-tabs__item\s*\{[^}]*min-height:\s*var\(--mci-ui-tab-height, 34px\)/);
    let mobileTarget = false;
    root.walkRules(rule => {
        if (!rule.selector.includes(".diy-form-toolbar") && !rule.selector.includes(".diy-collapse-group__header")) return;
        for (let parent = rule.parent; parent; parent = parent.parent) {
            if (parent.type === "atrule" && parent.name === "media" && parent.params.includes("767px")) {
                rule.walkDecls("min-height", item => { if (item.value.includes("44px")) mobileTarget = true; });
            }
        }
    });
    assert.ok(mobileTarget, "small density must retain 44px phone touch targets");
});
