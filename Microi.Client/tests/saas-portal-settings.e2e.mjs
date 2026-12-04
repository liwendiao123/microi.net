import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";

const web = "http://localhost:61500";
const api = "https://localhost:61501";
const owner = "iTdos";
const target = "microi_demo";
const testTable = { id: "01M63B805Q42GKH9F3KW3QB72W", name: "diy_test", field: "Text382" };
const ownerAccount = process.env.PW_TEST_ACCOUNT || "admin";
const ownerPassword = process.env.PW_TEST_PASSWORD;
const autonomousWrites = process.env.PW_SAAS_PORTAL_WRITE === "1";
const demoPassword = process.env.PW_SAAS_DEMO_PASSWORD;

function urlFor(tenant, path) {
    const query = new URLSearchParams({ OsClient: tenant, ApiBase: api });
    return `${web}/?${query}#${path}`;
}

async function login(page, tenant, account, password, destination = urlFor(tenant, "/login"), loginApi = api) {
    assert.ok(password, "必须通过受保护的进程变量提供真实测试密码");
    const loginPath = `${loginApi}/api/SysUser/Login`;
    const pattern = `${loginPath}**`;
    await page.route(pattern, async route => {
        const request = route.request();
        const body = request.postData() || "";
        // 仅请求平台已有的自动化验证码策略，保留实际账号密码、客户端类型和身份检查。
        const json = (request.headers()["content-type"] || "").includes("application/json");
        const input = json ? JSON.stringify({ ...JSON.parse(body), _AutomationTestLogin: true })
            : new URLSearchParams(body + "&_AutomationTestLogin=true").toString();
        await route.continue({ postData: input });
    });
    try {
        await page.goto(destination, { waitUntil: "domcontentloaded" });
        const accountInput = page.getByPlaceholder(/用户名|账号|帐号|username/i).first();
        await expect(accountInput).toBeVisible({ timeout: 30_000 });
        const runtime = await page.evaluate(() => window.__MICROI_RUNTIME_ENDPOINT__);
        assert.deepEqual([runtime.osClient, runtime.apiBase], [tenant, loginApi]);
        await accountInput.fill(account);
        await page.locator('input[type="password"]:visible').first().fill(password);
        const privacy = page.locator(".privacy-policy-wrapper input[type=checkbox]").first();
        if (await privacy.count() && !await privacy.isChecked()) await privacy.check({ force: true });

        const response = page.waitForResponse(response => response.url().startsWith(loginPath)
            && response.request().method() === "POST", { timeout: 30_000 });
        await page.getByRole("button", { name: "登录", exact: true }).click();
        const result = await (await response).json();
        assert.equal(result.Code, 1, `真实登录失败（${tenant}，Code=${result.Code}）`);
        await expect(page).not.toHaveURL(/#\/login/, { timeout: 40_000 });
    } finally {
        await page.unroute(pattern);
    }
}

async function sdk(page, key, params) {
    return page.evaluate(async ({ key, params }) => {
        const common = document.querySelector("#app_microi").__vue_app__.config.globalProperties.DiyCommon;
        return common.ApiEngine.Run(key, params);
    }, { key, params });
}

function succeeded(result, label) {
    assert.equal(result?.Code, 1, `${label}失败。${result?.Msg || ""}`);
    return result.Data;
}

async function portal(page, action, body) {
    return page.evaluate(async ({ action, body }) => {
        const { saasPortalRequest } = await import("/src/utils/saas-portal-api.js");
        return saasPortalRequest(action, body);
    }, { action, body });
}

async function directory(page, Action, params = {}) {
    return succeeded(await sdk(page, "platform-enterprise-directory",
        { Action, RequestId: randomUUID(), ...params }), Action);
}

async function restoreIndependentDirectory(page, policyId) {
    for (let attempt = 0; attempt < 3; attempt++) {
        const preview = await directory(page, "DetachPlan", { Target: target });
        assert.equal(preview.PolicyId, policyId);
        assert.equal(preview.TotalMembers, 0, "发现其他成员，保留当前目录");
        const result = await sdk(page, "platform-enterprise-directory", {
            Action: "Detach", Target: target, ExpectedHash: preview.ExitHash, ExpectedRevision: preview.Revision,
            RequestId: preview.ExitRequestId || randomUUID(), AutoPrepare: true
        });
        if (result.Code === 0 && /退出预检已变化/.test(result.Msg) && attempt < 2) continue;
        assert.equal(succeeded(result, "还原独立目录").Completed, true);
        const restored = (await directory(page, "Bootstrap")).Policies.find(row => row.TargetOsClient === target);
        assert.equal(restored?.Mode, "Independent");
        return;
    }
}

async function gateway(grant, path, body = {}) {
    // Node 的本机信任库由 --use-system-ca 启用。独立请求仅发送子系统票据，并避免测试报错打印请求头。
    try {
        return await fetch(`${api}/subsystem-api/${target}/${path}`, {
            method: "POST",
            headers: { authorization: `Bearer ${grant}`, "content-type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(15_000)
        });
    } catch (error) {
        throw new Error(`子系统网关 ${path} 请求失败（${error.cause?.code || error.name}）`);
    }
}

async function formThroughGateway(grant, action, row) {
    const response = await gateway(grant, `api/FormEngine/${action}`, { FormEngineKey: testTable.name, ...row });
    return response.json();
}

async function openFromRow(page) {
    await page.goto(urlFor(owner, "/osclients"), { waitUntil: "domcontentloaded" });
    const search = page.getByRole("textbox", { name: "搜索当前列表" });
    await expect(search).toBeVisible({ timeout: 40_000 });
    await search.fill(target);
    await page.getByRole("button", { name: "执行搜索", exact: true }).click();
    const row = page.getByRole("row")
        .filter({ has: page.getByRole("cell", { name: target, exact: true }) })
        .filter({ has: page.getByRole("cell", { name: "Internet", exact: true }) });
    await expect(row).toHaveCount(1, { timeout: 25_000 });
    await row.getByRole("button", { name: "主工作台", exact: true }).click();
    await expect(page).toHaveURL(/#\/osclients\/portal\?registration=/);
    await expect(page.getByRole("region", { name: "主工作台入口" })).toBeVisible({ timeout: 20_000 });
}

test("主租户管理员从原租户列表进入选中系统，分区不符的登记禁止配置", { timeout: 120_000 }, async () => {
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1600, height: 960 } });
    try {
        const page = await context.newPage();
        await login(page, owner, ownerAccount, ownerPassword);
        await openFromRow(page);
        const { Tenants } = await directory(page, "Bootstrap");
        const registration = Tenants.find(row => row.OsClient === target);
        assert.ok(registration);
        assert.equal(new URLSearchParams(new URL(page.url()).hash.split("?")[1]).get("registration"), registration.Id);
        await expect(page.getByRole("textbox", { name: "菜单名称" })).toBeVisible();
        await expect(page.getByRole("textbox", { name: "搜索子系统" })).toHaveCount(0);

        await page.goto(urlFor(owner, "/osclients/portal?registration=unknown-registration"));
        await expect(page.getByText(/当前运行分区找不到/)).toBeVisible();
        await expect(page.getByRole("button", { name: "加入主工作台" })).toHaveCount(0);
        await page.goto(urlFor(owner, "/osclients/portal"));
        await expect(page.getByRole("textbox", { name: "搜索子系统" })).toBeVisible();
    } finally {
        await context.close();
        await browser.close();
    }
});

