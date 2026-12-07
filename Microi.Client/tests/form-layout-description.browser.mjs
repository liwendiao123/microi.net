import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { compileScript, compileStyle, compileTemplate, parse } from "@vue/compiler-sfc";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { compileString } from "sass";

const client = fileURLToPath(new URL("../", import.meta.url));
const formRoot = path.join(client, "src/views/form-engine");
const files = [
    "diy-components/DiyFieldDescriptionHint.vue",
    "diy-field-component/diy-collapse-group.vue",
    "diy-field-component/diy-tabs.vue",
    "diy-field-component/diy-input.vue",
    "diy-components/DiyFormValidationMessage.vue"
];
const read = (file) => readFileSync(file, "utf8");
const sass = (source, file) => compileString(source, {
    url: pathToFileURL(file),
    importers: [{ findFileUrl: (url) => url.startsWith("@/") ? pathToFileURL(path.join(client, "src", url.slice(2))) : null }],
    logger: { debug() {}, warn() {} }
}).css;
const components = new Map(files.map((name, index) => {
    const filename = path.join(formRoot, name);
    const id = `data-v-layout-hint-${index}`;
    const { descriptor, errors } = parse(read(filename), { filename });
    assert.deepEqual(errors, []);
    const script = compileScript(descriptor, { id, genDefaultAs: "component" });
    const template = compileTemplate({
        id, filename, source: descriptor.template.content, scoped: true,
        compilerOptions: { bindingMetadata: script.bindings }
    });
    assert.deepEqual(template.errors, []);
    const style = descriptor.styles.map((block) => {
        const result = compileStyle({ id, source: block.lang === "scss" ? sass(block.content, filename) : block.content, scoped: block.scoped });
        assert.deepEqual(result.errors, []);
        return result.code;
    }).join("\n");
    return [filename, {
        script: `${script.content}\n${template.code}\ncomponent.render = render;\ncomponent.__scopeId = ${JSON.stringify(id)};\nexport default component;`,
        style
    }];
}));

