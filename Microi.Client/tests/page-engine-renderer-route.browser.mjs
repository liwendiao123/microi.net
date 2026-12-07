import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "@playwright/test";

test("a generated Page Engine menu opens and reloads the original URL in Chromium", async () => {
    const origin = new URL(process.env.MICROI_TEST_VITE_URL || "http://localhost:61500").origin;
    const fixture = `${origin}/__microi_page_route_validation`;
    const id = "01J00000000000000000000001";
    const path = `/mic/renderer/${id}`;
    const menu = {
        Id: "page-fixture-menu", Name: "经营看板", Display: 1, AppDisplay: 1, Url: path,
        OpenType: "Component", ComponentPath: "/page-engine/renderer",
        DiyTableId: "page-fixture-table", DiyTableName: "mic_page"
    };
    const expected = {
        FormEngineKey: "mic_page",
        _Where: [{ Name: "Id", Value: id, Type: "=" }],
        _SysMenuId: menu.Id
    };
    const payload = {
        Id: id, Title: menu.Name, RoutePath: "",
        JsonObj: JSON.stringify({ formConfig: { title: "经营看板回读成功", watermark: false }, wrapperList: [] })
    };
    const browser = await chromium.launch({ headless: true });
    const requests = [];
    const blocked = [];
    const errors = [];
    let page;
    try {
        page = await browser.newPage({ viewport: { width: 390, height: 844 } });
        page.on("pageerror", error => errors.push(error.message));
        await page.route("**/*", route => {
            const request = route.request();
            const url = new URL(request.url());
            if (request.method() === "POST" && url.pathname === "/apiengine/platform-sys-menu") {
                return route.fulfill({
                    json: { Code: 1, Data: [menu] },
                    headers: { "access-control-allow-origin": origin }
                });
            }
            if (request.method() === "POST" && url.pathname === "/api/FormEngine/GetFormData") {
                const { FormEngineKey, _Where, _SysMenuId } = request.postDataJSON();
                requests.push({ FormEngineKey, _Where, _SysMenuId });
                const match = _Where?.[0]?.Name === "Id" && _Where[0].Value === id && _SysMenuId === menu.Id;
                return route.fulfill({
                    json: match ? { Code: 1, Data: payload } : { Code: 2, Msg: "NoExistData: RoutePath" },
                    headers: { "access-control-allow-origin": origin }
                });
            }
            if (url.origin === origin && ["GET", "HEAD"].includes(request.method())) return route.fallback();
            blocked.push(`${request.method()} ${url.pathname}`);
            return route.abort();
        });
        await page.route(`${fixture}*`, route => route.fulfill({
            contentType: "text/html",
            body: "<!doctype html><meta charset='utf-8'><div id='app'></div>"
        }));
        const mount = () => page.evaluate(async ({ path, menu }) => {
            const { createApp, h } = await import("/node_modules/.vite/deps/vue.js");
            const { createRouter, createWebHashHistory, RouterLink, RouterView } = await import("/node_modules/.vite/deps/vue-router.js");
            const { createI18n } = await import("/node_modules/.vite/deps/vue-i18n.js");
            const { default: ElementPlus } = await import("/node_modules/.vite/deps/element-plus.js");
            const { default: pinia, useDiyStore } = await import("/src/pinia/index.js");
            const { usePermissionStore } = await import("/src/pinia/modules/permission.js");
            const { default: Renderer } = await import("/src/views/page-engine/renderer.vue");
            const router = createRouter({
                history: createWebHashHistory(),
                routes: [{ path: "/", component: { render: () => h("div", "测试入口") } },
                    { path: "/mic/renderer/:Id", component: Renderer }]
            });
            const routes = await usePermissionStore(pinia).generateRoutes(["admin"], { locale: "zh-CN" });
            const menuRoute = routes.find(route => route.Id === menu.Id);
            router.addRoute(menuRoute.children[0]);
            const matched = router.resolve(path);
            if (matched.meta.Id !== menu.Id || matched.params.Id !== undefined) throw Error("未复现固定菜单路径覆盖动态路由");

            const app = createApp({
                render: () => h("main", [h(RouterLink, { to: path }, () => menu.Name), h(RouterView)])
            });
            useDiyStore(pinia).setIsPhoneView(true);
            app.use(pinia);
            app.use(createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": {} } }));
            app.use(ElementPlus);
            app.use(router);
            app.config.globalProperties.$pet = value => value;
            await router.isReady();
            app.mount("#app");
        }, { path, menu });

        await page.goto(fixture);
        await mount();
        await page.getByRole("link", { name: menu.Name, exact: true }).click();
        const heading = page.getByText("经营看板回读成功", { exact: true });
        await heading.waitFor({ timeout: 20000 });

        await page.reload();
        await mount();
        await heading.waitFor({ timeout: 20000 });
        assert.deepEqual(requests, [expected, expected]);
        assert.deepEqual(errors, []);
        assert.deepEqual(blocked, []);
    } catch (error) {
        const rendered = await page?.locator("#app").innerText({ timeout: 1000 }).catch(() => "");
        throw new Error(JSON.stringify({ requests, errors, blocked, rendered }), { cause: error });
    } finally {
        await browser.close();
    }
});
