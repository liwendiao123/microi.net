import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import vue from "@vitejs/plugin-vue";
import { build } from "vite";

// 夹具只提供菜单、遥测和单据样本。切换器、词包请求、浏览器缓存与各处渲染都走客户端源码。
const modules = {
    "fixture-stores": `
        import { createPinia } from "pinia";
        export default createPinia();
        export { useDiyStore } from "@/pinia/modules/diy";
        export { useAppStore } from "@/pinia/modules/app";
        export const usePermissionStore = () => ({ generateRoutes: async () => [] });
    `,
    "fixture-metrics": `
        export const getFrameworkStatusRuntime = () => ({ read: () => ({}), acquire: () => () => {} });
    `,
    "fixture-main": `
        import { createApp, h, withDirectives } from "vue";
        import ElementPlus from "element-plus";
        import "element-plus/dist/index.css";
        import pinia, { useDiyStore } from "@/pinia";
        import i18n from "@/lang";
        import { DiyCommon } from "@/utils/diy.common.js";
        import { SafeHtmlDirective } from "@/utils/safe-html.js";
        import LangSelect from "@/components/LangSelect/index.vue";
        import Status from "@/components/FrameworkStatusWidgets.vue";
        import Search from "@/views/form-engine/diy-search.vue";
        import presentation from "@/views/form-engine/mixins/diy-table-presentation.mixin.js";
        import ui from "@/views/form-engine/mixins/diy-table-ui.mixin.js";

        const diyStore = useDiyStore(pinia);
        diyStore.SysConfig = { SysLangs: ["zh-CN", "vi", "en"], SysLang: "zh-CN" };
        const field = { Name: "State", Label: "单据类型", _RawLabel: "单据状态", Component: "Text" };
        const date = { Id: "date", Name: "Date", Label: "Date", Component: "DateTime", Config: {} };
        const row = Object.freeze({ State: "完成", State_TmpEngineResult: '<span style="color:green;font-weight:bold">完成</span>' });
        const app = createApp({
            mixins: [presentation],
            data: () => ({
                diyStore, SysMenuModel: { Name: "Report" }, DiyTableRowList: Array(15).fill(row),
                DiyFieldList: [field, { Name: "Quantity", Label: "Qty", Type: "int" }],
                StatisticsFields: { Quantity: 42 }, DiyTableRowCount: 15
            }),
            methods: { GetTableTemplateDisplayValue: ui.methods.GetTableTemplateDisplayValue },
            render() {
                return h("main", [
                    h(LangSelect),
                    h("button", { id: "action" }, this.$t("Msg.Add")),
                    h("button", { id: "design" }, this.$t("Msg.DevDesign")),
                    h("span", { id: "serial" }, this.$t("Msg.SerialNo")),
                    h("header", this.ModuleHero.Description),
                    ...this.ModuleMetricItems.map(item => h("p", [item.Label, h("strong", item.Value)])),
                    h(Search, { SearchFieldIds: [date.Id], DiyFieldList: [date] }),
                    ...this.DiyTableRowList.map(item => withDirectives(h("div", { class: "badge" }),
                        [[SafeHtmlDirective, this.GetTableTemplateDisplayValue(item, field), "template"]])),
                    h(Status, { placement: "sidebar" })
                ]);
            }
        });
        Object.assign(app.config.globalProperties, { DiyCommon, $route: { query: {} }, $router: { getRoutes: () => [] } });
        app.use(pinia).use(i18n).use(ElementPlus).mount("#app");
    `
};

async function fixtureAssets() {
    const root = fileURLToPath(new URL("../", import.meta.url));
    const { output } = await build({
        configFile: false, root, publicDir: false, logLevel: "error",
        plugins: [vue(), {
            name: "locale-fixture",
            resolveId: id => Object.hasOwn(modules, id) ? id : null,
            load: id => modules[id] ?? null
        }],
        resolve: { alias: [
            { find: /^@\/pinia$/, replacement: "fixture-stores" },
            { find: "@/utils/framework-status-runtime.mjs", replacement: "fixture-metrics" },
            { find: "@", replacement: fileURLToPath(new URL("../src", import.meta.url)) }
        ] },
        build: {
            write: false, minify: false, target: "esnext", cssCodeSplit: false,
            rollupOptions: { input: "fixture-main", output: { inlineDynamicImports: true } }
        }
    });
    return {
        script: output.find(asset => asset.isEntry).code,
        style: output.find(asset => asset.fileName.endsWith(".css")).source
    };
}

