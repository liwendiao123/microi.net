import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileString } from "sass";
import { compileStyle, parse } from "@vue/compiler-sfc";
import postcss from "postcss";

const compiled = new Map();
function rulesFor(path) {
    if (compiled.has(path)) return compiled.get(path);
    const file = new URL(`../src/${path}`, import.meta.url);
    const text = readFileSync(file, "utf8");
    const style = path.endsWith(".vue") ? parse(text).descriptor.styles[0] : { content: text, lang: "scss" };
    const css = style.lang === "scss" ? compileString(style.content, {
        importers: [{ findFileUrl(url) { return url.startsWith("@/") ? new URL(`../src/${url.slice(2)}`, import.meta.url) : null; } }],
        logger: { warn() {}, debug() {} }
    }).css : style.content;
    const result = compileStyle({ source: css, id: "data-v-density", scoped: true });
    assert.deepEqual(result.errors, []);
    const root = postcss.parse(result.code);
    compiled.set(path, root);
    return root;
}

function declaration(path, selector, property, { important = false } = {}) {
    const values = [];
    rulesFor(path).walkRules(rule => {
        for (let parent = rule.parent; parent; parent = parent.parent) {
            if (parent.type === "atrule" && parent.name === "media" && parent.params.includes("print")) return;
        }
        // 验证真实 Sass/Vue 编译结果，防止 scoped 或后续断点规则使密度失效。
        const selectors = rule.selectors.map(value => value.replace(/\[data-v-density\]/g, "").replace(/\s+/g, " "));
        if (selectors.includes(selector)) {
            rule.walkDecls(property, item => {
                if (!important || item.important) values.push(item.value);
            });
        }
    });
    assert.ok(values.length, `${path}: ${selector} 缺少 ${property}`);
    return values;
}

const cases = [
    ["styles/diy-table.scss", ".module-presentation-header", "height"],
    ["styles/diy-table.scss", ".module-presentation-header.has-metrics", "height"],
    ["styles/diy-table.scss", ".module-presentation-title", "font-size"],
    ["styles/diy-table.scss", ".module-presentation-description", "font-size"],
    ["styles/diy-table.scss", ".module-presentation-header .module-metric-strip", "height"],
    ["styles/diy-table.scss", ".module-presentation-header .module-metric-value", "font-size"],
    ["styles/diy-table.scss", ".module-metric-label", "font-size"],
    ["styles/diy-table.scss", ".module-metric-value", "font-size"],
    ["styles/diy-table.scss", ".mobile-list-summary", "min-height"],
    ["views/form-engine/form-view-blocks/standard-form-banner.vue", ".diy-standard-form-banner__copy h2", "font-size"],
    ["views/form-engine/form-view-blocks/standard-form-banner.vue", ".diy-standard-form-banner__copy h2", "line-height"],
    ["views/form-engine/form-view-blocks/standard-form-banner.vue", ".diy-standard-form-banner__content", "padding"],
    ["views/form-engine/form-view-blocks/standard-form-banner.vue", ".diy-standard-form-banner__avatar", "height"],
    ["views/form-engine/form-view-blocks/standard-form-banner.vue", ".diy-standard-form-banner.is-tabular .diy-standard-form-banner__content", "min-height"],
    ["views/form-engine/form-view-blocks/standard-form-banner.vue", ".diy-standard-form-banner.is-compact .diy-standard-form-banner__content", "min-height"],
    ["views/form-engine/diy-field-component/diy-collapse-group.vue", ".diy-collapse-group__header", "min-height"],
    ["views/form-engine/diy-field-component/diy-collapse-group.vue", ".diy-collapse-group__header", "padding"],
    ["views/form-engine/diy-field-component/diy-collapse-group.vue", ".diy-collapse-group__title", "font-size"],
    ["views/form-engine/diy-field-component/diy-collapse-group.vue", ".diy-collapse-group__desc", "line-height"],
    ["views/form-engine/diy-field-component/diy-divider.vue", ".tech-divider", "min-height"],
    ["views/form-engine/diy-field-component/diy-divider.vue", ".tech-divider__label", "font-size"],
    ["views/form-engine/diy-field-component/diy-alert.vue", ".diy-alert__title", "font-size"],
    ["views/form-engine/diy-field-component/diy-alert.vue", ".diy-alert", "padding"],
    ["views/form-engine/styles/diy-form.scss", ".diy-form--controlcenter .diy-form-section-head h3", "font-size"],
    ["views/form-engine/styles/diy-form.scss", ".diy-form--controlcenter .diy-form-section-head__icon", "height"],
    ["views/form-engine/styles/diy-form-full.global.scss", ".diy-form-dialog-title__heading", "font-size"],
    ["views/form-engine/styles/diy-form-full.global.scss", ".diy-form-page-header", "min-height"],
    ["views/form-engine/styles/diy-form-full.global.scss", ".diy-form-page-header--embedded", "min-height"],
    ["views/form-engine/form-view-blocks/entity-hero.vue", ".mci-entity-hero", "min-height"],
    ["views/form-engine/form-view-blocks/entity-hero.vue", ".mci-entity-hero__title", "font-size"],
    ["views/form-engine/form-view-blocks/responsive-section.vue", ".mci-responsive-section__head", "min-height"],
    ["views/form-engine/form-view-blocks/responsive-section.vue", ".mci-responsive-section__head strong", "font-size"],
    ["views/form-engine/form-view-blocks/metric-strip.vue", ".mci-metric-strip__value", "font-size"]
];

