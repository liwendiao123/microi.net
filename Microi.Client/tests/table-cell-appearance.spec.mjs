import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { compileTemplate, compileStyle, parse } from "@vue/compiler-sfc";
import { compile, computed, createSSRApp, reactive } from "vue";
import { renderToString } from "@vue/server-renderer";
import { localizeCompletedStatus } from "../src/views/form-engine/form-view-blocks/module-presentation-runtime.js";
import { findListColumnForField } from "../src/views/form-engine/form-view-blocks/view-schema-runtime.js";

function mixin(path) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    return new Function("localizeCompletedStatus", "findListColumnForField",
        source.replace(/import\s+[\s\S]*?\s+from\s+["'][^"']+["'];/g, "").replace("export default", "return")
    )(localizeCompletedStatus, findListColumnForField);
}
const presentation = mixin("../src/views/form-engine/mixins/diy-table-presentation.mixin.js");
const schema = mixin("../src/views/form-engine/mixins/diy-table-schema.mixin.js");
function context() {
    const result = reactive({
        DiyCommon: { IsNull: value => value === undefined || value === null || value === "" },
        DiyFieldList: [], ShowDiyFieldList: [], PresentationListColumns: [],
        isMuban: field => field.Template === true
    });
    for (const methods of [schema.methods, presentation.methods]) {
        for (const [key, value] of Object.entries(methods)) result[key] = value.bind(result);
    }
    const resolved = computed(() => presentation.computed.PresentationListColumnFields.call(result));
    Object.defineProperty(result, "PresentationListColumnFields", { get: () => resolved.value });
    return result;
}

test("composite trailing fields hide blank display values and preserve zero, false, aliases and option labels", () => {
    const ctx = context();
    const main = { Id: "name", Name: "Name" };
    const extra = { Id: "extra", Name: "Extra", Component: "Text" };
    ctx.DiyFieldList = [main, extra];
    ctx.PresentationListColumns = [{ Field: "Name", TrailingFields: ["Extra"] }];
    for (const value of [undefined, null, "", "  \t\n ", [], {}, [" "]]) {
        assert.deepEqual(ctx.GetVisibleListColumnTrailingFields(main, { Extra: value }), [], `blank ${JSON.stringify(value)}`);
    }
    for (const value of [0, false, "现场管理资料01", ["A", "B"], { Label: "现场管理资料01" }]) {
        assert.equal(ctx.GetVisibleListColumnTrailingFields(main, { Extra: value }).length, 1, JSON.stringify(value));
    }
    ctx.DiyFieldList[1].AsName = "ExtraAlias";
    assert.equal(ctx.GetVisibleListColumnTrailingFields(main, { ExtraAlias: false }).length, 1);
    ctx.DiyFieldList[1].Component = "MultipleSelect";
    ctx.DiyFieldList[1].Config = { SelectLabel: "Name", SelectSaveField: "Id" };
    for (const value of [[], "[]", [{ Id: "a", Name: " " }]]) {
        assert.equal(ctx.GetVisibleListColumnTrailingFields(main, { ExtraAlias: value }).length, 0);
    }
    assert.equal(ctx.GetVisibleListColumnTrailingFields(main, { ExtraAlias: [{ Id: "a", Name: "名称" }] }).length, 1);
});

test("composite columns resolve field metadata once across a 200-row page and refresh when fields change", () => {
    const ctx = context();
    const main = { Id: "name", Name: "Name" };
    ctx.DiyFieldList = [main, { Id: "line", Name: "Line" }, { Id: "extra", Name: "Extra" }];
    ctx.PresentationListColumns = [{ Field: "Name", Lines: ["Line"], TrailingFields: ["Extra"] }];
    const resolve = ctx.ResolvePresentationField;
    let lookups = 0;
    ctx.ResolvePresentationField = field => { lookups++; return resolve(field); };
    for (let row = 0; row < 200; row++) {
        assert.equal(ctx.GetListColumnLines(main)[0].Name, "Line");
        assert.equal(ctx.GetVisibleListColumnTrailingFields(main, { Extra: row }).length, 1);
    }
    assert.equal(lookups, 3);
    ctx.DiyFieldList[2].AsName = "ExtraAlias";
    assert.equal(ctx.GetVisibleListColumnTrailingFields(main, { ExtraAlias: false })[0].AsName, "ExtraAlias");
    assert.equal(lookups, 6);
});

test("empty template output is hidden while complete templated visuals keep their own markup", () => {
    const ctx = context();
    const main = { Id: "name", Name: "Name" };
    const extra = { Id: "extra", Name: "Extra", Component: "Text", Template: true };
    ctx.DiyFieldList = [main, extra];
    ctx.PresentationListColumns = [{ Field: "Name", TrailingFields: ["Extra"] }];
    for (const value of [undefined, null, "", "   "]) {
        assert.equal(ctx.GetVisibleListColumnTrailingFields(main, { Extra: "Enabled", Extra_TmpEngineResult: value }).length, 0);
    }
    assert.equal(ctx.GetVisibleListColumnTrailingFields(main, { Extra: "", Extra_TmpEngineResult: '<svg aria-label="enabled"></svg>' }).length, 1);
});

