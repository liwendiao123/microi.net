import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
    buildFormPresentationSections,
    collectFormSectionBadgeApiGroups,
    formatPresentationText,
    getFormSectionBadgeRefreshSeconds,
    getPresentationValueByPath,
    resolveFormPresentationConfig,
    resolveFormSectionBadgeValue,
    resolveFormStyle
} from "../src/views/form-engine/form-presentation-runtime.js";
import { selectModuleView } from "../src/views/form-engine/form-view-blocks/view-schema-runtime.js";

test("form style defaults to Table for old or unknown metadata and accepts explicit Card", () => {
    for (const stored of [undefined, null, "", "Table", "unknown", 1, { style: "Card" }]) {
        assert.equal(resolveFormStyle(stored), "Table");
    }
    assert.equal(resolveFormStyle("Card"), "Card");
    assert.equal(resolveFormStyle(" card "), "Card");
});

test("forms default to the modern workbench while classic remains an explicit escape", () => {
    const defaults = resolveFormPresentationConfig({}, {}, "");
    assert.equal(defaults.Presentation, "ControlCenter");
    assert.equal(defaults.Navigation.Title, "表单分组");
    assert.equal(defaults.Navigation.CountText, "{count} 项");

    const classic = resolveFormPresentationConfig(
        { FormPresentation: { Presentation: "ControlCenter" } },
        { Presentation: "SettingsCenter" },
        "Classic"
    );
    assert.equal(classic.Presentation, "Classic");
});

test("legacy SettingsCenter is canonicalized to the shared ControlCenter contract", () => {
    const resolved = resolveFormPresentationConfig({}, { Presentation: "SettingsCenter" }, "");
    assert.equal(resolved.Presentation, "ControlCenter");
});

test("table tab position wins over compatibility config and missing positions default to top", () => {
    for (const position of ["top", "left", "bottom", "right"]) {
        const table = { TabsPosition: ` ${position.toUpperCase()} `, FormPresentation: { Navigation: { Position: "left" } } };
        assert.equal(resolveFormPresentationConfig(table, { SectionNavigationPosition: "right" }).Navigation.Position, position);
    }
    for (const TabsPosition of [undefined, null, "", "  ", "unknown"]) {
        assert.equal(resolveFormPresentationConfig({ TabsPosition }, { SectionNavigationPosition: "Left" }).Navigation.Position, "top");
    }
    assert.equal(resolveFormPresentationConfig({ FormPresentationConfig: '{"Navigation":{"Position":"Bottom"}}' }).Navigation.Position, "bottom");
    assert.equal(resolveFormPresentationConfig({ TabsPosition: "", FormPresentationConfig: '{"Navigation":{"Position":"Bottom"}}' }).Navigation.Position, "bottom");
    assert.equal(resolveFormPresentationConfig({ FormPresentation: '{"Navigation":{"Position":""}}' }, { SectionNavigationPosition: "Right" }).Navigation.Position, "top");
});

test("the saved legacy List ViewSchema defaults cannot move native form tabs", () => {
    const module = { EnableViewSchema: 1, ViewSchema: { Views: [
        { Scene: "List", Device: "PC", Enabled: true, Layout: {
            Form: { Presentation: "ControlCenter", SectionNavigation: "Auto", SectionNavigationPosition: "Left" }
        } }
    ] } };
    const legacy = selectModuleView(module, { scene: "List", device: "PC" }).Layout.Form;
    assert.equal(legacy.SectionNavigationPosition, "Left", "the historical layout really persisted Left");
    assert.equal(resolveFormPresentationConfig({ TabsPosition: "" }, legacy).Navigation.Position, "top");
    assert.equal(resolveFormPresentationConfig({ TabsPosition: "left" }, legacy).Navigation.Position, "left");
});

test("physical navigation settings take precedence over nested historical settings", () => {
    const historical = { Navigation: { Mode: "Sidebar", Title: "旧名称", CountText: "旧单位", FooterTitle: "旧标题", FooterHtml: "旧正文", HideBadge: true } };
    const table = {
        FormPresentation: historical,
        FormSectionNavigation: "Tabs",
        FormNavigationTitle: "当前名称",
        FormNavigationCountText: "{count} 组",
        FormNavigationFooterTitle: "当前标题",
        FormNavigationFooterHtml: ""
    };
    const { Navigation } = resolveFormPresentationConfig(table, {});
    assert.equal(Navigation.Mode, "Tabs");
    assert.equal(Navigation.Title, "当前名称");
    assert.equal(Navigation.CountText, "{count} 组");
    assert.equal(Navigation.FooterTitle, "当前标题");
    assert.equal(Navigation.FooterHtml, "");
    assert.equal(Navigation.HideBadge, true);
    assert.equal(resolveFormPresentationConfig({ FormPresentation: historical, FormSectionNavigation: null }).Navigation.Mode, "Sidebar");
});