const forms = read(path.join(formRoot, "diy-form.vue"));
const navigation = forms.match(/<aside v-if="ShowPresentationSectionNavigation"[\s\S]*?<\/aside>/)?.[0];
const tabHeaders = forms.match(/<el-tabs\s+id="field-form-tabs"[\s\S]*?<\/template>(?=\s*<!-- 性能优化)/)?.[0];
const heading = forms.match(/<header\s+v-if="ShowPresentationSectionHeader"[\s\S]*?<\/header>/)?.[0];
const fieldBlock = forms.match(/<component\s+v-for="block in GetRenderedFormBlocks[^]*?\r?\n\s*>/)?.[0];
const fieldFragment = forms.match(/function FormFieldFragment\([^]*?\r?\n}/)?.[0];
const validationSlot = forms.match(/<template #error="\{ error \}">[^]*?<\/template>/)?.[0];
assert.ok(navigation && tabHeaders && heading && fieldBlock && fieldFragment && validationSlot);
const tableFormCss = ["styles/diy-form.scss", "styles/diy-mobile-form.scss", "styles/diy-form-table.scss"].map(name => {
    const filename = path.join(formRoot, name);
    const result = compileStyle({ source: sass(read(filename), filename), id: "data-v-table-fixture", scoped: true });
    assert.deepEqual(result.errors, []);
    return result.code;
}).join("\n");
const css = [
    read(path.join(client, "node_modules/element-plus/dist/index.css")),
    ...["styles/itdos.diy.scss", "styles/mci-design.scss", "styles/ui-density.scss"].map((name) => {
        const file = path.join(client, "src", name);
        return sass(read(file), file);
    }),
    ...[...components.values()].map((component) => component.style), tableFormCss,
    ...["styles/diy-form.scss", "styles/diy-form-full.global.scss"].map((name) => {
        const file = path.join(formRoot, name);
        return sass(read(file), file);
    })
].join("\n");

const bundle = await build({
    stdin: { resolveDir: client, contents: `
        import { computed, createApp, ref, reactive } from "vue/dist/vue.esm-bundler.js";
        import ElementPlus from "element-plus";
        import Hint from "./src/views/form-engine/${files[0]}";
        import CollapseGroup from "./src/views/form-engine/${files[1]}";
        import FieldTabs from "./src/views/form-engine/${files[2]}";
        import DiyInput from "./src/views/form-engine/${files[3]}";
        import DiyFormValidationMessage from "./src/views/form-engine/${files[4]}";
        import { SafeHtmlDirective } from "./src/utils/safe-html.js";
        import schema from "./src/views/form-engine/mixins/diy-form-schema.mixin.js";
        import formState from "./src/views/form-engine/mixins/diy-form-state.mixin.js";
        import formUtils from "./src/views/form-engine/mixins/form-utils.mixin.js";
        import formData from "./src/views/form-engine/mixins/diy-form-data.mixin.js";
        import { applyUiDensity } from "./src/utils/ui-density.js";
        import { formDescriptionAppearanceKey } from "./src/views/form-engine/utils/layout-description.js";
        import { buildFormPresentationSections, resolveFormPresentationConfig } from "./src/views/form-engine/form-presentation-runtime.js";

        const description = "<b>维护生产关联</b>与工单<script>window.invalidDescription = true</script>";
        const group = reactive({ Label:"生产关联", _collapseChildCount:4, Config:{ CollapseGroup:{ Description:description } } });
        const tabs = reactive({ Label:"任务页签", Config:{ FieldTabs:{
            Description:"切换查看任务与工单", Tabs:[{ Key:"tasks", Title:"任务" }, { Key:"orders", Title:"工单" }]
        } } });
        const table = { Tabs:[{ Id:"first", Name:"业务信息", Description:"查看业务信息" }, { Id:"second", Name:"其他" }],
            FormPresentation:{ SectionDescriptionMode:"tooltip" } };
        const config = reactive(resolveFormPresentationConfig(table));
        const sections = buildFormPresentationSections({ table, tabs:table.Tabs, config });
        const active = ref("first");
        const app = createApp({
            components:{ DiyFieldDescriptionHint:Hint, CollapseGroup, FieldTabs },
            data: () => ({ group, tabs, FieldActiveTab:active, EffectivePresentationConfig:config,
                PresentationSections:sections, ShowPresentationSectionNavigation:true, IsControlCenterPresentation:true,
                ShowPresentationSectionHeader:true, UseTabularFormStyle:false,
                PresentationNavigationTitle:"表单分组", PresentationNavigationCountText:"2 项", PresentationNavigationFooter:{} }),
            computed:{
                ActivePresentationSection(){ return sections.find(section => section.Key === this.FieldActiveTab); },
                ShowActivePresentationSectionHint(){ return this.ActivePresentationSection.DescriptionMode === "tooltip" && !!this.ActivePresentationSection.SectionSubtitleHtml; }
            },
            methods:{
                ShowPresentationNavigationHint(section){ return !config.Navigation.HideCount && section.DescriptionMode === "tooltip" && !!section.NavigationDescriptionHtml; },
                showSectionTitleTooltip(){},
                ResolveTabIcon(){ return "folder"; },
                ActivatePresentationSection(section){ this.FieldActiveTab = section.Key; },
                toggleGroup(field, collapsed){ field._collapseCollapsed = collapsed; }
            },
            template: ${JSON.stringify(`<div class="itdos-diy-form diy-form--controlcenter">
                <div class="container-form-item diy-description-hover-area">
                    <label for="fixture-field">附件<DiyFieldDescriptionHint label="附件" description="附件格式说明" /></label>
                    <input id="fixture-field" />
                </div>
                <CollapseGroup ref="collapseGroup" :field="group" @callback-group-collapse-change="toggleGroup" />
                <FieldTabs ref="fieldTabs" :field="tabs" />
                <div class="diy-form-presentation-layout has-section-nav section-nav-left">
                    ${navigation}<section class="diy-form-presentation-main">${heading}</section>
                </div></div>`)}
        });
        app.config.globalProperties.DiyCommon = { Tips(){} };
        app.component("fa-icon", { template:"<span aria-hidden='true'>▪</span>" });
        app.directive("safe-html", SafeHtmlDirective);
        app.provide(formDescriptionAppearanceKey, computed(() => config));
        const instance = app.use(ElementPlus).mount("#fixture");
        window.setFixtureDensity = (value) => applyUiDensity(value, {persist:false});
        window.setFixtureMode = (value) => { group.Config.CollapseGroup.DescriptionMode=value; tabs.Config.FieldTabs.DescriptionMode=value; };
        window.hideFixtureIcons = (value) => { config.HideDescriptionIconByDefault = value; };
        window.setFixtureDescription = (value) => { group.Config.CollapseGroup.Description=value; tabs.Config.FieldTabs.Description=value; };
        window.setFixtureTabDescription = (value) => { tabs.Config.FieldTabs.Description=value; };
        window.setFixtureTabPosition = (value) => { tabs.Config.FieldTabs.Position=value; };
        window.setFixtureTabType = (value) => { tabs.Config.FieldTabs.Type=value; };
        window.openFixtureConfig = (ref) => instance.$refs[ref].openConfig();
        window.readFixtureModes = () => [group.Config.CollapseGroup.DescriptionMode, tabs.Config.FieldTabs.DescriptionMode];

        // 使用原生表单的分组导航、Tab 标题、配置解析和切换方法。夹具仅提供元数据及轻量正文。
        window.mountNavigationFixture = () => {
            const model = { Id: "sample", FormStyle: "Table", TabsPosition: "",
                Tabs: [{ Id:"base", Name:"基本信息", Description:"请维护基础资料" },
                    { Id:"extra", Name:"其他信息", BadgeApiEngineKey:"fixture_stats" }] };
            const fixture = createApp({
                __scopeId: "data-v-table-fixture",
                components: { DiyFieldDescriptionHint: Hint },
                data: () => ({
                    DiyTableModel: model, FormTabs: model.Tabs,
                    PresentationConfig: { SectionNavigationPosition: "Left" },
                    PresentationSectionStatValues: { extra: 0 }, FieldActiveTab: "base",
                    diyStore: { IsPhoneView: false }, FormMode: "View",
                    DiyFieldList: [], GetCurrentUser: {}
                }),
                computed: formState.computed,
                methods: {
                    ...formUtils.methods, ...formState.methods, ...schema.methods,
                    GetLabelPosition() { return "top"; },
                    QueueTabRender() {},
                    ResolveTabIcon(icon) { return icon || "fallback"; },
                    showSectionTitleTooltip() {}
                },
                template: ${JSON.stringify(`<div :class="rootClass"><div :class="presentationLayoutClass">
                    ${navigation}<section class="diy-form-presentation-main">
                        ${tabHeaders}<div class="fixture-content">{{ tab.Name }}正文</div></el-tab-pane></template></el-tabs>
                    </section></div></div>`)}
            });
            fixture.config.globalProperties.DiyCommon = { IsNull: value => value == null || value === "" };
            fixture.config.globalProperties.$t = (key, values) => key.endsWith("itemCount") ? values.count + " 项" : key;
            fixture.component("fa-icon", { props: ["icon"], template: "<span :data-icon='icon' aria-hidden='true'>▪</span>" });
            fixture.directive("safe-html", SafeHtmlDirective);
            const root = document.createElement("div");
            root.id = "navigation-fixture";
            document.body.appendChild(root);
            const instance = fixture.use(ElementPlus).mount(root);
            window.configureNavigation = (values, phone = false) => {
                Object.assign(instance.DiyTableModel, values);
                instance.diyStore.IsPhoneView = phone;
            };
        };

        // 使用实际的分组插槽包裹方式与单行文本控件，夹具仅提供字段元数据和值。
        ${fieldFragment}
        window.mountFieldFixture = (width = "min(320px, 100%)") => {
            const product = { Id: "product", Name: "Product", Label: "商品名称", Component: "Text", NotEmpty: true, Config: {}, _span: 24, _isShow: true };
            const editableFields = [
                product,
                { Id: "picker", Name: "Buyer", Label: "采购负责人", Component: "Select", NotEmpty: true },
                { Id: "date", Name: "Date", Label: "登记日期", Component: "DateTime", NotEmpty: true },
                { Id: "notes", Name: "Notes", Label: "说明", Component: "Textarea", NotEmpty: true },
                { Id: "checks", Name: "Checks", Label: "选项", Component: "Checkbox", NotEmpty: true }
            ].map(field => ({ ...field, _span: 24, _isShow: true, _collapseGroupIndex: 0 }));
            const header = reactive({ Id: "group", Component: "CollapseGroup", Label: "商品资料", _isShow: true,
                _collapseChildCount: editableFields.length, Config: { CollapseGroup: { Description: "商品基础信息" } } });
            const value = reactive({ Product: "", Buyer: "", Date: "", Notes: "", Checks: [] });
            const tabular = ref(true);
            const positions = reactive({});
            const fixture = createApp({
                components: { DiyInput, CollapseGroup, DiyFormValidationMessage },
                data: () => ({ DiyFieldList: editableFields, FormDiyTableModel: value, FormValidationErrors: {}, LabelWidth: "" }),
                computed: { tabularFormLayoutStyle: formState.computed.tabularFormLayoutStyle },
                setup() {
                    return {
                        tab: { Name: "basic" }, product, header, value, positions, FormFieldFragment,
                        UseTabularFormStyle: tabular,
                        MatchesPresentationFieldSearch: () => true,
                        setStyle: () => { tabular.value = !tabular.value; },
                        GetRenderedTabFields: () => [header, ...editableFields.map(field => ({ ...field, _isShow: !header._collapseCollapsed }))]
                    };
                },
                methods: {
                    ...formData.methods,
                    GetFormLabelWidth: formState.methods.GetFormLabelWidth,
                    GetRenderedFormBlocks: schema.methods.GetRenderedFormBlocks,
                    IsRequiredFormField: field => field.NotEmpty === true,
                    GetPleaseInputText: field => ["Select", "Checkbox", "DateTime"].includes(field.Component) ? "请选择" : "请输入",
                    validate() { this.GetFormDataAndCheck(() => {}); }
                },
                template: ${JSON.stringify(`<div data-v-table-fixture class="itdos-diy-form diy-form--modern diy-form--label-top" :style="tabularFormLayoutStyle"
                    :class="{ 'diy-form--table-style': UseTabularFormStyle }">
                    <button @click="setStyle">切换样式</button>
                    <el-form ref="form" :model="value" label-position="top" :label-width="GetFormLabelWidth()" :validate-on-rule-change="false" status-icon>
                        <el-row :class="{ 'diy-form-table-blocks': UseTabularFormStyle }">
                            ${fieldBlock}
                                <el-col v-for="field in block.fields" v-show="field._isShow" :key="field.Id" :span="24" :data-field-id="field.Id"
                                    :class="field === header ? 'field_CollapseGroup collapse-group-header' : 'collapse-group-item collapse-group-row-first collapse-group-row-last collapse-group-row-start diy-modern-field-card'">
                                    <div class="container-form-item">
                                        <el-form-item v-if="field === header" class="hide-label is-field-container">
                                            <CollapseGroup :field="field" :tabular="UseTabularFormStyle"
                                                @callback-group-collapse-change="(_, collapsed) => header._collapseCollapsed = collapsed" />
                                        </el-form-item>
                                        <el-form-item v-else :prop="field.Name" :error="GetFormFieldError(field, tab)"
                                            :label-position="positions[field.Name] || 'top'" :label="field.Label">
                                            <DiyInput v-if="field.Component === 'Text'" :field="field" :FormDiyTableModel="value" :model-value="value.Product" @update:model-value="SetFormFieldValue(field, $event)" />
                                            <el-select v-else-if="field.Component === 'Select'" :model-value="value.Buyer" @update:model-value="SetFormFieldValue(field, $event)" clearable>
                                                <el-option label="采购员" value="buyer" />
                                            </el-select>
                                            <div v-else-if="field.Component === 'DateTime'" class="diy-datetime-control">
                                                <el-date-picker v-model="value.Date" type="date" value-format="YYYY-MM-DD" />
                                            </div>
                                            <el-input v-else-if="field.Component === 'Textarea'" v-model="value.Notes" type="textarea" />
                                            <el-checkbox-group v-else v-model="value.Checks"><el-checkbox value="sample">样例</el-checkbox></el-checkbox-group>
                                            ${validationSlot}
                                        </el-form-item>
                                    </div>
                                </el-col>
                            </component>
                        </el-row>
                    </el-form>
                    <button @click="validate">验证</button>
                </div>`)}
            });
            fixture.config.idPrefix = "table-fixture";
            fixture.config.globalProperties.DiyCommon = { IsNull: value => value == null || value === "", Tips() {} };
            fixture.component("fa-icon", { template:"<span aria-hidden='true'>▪</span>" });
            fixture.directive("safe-html", SafeHtmlDirective);
            const root = document.createElement("div");
            root.style.width = width;
            document.body.appendChild(root);
            const instance = fixture.use(ElementPlus).mount(root);
            window.setFixtureLabelLayout = (labelWidth) => {
                instance.LabelWidth = labelWidth;
                Object.assign(positions, { Buyer: "right", Date: "left" });
            };
        };
    ` },
    bundle: true, write: false, format: "iife", logLevel: "silent",
    alias: { "@": path.join(client, "src") },
    define: { "process.env.NODE_ENV": '"production"', __VUE_OPTIONS_API__: "true", __VUE_PROD_DEVTOOLS__: "false", __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false" },
    plugins: [{
        name: "layout-description-sfc",
        setup(builder) {
            builder.onResolve({ filter: /dos\.fontawesome\/Fontawesome\.vue$/ }, () => ({ path: "icon-picker", namespace: "unused-fixture-components" }));
            builder.onLoad({ filter: /.*/, namespace: "unused-fixture-components" }, () => ({ contents: "export default {};" }));
            builder.onLoad({ filter: /\.vue$/ }, ({ path: filename }) => {
                assert.ok(components.has(filename), filename);
                return { contents: components.get(filename).script, loader: "js", resolveDir: path.dirname(filename) };
            });
        }
    }]
});

let browser;
before(async () => { browser = await chromium.launch({ headless: true, ...(process.platform === "win32" ? { channel: "msedge" } : {}) }); });
after(async () => { await browser?.close(); });

async function mount(options) {
    const page = await browser.newPage(options);
    try {
        await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}\nbody{margin:12px}#fixture .diy-collapse-group,#fixture .diy-field-tabs{margin-bottom:8px}</style><div id="fixture"></div>`);
        page.setDefaultTimeout(5000);
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        return page;
    } catch (error) {
        await page.close();
        throw error;
    }
}

test("layout help reclaims subtitle height and keeps each control usable across five densities", async (context) => {
    const page = await mount({ viewport: { width: 1280, height: 800 } });
    try {
        const group = page.locator(".diy-collapse-group__header");
        const title = group.locator(".diy-collapse-group__title");
        const groupHint = group.getByRole("button", { name: "折叠分组说明" });
        const toggle = group.getByRole("button", { name: "生产关联", exact: true });
        const tabGroup = page.locator(".diy-field-tabs");
        const nav = page.getByRole("complementary", { name: "表单分组导航" });
        const originalGroup = group.locator(".diy-collapse-group__desc");
        const heights = [];
        for (const density of [90, 95, 100, 105, 110]) {
            await page.evaluate((density) => { window.setFixtureDensity(density); window.setFixtureMode("inline"); }, density);
            const legacyHeight = (await group.boundingBox()).height;
            const legacyTabHeight = (await tabGroup.boundingBox()).height;
            assert.ok(await originalGroup.isVisible());
            await page.evaluate(() => window.setFixtureMode("tooltip"));
            assert.ok(!await originalGroup.isVisible());
            const headerBox = await group.boundingBox();
            const titleBox = await title.boundingBox();
            const hintBox = await groupHint.boundingBox();
            const center = (box) => box.y + box.height / 2;
            assert.ok(headerBox.height < legacyHeight, `${density}: ${headerBox.height} < ${legacyHeight}`);
            assert.ok((await tabGroup.boundingBox()).height < legacyTabHeight);
            assert.ok(Math.abs(center(headerBox) - center(titleBox)) < 1);
            assert.ok(Math.abs(center(titleBox) - center(hintBox)) < 1);
            heights.push(headerBox.height);
        }
        assert.ok(heights.every((height, index) => index === 0 || height > heights[index - 1]), `${heights}`);
        context.diagnostic(`CollapseGroup header at 90/95/100/105/110%: ${heights.map(height => height.toFixed(1)).join(" / ")} CSS px`);
        await groupHint.hover();
        await page.getByRole("tooltip").filter({ hasText: "维护生产关联" }).waitFor({ state: "visible" });
        assert.equal(await page.locator("[role=tooltip] b", { hasText: "维护生产关联" }).count(), 1);
        assert.equal(await page.locator("[role=tooltip] script").count(), 0);
        assert.equal(await page.evaluate(() => window.invalidDescription), undefined);
        await groupHint.click();
        assert.equal(await toggle.getAttribute("aria-expanded"), "true");
        await toggle.focus();
        await page.keyboard.press("Space");
        assert.equal(await toggle.getAttribute("aria-expanded"), "false");

        const tabHelp = tabGroup.getByRole("button", { name: "任务页签说明" });
        await tabHelp.focus();
        await page.getByRole("tooltip").filter({ hasText: "切换查看任务与工单" }).waitFor({ state: "visible" });
        assert.equal(await tabGroup.getByRole("tab", { name: /任务/ }).getAttribute("aria-selected"), "true");
        await tabGroup.getByRole("tab", { name: /工单/ }).click();
        assert.equal(await tabGroup.getByRole("tab", { name: /工单/ }).getAttribute("aria-selected"), "true");

        assert.equal(await nav.getByRole("button", { name: "业务信息", exact: true }).getAttribute("aria-current"), "page");
        await nav.getByRole("button", { name: "业务信息导航说明" }).hover();
        await page.getByRole("tooltip").filter({ hasText: "查看业务信息" }).waitFor({ state: "visible" });
        assert.ok(await nav.getByText("0 项", { exact: true }).isVisible());
        await nav.getByRole("button", { name: "其他", exact: true }).click();
        assert.equal(await nav.getByRole("button", { name: "其他", exact: true }).getAttribute("aria-current"), "page");

        await page.emulateMedia({ media: "print" });
        assert.ok(await originalGroup.isVisible());
        await page.emulateMedia({ media: "screen" });
        await page.evaluate(() => window.setFixtureDescription("   "));
        assert.equal(await groupHint.count(), 0);
        assert.equal(await tabHelp.count(), 0);
    } finally { await page.close(); }
});

test("layout help retains touch targets and opens the note on tap without collapsing", async () => {
    const page = await mount({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
    try {
        await page.evaluate(() => {
            window.setFixtureDensity(90);
            window.setFixtureMode("inline");
            window.hideFixtureIcons(true);
        });
        const tabs = page.locator(".diy-field-tabs");
        const description = tabs.locator(".diy-field-tabs__desc");
        await tabs.getByRole("tab", { name: /工单/ }).tap();
        assert.equal(await tabs.getByRole("tab", { name: /工单/ }).getAttribute("aria-selected"), "true");
        await page.evaluate(() => window.setFixtureTabDescription("切换查看任务和工单，表单内的副标题会随可用宽度换行。".repeat(4)));
        const inlineHeight = (await tabs.boundingBox()).height;
        const descriptionBox = await description.boundingBox();
        const lineHeight = await description.evaluate(el => parseFloat(getComputedStyle(el).lineHeight));
        assert.ok(descriptionBox.height >= 2 * lineHeight);
        await page.evaluate(() => window.setFixtureMode("tooltip"));
        assert.ok((await tabs.boundingBox()).height < inlineHeight);
        const selectedTab = await tabs.getByRole("tab", { name: /工单/ }).boundingBox();
        assert.ok(selectedTab.height >= 44);
        const hint = page.getByRole("button", { name: "折叠分组说明" });
        const box = await hint.boundingBox();
        assert.ok(box.width >= 44 && box.height >= 44);
        assert.equal(await hint.evaluate(el => getComputedStyle(el).opacity), "1");
        await hint.tap();
        await page.getByRole("tooltip").filter({ hasText: "维护生产关联" }).waitFor({ state: "visible" });
        assert.equal(await page.getByRole("button", { name: "生产关联", exact: true }).getAttribute("aria-expanded"), "true");
    } finally { await page.close(); }
});

test("field tab selection has an independent surface and descriptions take up space only when rendered inline", async (context) => {
    const page = await mount({ viewport: { width: 1280, height: 800 } });
    try {
        const tabs = page.locator(".diy-field-tabs");
        const nav = tabs.locator(".el-tabs__nav");
        const rail = tabs.locator(".el-tabs__nav-wrap");
        const header = tabs.locator(".el-tabs__header");
        const selected = tabs.locator(".el-tabs__item.is-active");
        const unselected = tabs.locator(".el-tabs__item:not(.is-active)");
        const description = tabs.locator(".diy-field-tabs__desc");
        const activeBar = tabs.locator(".el-tabs__active-bar");
        const heights = [];
        const layouts = ["top", "bottom", "left", "right"].flatMap(position =>
            ["", "card", "border-card"].map(type => ({ position, type }))
        );
        for (const layout of layouts) {
            const { position, type } = layout;
            await page.evaluate(({ position, type }) => {
                window.setFixtureDensity(90);
                window.setFixtureTabPosition(position);
                window.setFixtureTabType(type);
                window.setFixtureMode("inline");
                window.setFixtureTabDescription("<p>查看当前任务</p><p>切换到右侧工单</p><p>说明可以换行</p>");
            }, layout);
            const layoutName = `${position} ${type || "default"}`;
            assert.ok(await description.isVisible());
            const inline = (await tabs.boundingBox()).height;
            await page.evaluate(() => window.setFixtureMode("tooltip"));
            assert.ok(!await description.isVisible());
            const tooltip = (await tabs.boundingBox()).height;
            await page.evaluate(() => window.setFixtureTabDescription(""));
            const empty = (await tabs.boundingBox()).height;
            assert.ok(inline > tooltip && tooltip >= empty, `${layoutName}: ${inline} > ${tooltip} >= ${empty}`);
            const background = locator => locator.evaluate(el => getComputedStyle(el).backgroundColor);
            assert.equal(await background(nav), "rgba(0, 0, 0, 0)", layoutName);
            assert.equal(await background(unselected), "rgba(0, 0, 0, 0)", layoutName);
            assert.notEqual(await background(selected), "rgba(0, 0, 0, 0)", layoutName);
            assert.ok(!await activeBar.isVisible(), layoutName);
            assert.equal(await header.evaluate(el => getComputedStyle(el).borderTopWidth), "0px", layoutName);
            const railBox = await rail.boundingBox();
            const tabBox = await selected.boundingBox();
            assert.ok(tabBox.y >= railBox.y - 0.5 && tabBox.y + tabBox.height <= railBox.y + railBox.height + 0.5, layoutName);
            if (position === "top" || position === "bottom") {
                assert.ok(Math.abs(tooltip - empty) <= 0.5, `${layoutName}: ${tooltip} vs ${empty}`);
            }
            heights.push(`${layoutName}: ${inline.toFixed(1)} / ${tooltip.toFixed(1)} / ${empty.toFixed(1)}`);
        }
        context.diagnostic(`FieldTabs inline / tooltip / empty (CSS px) ${heights.join(", ")}`);
    } finally { await page.close(); }
});

test("layout controls save the icon mode through their configuration dialogs", async () => {
    const page = await mount({ viewport: { width: 1280, height: 800 } });
    try {
        for (const [ref, name] of [["collapseGroup", "折叠分组配置"], ["fieldTabs", "字段页签配置"]]) {
            await page.evaluate((ref) => window.openFixtureConfig(ref), ref);
            const dialog = page.getByRole("dialog", { name, exact: true });
            assert.ok(await dialog.getByRole("radio", { name: "跟随表单" }).isChecked());
            await dialog.getByText("图标提示", { exact: true }).click();
            await dialog.getByRole("button", { name: "确定", exact: true }).click();
            await dialog.waitFor({ state: "hidden" });
        }
        assert.deepEqual(await page.evaluate(() => window.readFixtureModes()), ["tooltip", "tooltip"]);
        assert.equal(await page.getByRole("button", { name: "折叠分组说明" }).count(), 1);
        assert.equal(await page.getByRole("button", { name: "任务页签说明" }).count(), 1);
    } finally { await page.close(); }
});

test("hover-only mode reveals the icon for the current field, group or tab without shifting its position", async () => {
    const page = await mount({ viewport: { width: 1280, height: 800 } });
    try {
        await page.evaluate(() => window.hideFixtureIcons(true));
        const field = page.getByRole("button", { name: "附件：附件格式说明" });
        const group = page.getByRole("button", { name: "折叠分组说明" });
        const tabs = page.getByRole("button", { name: "任务页签说明" });
        const navigation = page.getByRole("button", { name: "业务信息导航说明" });
        const section = page.getByRole("button", { name: "业务信息分组说明" });
        const opacity = (locator) => locator.evaluate((el) => getComputedStyle(el).opacity);
        const targets = [[page.getByRole("textbox", { name: /附件/ }), field],
            [page.getByRole("button", { name: "生产关联", exact: true }), group],
            [page.getByRole("tab", { name: /任务/ }), tabs],
            [page.getByRole("button", { name: "业务信息", exact: true }), navigation],
            [page.getByRole("heading", { name: "业务信息", exact: true }), section]];
        for (const [target, hint] of targets) {
            await page.mouse.move(1260, 780);
            const before = await hint.boundingBox();
            assert.equal(await opacity(hint), "0");
            await target.hover();
            assert.equal(await opacity(hint), "1");
            assert.deepEqual(await hint.boundingBox(), before);
        }
        await page.mouse.move(1260, 780);
        assert.equal(await opacity(section), "0");
        await page.keyboard.press("Tab");
        await field.focus();
        assert.equal(await opacity(field), "1");
        await page.getByRole("tooltip").filter({ hasText: "附件格式说明" }).waitFor({ state: "visible" });
        assert.equal(await opacity(tabs), "0");
    } finally { await page.close(); }
});

test("a narrow table form keeps validation, stacked labels and the group frame in place when expanded", async () => {
    const page = await mount({ viewport: { width: 320, height: 780 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
        await page.evaluate(() => window.mountFieldFixture());
        const block = page.locator(".diy-form-table-group");
        const group = block.locator(".diy-collapse-group__header");
        const toggle = group.getByRole("button", { name: "商品资料", exact: true });
        const field = block.locator('[data-field-id="product"]');
        const input = field.getByRole("textbox", { name: "商品名称" });
        const alert = field.getByRole("alert");
        await input.waitFor();

        const center = box => box.y + box.height / 2;
        const count = await group.getByText("5 项", { exact: true }).boundingBox();
        const arrow = await group.locator(".diy-collapse-group__arrow").boundingBox();
        assert.ok(Math.abs(center(count) - center(arrow)) < 1);
        const fieldBox = await field.boundingBox();
        const headerBox = await group.boundingBox();
        const blockBox = await block.boundingBox();
        const headerGap = fieldBox.y - (headerBox.y + headerBox.height);
        const lastField = await block.locator('[data-field-id="checks"]').boundingBox();
        const footerGap = blockBox.y + blockBox.height - (lastField.y + lastField.height);
        assert.ok(Math.abs(headerGap) <= 1, `header gap ${headerGap}px`);
        assert.ok(Math.abs(footerGap) <= 1, `footer gap ${footerGap}px`);
        const label = await field.locator(".el-form-item__label").boundingBox();
        const content = await field.locator(".el-form-item__content").boundingBox();
        assert.ok(label.y + label.height <= content.y + 1);
        assert.ok(Math.abs(label.width - content.width) < 1);

        const pickerField = block.locator('[data-field-id="picker"]');
        const picker = pickerField.getByRole("combobox");
        await pickerField.locator(".el-select__wrapper").click();
        await page.getByRole("option", { name: "采购员" }).click();
        await pickerField.locator(".el-select__wrapper").hover();
        await pickerField.locator(".el-select__clear").click();
        await input.focus();
        await input.press("Tab");
        assert.equal(await block.getByRole("alert").count(), 0);
        assert.equal(await block.locator(".el-form-item.is-error").count(), 0);
        await page.getByRole("button", { name: "验证", exact: true }).click();
        await alert.waitFor();
        assert.equal(await alert.textContent(), "请输入[商品名称]");
        assert.equal(await input.getAttribute("aria-describedby"), await alert.getAttribute("id"));
        const suffix = await alert.boundingBox();
        const control = await field.locator(".el-input__wrapper").boundingBox();
        const status = await field.locator(".el-input__validateIcon").boundingBox();
        assert.ok(suffix.x > control.x && suffix.y >= control.y && suffix.y + suffix.height <= control.y + control.height);
        assert.ok(suffix.x + suffix.width <= status.x && status.x + status.width <= control.x + control.width);
        assert.ok(suffix.width < control.width / 2);
        assert.equal(await field.locator(".el-form-item__error:visible").count(), 0);
        assert.equal((await field.boundingBox()).height, fieldBox.height);
        const pickerAlert = pickerField.getByRole("alert");
        assert.equal(await pickerAlert.textContent(), "请选择[采购负责人]");
        const pickerBounds = await pickerField.locator(".el-select__wrapper").boundingBox();
        const pickerIcons = await pickerField.locator(".el-select__suffix").boundingBox();
        const pickerMessage = await pickerAlert.boundingBox();
        assert.ok(Math.abs(center(pickerMessage) - center(pickerBounds)) < 1);
        assert.ok(pickerMessage.x + pickerMessage.width <= pickerIcons.x);
        assert.ok(pickerMessage.x >= pickerBounds.x && pickerMessage.y >= pickerBounds.y);
        assert.equal(await picker.getAttribute("aria-describedby"), await pickerAlert.getAttribute("id"));
        await pickerField.locator(".el-select__wrapper").click();
        await page.getByRole("option", { name: "采购员" }).click();
        await pickerAlert.waitFor({ state: "hidden" });
        await pickerField.locator(".el-select__wrapper").hover();
        await pickerField.locator(".el-select__clear").click();
        assert.equal(await pickerAlert.count(), 0);
        for (const id of ["date", "notes", "checks"]) {
            const otherField = block.locator(`[data-field-id="${id}"]`);
            await otherField.getByRole("alert").waitFor();
            assert.equal(await otherField.getByRole("alert").count(), 1);
        }
        const notes = block.locator('[data-field-id="notes"]');
        const textArea = await notes.locator("textarea").boundingBox();
        assert.ok((await notes.getByRole("alert").boundingBox()).y >= textArea.y + textArea.height);
        await input.fill("样例商品");
        assert.equal(await input.inputValue(), "样例商品");
        await input.press("Tab");
        await alert.waitFor({ state: "hidden" });
        assert.equal(await input.inputValue(), "样例商品");

        await toggle.click();
        await field.waitFor({ state: "hidden" });
        await toggle.click();
        await field.waitFor();
        await page.getByRole("button", { name: "切换样式" }).click();
        await page.locator(".itdos-diy-form.diy-form--modern .el-row > .el-col").first().waitFor();
        assert.equal(await page.locator(".itdos-diy-form.diy-form--modern .el-row > .el-col").count(), 6);
        assert.equal(await page.getByRole("textbox", { name: "商品名称" }).inputValue(), "样例商品");
        assert.deepEqual(errors, []);
    } finally { await page.close(); }
});

test("both form styles place the custom and native tab bars according to saved direction", async () => {
    const page = await mount({ viewport: { width: 1440, height: 900 } });
    try {
        await page.evaluate(() => window.mountNavigationFixture());
        const layout = page.locator("#navigation-fixture .diy-form-presentation-layout");
        const boxes = {
            top: (nav, content) => nav.y + nav.height <= content.y + 1,
            bottom: (nav, content) => nav.y >= content.y + content.height - 1,
            left: (nav, content) => nav.x + nav.width <= content.x + 1,
            right: (nav, content) => nav.x >= content.x + content.width - 1
        };
        for (const FormStyle of ["Table", "Card"]) {
            for (const FormSectionNavigation of ["Auto", "Tabs"]) {
                const selector = FormSectionNavigation === "Auto" ? ".diy-form-section-nav" : ".field-form-tabs > .el-tabs__header";
                for (const TabsPosition of ["", "top", "left", "right", "bottom"]) {
                    await page.evaluate(values => window.configureNavigation(values), { FormStyle, FormSectionNavigation, TabsPosition });
                    const direction = TabsPosition || "top";
                    const nav = await layout.locator(selector).boundingBox();
                    const content = await layout.locator(".fixture-content:visible").boundingBox();
                    assert.ok(nav && content && boxes[direction](nav, content), `${FormStyle}/${FormSectionNavigation}/${direction}`);
                }
            }
        }
        await page.setViewportSize({ width: 390, height: 820 });
        await page.evaluate(() => window.configureNavigation({ FormStyle: "Table", FormSectionNavigation: "Auto", TabsPosition: "right" }, true));
        const nav = layout.locator(".diy-form-section-nav");
        assert.ok(boxes.top(await nav.boundingBox(), await layout.locator(".fixture-content:visible").boundingBox()));
        assert.ok((await nav.locator(".diy-form-section-nav__activate").first().boundingBox()).height >= 44);
    } finally { await page.close(); }
});

test("custom and native tab bars retain independent subtitle and dynamic badge controls", async () => {
    const page = await mount({ viewport: { width: 1440, height: 900 } });
    try {
        await page.evaluate(() => window.mountNavigationFixture());
        const fixture = page.locator("#navigation-fixture");
        for (const FormSectionNavigation of ["Auto", "Tabs"]) {
            const custom = FormSectionNavigation === "Auto";
            const subtitle = fixture.locator(`${custom ? ".diy-form-section-nav__copy" : ".diy-form-tab-label__copy"} small`).first();
            const badge = fixture.locator(custom ? ".diy-form-section-nav__count" : ".diy-form-tab-count").last();
            for (const HideCount of [false, true]) for (const HideBadge of [false, true]) {
                await page.evaluate(values => window.configureNavigation(values), {
                    FormSectionNavigation, FormPresentation: { Navigation: { HideCount, HideBadge } }
                });
                assert.equal(await subtitle.isVisible(), !HideCount);
                assert.equal(await badge.isVisible(), !HideBadge);
                if (!HideBadge) assert.equal(await badge.textContent(), "0");
            }
            const tab = custom ? fixture.getByRole("button", { name: "其他信息", exact: true }) : fixture.getByRole("tab", { name: "其他信息", exact: true });
            const first = custom ? fixture.getByRole("button", { name: "基本信息", exact: true }) : fixture.getByRole("tab", { name: "基本信息", exact: true });
            await first.click();
            await tab.click();
            assert.equal(await fixture.locator(".fixture-content:visible").textContent(), "其他信息正文");
        }
    } finally { await page.close(); }
});

test("per-field label position and explicit label width are honored with a top-positioned form", async () => {
    const page = await mount({ viewport: { width: 1440, height: 900 } });
    try {
        await page.evaluate(() => {
            window.mountFieldFixture("740px");
            window.setFixtureLabelLayout(156);
        });
        for (const style of ["Table", "Card"]) {
            const measurements = await page.locator('[data-field-id]:is([data-field-id="product"], [data-field-id="picker"], [data-field-id="date"])')
                .evaluateAll(fields => fields.map(field => {
                    const label = field.querySelector(".el-form-item__label");
                    const content = field.querySelector(".el-form-item__content").getBoundingClientRect();
                    const box = label.getBoundingClientRect();
                    const range = document.createRange();
                    range.selectNodeContents(label);
                    const caption = range.getBoundingClientRect();
                    return { width: box.width, above: box.bottom <= content.top + 1, before: box.right <= content.left + 1,
                        startGap: caption.left - box.left, endGap: box.right - caption.right };
                }));
            assert.equal(measurements.length, 3);
            const [top, right, left] = measurements;
            assert.ok(top.above, `${style} top`);
            assert.ok(right.before && right.endGap < right.startGap, `${style} right: ${JSON.stringify(right)}`);
            assert.ok(left.before && left.startGap < left.endGap, `${style} left: ${JSON.stringify(left)}`);
            assert.ok(Math.abs(right.width - 156) < 1 && Math.abs(left.width - 156) < 1, `${style} label width`);
            if (style === "Table") await page.getByRole("button", { name: "切换样式" }).click();
        }
    } finally { await page.close(); }
});
