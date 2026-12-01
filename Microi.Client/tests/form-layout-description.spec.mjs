import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc";
import * as navigationSettings from "../src/views/form-engine/form-navigation-settings.js";
import { buildFormPresentationSections, resolveFormPresentationConfig } from "../src/views/form-engine/form-presentation-runtime.js";

const formFile = (relative) => readFileSync(new URL(`../src/views/form-engine/${relative}`, import.meta.url), "utf8");

test("form sections show authored descriptions as tooltips and keep count-only navigation labels", () => {
    const tabs = [
        { Id: "custom", Name: "生产关联", Description: "<b>生产记录</b>" },
        { Id: "count", Name: "其他" },
        { Id: "override", Name: "主要信息", Description: "主要信息说明", DescriptionMode: "inline" },
        { Id: "empty", Name: "自定义说明", NavigationSubtitleHtml: "   ", SectionSubtitleHtml: "  " }
    ];
    const table = { Tabs: tabs, FormPresentation: '{"SectionDescriptionMode":"tooltip","HideDescriptionIconByDefault":true,"Navigation":{"HideBadge":true}}' };
    const config = resolveFormPresentationConfig(table);
    const sections = buildFormPresentationSections({ tabs, table, config });
    assert.equal(config.SectionDescriptionMode, "tooltip");
    assert.equal(config.HideDescriptionIconByDefault, true);
    assert.equal(resolveFormPresentationConfig({}).HideDescriptionIconByDefault, false);
    assert.equal(config.Navigation.HideBadge, true);
    assert.equal(sections[0].DescriptionMode, "tooltip");
    assert.equal(sections[0].NavigationDescriptionHtml, "<b>生产记录</b>");
    assert.equal(sections[0].SectionSubtitleHtml, "<b>生产记录</b>");
    assert.equal(sections[1].NavigationDescriptionHtml, "");
    assert.equal(sections[1].NavigationSubtitleHtml, "0 项");
    assert.equal(sections[2].DescriptionMode, "inline");
    assert.equal(sections[3].NavigationDescriptionHtml, "");
    assert.equal(sections[3].SectionSubtitleHtml, "");
});

test("the designer saves the layout description mode without clearing stored presentation settings", () => {
    const table = { FormPresentation: '{"Navigation":{"HideCount":true,"HideBadge":false},"Sections":[{"Key":"work"}],"Custom":7}' };
    const original = JSON.parse(table.FormPresentation);
    const saved = navigationSettings.setFormSectionDescriptionMode(table, "tooltip");
    assert.equal(saved, table.FormPresentation);
    assert.deepEqual(JSON.parse(saved), { ...original, SectionDescriptionMode: "tooltip" });
    assert.equal(resolveFormPresentationConfig(table).SectionDescriptionMode, "tooltip");
    assert.throws(() => navigationSettings.setFormSectionDescriptionMode(table, "invalid"));
    assert.equal(table.FormPresentation, saved);
    const invalidTable = { FormPresentation: "broken" };
    assert.throws(() => navigationSettings.setFormSectionDescriptionMode(invalidTable, "tooltip"), /不是有效 JSON/);
    assert.equal(invalidTable.FormPresentation, "broken");
    navigationSettings.setFormDescriptionIconVisibility(table, true);
    assert.deepEqual(JSON.parse(table.FormPresentation), { ...original, SectionDescriptionMode: "tooltip", HideDescriptionIconByDefault: true });
    assert.throws(() => navigationSettings.setFormDescriptionIconVisibility(table, "true"));
});

test("layout controls render one description mode and expose it in their native settings", () => {
    for (const file of ["diy-field-component/diy-collapse-group.vue", "diy-field-component/diy-tabs.vue"]) {
        const source = formFile(file);
        const { descriptor, errors } = parse(source, { filename: file });
        assert.deepEqual(errors, []);
        const script = compileScript(descriptor, { id: file });
        const { errors: templateErrors } = compileTemplate({
            source: descriptor.template.content, filename: file, id: file, compilerOptions: { bindingMetadata: script.bindings }
        });
        assert.deepEqual(templateErrors, []);
        assert.match(source, /v-model="configForm\.DescriptionMode"/, file);
        assert.match(source, /v-if="showDescriptionHint"/, file);
        assert.match(source, /<DiyFieldDescriptionHint[\s\S]*?:description="description"/, file);
        assert.match(source, /'is-print-description': showDescriptionHint/, file);
    }
    const form = formFile("diy-form.vue");
    assert.match(form, /class="diy-form-section-nav__activate"/);
    assert.match(form, /v-if="ShowPresentationNavigationHint\(section\)"/);
    assert.match(form, /v-if="ShowActivePresentationSectionHint"/);
    assert.match(formFile("diy-design.vue"), /@update:model-value="SetFormSectionDescriptionMode"/);
});
