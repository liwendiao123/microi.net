import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { parse, compileStyle } from "@vue/compiler-sfc";
import { compileString } from "sass";
import postcss from "postcss";

const readSource = relative => readFileSync(new URL(`../src/${relative}`, import.meta.url), "utf8");
const assistant = readSource("views/ai-engine/index.vue");
const form = parse(readSource("views/form-engine/diy-form-full.vue")).descriptor;

function mobileDeclarations(relative, selector) {
    const source = readSource(relative);
    const compiled = compileString(source, { logger: { warn() {}, debug() {} } }).css;
    const result = compileStyle({ source: compiled, id: "data-v-mobile", scoped: relative === "styles/diy-table.scss" });
    assert.deepEqual(result.errors, []);
    const declarations = {};
    postcss.parse(result.code).walkRules(rule => {
        const selectors = rule.selectors.map(value => value.replace(/\[data-v-mobile\]/g, ""));
        if (!selectors.includes(selector)) return;
        let mobile = false;
        for (let parent = rule.parent; parent; parent = parent.parent) {
            if (parent.type !== "atrule" || parent.name !== "media") continue;
            if (parent.params.includes("min-width") || parent.params.includes("print")) return;
            if (/max-width:\s*768px/.test(parent.params)) mobile = true;
        }
        if (mobile) rule.walkDecls(declaration => { declarations[declaration.prop] = declaration.value; });
    });
    return declarations;
}

test("1、手机列表摘要使用紧凑主题表面，不再占用大型装饰横幅", () => {
    const summary = mobileDeclarations("styles/diy-table.scss", ".mobile-list-summary");
    assert.match(summary["min-height"], /54px/);
    assert.doesNotMatch(summary.background, /gradient|#[0-9a-f]/i);
    assert.equal(mobileDeclarations("styles/diy-table.scss", ".mobile-list-summary__icon").display, "none");
    const toolbar = mobileDeclarations("styles/diy-table.scss", ".keyword-search");
    assert.equal(toolbar.border, "0");
    assert.equal(toolbar.padding, "0");
});

test("2、手机表单同时开启全屏、关闭拖动，并忽略桌面固定高度", () => {
    const dialog = form.template.content.match(/<el-dialog\b[\s\S]*?>/)[0];
    const bindings = Object.fromEntries([...dialog.matchAll(/:(fullscreen|draggable|style)="([^"]+)"/g)].map(match => [match[1], match[2]]));
    for (const phone of [false, true]) {
        for (const maximized of [false, true]) {
            const context = { diyStore: { IsPhoneView: phone }, IsWebosWindowMaximized: () => maximized, GetOpenFormStyle: () => ({ height: "320px" }) };
            assert.equal(vm.runInNewContext(bindings.fullscreen, context), phone || maximized);
            assert.equal(vm.runInNewContext(bindings.draggable, context), !phone && !maximized);
            const style = vm.runInNewContext(bindings.style, context);
            assert.equal(style.height, phone || maximized ? undefined : "320px");
        }
    }
    const mobile = mobileDeclarations("views/form-engine/styles/diy-form-full.global.scss", ".diy-form-container.el-dialog.diy-form-modern-dialog");
    assert.equal(mobile.width, "100%");
    assert.equal(mobile.height, "100dvh");
    assert.equal(mobile["border-radius"], "0");
    const touch = mobileDeclarations("views/form-engine/styles/diy-form-full.global.scss", ".diy-form-container:is(.diy-form-modern-dialog, .diy-form-modern-drawer)");
    assert.equal(touch["--mci-ui-control-height"], "var(--mci-touch-target, 44px)");
    assert.equal(touch["--mci-ui-base-font"], "var(--mci-mobile-body-font, 14px)");
});

test("3、AI历史在桌面默认展开，首屏主动加载，折叠入口具有可访问状态", () => {
    const initial = assistant.match(/const historyPanelVisible = ref\(([^;]+)\);/)[1];
    for (const phone of [false, true]) {
        assert.equal(vm.runInNewContext(initial, { diyStore: { IsPhoneView: phone } }), !phone);
    }
    const mounted = assistant.slice(assistant.indexOf("onMounted(async"), assistant.indexOf("onBeforeUnmount("));
    assert.match(mounted, /if \(showHistorySidebar.value\) (?:tasks.push\(loadHistory\(\)\)|await loadHistory\(\))/);
    assert.match(assistant, /data-testid="unified-ai-history-collapse"/);
    assert.match(assistant, /:aria-expanded="showHistorySidebar"/);
    const newConversation = assistant.slice(assistant.indexOf("function newConversation()"), assistant.indexOf("async function toggleTeamHistory"));
    assert.match(newConversation, /if \(diyStore.IsPhoneView\) historyPanelVisible.value = false/);
});
