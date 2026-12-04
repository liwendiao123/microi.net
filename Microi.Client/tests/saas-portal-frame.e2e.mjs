import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "@playwright/test";
import { portalFrameProtocol } from "../src/utils/saas-portal-frame.js";

const origin = process.env.MICROI_PORTAL_E2E_BASE_URL || "http://localhost:61500";
const instances = {
    mes: { id: "a".repeat(32), token: "mcip1-" + "a".repeat(43), title: "制造执行系统" },
    finance: { id: "b".repeat(32), token: "mcip1-" + "b".repeat(43), title: "财务系统" },
};

test("Chromium keeps two mounted runtime instances opaque and sends their own gateway credentials", async () => {
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    try {
        const page = await context.newPage();
        const requests = [];
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        page.on("console", message => {
            if (message.type() === "error") errors.push(message.text().slice(0, 250));
        });
        // 该用例只测试 PC 框架与真实浏览器隔离。业务响应由夹具构造，绝不写入实际租户。
        await context.route(url => !url.href.startsWith(origin + "/"), route => route.abort());
        await context.route(`${origin}/__saas_portal_test`, route => route.fulfill({
            contentType: "text/html",
            body: `<!doctype html><meta charset=utf-8>
                <script>
                const instances=${JSON.stringify(instances)};
                localStorage.setItem("portal-main-only","main-must-not-cross");
                window.addEventListener("message", event => {
                    const data=event.data;
                    const target=instances[data?.key];
                    const frame=document.getElementById(data?.key);
                    if (!target || !frame || event.origin !== "null" || event.source !== frame.contentWindow
                        || data.protocol !== ${JSON.stringify(portalFrameProtocol)} || data.frameId !== target.id) return;
                    if(data.type==="ready") event.source.postMessage({
                        protocol:data.protocol,type:"grant",key:data.key,frameId:data.frameId,
                        grant:target.token,osClient:data.key,apiBase:location.origin,title:target.title
                    },"*");
                });
                </script>
                ${Object.entries(instances).map(([key, value]) =>
                    `<iframe id="${key}" title="${value.title}" style="width:100%;height:600px" sandbox="allow-scripts allow-forms allow-downloads" src="/?mciSubsystem=${key}&frame=${value.id}"></iframe>`
                ).join("")}`,
        }));
        await context.route(`${origin}/subsystem-api/**`, async route => {
            const url = new URL(route.request().url());
            const [, , key, ...path] = url.pathname.split("/");
            const endpoint = path.join("/");
            const authorization = route.request().headers().authorization;
            if (route.request().method() === "OPTIONS") {
                await route.fulfill({ status: 204, headers: {
                    "access-control-allow-origin": "null",
                    "access-control-allow-methods": "GET, POST",
                    "access-control-allow-headers": route.request().headers()["access-control-request-headers"] || "authorization",
                } });
                return;
            }
            requests.push({ key, endpoint, authorized: authorization === `Bearer ${instances[key].token}` });
            const user = { Id: `${key}-person`, Account: `${key}-account`, Name: `${key}-member`, Level: 100, _IsAdmin: false,
                RoleIds: `["${key}-role"]`, _RoleLimits: [], _Roles: [{ Id: `${key}-role`, Name: "成员" }] };
            const menu = { Id: "shared-menu-id", Name: `${instances[key].title}业务菜单`, Url: "/business",
                Display: 1, AppDisplay: 1, OpenType: "Diy", ComponentPath: "/diy/diy-table-rowlist",
                DiyTableId: "shared-table-id", ModuleEngineKey: "shared-module-key", _Child: [] };
            const data = endpoint === "apiengine/platform-sys-config"
                ? { SysTitle: instances[key].title, IsMainTenant: false, ApiBase: origin, OsClient: key }
                : endpoint === "apiengine/platform-current-user" ? user
                    : endpoint === "apiengine/platform-sys-menu" ? [menu] : [];
            await route.fulfill({ status: 200, contentType: "application/json",
                headers: { "access-control-allow-origin": "null", "cache-control": "no-store" },
                body: JSON.stringify({ Code: 1, Data: data }) });
        });

        await page.goto(`${origin}/__saas_portal_test`);
        for (const key of Object.keys(instances)) {
            const frame = page.frameLocator(`#${key}`);
            const handle = page.frames().find(item => item.url().includes(`mciSubsystem=${key}`));
            assert.ok(handle && frame, `${key} 应拥有独立的子页面`);
            await handle.waitForFunction(() => Boolean(window.__MICROI_RUNTIME_ENDPOINT__), undefined, { timeout: 35_000 });
            const isolation = await handle.evaluate(() => {
                let canReadParent = false;
                try { canReadParent = parent.localStorage.getItem("portal-main-only") !== null; } catch {}
                return {
                    origin,
                    canReadParent,
                    ownParentKey: localStorage.getItem("portal-main-only"),
                    routeContext: window.__MICROI_RUNTIME_ENDPOINT__,
                };
            });
            assert.equal(isolation.origin, "null");
            assert.equal(isolation.canReadParent, false);
            assert.equal(isolation.ownParentKey, null);
            assert.equal(isolation.routeContext.osClient, key);
            assert.equal(isolation.routeContext.apiBase, `${origin}/subsystem-api/${key}`);
            try {
                await frame.getByText(`${instances[key].title}业务菜单`, { exact: true }).first()
                    .waitFor({ state: "visible", timeout: 15000 });
            } catch (error) {
                const visible = await handle.locator("body").innerText({ timeout: 3000 });
                throw new Error(JSON.stringify({ key, requests, errors: errors.slice(-8), visible: visible.slice(0, 500) }),
                    { cause: error });
            }
        }
        for (const key of Object.keys(instances)) {
            assert.ok(requests.some(row => row.key === key && row.endpoint === "apiengine/platform-sys-config" && row.authorized),
                `${key} 配置读取应经过验证后的网关地址`);
        }
        assert.equal(await page.evaluate(() => localStorage.getItem("portal-main-only")), "main-must-not-cross");
        assert.equal(page.url(), `${origin}/__saas_portal_test`);
    } finally {
        await context.close();
        await browser.close();
    }
});
