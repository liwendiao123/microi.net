import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createRouter, createMemoryHistory } from "vue-router";
import * as iframeHelpers from "../src/utils/iframe-route.js";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const embeddedUrl = "https://api.example.com/apiengine/overview?OsClient=demo&label=A%26B&next=%2Fdetail#panel";
const iframePath = "/iframe/" + encodeURIComponent(embeddedUrl);
const createTestRouter = () => createRouter({ history: createMemoryHistory(), routes: [
    { path: "/login", component: {} },
    { path: iframePath, name: "overview", component: {}, meta: { title: "运营看板" } },
    { path: "/iframe/:Url(.*)", name: "generic-iframe", component: {} }
] });

test("主动退出登录用 query 对象保存 iframe 深链接，重登仍匹配原菜单", async () => {
    const source = read("src/layout/components/Navbar.vue");
    const start = source.indexOf("        async logout() {");
    const end = source.indexOf("\n    }\n};", start);
    const logout = vm.runInNewContext(`({ ${source.slice(start, end).trim()} }).logout`, {
        $: () => ({ css() {} })
    });
    const router = createTestRouter();
    await router.push(iframePath);
    let completion;
    const context = {
        $router: router, $route: router.currentRoute.value,
        userStore: { async logout() {} }, diyStore: { setCurrentUser() {} },
        DiyCommon: { OsConfirm(_message, run) { completion = run(); } }
    };
    await logout.call(context);
    await completion;
    assert.equal(router.currentRoute.value.query.redirect, iframePath);
    await router.push(router.currentRoute.value.query.redirect);
    assert.equal(router.currentRoute.value.name, "overview");
    assert.equal(router.currentRoute.value.meta.title, "运营看板");
    assert.deepEqual(router.currentRoute.value.query, {});
});

test("强制退出登录保留普通深链接的重复参数与 hash", async () => {
    const source = read("src/layout/components/BackgroundTaskCenter.vue");
    const start = source.indexOf("        async handleForceLogout(data) {");
    const end = source.indexOf("        async refreshAll()", start);
    const logout = vm.runInNewContext(`({ ${source.slice(start, end).trim()} }).handleForceLogout`, {
        ElMessage: { warning() {} }
    });
    const router = createTestRouter();
    const fullPath = "/orders?tag=a&tag=b&number=A%26B#details";
    await logout.call({
        $router: router, $route: { fullPath }, $t: v => v,
        userStore: { async logout() {} }
    }, {});
    await router.isReady();
    assert.equal(router.currentRoute.value.query.redirect, fullPath);
});

test("兼容旧版未编码 iframe 回跳并保留嵌入 URL 的转义参数", async () => {
    const source = read("src/pinia/modules/permission.js");
    const start = source.indexOf("function isExternalRoutePath");
    const end = source.indexOf("function isIframeMenu", start);
    const normalize = vm.runInNewContext(`${source.slice(start, end).replace("export function", "function")}\nnormalizeMenuRoutePath`, {
        DiyCommon: { IsNull: value => value == null || value === "" }, ...iframeHelpers
    });
    assert.equal(normalize("/iframe/" + embeddedUrl), iframePath);
    assert.equal(normalize(iframePath), iframePath);
    assert.equal(normalize("/#" + iframePath), iframePath);
    assert.equal(normalize("/orders?tag=a&tag=b#details"), "/orders?tag=a&tag=b#details");
});

test("iframe 渲染不二次解码 Vue Router 已解码的 URL 参数", async () => {
    const source = read("src/views/form-engine/diy-components/iframe.vue");
    const script = source.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/^import .*;\s*$/gm, "");
    const component = vm.runInNewContext(script.replace("export default", "var component =") + "\ncomponent", iframeHelpers);
    const router = createTestRouter();
    const generic = createRouter({ history: createMemoryHistory(), routes: [{ path: "/iframe/:Url(.*)", component: {} }] });
    const context = { ...component.methods, DiyCommon: { IsNull: v => !v }, $route: generic.resolve(iframePath) };
    assert.equal(component.methods._extractIframeUrl.call(context), embeddedUrl);
    context.$route = router.resolve(iframePath);
    assert.equal(component.methods._extractIframeUrl.call(context), embeddedUrl);
});

test("iframe 规范化幂等、保留外层参数，兼容旧 src 与无 fullPath 调用", () => {
    const route = iframePath + "?ShowClassicTop=0#shell";
    assert.equal(iframeHelpers.normalizeIframeRouteUrl(route), route);
    assert.equal(iframeHelpers.extractIframeRouteUrl({ fullPath: route }), embeddedUrl);
    assert.equal(iframeHelpers.extractIframeRouteUrl({ params: { Url: embeddedUrl } }), embeddedUrl);
    assert.equal(iframeHelpers.extractIframeRouteUrl({ query: { src: embeddedUrl } }), embeddedUrl);
    assert.equal(iframeHelpers.extractIframeRouteUrl({ query: { src: [encodeURIComponent(embeddedUrl)] } }), embeddedUrl);
    assert.equal(iframeHelpers.normalizeIframeRouteUrl(null), "");
    assert.equal(iframeHelpers.extractIframeRouteUrl(), "");
    const malformedPercent = "https://example.com/?value=100%broken";
    assert.equal(iframeHelpers.extractIframeRouteUrl({ fullPath: iframeHelpers.normalizeIframeRouteUrl(malformedPercent) }), malformedPercent);
    const legacySource = "/iframe/?src=" + encodeURIComponent(embeddedUrl);
    assert.equal(iframeHelpers.normalizeIframeRouteUrl(legacySource), legacySource);
    assert.equal(iframeHelpers.extractIframeRouteUrl({ fullPath: legacySource, query: { src: embeddedUrl } }), embeddedUrl);
    for (const key of ["01234567-0123-4567-89ab-0123456789ab", "01K8S2QZXN0M4NK8DK7Z0V73Q1"]) {
        const engineRoute = "/iframe/" + key + "?ShowClassicTop=0";
        assert.equal(iframeHelpers.normalizeIframeRouteUrl(engineRoute), engineRoute);
        assert.equal(iframeHelpers.extractIframeRouteUrl({ fullPath: engineRoute }), key);
    }
});