const variants = [
    {
        locale: "vi", language: "越南语", status: "Hoàn thành", separator: "đến",
        description: "Dữ liệu, tiến độ và chỉ số chính của Report",
        metrics: ["Tổng Qty42", "Kết quả lọc15", "Hoàn thành trên trang này15"],
        sidebar: ["Bộ nhớ", "Ổ hệ thống"], design: "Thiết kế phát triển", serial: "STT"
    },
    {
        locale: "zh-CN", language: "简体中文", status: "完成", separator: "至",
        description: "Report的业务数据、进度与关键指标",
        metrics: ["Qty合计42", "筛选结果15", "本页完成15"],
        sidebar: ["内存", "系统盘"], design: "开发设计", serial: "序号"
    },
    {
        locale: "en", language: "英语", status: "Completed", separator: "to",
        description: "Data, progress and key metrics for Report",
        metrics: ["Total Qty42", "Filtered results15", "Completed on this page15"],
        sidebar: ["Memory", "System disk"], design: "Dev Design", serial: "No."
    }
];

test("同一页面中越英反复切换时，服务端与缓存冲突词包均保留状态、统计、日期和侧栏的目标语言", async () => {
    const { script, style } = await fixtureAssets();
    const browser = await chromium.launch({ headless: true });
    const origin = "http://127.0.0.1:61500";
    const calls = [], errors = [];
    try {
        const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, locale: "zh-CN" });
        page.on("pageerror", error => errors.push(error.message));
        // 在 Playwright 内存中响应所有请求，无需另外启动 Web 服务或登录租户。
        await page.route("**/*", route => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin === origin && request.isNavigationRequest()) {
                return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="UTF-8"><div id="app"></div>' });
            }
            if (url.origin === origin && url.pathname === "/apiengine/platform-lang-bundle" && request.method() === "POST") {
                const { _Lang } = request.postDataJSON();
                if (request.headers().lang !== _Lang) errors.push(`Language mismatch for ${_Lang}`);
                calls.push(_Lang);
                return route.fulfill({ json: { Code: 1, Data: {
                    "Msg.FormPresentation": "old group", "Msg.FrameworkLabels": "Msg.FrameworkLabels",
                    "Msg.DevDesign": "Msg.DevDesign", "Msg.SerialNo": "Msg.SerialNo",
                    "Msg.Add": "Action-" + _Lang
                } } });
            }
            errors.push(`${request.method()} ${url.pathname}`);
            return route.abort();
        });
        await page.goto(`${origin}/?ApiBase=${encodeURIComponent(origin)}&OsClient=fixture`);
        await page.addStyleTag({ content: style });
        await page.addScriptTag({ type: "module", content: script });
        for (let cycle = 0; cycle < 3; cycle++) {
            for (const { locale, language, status, description, metrics, separator, sidebar, design, serial } of variants) {
                await page.locator(".international-trigger").hover();
                await page.getByRole("menuitem", { name: language, exact: true }).click();
                await expect(page.locator("#action")).toHaveText("Action-" + locale);
                await expect(page.locator("#design")).toHaveText(design);
                await expect(page.locator("#serial")).toHaveText(serial);
                await expect(page.locator(".badge span")).toHaveText(Array(15).fill(status));
                await expect(page.locator(".badge span").first()).toHaveCSS("color", "rgb(0, 128, 0)");
                await expect(page.locator("main > header")).toHaveText(description);
                await expect(page.locator("main > p")).toHaveText(metrics);
                await expect(page.locator(".date-timer > span")).toHaveText(separator);
                await expect(page.locator(".mci-framework-status__sidebar-row > span")).toHaveText(sidebar);
                assert.doesNotMatch(await page.locator("main").innerText(), /Msg\./);
            }
        }
        assert.deepEqual(calls, ["vi", "zh-CN", "en"]);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
});