for (const [path, selector, property] of cases) {
    test(`密度覆盖呈现层 ${selector} ${property}`, () => {
        for (const value of declaration(path, selector, property)) {
            assert.match(value, /var\(--mci-ui-scale, 1\)/, `硬编码 ${property}: ${value} 不会跟随用户密度`);
            const dimensions = [...value.matchAll(/([\d.]+)px \* var\(--mci-ui-scale, 1\)/g)].map(match => Number(match[1]));
            assert.ok(dimensions.length, `无法验证实际密度几何：${value}`);
            for (const px of dimensions) {
                assert.ok(px * .9 < px && px * 1.1 > px, "小/大密度必须同步改变字号和几何，标准值保持原样");
            }
        }
    });
}

test("表格式按平台密度排列连续的标签和值", () => {
    const path = "views/form-engine/styles/diy-form-table.scss";
    const scope = ".itdos-diy-form.diy-form--table-style";
    const item = `${scope} .diy-form-table-fields > .el-col > .container-form-item > .el-form-item`;
    const content = `${item} > .el-form-item__content`;
    const label = `${scope} .diy-form-table-fields > .diy-modern-field-card > .container-form-item > .el-form-item:not(.is-field-container) > .el-form-item__label`;
    assert.deepEqual(declaration(path, scope, "--mci-form-table-font"), [
        "var(--mci-ui-base-font, 13px)",
        "var(--mci-mobile-body-font, 14px)"
    ]);
    assert.deepEqual(declaration(path, item, "margin-bottom", { important: true }), ["0"]);
    assert.deepEqual(declaration(path, label, "font-size", { important: true }), ["var(--mci-form-table-font)"]);
    assert.deepEqual(declaration(path, content, "min-height"), ["var(--mci-form-table-row-height)"]);
    assert.deepEqual(declaration(path, scope, "--mci-form-table-row-height"), [
        "calc(var(--mci-ui-label-height, 28px) + 2 * var(--mci-form-table-cell-block-padding))"
    ]);
    assert.deepEqual(declaration(path, scope, "--mci-form-table-cell-block-padding"), ["var(--mci-ui-table-cell-padding, 4px)"]);
    assert.deepEqual(declaration(path, `${content} > .diy-readonly-value`, "font-size"), ["var(--mci-form-table-font)"]);
});

test("带说明的表格字段继续沿用同一列宽和标签底色", () => {
    const path = "views/form-engine/styles/diy-form-table.scss";
    const note = ".itdos-diy-form.diy-form--table-style .diy-form-table-fields > .diy-modern-field-card > .container-form-item:has(> .el-form-item:not(.hide-label, .is-field-container) > .el-form-item__label) > .diy-field-description--below";
    assert.deepEqual(declaration(path, note, "max-width", { important: true }), ["none"]);
    assert.deepEqual(declaration(path, `${note}::before`, "width"), ["var(--mci-form-table-label-width)"]);
    assert.deepEqual(declaration(path, `${note}::before`, "background"), ["var(--mci-form-table-label)"]);
});