test("the actual composite column template renders no empty tag or trailing container", async () => {
    const source = readFileSync(new URL("../src/views/form-engine/diy-table.vue", import.meta.url), "utf8");
    const start = source.indexOf('<template v-if="GetListColumnConfig(field)');
    const end = source.indexOf('<!--如果使用了模板引擎-->', start);
    assert.ok(start >= 0 && end > start);
    const render = compile(source.slice(start, end));
    const ctx = context();
    const main = { Id: "name", Name: "Name", Component: "Text" };
    const extra = { Id: "extra", Name: "Extra", Component: "Text" };
    ctx.DiyFieldList = [main, extra];
    ctx.PresentationListColumns = [{ Field: "Name", TrailingFields: ["Extra"] }];
    for (const value of [null, "", "  ", 0, false, "现场管理资料01"]) {
        const publicContext = Object.fromEntries(Object.entries(ctx).filter(([key]) => !key.startsWith("_")));
        const app = createSSRApp({ render,
            components: { FaIcon: { render: () => null } },
            setup: () => ({ ...publicContext, SysMenuModel: { InTableEdit: false }, field: main, scope: { row: { Name: "组织名称", Extra: value } } }) });
        app.directive("safe-html", { getSSRProps: binding => ({ innerHTML: binding.value }) });
        const html = await renderToString(app);
        const visible = value === 0 || value === false || value === "现场管理资料01";
        assert.equal(html.includes('class="module-composite-trailing"'), visible, JSON.stringify(value));
        assert.equal(html.includes('class="module-composite-chip '), visible, JSON.stringify(value));
        if (visible) assert.ok(html.includes(String(value)));
    }
});

test("table alignment accepts an explicit override and infers component semantics without reading row values", () => {
    const ctx = context();
    for (const align of ["left", "center", "right"]) {
        assert.equal(ctx.GetTableColumnAlign({ Component: "NumberText", TableAlign: ` ${align.toUpperCase()} ` }), align);
    }
    for (const align of [undefined, null, "", "auto", "invalid"]) {
        assert.equal(ctx.GetTableColumnAlign({ Component: "Text", TableAlign: align }), "left");
        assert.equal(ctx.GetTableColumnAlign({ Component: "NumberText", TableAlign: align }), "right");
        assert.equal(ctx.GetTableColumnAlign({ Component: "Switch", TableAlign: align }), "center");
    }
    for (const component of ["AutoNumber", "DateTime", "Select", "MultipleSelect", "Department", "FileUpload", "Text", "Textarea"]) {
        assert.equal(ctx.GetTableColumnAlign({ Component: component, Type: "int" }), "left", component);
    }
    for (const component of ["Rate", "Progress", "Slider", "ColorPicker", "Qrcode", "FontAwesome", "ImgUpload", "Button"]) {
        assert.equal(ctx.GetTableColumnAlign({ Component: component }), "center", component);
    }
    assert.equal(ctx.GetTableColumnAlign({ Type: "decimal(18,2)" }), "right");
    assert.equal(ctx.GetTableColumnAlign({ Component: "FutureComponent", Type: "bit" }), "center");
    assert.equal(ctx.GetTableColumnAlign(null), "left");
    ctx.PresentationListColumns = [{ Field: "Amount", Align: "right" }];
    assert.equal(ctx.GetTableColumnAlign({ Name: "Amount", Component: "Text", TableAlign: "left" }), "right");
    ctx.PresentationListColumns[0].Align = "";
    assert.equal(ctx.GetTableColumnAlign({ Name: "Amount", Component: "NumberText", TableAlign: "right" }), "left");
});

test("DiyTable applies cell alignment and filters trailing tags before rendering", () => {
    const source = readFileSync(new URL("../src/views/form-engine/diy-table.vue", import.meta.url), "utf8");
    assert.ok(/:align="GetTableColumnAlign\(field\)"/.test(source), "field alignment is bound to the real column");
    assert.ok(/v-for="trailingField in GetVisibleListColumnTrailingFields\(field, scope\.row\)"/.test(source));
    assert.ok(/v-if="GetVisibleListColumnTrailingFields\(field, scope\.row\)\.length"/.test(source));
    const { descriptor, errors } = parse(source);
    assert.deepEqual(errors, []);
    assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: "diy-table.vue", id: "cell-appearance" }).errors, []);
    const style = readFileSync(new URL("../src/styles/diy-table.scss", import.meta.url), "utf8");
    const compiled = compileStyle({ source: style, filename: "diy-table.scss", id: "data-v-cell-appearance", scoped: true, preprocessLang: "scss" });
    assert.deepEqual(compiled.errors, []);
    assert.match(compiled.code, /td\.is-center[^}]+\.module-composite-line[^}]+justify-content: center/s);
    assert.match(compiled.code, /td\.is-right[^}]+\.module-composite-line[^}]+justify-content: flex-end/s);
    assert.match(compiled.code, /\.diy-table\[data-v-cell-appearance\] \.el-table td\.is-left \.diy-special-images\s*\{\s*justify-content: flex-start;/);
    assert.match(compiled.code, /\.diy-table\[data-v-cell-appearance\] \.el-table td\.is-right \.diy-special-files\s*\{\s*align-items: flex-end;/);
    assert.match(compiled.code, /\.diy-table\[data-v-cell-appearance\] \.el-table td\.is-center \.diy-special-progress\s*\{\s*margin-inline: auto;/);
});