if (demoPassword) {
    test("演示子租户由原独立域名和自身账号登录", { timeout: 90_000 }, async () => {
        const browser = await chromium.launch({ headless: true });
        const context = await browser.newContext({ viewport: { width: 1600, height: 960 } });
        try {
            const page = await context.newPage();
            await login(page, target, "admin", demoPassword, "https://demo.microi.net/#/login", "https://api.microi.net");
            assert.equal(new URL(page.url()).origin, "https://demo.microi.net");
            assert.equal(await page.locator(".mci-portal-host__frame").count(), 0);
        } finally {
            await context.close();
            await browser.close();
        }
    });
}

if (autonomousWrites) {
    test("加入工作台、普通成员登录和撤权均由真实服务执行", { timeout: 240_000 }, async () => {
        const browser = await chromium.launch({ headless: true });
        const admin = await browser.newContext({ viewport: { width: 1600, height: 960 } });
        const member = await browser.newContext({ viewport: { width: 1600, height: 960 } });
        const label = `子系统验收-${randomBytes(6).toString("hex")}`;
        const account = `portalqa${randomBytes(6).toString("hex")}`;
        const password = `Qa${randomBytes(7).toString("hex")}!4`;
        const page = await admin.newPage();
        let personId;
        let roleId;
        let before;
        let changedMount = false;
        let initiallyManaged = false;
        let adoptedPolicyId;
        let inserted = false;
        let ticket;
        const recordId = randomUUID();
        const cleanupErrors = [];
        try {
            await login(page, owner, ownerAccount, ownerPassword);
            const state = await directory(page, "Bootstrap");
            assert.equal(state.Actor.RuntimeNetwork, "Internet");
            const policy = state.Policies.find(row => row.TargetOsClient === target);
            before = (await portal(page, "Inspect")).Systems.find(system => system.Key === target);
            assert.ok(before && !before.Enabled, "验收需要指定演示系统的入口尚未启用");
            initiallyManaged = policy?.Mode === "Managed";
            assert.ok(!policy || ["Managed", "Independent"].includes(policy.Mode), "已有接入计划需要保留");

            await openFromRow(page);
            await page.getByRole("textbox", { name: "菜单名称" }).fill(label);
            await page.getByRole("button", { name: "加入主工作台", exact: true }).click();
            await expect(page.getByText("已加入工作台", { exact: true })).toBeVisible({ timeout: 35_000 });
            const persisted = (await portal(page, "Inspect")).Systems.find(system => system.Key === target);
            assert.equal(persisted.DisplayTitle, label);
            assert.notEqual(persisted.Revision, before.Revision);
            changedMount = true;
            if (!initiallyManaged) {
                const adopted = (await directory(page, "Bootstrap")).Policies.find(row => row.TargetOsClient === target);
                assert.equal(adopted?.Mode, "Managed");
                adoptedPolicyId = adopted.Id;
            }
            assert.equal((await portal(page, "Systems")).some(system => system.Key === target), false);

            const created = succeeded(await sdk(page, "platform-sys-user-admin",
                { Action: "AddSysUser", Account: account, Name: account, Pwd: password, State: 1 }), "建立自有验收账号");
            personId = created.Id;
            assert.ok(personId);
            const role = await directory(page, "SaveRole", { Target: target, Patch: { Name: account } });
            roleId = role.Id;
            assert.ok(roleId);
            const reviewed = await directory(page, "ReadForEdit", { Target: target, Kind: "Role", Id: roleId });
            assert.ok(reviewed.RoleCatalog.Tables.some(table => table.Id === testTable.id && table.Name === testTable.name));
            await directory(page, "SaveRole", { Target: target, Id: roleId, Patch: { Name: account },
                ExpectedHash: reviewed.Hash, ExpectedPermissionHash: reviewed.PermissionHash,
                RoleDetails: { Table: [{ Id: testTable.id, Permission: JSON.stringify(["Read", "Add", "Del"]) }] } });
            await page.getByRole("button", { name: "刷新状态" }).click();

            const people = page.getByRole("combobox", { name: "主租户人员" });
            await people.fill(account);
            await page.getByRole("option", { name: `${account} · ${account}`, exact: true }).click();
            await page.getByText("选择角色", { exact: true }).click();
            await page.getByRole("option", { name: account, exact: true }).click();
            await page.getByRole("combobox", { name: "子系统角色" }).press("Escape");
            await page.getByRole("button", { name: "添加成员", exact: true }).click();
            await expect(page.getByText("成员已添加。", { exact: true })).toBeVisible({ timeout: 35_000 });
            const membership = (await directory(page, "Members", { Target: target })).find(row => row.SourceUserId === personId);
            assert.ok(membership?.TargetUserId && membership.TargetUserId !== personId);
            assert.deepEqual(JSON.parse(membership.RoleIdsJson), [roleId]);

            const user = await member.newPage();
            await login(user, owner, account, password);
            assert.ok((await portal(user, "Systems")).some(system => system.Key === target));
            const mountedMenu = user.getByText(label, { exact: true }).first();
            await expect(mountedMenu).toBeVisible({ timeout: 30_000 });
            await mountedMenu.click();
            await expect(user).toHaveURL(new RegExp(`#/systems/${target}`));
            const mounted = user.locator("iframe[sandbox]").filter({ visible: true });
            await expect(mounted).toHaveCount(1, { timeout: 30_000 });
            assert.equal(new URL(user.url()).searchParams.get("OsClient"), owner);
            const grant = await portal(user, "Open", { Key: target });
            ticket = grant.Grant;
            const identity = await gateway(ticket, "apiengine/platform-current-user");
            assert.equal(succeeded(await identity.json(), "网关目标身份").Id, membership.TargetUserId);

            inserted = true;
            const added = succeeded(await formThroughGateway(ticket, "AddFormData",
                { Id: recordId, _FormData: { [testTable.field]: label } }), "子库记录写入");
            assert.equal(added.Id, recordId);
            const actual = succeeded(await formThroughGateway(ticket, "GetFormData", { Id: recordId }), "子库记录回读");
            assert.equal(actual.Id, recordId);
            assert.equal(actual[testTable.field], label);
            assert.equal(actual.UserId, membership.TargetUserId);
            succeeded(await formThroughGateway(ticket, "DelFormData", { Id: recordId }), "回收自有子库记录");
            inserted = false;

            await directory(page, "RemoveMember", { Target: target, Id: membership.Id, ExpectedRevision: membership.Revision });
            assert.equal((await portal(user, "Systems")).some(system => system.Key === target), false);
            const revoked = await gateway(ticket, "apiengine/platform-current-user");
            assert.equal(revoked.status, 403);
            assert.equal(new URL(user.url()).searchParams.get("OsClient"), owner);
        } finally {
            // 每一步独立回收本用例拥有的状态，失败时保留原断言和可重试的清理错误。
            const cleanup = async (name, action) => {
                try { await action(); }
                catch (error) { cleanupErrors.push(`${name}: ${error.message}`); }
            };
            if (inserted && ticket) await cleanup("子库记录", async () => {
                const result = await formThroughGateway(ticket, "GetFormData", { Id: recordId });
                if (result.Code === 2) return;
                const row = succeeded(result, "核对自有记录");
                assert.equal(row[testTable.field], label);
                succeeded(await formThroughGateway(ticket, "DelFormData", { Id: recordId }), "回收自有记录");
            });
            if (before && !before.Enabled) {
                await cleanup("入口", async () => {
                    const current = (await portal(page, "Inspect")).Systems.find(row => row.Key === target);
                    if (current?.DisplayTitle === label) {
                        const result = await portal(page, "Save",
                            { Key: target, Enabled: false, Title: before.DisplayTitle, ExpectedRevision: current.Revision });
                        assert.equal(result.Enabled, false);
                    }
                });
                if (personId) await cleanup("成员", async () => {
                    const membership = (await directory(page, "Members", { Target: target })).find(row => row.SourceUserId === personId);
                    if (membership) await directory(page, "RemoveMember",
                        { Target: target, Id: membership.Id, ExpectedRevision: membership.Revision });
                });
                if (roleId) await cleanup("角色", async () => {
                    const reviewed = await directory(page, "ReadForEdit", { Target: target, Kind: "Role", Id: roleId });
                    assert.equal(reviewed.Row.Name, account);
                    await directory(page, "RetireRole", { Target: target, Id: roleId, ExpectedHash: reviewed.Hash });
                });
                if (changedMount && adoptedPolicyId) await cleanup("目录状态",
                    () => restoreIndependentDirectory(page, adoptedPolicyId));
            }
            if (personId) await cleanup("主租户验收账号", async () => {
                const rows = (await directory(page, "Read", { Kind: "User", Search: account })).Rows;
                if (rows.some(row => row.Id === personId && row.Account === account))
                    succeeded(await sdk(page, "platform-sys-user-admin", { Action: "DelSysUser", Id: personId }), "回收账号");
            });
            await member.close();
            await admin.close();
            await browser.close();
            if (cleanupErrors.length) console.error(`需核对自有验收资源 ${account}：${cleanupErrors.join("；")}`);
        }
        assert.deepEqual(cleanupErrors, []);
    });
}
