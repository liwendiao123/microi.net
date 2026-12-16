import { getLoginIdentityName } from "./helpers/login-identity.mjs";
import { expect, test } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { readFileSync } from "node:fs";
import { compileStyle, parse } from "@vue/compiler-sfc";
import { compileString } from "sass";

const clientSource = (relative) => readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");
const scopeId = "data-v-list-header-fixture";

function headerFixtureStyles() {
    const tableStyles = clientSource("src/views/form-engine/styles/diy-table-rowlist.scss");
    const compiled = compileString(tableStyles.replace('@import "@/styles/diy-table.scss";', clientSource("src/styles/diy-table.scss")), {
        logger: { warn() {}, debug() {} }
    });
    const scoped = compileStyle({ source: compiled.css, id: scopeId, scoped: true });
    if (scoped.errors.length) throw scoped.errors[0];
    const design = clientSource("src/styles/mci-design.scss");
    const tabStyles = design.slice(design.indexOf("\n.mci-tabs {"), design.indexOf("\n.mci-tab-badge {"));
    return clientSource("node_modules/element-plus/dist/index.css")
        + compileString(tabStyles, { logger: { warn() {}, debug() {} } }).css + scoped.code;
}

test("standard list puts category tabs next to the table and collapses absent header blocks", async ({ page }) => {
    const table = parse(clientSource("src/views/form-engine/diy-table.vue")).descriptor.template.content;
    const controls = [
        ["toolbar", 'class="keyword-search table-list-toolbar"'],
        ["filters", 'class="search-outside"'],
        ["tabs", 'id="table-rowlist-tabs"'],
        ["table", 'class="diy-table-batch-drag-host"']
    ];
    for (const [, anchor] of controls) expect(table.includes(anchor)).toBe(true);
    expect(table).toMatch(/<el-tabs\s+v-if="IsPageTabs\(\)"\s+id="table-rowlist-tabs"/);
    expect(table).toMatch(/class="search-outside"\s+v-if="_HasSearchFieldsOut/);
    expect(table).toMatch(/v-else-if="HasModuleHero && !diyStore\.IsPhoneView"/);

    const sections = {
        toolbar: '<div class="keyword-search table-list-toolbar"><div class="search-action-group"><button class="el-button">新增</button></div></div>',
        emptyToolbar: '<div class="keyword-search table-list-toolbar"><div class="search-action-group"><!-- missing controls --></div></div>',
        filters: '<div class="search-outside"><input aria-label="名称"></div>',
        tabs: '<div class="table-rowlist-tabs el-tabs mci-tabs mci-tabs--module"><div class="el-tabs__header"><div class="el-tabs__nav-wrap"><div class="el-tabs__item is-active">全部接口</div></div></div><div class="el-tabs__content"></div></div>',
        table: '<div class="diy-table-batch-drag-host">列表数据</div>'
    };
    const styles = headerFixtureStyles();
    const controlOrder = controls.toSorted((a, b) => table.indexOf(a[1]) - table.indexOf(b[1])).map(([key]) => key);
    expect(controlOrder).toEqual(["toolbar", "filters", "tabs", "table"]);
    await page.setViewportSize({ width: 1440, height: 860 });
    for (const [hasBanner, hasFilters, hasTabs, hasToolbar] of [
        [true, true, true, true],
        [true, false, true, true],
        [false, true, false, true],
        [false, false, true, false],
        [false, false, false, false]
    ]) {
        const items = controlOrder.map(key => {
            if (key === "toolbar" && !hasToolbar) return sections.emptyToolbar;
            if (key === "filters" && !hasFilters || key === "tabs" && !hasTabs) return "";
            return sections[key];
        });
        const banner = hasBanner ? '<section class="module-presentation-header module-presentation-header--desktop"><div class="module-presentation-copy">接口引擎</div></section>' : "";
        await page.setContent(`<!doctype html><style>${styles}body{margin:0}.module-presentation-header{animation:none!important}</style>
            <main class="diy-table">${banner}<div class="table-list-shell"><div class="box-card-table-row-list el-card"><div class="el-card__body">${items.join("")}</div></div></div></main>`);
        const geometry = await page.locator(".diy-table").evaluate((root, scope) => {
            // 卡片正文由 ElCard 内部渲染，只有根节点和插槽内容带有 DiyTable 的作用域标记。
            [root, ...root.querySelectorAll(":not(.el-card__body)")].forEach(node => node.setAttribute(scope, ""));
            const blocks = [...root.querySelectorAll(".module-presentation-header, .table-list-toolbar, .search-outside, .table-rowlist-tabs, .diy-table-batch-drag-host")]
                .filter(node => !!node.getClientRects().length)
                .map(node => node.getBoundingClientRect());
            return {
                count: blocks.length,
                firstTop: blocks[0].top - root.getBoundingClientRect().top,
                bannerLeft: root.querySelector(".module-presentation-copy")?.getBoundingClientRect().left,
                addLeft: root.querySelector(".search-action-group button")?.getBoundingClientRect().left,
                gaps: blocks.slice(1).map((box, i) => box.top - blocks[i].bottom),
                tabPanelHidden: !root.querySelector(".el-tabs__content") || getComputedStyle(root.querySelector(".el-tabs__content")).display === "none"
            };
        }, scopeId);
        expect(geometry.count).toBe(1 + [hasBanner, hasFilters, hasTabs, hasToolbar].filter(Boolean).length);
        expect(geometry.firstTop, JSON.stringify(geometry)).toBeCloseTo(0, 1);
        if (hasBanner && hasToolbar) expect(geometry.bannerLeft).toBeCloseTo(geometry.addLeft, 1);
        expect(geometry.gaps.every(gap => Math.abs(gap - 4) < 0.2), JSON.stringify(geometry)).toBe(true);
        expect(geometry.tabPanelHidden).toBe(true);
    }
});

test("embedded list keeps one density gap below its title and between visible sections", async ({ page }) => {
    const formStyles = compileStyle({
        source: compileString(clientSource("src/views/form-engine/styles/diy-form-table.scss")).css,
        id: "data-v-form-fixture",
        scoped: true
    });
    expect(formStyles.errors).toEqual([]);
    await page.setViewportSize({ width: 1440, height: 860 });
    await page.setContent(`<style>${headerFixtureStyles()}${formStyles.code}
        .module-presentation-header { animation: none !important; }</style>
        <div class="itdos-diy-form diy-form--table-style" data-v-form-fixture>
          <div class="diy-form-table-fields"><div class="el-col field_TableChild">
            <div class="container-form-item"><div class="el-form-item el-form-item--label-top is-field-container">
              <label class="el-form-item__label">明细</label>
              <div class="el-form-item__content">
                <div class="diy-table table-child" style="width:100%">
                  <section class="module-presentation-header module-presentation-header--desktop">标题</section>
                  <div class="table-list-shell"><div class="box-card-table-row-list el-card"><div class="el-card__body">
                    <div class="keyword-search table-list-toolbar"><div class="search-action-group"><button>新增</button></div></div>
                    <div class="search-outside"><input aria-label="名称"></div>
                    <div class="diy-table-batch-drag-host" style="height:120px">数据</div>
                  </div></div></div>
                </div>
              </div>
            </div></div>
          </div></div>
        </div>`);
    const gaps = await page.locator(".diy-table").evaluate((root, scope) => {
        [root, ...root.querySelectorAll(":not(.el-card__body)")].forEach(node => node.setAttribute(scope, ""));
        const label = document.querySelector(".el-form-item__label");
        const banner = root.querySelector("section");
        const toolbar = root.querySelector(".table-list-toolbar");
        const button = toolbar.querySelector("button");
        const search = root.querySelector(".search-outside");
        const table = root.querySelector(".diy-table-batch-drag-host");
        const result = [];
        // 同一张子表动态切换配置，工具栏所有操作消失时应由组件自己的空栏规则折叠。
        for (const gap of [3.6, 4, 4.4]) {
            root.style.setProperty("--mci-space-1", gap + "px");
            for (const showBanner of [false, true]) {
                banner.style.display = showBanner ? "" : "none";
                for (const showButton of [false, true]) {
                    toolbar.firstElementChild.replaceChildren(...(showButton ? [button] : []));
                    for (const showSearch of [false, true]) {
                        search.style.display = showSearch ? "" : "none";
                        const blocks = [label, banner, toolbar, search, table].filter(el => el.getClientRects().length);
                        const distances = blocks.slice(1).map((el, i) =>
                            el.getBoundingClientRect().top - blocks[i].getBoundingClientRect().bottom);
                        result.push({ gap, showBanner, showButton, showSearch, distances });
                    }
                }
            }
        }
        return result;
    }, scopeId);
    for (const sample of gaps) {
        expect(sample.distances).toHaveLength(1 + [sample.showBanner, sample.showButton, sample.showSearch].filter(Boolean).length);
        expect(sample.distances.every(value => Math.abs(value - sample.gap) < 0.1), JSON.stringify(sample)).toBe(true);
    }
});

const OS_CLIENT = process.env.PW_OS_CLIENT || process.env.MICROI_TEST_OSCLIENT || "";
const API_BASE = process.env.PW_API_BASE || process.env.MICROI_TEST_API_BASE || "https://localhost:61501";
const FRONTEND = process.env.PW_BASE_URL || process.env.MICROI_TEST_FRONTEND_BASE || "http://localhost:61500";
const PASSWORD = process.env.PW_LOCAL_PASSWORD || "";
const SCREENSHOT_DIR = path.resolve(
    process.cwd(),
    process.env.PW_SCREENSHOT_DIR || "../.tmp/page-tab-cross-module-acceptance"
);

test.use({
    viewport: { width: 1640, height: 920 },
    ignoreHTTPSErrors: true,
    ...(process.env.PW_BROWSER_CHANNEL ? { channel: process.env.PW_BROWSER_CHANNEL } : {})
});
test.setTimeout(180_000);

function tenantUrl(hash = "") {
    expect(OS_CLIENT, "PW_OS_CLIENT or MICROI_TEST_OSCLIENT is required").not.toBe("");
    return `${FRONTEND}/?OsClient=${encodeURIComponent(OS_CLIENT)}&ApiBase=${encodeURIComponent(API_BASE)}${hash}`;
}

async function login(page) {
    await page.goto(tenantUrl(), { waitUntil: "domcontentloaded" });
    const account = page.locator([
        'input[placeholder*="用户名"]',
        'input[placeholder*="账号"]',
        'input[placeholder*="帐号"]',
        'input[placeholder*="username" i]',
        'input[placeholder*="user name" i]'
    ].join(", ")).first();
    await expect(account).toBeVisible({ timeout: 30_000 });
    await account.fill(process.env.PW_TEST_ACCOUNT || process.env.MICROI_TEST_ACCOUNT || "admin");
    await page.locator('input[type="password"]').first().fill(PASSWORD);

    const privacy = page.locator(".privacy-policy-wrapper .el-checkbox").first();
    if (await privacy.isVisible().catch(() => false)) {
        const checked = await privacy.evaluate((element) => (
            element.classList.contains("is-checked")
            || Boolean(element.querySelector('input[type="checkbox"]')?.checked)
        ));
        if (!checked) await privacy.click();
    }

    const responsePromise = page.waitForResponse(
        (response) => /\/api\/SysUser\/Login(?:\?|$)/i.test(response.url()),
        { timeout: 30_000 }
    );
    await page.getByRole("button", { name: "登录", exact: true }).click();
    const result = await (await responsePromise).json();
    expect(Number(result.Code), result.Msg || "UI login failed").toBe(1);
    await expect(page.getByRole("button", { name: getLoginIdentityName(result), exact: true }).first())
        .toBeVisible({ timeout: 30_000 });
}

async function moduleRuntime(page) {
    return page.evaluate(() => {
        const root = document.querySelector("#diy-table");
        let instance = root?.__vueParentComponent || null;
        while (instance && !instance.proxy?.SysMenuId) instance = instance.parent;
        const proxy = instance?.proxy;
        return {
            sysMenuId: String(proxy?.SysMenuId || ""),
            tableId: String(proxy?.TableId || ""),
            hostSysMenuId: String(proxy?.PageTabHostSysMenuId || ""),
            hostTableId: String(proxy?.PageTabHostTableId || "")
        };
    });
}

test("我的工作跨表 PageTabs 在同一模块实例内切换并显示稳定骨架屏", async ({ page }) => {
    test.skip(!PASSWORD, "PW_LOCAL_PASSWORD is required for the real UI login.");
    await fs.mkdir(SCREENSHOT_DIR, { recursive: true });

    const pageErrors = [];
    const serverErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("response", (response) => {
        if (response.status() >= 500 && /\/(?:api|apiengine)\//i.test(response.url())) {
            serverErrors.push(`${response.status()} ${response.url()}`);
        }
    });

    await login(page);
    await page.goto(tenantUrl("#/mic-home-work-todo"), { waitUntil: "domcontentloaded" });

    const root = page.locator("#diy-table");
    const hero = page.locator(".module-presentation-header:not(.module-shell-skeleton)").first();
    const tabs = page.locator("#table-rowlist-tabs .el-tabs__item");
    await expect(root).toBeVisible({ timeout: 45_000 });
    await expect(hero).toBeVisible({ timeout: 45_000 });
    await expect(tabs.filter({ hasText: "与我相关" }).first()).toBeVisible({ timeout: 45_000 });
    await expect(page.locator(".module-page-tabs-skeleton")).toHaveCount(0, { timeout: 45_000 });

    const before = {
        runtime: await moduleRuntime(page),
        heroTitle: await hero.locator(".module-presentation-title").innerText(),
        workspaceTabs: await page.locator(".parent-tabs .el-tabs__item").allInnerTexts(),
        heroBox: await hero.boundingBox()
    };
    expect(before.runtime.sysMenuId).not.toBe("");
    expect(before.runtime.tableId).not.toBe("");
    await page.evaluate(() => {
        window.__microiPageTabRoot = document.querySelector("#diy-table");
    });

    let delayModuleRequests = false;
    await page.route("**/*", async (route) => {
        const request = route.request();
        if (delayModuleRequests
            && request.method() !== "OPTIONS"
            && /\/(?:api|apiengine)\//i.test(request.url())) {
            // 目标菜单不一定生成路由，首次切换会先走一次受权限保护的菜单解析。
            // 为随后并行的模块上下文请求保留足够的可观测窗口，避免骨架刚出现就消失。
            await new Promise((resolve) => setTimeout(resolve, 2_500));
        }
        await route.continue();
    });

    delayModuleRequests = true;
    await tabs.filter({ hasText: "与我相关" }).first().click();
    const skeleton = page.locator(".module-page-tabs-skeleton");
    await expect(skeleton).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".module-shell-skeleton")).toBeVisible({ timeout: 10_000 });
    const skeletonHeroBox = await page.locator(".module-shell-skeleton").boundingBox();
    expect(skeletonHeroBox).not.toBeNull();
    expect(before.heroBox).not.toBeNull();
    expect(skeletonHeroBox.x).toBeCloseTo(before.heroBox.x, 1);
    expect((await skeleton.boundingBox()).x).toBeCloseTo(skeletonHeroBox.x, 1);
    expect(Math.abs(skeletonHeroBox.y - before.heroBox.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(skeletonHeroBox.height - before.heroBox.height)).toBeLessThanOrEqual(4);
    await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "01-cross-module-skeleton.png"),
        fullPage: false
    });
    delayModuleRequests = false;

    await expect(skeleton).toHaveCount(0, { timeout: 45_000 });
    await expect(hero).toBeVisible({ timeout: 45_000 });
    await expect(tabs.filter({ hasText: "与我相关" }).first()).toHaveClass(/is-active/);

    const afterRoute = await page.evaluate(() => {
        const [pathName, query = ""] = location.hash.split("?");
        return { pathName, tab: new URLSearchParams(query).get("Tab") };
    });
    expect(afterRoute).toEqual({ pathName: "#/mic-home-work-todo", tab: "与我相关" });

    const after = {
        runtime: await moduleRuntime(page),
        heroTitle: await hero.locator(".module-presentation-title").innerText(),
        workspaceTabs: await page.locator(".parent-tabs .el-tabs__item").allInnerTexts(),
        sameRoot: await page.evaluate(() => (
            window.__microiPageTabRoot === document.querySelector("#diy-table")
        ))
    };
    expect(after.sameRoot).toBe(true);
    expect(after.workspaceTabs).toEqual(before.workspaceTabs);
    expect(after.heroTitle).toBe(before.heroTitle);
    expect(after.runtime.sysMenuId).not.toBe(before.runtime.sysMenuId);
    expect(after.runtime.tableId).not.toBe(before.runtime.tableId);
    expect(after.runtime.hostSysMenuId).toBe(before.runtime.sysMenuId);
    expect(after.runtime.hostTableId).toBe(before.runtime.tableId);
    expect(pageErrors).toEqual([]);
    expect(serverErrors).toEqual([]);

    await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "02-cross-module-final.png"),
        fullPage: false
    });

    const returnTab = tabs.filter({ hasText: "我的待办" }).first();
    await expect(returnTab).toBeVisible();
    await returnTab.click();
    await expect(returnTab).toHaveClass(/is-active/, { timeout: 45_000 });
    await expect(skeleton).toHaveCount(0, { timeout: 45_000 });
    const returnedRoute = await page.evaluate(() => {
        const [pathName, query = ""] = location.hash.split("?");
        return { pathName, tab: new URLSearchParams(query).get("Tab") };
    });
    expect(returnedRoute).toEqual({ pathName: "#/mic-home-work-todo", tab: "我的待办" });
    const returnedRuntime = await moduleRuntime(page);
    expect(returnedRuntime.sysMenuId).toBe(before.runtime.sysMenuId);
    expect(returnedRuntime.tableId).toBe(before.runtime.tableId);
    expect(await page.evaluate(() => (
        window.__microiPageTabRoot === document.querySelector("#diy-table")
    ))).toBe(true);
});