test("表格式表单分别排版上方标签和左右标签", () => {
    const path = "views/form-engine/styles/diy-form-table.scss";
    const field = ".itdos-diy-form.diy-form--table-style .diy-form-table-fields > .diy-modern-field-card > .container-form-item";
    const side = `${field} > .el-form-item:not(.hide-label):not(.is-field-container):not(.el-form-item--label-top)`;
    const top = `${field} > .el-form-item.el-form-item--label-top:not(.hide-label):not(.is-field-container)`;
    assert.deepEqual(declaration(path, side, "display"), ["grid"]);
    assert.deepEqual(declaration(path, top, "flex-direction"), ["column"]);
    assert.deepEqual(declaration(path, `${top} > .el-form-item__label`, "border-inline-end"), ["0"]);
});

test("桌面外部筛选使用随密度变化的宽度和间距", () => {
    const path = "views/form-engine/diy-search.vue";
    const scope = ".diy-search-container--compact";
    const { descriptor } = parse(readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8"));
    assert.match(descriptor.template.content.trim().split("\n", 1)[0], /'diy-search-container--compact': SearchType === 'Out'/);
    assert.deepEqual(declaration(path, `${scope} .search-fields-wrapper`, "gap"), [
        "var(--mci-space-1, 4px) var(--mci-space-2, 8px)"
    ]);
    for (const control of [".text-input .el-input__wrapper", ".number-range-wrapper .number-input", ".date-timer .el-date-editor.el-input"]) {
        assert.match(declaration(path, `${scope} ${control}`, "width").at(-1), /var\(--mci-ui-scale, 1\)/);
    }
});

test("表格式的长标签在自己的单元格内省略，触控设备可完整换行", () => {
    const path = "views/form-engine/styles/diy-form-table.scss";
    const label = ".itdos-diy-form.diy-form--table-style .diy-form-table-fields > .el-col > .container-form-item > .el-form-item > .el-form-item__label .diy-field-label > .diy-field-label__text";
    assert.deepEqual(declaration(path, label, "flex"), ["0 1 auto"]);
    assert.deepEqual(declaration(path, label, "min-width"), ["0"]);
    assert.deepEqual(declaration(path, label, "text-overflow"), ["ellipsis"]);
    assert.deepEqual(declaration(path, label, "white-space"), ["nowrap", "normal"]);
    assert.deepEqual(declaration(path, label, "pointer-events"), ["auto"]);
});

test("表格式的分组页签和子表标题使用平台密度与主题", () => {
    const path = "views/form-engine/styles/diy-form-table.scss";
    const scope = ".itdos-diy-form.diy-form--table-style";
    const nav = `${scope} > .diy-form-presentation-layout > .diy-form-section-nav`;
    const tab = `${nav} .diy-form-section-nav__item`;
    const nativeHeader = `${scope} > .diy-form-presentation-layout > .diy-form-presentation-main > .mci-tabs--form:is(.el-tabs--top, .el-tabs--bottom) > .el-tabs__header`;
    const leftLayout = ".diy-form--controlcenter .diy-form-presentation-layout.is-control-center.has-section-nav.section-nav-left";
    const sideIcon = `${nav} .diy-form-section-nav__icon`;
    const foldHeader = `${scope} .diy-form-table-group > .field_CollapseGroup .diy-collapse-group .diy-collapse-group__header`;
    const frame = `${scope} .diy-form-table-fields::after`;
    const childLabel = `${scope} .diy-form-table-fields > .field_TableChild > .container-form-item > .el-form-item.el-form-item--label-top.is-field-container:not(.hide-label) > .el-form-item__label`;
    assert.deepEqual(declaration(path, nav, "border-radius"), ["0"]);
    assert.deepEqual(declaration(path, tab, "border"), ["0"]);
    assert.deepEqual(declaration(path, tab, "min-height"), ["var(--mci-ui-tab-height, 34px)", "var(--mci-touch-target, 44px)"]);
    assert.deepEqual(declaration(path, `${tab}.active::before`, "display"), ["none"]);
    assert.deepEqual(declaration(path, `${tab}.active`, "background"), ["var(--mci-form-table-tab-selection)"]);
    assert.deepEqual(declaration(path, scope, "--mci-form-table-nav-width"), ["calc(156px * var(--mci-ui-scale, 1))"]);
    assert.deepEqual(declaration(path, scope, "--form-center-nav-width"), ["var(--mci-form-table-nav-width)"]);
    assert.deepEqual(declaration("views/form-engine/styles/diy-form.scss", leftLayout, "grid-template-columns"), ["var(--form-center-nav-width) minmax(0, 1fr)"]);
    assert.deepEqual(declaration(path, sideIcon, "flex"), ["0 0 16px"]);
    assert.deepEqual(declaration(path, nativeHeader, "margin-block"), ["var(--mci-space-1, 4px)"]);
    assert.deepEqual(declaration(path, foldHeader, "min-height", { important: true }), ["calc(44px * var(--mci-ui-scale, 1))", "var(--mci-touch-target, 44px)"]);
    assert.deepEqual(declaration(path, frame, "border-block-end"), ["1px solid var(--mci-form-table-line)"]);
    assert.deepEqual(declaration(path, frame, "border-inline-end"), ["1px solid var(--mci-form-table-line)"]);
    assert.deepEqual(declaration(path, childLabel, "width", { important: true }), ["100%"]);
    assert.deepEqual(declaration(path, childLabel, "min-height", { important: true }), ["var(--mci-ui-label-height, 28px)"]);
    assert.deepEqual(declaration(path, childLabel, "color", { important: true }), ["var(--el-text-color-primary)"]);
});

test("表格式 Banner 的指标保持单行，记录值补齐不改变 Banner 的行高", () => {
    const path = "views/form-engine/form-view-blocks/standard-form-banner.vue";
    const banner = ".diy-standard-form-banner.is-tabular";
    assert.deepEqual(declaration(path, `${banner} .diy-standard-form-banner__content`, "min-height"), [
        "calc(46px * var(--mci-ui-scale, 1))"
    ]);
    assert.deepEqual(declaration(path, `${banner} .diy-standard-form-banner__content`, "grid-template-columns"), [
        "minmax(0, 1fr) fit-content(60%)"
    ]);
    assert.deepEqual(declaration(path, `${banner} .diy-standard-form-banner__metrics`, "flex-wrap"), ["nowrap"]);
    assert.deepEqual(declaration(path, `${banner} .diy-standard-form-banner__metric`, "flex"), ["0 0 auto"]);
});

test("手机字号跟随界面密度并保留阅读下限", () => {
    assert.deepEqual(declaration("styles/ui-density.scss", "html", "--mci-mobile-body-font"), [
        "max(14px, var(--mci-text-base, 15px))"
    ]);
    assert.deepEqual(declaration("styles/ui-density.scss", "html", "--mci-mobile-caption-font"), [
        "max(12px, var(--mci-text-sm, 13px))"
    ]);
    const shell = ".diy-form-container:is(.diy-form-modern-dialog, .diy-form-modern-drawer)";
    assert.deepEqual(declaration("views/form-engine/styles/diy-form-full.global.scss", shell, "--mci-ui-base-font"), [
        "var(--mci-mobile-body-font, 14px)"
    ]);
    const input = ".itdos-diy-form:not(.diy-form--design-mode) .el-input__inner";
    assert.deepEqual(declaration("views/form-engine/styles/diy-form.scss", input, "--mci-ui-base-font").filter(value => value.startsWith("max(")), [
        "max(16px, var(--mci-mobile-body-font, 14px))"
    ]);
    assert.deepEqual(declaration("layout/components/UiDensitySelect.vue", ".ui-density-panel .el-slider", "min-height"), ["44px"]);
    rulesFor("layout/components/UiDensitySelect.vue").walkDecls("--el-slider-height", () => {
        assert.fail("滑杆触控区不能通过加厚轨道实现");
    });
});

test("表格式的标题栏沿用对话框和抽屉各自的表面", () => {
    const path = "views/form-engine/styles/diy-form-full.global.scss";
    for (const type of ["dialog", "drawer"]) {
        const header = `.diy-form-container.el-${type}.diy-form-modern-${type} > .el-${type}__header`;
        assert.match(declaration(path, header, "background").join(" "), /var\(--diy-dialog-surface\)/);
    }
    rulesFor(path).walkRules(rule => {
        if (rule.selector.includes(".diy-form-shell--table") && rule.selector.includes("__header")) {
            rule.walkDecls(/^background(?:-color|-image)?$/, () => assert.fail("表格式标题栏不能覆盖弹层表面"));
        }
    });
});

test("移动折叠标题缩小后仍保留44px触控目标，重控件不使用全画布缩放", () => {
    const collapse = readFileSync(new URL("../src/views/form-engine/diy-field-component/diy-collapse-group.vue", import.meta.url), "utf8");
    assert.match(collapse, /min-height:\s*max\(var\(--mci-touch-target, 44px\)/);
    for (const path of [...new Set(cases.map(item => item[0]))]) {
        const text = readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
        assert.doesNotMatch(text, /(?:zoom\s*:|transform\s*:\s*scale\(var\(--mci-ui-scale)/);
    }
});