test("diy_table presentation and Tabs metadata override the legacy module configuration", () => {
    const config = resolveFormPresentationConfig({
        FormPresentation: JSON.stringify({
            NavigationTitle: "业务分组",
            Sections: [{ Key: "base", Title: "表级标题", CountSuffix: "个配置" }]
        })
    }, {
        NavigationTitle: "旧配置分组",
        Sections: [{ Key: "base", Title: "旧模块标题", Icon: "far fa-star" }]
    });
    const sections = buildFormPresentationSections({
        table: {
            Description: "测试表",
            Tabs: [{ Id: "base", Name: "基础", Title: "表级 Tab 标题", SubtitleHtml: "表级共 {count} 项" }]
        },
        config,
        tabs: [{ Id: "base", Name: "基础" }],
        groupedFields: { base: [{ Name: "Name", Component: "Text", NotEmpty: 1 }] }
    });

    assert.equal(config.Navigation.Title, "业务分组");
    assert.equal(sections[0].Title, "表级 Tab 标题");
    assert.equal(sections[0].Icon, "far fa-star");
    assert.equal(sections[0].NavigationSubtitleHtml, "表级共 1 项");
    assert.equal(sections[0].RequiredCount, 1);
});

test("semantic diy_table fields override legacy FormPresentation JSON", () => {
    const config = resolveFormPresentationConfig({
        FormPresentation: JSON.stringify({
            Presentation: "Classic",
            NavigationTitle: "旧分组",
            WorkbenchEyebrow: "OLD WORKBENCH",
            RecordSelector: {
                Placeholder: "旧占位",
                LabelFields: ["OldName"]
            }
        }),
        FormPresentationMode: "ControlCenter",
        FormNavigationTitle: "业务分组",
        FormWorkbenchEyebrow: "FORM WORKBENCH",
        FormWorkbenchDescription: "<b>统一表单工作台</b>",
        FormRecordSelectorPlaceholder: "搜索并切换记录",
        FormRecordSelectorLabelFields: "[\"Name\",\"Code\"]"
    }, {}, "");

    assert.equal(config.Presentation, "ControlCenter");
    assert.equal(config.Navigation.Title, "业务分组");
    assert.equal(config.WorkbenchEyebrow, "FORM WORKBENCH");
    assert.equal(config.WorkbenchDescription, "<b>统一表单工作台</b>");
    assert.equal(config.RecordSelector.Placeholder, "搜索并切换记录");
    assert.deepEqual(config.RecordSelector.LabelFields, ["Name", "Code"]);
});

test("record selector label fields also accept designer-friendly comma separated values", () => {
    const config = resolveFormPresentationConfig({
        FormRecordSelectorLabelFields: "Name，Code\nAccount"
    }, {}, "");

    assert.deepEqual(config.RecordSelector.LabelFields, ["Name", "Code", "Account"]);
});

test("section counts include collapsed fields while excluding layout controls and base-hidden fields", () => {
    const [section] = buildFormPresentationSections({
        table: { Description: "系统设置" },
        config: resolveFormPresentationConfig({}, {}),
        tabs: [{ Id: "info", Name: "info", CountSuffix: "项" }],
        groupedFields: {
            info: [
                { Name: "Divider1", Component: "Divider", NotEmpty: 1 },
                { Name: "Name", Component: "Text", NotEmpty: "true" },
                { Name: "Hidden", Component: "Text", NotEmpty: 1, _isShow: false },
                { Name: "Collapsed", Component: "Text", NotEmpty: 0, _baseIsShow: true, _isShow: false },
                { Name: "BaseHidden", Component: "Text", NotEmpty: 1, _baseIsShow: false, _isShow: false },
                { Name: "Remark", Component: "Textarea", NotEmpty: 0 }
            ]
        }
    });

    assert.equal(section.Title, "系统设置");
    assert.equal(section.FieldCount, 3);
    assert.equal(section.RequiredCount, 1);
    assert.equal(section.CountLabel, "3 项");
    assert.equal(section.RequiredLabel, "1 必填项");
});

test("legacy none placeholders fall back to the table description", () => {
    const [section] = buildFormPresentationSections({
        tabs: [{ Id: "none", Name: "no, none", Title: "no, none" }],
        groupedFields: { none: [] },
        table: { Description: "订单信息" },
        config: {}
    });
    assert.equal(section.Title, "订单信息");
    assert.equal(section.SectionTitle, "订单信息");
});

