import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { compile, createSSRApp } from "vue";
import { renderToString } from "@vue/server-renderer";
import { compileScript, compileStyle, compileTemplate, parse } from "@vue/compiler-sfc";
import formUtils from "../src/views/form-engine/mixins/form-utils.mixin.js";

const read = path => readFileSync(new URL(`../src/views/form-engine/${path}`, import.meta.url), "utf8");
function context(mode) {
    const ctx = { DiyTableModel: { FieldDescriptionMode: mode }, LoadMode: "", GetLabelPosition: () => "top" };
    for (const [name, method] of Object.entries(formUtils.methods)) ctx[name] = method.bind(ctx);
    return ctx;
}

test("description mode defaults inline and tooltip applies only to normal labeled fields", () => {
    const normal = { Name: "Account", Label: "帐号", Component: "Text", Description: "请输入帐号" };
    for (const mode of [undefined, null, "", "  ", "inline", "unknown"]) {
        const ctx = context(mode);
        assert.equal(ctx.ShouldShowInlineFieldDescription(normal), true);
        assert.equal(ctx.ShouldShowFieldDescriptionTooltip(normal), false);
    }
    const ctx = context(" TOOLTIP ");
    assert.equal(ctx.ShouldShowInlineFieldDescription(normal), false);
    assert.equal(ctx.ShouldShowFieldDescriptionTooltip(normal), true);
    for (const value of [undefined, null, "", "  "]) {
        assert.equal(ctx.ShouldShowFieldDescriptionTooltip({ ...normal, Description: value }), false);
        assert.equal(ctx.ShouldShowInlineFieldDescription({ ...normal, Description: value }), false);
    }
    for (const component of ["Divider", "CollapseGroup", "Tabs", "Alert", "StaticText", "Html"]) {
        const field = { ...normal, Component: component };
        assert.equal(ctx.ShouldShowFieldDescriptionTooltip(field), false, component);
        assert.equal(ctx.ShouldShowInlineFieldDescription(field), true, `${component} retains its own legacy description`);
    }
});

test("runtime and designer label slots select exactly one description mode for left, right and top labels", async () => {
    const form = read("diy-form.vue");
    const labels = [...form.matchAll(/<template #label>([\s\S]*?)<\/template>/g)].map(match => match[1])
        .filter(template => template.includes("diy-field-label__text"));
    assert.equal(labels.length, 2);
    const Hint = { props: ["description", "label"], template: '<button type="button" class="test-hint" :aria-label="label + description">!</button>' };
    const Tooltip = { template: "<span><slot /></span>" };
    for (const label of labels) {
        for (const position of ["left", "right", "top"]) {
            for (const mode of ["inline", "tooltip"]) {
                const ctx = context(mode);
                ctx.GetLabelPosition = () => position;
                ctx.field = { Name: "Account", Label: "帐号", Description: "请输入帐号", Component: "Text", Visible: 1 };
                const app = createSSRApp({ render: compile(label), components: { ElTooltip: Tooltip, DiyFieldDescriptionHint: Hint }, setup: () => ctx });
                const html = await renderToString(app);
                assert.equal(html.includes('class="test-hint"'), mode === "tooltip", `${mode}/${position}`);
                assert.equal(html.includes("diy-field-description--inline"), mode === "inline" && position === "top", `${mode}/${position}`);
            }
        }
    }
    assert.equal((form.match(/v-if="ShouldShowInlineFieldDescription\(field\) && GetLabelPosition\(field\) !== 'top'"/g) || []).length, 2);
});

test("tooltip hint is a themed keyboard and touch accessible button, without HTML evaluation", () => {
    const source = read("diy-components/DiyFieldDescriptionHint.vue");
    const { descriptor, errors } = parse(source, { filename: "DiyFieldDescriptionHint.vue" });
    assert.deepEqual(errors, []);
    assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: "DiyFieldDescriptionHint.vue", id: "field-description-hint" }).errors, []);
    assert.ok(compileScript(descriptor, { id: "field-description-hint" }).content);
    assert.ok(source.includes(":trigger=\"['hover', 'focus', 'click']\""));
    assert.match(source, /<button[\s\S]*?type="button"[\s\S]*?:aria-label=/);
    assert.match(source, /@click\.stop/);
    assert.doesNotMatch(source, /v-html|innerHTML|eval\(/);
    assert.match(source, /:focus-visible[\s\S]*?outline:/);
    assert.match(source, /@media \(pointer: coarse\)[\s\S]*?min-width: 44px[\s\S]*?min-height: 44px/);
    const style = compileStyle({ source: descriptor.styles[0].content, filename: "DiyFieldDescriptionHint.vue", id: "data-v-field-description-hint", scoped: true });
    assert.deepEqual(style.errors, []);
});

test("native metadata designer keeps table and field presentation settings on their real top-level models", () => {
    const source = read("diy-design.vue");
    assert.equal((source.match(/:TableName="'diy_field'"/g) || []).length, 2);
    assert.equal((source.match(/:TableName="'diy_table'"/g) || []).length, 1);
    assert.ok((source.match(/:RawMetadata="true"/g) || []).length >= 3);
    const fieldBody = source.match(/CallbackFormValueChange_DiyField\(field, value\) \{([\s\S]*?)\n        \},/)?.[1];
    const tableBody = source.match(/CallbackFormValueChange_DiyTable\(field, value\) \{([\s\S]*?)\n        \},/)?.[1];
    assert.ok(fieldBody && tableBody);
    const fieldChange = new Function("field", "value", fieldBody);
    const tableChange = new Function("field", "value", tableBody);
    const ctx = { CurrentDiyFieldModel: { Name: "Amount" }, CurrentDiyTableModel: {}, DiyCommon: { ForRowModelHandler: () => {} }, $refs: {} };
    fieldChange.call(ctx, { Name: "TableAlign" }, "right");
    tableChange.call(ctx, { Name: "FieldDescriptionMode" }, "tooltip");
    assert.equal(ctx.CurrentDiyFieldModel.TableAlign, "right");
    assert.equal(ctx.CurrentDiyTableModel.FieldDescriptionMode, "tooltip");
    assert.equal(ctx.CurrentDiyFieldModel.Config, undefined);
    assert.equal(ctx.CurrentDiyTableModel.DiyConfig, undefined);
});
