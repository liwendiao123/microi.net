import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { parse } from "@vue/compiler-sfc";
import { createMemoryHistory, createRouter } from "vue-router";
import { normalizeRecordId } from "../src/utils/record-id.js";

const pageId = "01J00000000000000000000001";
const legacyPageId = "08381e19-a4f1-427e-8f48-d38272334230";
const menuId = "dashboard-menu";
const rendererPath = `/mic/renderer/${pageId}`;
const rendererSource = readFileSync(new URL("../src/views/page-engine/renderer.vue", import.meta.url), "utf8");
const { descriptor } = parse(rendererSource);
const rendererScript = descriptor.script.content.replace(/^import .+$/gm, "").replace("export default", "const component =");

function createTestRouter() {
    const placeholder = {};
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: "/mic/renderer", component: placeholder },
            { path: "/mic/renderer/:Id", name: "renderer", component: placeholder },
            { path: "/mic/renderer-embed/:Id", component: placeholder, meta: { embedded: true } }
        ]
    });
    const pageMenu = { Id: menuId, DiyTableId: "page-table", DiyTableName: "mic_page" };
    router.addRoute({ path: rendererPath, name: "dashboard", component: placeholder, meta: pageMenu });
    router.addRoute({ path: `/mic/renderer/${legacyPageId}`, component: placeholder, meta: pageMenu });
    router.addRoute({ path: "/mic/renderer/overview", component: placeholder, meta: pageMenu });
    router.addRoute({ path: "/custom-revenue", component: placeholder, meta: { ...pageMenu, UrlParam: `Id=${legacyPageId}` } });
    router.addRoute({ path: "/", component: placeholder, meta: pageMenu });
    return router;
}

function createRenderer(route, readPage) {
    const requests = [];
    const component = vm.runInNewContext(`${rendererScript}\ncomponent`, {
        formRenderer: {},
        normalizeRecordId,
        URLSearchParams,
        console,
        DiyCommon: {
            FormEngine: {
                async GetFormData(request) {
                    requests.push(JSON.parse(JSON.stringify(request)));
                    return readPage(request);
                }
            }
        }
    });
    const page = {
        ...component.data(),
        ...component.methods,
        $route: route,
        isEmbedded: route.meta.embedded === true,
        canDesignPage: false
    };
    component.created?.call(page);
    return { page, requests };
}

function expectLookup(request, field, value, expectedMenuId) {
    assert.deepEqual(request, {
        FormEngineKey: "mic_page",
        _Where: [{ Name: field, Type: "=", Value: value }],
        ...(expectedMenuId ? { _SysMenuId: expectedMenuId } : {})
    });
}

test("a concrete menu path loads a saved page by Id even when its RoutePath is empty", async () => {
    const router = createTestRouter();
    await router.push(rendererPath);
    const route = router.currentRoute.value;
    assert.equal(route.name, "dashboard");
    assert.equal(route.params.Id, undefined);
    const { page, requests } = createRenderer(route, ({ _Where }) => _Where[0].Name === "Id"
        ? { Code: 1, Data: { Id: pageId, Title: "经营看板", RoutePath: "", JsonObj: '{"wrapperList":[]}' } }
        : { Code: 2, Msg: "NoExistData <br>表名：mic_page<br>条件：WHERE ..." });

    await page.loadFormData();

    assert.equal(requests.length, 1);
    expectLookup(requests[0], "Id", pageId, menuId);
    assert.equal(page.remoteObj.Id, pageId);
    assert.equal(page.remoteObj.Title, "经营看板");
    assert.equal(page.loadError, "");
    assert.equal(page.isLoading, false);
});

test("legacy GUIDs, explicit Ids, native routes, custom aliases and the default home retain their lookup contracts", async () => {
    const router = createTestRouter();
    const scenarios = [
        [`/mic/renderer/${legacyPageId}`, "Id", legacyPageId, menuId],
        ["/mic/renderer/native-page-id", "Id", "native-page-id", undefined],
        [`/mic/renderer-embed/${pageId}`, "Id", pageId, undefined],
        [`${rendererPath}?id=${legacyPageId}`, "Id", legacyPageId, menuId],
        [`/mic/renderer?Id=${legacyPageId}`, "Id", legacyPageId, undefined],
        ["/custom-revenue", "Id", legacyPageId, menuId],
        ["/mic/renderer/overview", "RoutePath", "/mic/renderer/overview", menuId],
        ["/", "RoutePath", "/", menuId]
    ];
    for (const [url, field, value, expectedMenuId] of scenarios) {
        const { page, requests } = createRenderer(router.resolve(url), () => ({ Code: 1, Data: { Id: pageId } }));
        await page.loadFormData();
        assert.equal(requests.length, 1, url);
        expectLookup(requests[0], field, value, expectedMenuId);
    }
});

test("missing and denied pages keep their original lookup and never expose the backend query", async () => {
    const route = createTestRouter().resolve(rendererPath);
    for (const response of [
        { Code: 2, Msg: "NoExistData <br>表名：mic_page<br>条件：WHERE ..." },
        { Code: 0, Msg: "NoAuth" }
    ]) {
        const { page, requests } = createRenderer(route, () => response);
        await page.loadFormData();
        assert.ok(page.loadError);
        assert.doesNotMatch(page.loadError, /NoExistData|<br>|WHERE|NoAuth/);
        assert.equal(page.remoteObj.Id, "");
        assert.equal(page.isLoading, false);
        assert.equal(requests.length, 1);
        expectLookup(requests[0], "Id", pageId, menuId);
    }
});