test("layout hosts count their real custom editor while ordinary or hidden dividers remain decorative", () => {
    const count = fields => buildFormPresentationSections({ table: {}, config: {}, tabs: [{ Id: "mcp", Name: "mcp" }], groupedFields: { mcp: fields } })[0].FieldCount;
    assert.equal(count([{ Name: "RoleMcpPermissionSection", Component: "Divider", Config: { DevComponentName: "SysrolePermissionField" } }]), 1);
    assert.equal(count([{ Name: "line", Component: "Divider", Config: {} }]), 0);
    assert.equal(count([{ Name: "hiddenHost", Component: "Divider", Config: { DevComponentName: "SysrolePermissionField" }, _baseIsShow: false }]), 0);
});

test("single default section inherits the configured form subtitle", () => {
    const [section] = buildFormPresentationSections({
        tabs: [{ Id: "none", Name: "none", Icon: "far fa-file-alt" }],
        groupedFields: { none: [] },
        table: { Description: "接口引擎" },
        config: { WorkbenchDescription: "<b>维护接口业务配置</b>" }
    });
    assert.equal(section.Icon, "far fa-file-alt");
    assert.equal(section.SectionSubtitleHtml, "<b>维护接口业务配置</b>");
});

test("badge requests are grouped by ApiEngineKey and values resolve per section", () => {
    const config = resolveFormPresentationConfig({}, {});
    const sections = buildFormPresentationSections({
        config,
        tabs: [
            {
                Id: "base",
                Name: "基础",
                BadgeApiEngineKey: "form_section_counts",
                BadgeParamMap: "{\"Scope\":\"current\"}",
                BadgeRefreshSeconds: 30
            },
            { Id: "security", Name: "安全", BadgeApiEngineKey: "form_section_counts", BadgeValuePath: "Data.Values.{SectionKey}", BadgeRefreshSeconds: 60 },
            { Id: "mobile", Name: "移动端", BadgeApiEngineKey: "mobile_count" }
        ],
        groupedFields: {}
    });
    const groups = collectFormSectionBadgeApiGroups(sections);

    assert.equal(groups.size, 2);
    assert.deepEqual(groups.get("form_section_counts").map((item) => item.section.Key), ["base", "security"]);
    assert.deepEqual(groups.get("form_section_counts")[0].badge.ParamMap, { Scope: "current" });
    assert.equal(getFormSectionBadgeRefreshSeconds(sections), 30);
    assert.equal(resolveFormSectionBadgeValue(
        { Data: { Sections: { base: 23 } } },
        groups.get("form_section_counts")[0]
    ), 23);
    assert.equal(resolveFormSectionBadgeValue(
        { Data: { Values: { security: 3 } } },
        groups.get("form_section_counts")[1]
    ), 3);
});

test("presentation value paths reject prototype traversal and text templates keep unknown tokens", () => {
    const source = { Data: { Rows: [{ Value: 8 }] } };
    assert.equal(getPresentationValueByPath(source, "Data.Rows[0].Value"), 8);
    assert.equal(getPresentationValueByPath(source, "Data.__proto__.polluted", "blocked"), "blocked");
    assert.equal(formatPresentationText("{count} 项 / {unknown}", { count: 5 }), "5 项 / {unknown}");
});

test("form presentation HTML is sanitized before the safe HTML directive renders it", async () => {
    const root = new URL("../", import.meta.url);
    const [form, state] = await Promise.all([
        readFile(new URL("src/views/form-engine/diy-form.vue", root), "utf8"),
        readFile(new URL("src/views/form-engine/mixins/diy-form-state.mixin.js", root), "utf8")
    ]);
    assert.doesNotMatch(form, /\bv-html\s*=/);
    assert.equal((form.match(/v-safe-html=/g) || []).length >= 3, true);
    assert.match(state, /import \{ sanitizeHtml \} from "@\/utils\/safe-html\.js"/);
    assert.match(state, /NavigationSubtitleHtml:\s*sanitizeHtml/);
    assert.match(state, /SectionSubtitleHtml:\s*sanitizeHtml/);
    assert.match(state, /FooterDescriptionHtml:\s*sanitizeHtml/);
    assert.match(form, /diy-form-section-head__icon/u);
    assert.match(form, /ResolveTabIcon\(ActivePresentationSection\.Icon,\s*ActivePresentationSection\.Index\)/u);
});
