import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createMemoryHistory, createRouter } from "vue-router";

const routesFile = new URL("../src/router/index.js", import.meta.url);

test("logout resets tenant menus and keeps the native license route available for login redirects", async () => {
    const source = (await readFile(routesFile, "utf8"))
        .replace(/^import .+;$/gm, "")
        .replace(/^export (?=const|function)/gm, "")
        .replace("export default router;", "return { router, resetRouter, asyncRoutes };");
    const { router, resetRouter, asyncRoutes } = new Function(
        "createRouter", "createWebHashHistory", "Layout", "MicroAppHost", "hasWebOS", "DiyCommon", "window", source
    )(createRouter, createMemoryHistory, {}, {}, false, { IsNull: value => value == null }, {});

    for (const entry of asyncRoutes) router.addRoute(entry);
    assert.equal(router.resolve("/license").name, "system_license");
    router.addRoute({ path: "/tenant-dashboard", name: "tenant_dashboard", component: {} });

    resetRouter();
    assert.equal(router.hasRoute("tenant_dashboard"), false);
    assert.equal(router.resolve("/license").name, "system_license");
    assert.equal(router.resolve("/license").meta.title, "授权管理");
});
