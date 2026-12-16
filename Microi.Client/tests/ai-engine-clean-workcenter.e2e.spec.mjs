import { getLoginIdentityName } from "./helpers/login-identity.mjs";
import { expect, test } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";

const OS_CLIENT = process.env.PW_OS_CLIENT || process.env.MICROI_TEST_OSCLIENT || "";
const API_BASE = process.env.PW_API_BASE || process.env.MICROI_TEST_API_BASE || "https://localhost:61501";
const FRONTEND = process.env.PW_BASE_URL || process.env.MICROI_TEST_FRONTEND_BASE || "http://localhost:61500";
const ACCOUNT = process.env.PW_TEST_ACCOUNT || "admin";
const PASSWORD = process.env.PW_TEST_PASSWORD || "";
const SCREENSHOT_DIR = path.resolve(
    process.cwd(),
    process.env.PW_SCREENSHOT_DIR || ".tmp/ai-engine-workcenter-acceptance"
);

test.use({
    viewport: { width: 1640, height: 900 },
    ignoreHTTPSErrors: true,
    ...(process.env.PW_BROWSER_CHANNEL
        ? { channel: process.env.PW_BROWSER_CHANNEL }
        : {})
});
test.describe.configure({ mode: "serial" });
test.setTimeout(180_000);

function tenantUrl(route = "") {
    expect(OS_CLIENT, "PW_OS_CLIENT or MICROI_TEST_OSCLIENT is required").not.toBe("");
    return `${FRONTEND}/?OsClient=${encodeURIComponent(OS_CLIENT)}&ApiBase=${encodeURIComponent(API_BASE)}${route ? `#${route}` : ""}`;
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
    await account.fill(ACCOUNT);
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
    await expect(page.getByRole("button", { name: getLoginIdentityName(result), exact: true }).first()).toBeVisible({ timeout: 30_000 });
}

async function openRoute(page, route) {
    await page.goto(tenantUrl(route), { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(new RegExp(`#${route.replaceAll("/", "\\/")}(?:[?&]|$)`), { timeout: 30_000 });
    await expect(page.locator(".el-loading-mask:visible")).toHaveCount(0, { timeout: 45_000 });
}

function parseRgb(value) {
    const parts = String(value).match(/[\d.]+/g)?.slice(0, 3).map(Number) || [];
    return parts.length === 3 ? parts : null;
}

test.describe("中文助手与通知中心", () => {
    test.use({ locale: "zh-CN" });
    test("助手实时转写与自动停止偏好、通知勾选和成员目录", async ({ page }) => {
        page.setDefaultTimeout(14000);
        test.skip(!PASSWORD, "PW_TEST_PASSWORD is required for the real UI login.");
        // 浏览器语音服务的临时、最终结果必须经过真实输入框；测试不申请麦克风权限。
        await page.addInitScript(() => {
            window.SpeechRecognition = class {
                start() { window.activeDictation = this; }
                stop() { this.onend(); }
                abort() {}
            };
        });
        await login(page);
        await openRoute(page, "/mic-ai-engine");
        const assistant = page.locator('.ai-engine-page:not(.is-compact)[data-testid="unified-ai-assistant"]:visible').last();
        const checkbox = assistant.getByRole("checkbox", { name: "自动停止" });
        await expect(checkbox).toBeAttached({ timeout: 15000 });
        await expect(checkbox).not.toBeChecked();
        const input = assistant.locator('textarea:visible').first();
        await input.fill("帮我");
        await assistant.getByRole("button", { name: "语音输入" }).click();
        const speak = (transcript, isFinal) => page.evaluate(({ transcript, isFinal }) => {
            window.activeDictation.onresult({ results: [{ 0: { transcript }, isFinal }], resultIndex: 0 });
        }, { transcript, isFinal });
        await speak("查", false);
        await expect(input).toHaveValue("帮我查");
        await speak("查一下", true);
        await expect(input).toHaveValue("帮我查一下");
        await assistant.getByRole("button", { name: "停止录音" }).click();
        await expect(assistant.getByRole("button", { name: "语音输入" })).toBeVisible();
        await assistant.getByText("自动停止", { exact: true }).click();
        await page.reload();
        await expect(checkbox).toBeChecked({ timeout: 30000 });
        await assistant.getByRole("button", { name: "语音输入" }).click();
        await speak("示例问题", true);
        await expect(assistant.getByRole("button", { name: "语音输入" })).toBeVisible();
        await assistant.getByText("联网搜索", { exact: true }).click();
        await expect(assistant.getByLabel("联网搜索公开关键词")).toHaveCount(0);
        await expect(assistant.locator(".composer-left").getByRole("checkbox", { name: "联网搜索" })).toBeChecked();
        for (const width of [390, 720, 1640]) {
            await page.setViewportSize({ width, height: 900 });
            const footer = assistant.locator(".composer-footer");
            await expect(footer.getByTestId("unified-ai-settings")).toBeVisible();
            await expect(footer.getByTestId("assistant-web-search")).toBeVisible();
            await expect.poll(() => footer.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
            await expect.poll(() => assistant.locator(".ai-engine-header").evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
            await assistant.screenshot({ path: path.join(SCREENSHOT_DIR, "assistant-search-" + width + ".png") });
        }

        const removed = [];
        // 任务清单与删除响应均使用固定夹具，避免操作管理员实际的后台任务。
        await page.route("**/apiengine/platform-background-task**", async route => {
            const body = route.request().postDataJSON();
            if (body.Action === "Remove") removed.push(body.Id);
            const data = ["Running", "Succeeded", "Failed"].map((Status, n) => ({ Id: "mock" + n, Title: "示例任务" + n, Status }))
                .filter(row => !removed.includes(row.Id));
            await route.fulfill({ json: { Code: 1, Data: data, DataCount: data.length } });
        });
        await page.locator(".task-entry:visible").first().click();
        const dialog = page.locator(".microi-notification-dialog:visible");
        await dialog.getByRole("tab", { name: /后台任务/ }).click();
        await expect(dialog.getByText("示例任务0", { exact: true })).toBeVisible();
        await dialog.locator(".task-table thead .el-checkbox").first().click();
        await dialog.getByRole("button", { name: /批量删除.*2/ }).click();
        const box = page.locator(".el-message-box:visible");
        await expect(box).toContainText("2 条后台任务记录");
        await box.getByRole("button", { name: "取消" }).click();
        expect(removed).toHaveLength(0);
        await dialog.getByRole("button", { name: "删除", exact: true }).first().click();
        await expect(box).toContainText("1 条后台任务记录");
        await box.getByRole("button", { name: "取消" }).click();
        expect(removed).toHaveLength(0);
        await dialog.getByRole("button", { name: /批量删除.*2/ }).click();
        await box.getByRole("button", { name: "删除", exact: true }).click();
        await expect.poll(() => removed).toEqual(["mock1", "mock2"]);
        await page.keyboard.press("Escape");

        for (const route of ["/system/role", "/system/dept"]) {
            await openRoute(page, route);
            // 同一 SPA 的两个页面均有“管理成员”。等待目标表响应，避免命中正在退场的角色列表。
            await page.reload({ waitUntil: "domcontentloaded" });
            const button = page.getByRole("button", { name: "管理成员", exact: true });
            await expect(button.first()).toBeVisible({ timeout: 30000 });
            await button.last().click();
            const panel = page.locator(".directory-members:visible");
            await expect(panel.getByText("选择全部搜索结果", { exact: true })).toBeVisible({ timeout: 20000 });
            await expect(panel.locator(".members-results .el-pagination__total")).toHaveText(/共 [1-9]\d* 条/);
            await expect(panel.getByRole("button", { name: route.endsWith("dept") ? "设为主部门" : "加入角色" })).toBeDisabled();
            const tree = panel.locator(".members-tree");
            await expect(tree.locator(".custom-tree-node").first()).toBeVisible({ timeout: 15000 });
            await expect(tree.getByText("页面配置")).toHaveCount(0);
            const response = page.waitForResponse(reply => reply.url().includes("platform-directory-members") && !!reply.request().postDataJSON()?.FilterDeptId);
            await tree.locator(".custom-tree-node").first().click();
            const filtered = await response;
            const data = await filtered.json();
            expect(data.Code).toBe(1);
            expect(data.DataAppend.FilterDeptId).toBe(filtered.request().postDataJSON().FilterDeptId);
            await expect(panel.locator(".members-results .el-pagination__total")).toContainText(String(data.DataCount));
            const allMatches = panel.getByRole("button", { name: "选择全部搜索结果" });
            await allMatches.click();
            await expect(allMatches).toBeEnabled();
            await expect(panel.getByRole("status")).toHaveText(/已选 [1-9]\d* 人/);
            const selected = await panel.getByRole("status").innerText();
            expect(Number(selected.match(/\d+/)[0])).toBeLessThanOrEqual(Number(data.DataCount));
            const unfiltered = page.waitForResponse(reply => reply.url().includes("platform-directory-members") && reply.request().method() === "POST" && !reply.request().postDataJSON()?.FilterDeptId);
            await tree.locator(".tree-all-node").click();
            const allPeople = await (await unfiltered).json();
            await expect(panel.locator(".members-results .el-pagination__total")).toContainText(String(allPeople.DataCount));
            await expect(panel.getByRole("status")).toHaveText(selected);
            await expect(panel.locator(".members-results .el-pagination__total")).toHaveText(/共 [1-9]\d* 条/);
            await page.getByRole("dialog").filter({ has: panel }).getByRole("button", { name: "关闭", exact: true }).click();
            await expect(panel).toBeHidden();
        }
    });
});

function contrastRatio(left, right) {
    const luminance = (rgb) => {
        const channels = rgb.map((value) => {
            const normalized = value / 255;
            return normalized <= 0.03928
                ? normalized / 12.92
                : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const a = luminance(left);
    const b = luminance(right);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test("AI 对话清爽化、Markdown 安全渲染与工作中心表单模块全链路", async ({ page }) => {
    test.skip(!PASSWORD, "PW_TEST_PASSWORD is required for the real UI login.");
    await fs.mkdir(SCREENSHOT_DIR, { recursive: true });

    const pageErrors = [];
    const serverErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("response", (response) => {
        if (response.status() >= 500 && /\/(api|apiengine)\//i.test(response.url())) {
            serverErrors.push(`${response.status()} ${response.url()}`);
        }
    });

    await login(page);
    await openRoute(page, "/mic-ai-engine");

    const assistant = page.locator('.ai-engine-page:not(.is-compact)[data-testid="unified-ai-assistant"]:visible').last();
    await expect(assistant).toBeVisible({ timeout: 30_000 });
    // 空对话首页已由快捷提示行升级为四类能力目录；验证实际可见内容。
    await expect(assistant.locator(".quick-prompts")).toBeHidden();
    const directory = assistant.getByTestId("ai-capability-directory");
    await expect(directory).toBeVisible();
    const categories = directory.locator(".creation-category");
    await expect(categories).toHaveCount(4);
    for (const title of ["智能助手", "视觉创作", "声音创作", "模型与扩展"]) {
        await expect(directory.getByText(title, { exact: true })).toBeVisible();
    }
    const categoryStyles = await categories.evaluateAll((elements) => elements.map((element) => {
        const title = element.querySelector("header strong");
        const titleStyle = title ? getComputedStyle(title) : null;
        let background = "";
        let backgroundNode = element;
        while (backgroundNode) {
            const candidate = getComputedStyle(backgroundNode).backgroundColor;
            if (candidate !== "transparent" && candidate !== "rgba(0, 0, 0, 0)") {
                background = candidate;
                break;
            }
            backgroundNode = backgroundNode.parentElement;
        }
        return {
            titleColor: titleStyle?.color || "",
            background,
            width: element.getBoundingClientRect().width,
            height: element.getBoundingClientRect().height,
            overflow: element.scrollWidth - element.clientWidth
        };
    }));
    for (const category of categoryStyles) {
        expect(category.width).toBeGreaterThan(0);
        expect(category.height).toBeGreaterThan(0);
        expect(category.overflow).toBeLessThanOrEqual(1);
        const titleRgb = parseRgb(category.titleColor);
        const backgroundRgb = parseRgb(category.background);
        expect(titleRgb).not.toBeNull();
        expect(backgroundRgb).not.toBeNull();
        expect(contrastRatio(titleRgb, backgroundRgb)).toBeGreaterThanOrEqual(4.5);
    }

    // 桌面助手默认显示对话历史。通过真实收起入口核对原有清爽视图。
    const collapse = assistant.getByTestId("unified-ai-history-collapse");
    if (await collapse.isVisible()) await collapse.click();
    await expect(assistant.locator('.ai-engine-sidebar')).toHaveCount(0);
    await expect(assistant.getByTestId("unified-ai-history-toggle")).toBeVisible();
    await expect(assistant.getByTestId('ai-capability-directory')).toBeVisible();
    await expect(assistant.locator('button[data-testid^="ai-image-tool-"]')).toHaveCount(29);

    const composer = assistant.locator(".composer-box");
    await expect(composer).toBeVisible();
    const composerBox = await composer.boundingBox();
    expect(composerBox).not.toBeNull();
    expect(composerBox.height).toBeLessThan(150);
    await expect(assistant.getByTestId("unified-ai-settings")).toBeVisible();
    await expect(assistant.getByRole('button', { name: '语音输入' })).toBeVisible();
    await expect(page.locator('[data-testid="unified-ai-model"]:visible')).toHaveCount(0);
    await assistant.getByTestId("unified-ai-settings").click();
    await expect(page.locator('[data-testid="unified-ai-model"]:visible').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid="unified-ai-mode"]:visible').first()).toBeVisible();
    await assistant.getByTestId("unified-ai-settings").click();
    await expect(page.locator('[data-testid="unified-ai-model"]:visible')).toHaveCount(0);

    const markdownProbe = await page.evaluate(async () => {
        const { renderAiMarkdown } = await import("/src/utils/ai-markdown.js");
        const host = document.createElement("div");
        host.innerHTML = renderAiMarkdown([
            "## Markdown 标题",
            "",
            "1. **加粗列表**",
            "2. `inlineCode`",
            "",
            "<img src=x onerror=window.__microiMarkdownXss=1>",
            "[危险链接](javascript:alert(1))"
        ].join("\n"));
        return {
            html: host.innerHTML,
            heading: host.querySelector("h2")?.textContent || "",
            bold: host.querySelector("strong")?.textContent || "",
            listCount: host.querySelectorAll("ol > li").length,
            inlineCode: host.querySelector("code")?.textContent || "",
            eventAttribute: host.querySelector("img")?.getAttribute("onerror") || "",
            dangerousHref: host.querySelector("a")?.getAttribute("href") || "",
            xssExecuted: Boolean(window.__microiMarkdownXss)
        };
    });
    expect(markdownProbe.heading).toBe("Markdown 标题");
    expect(markdownProbe.bold).toBe("加粗列表");
    expect(markdownProbe.listCount).toBe(2);
    expect(markdownProbe.inlineCode).toBe("inlineCode");
    expect(markdownProbe.eventAttribute).toBe("");
    expect(markdownProbe.dangerousHref).toBe("");
    expect(markdownProbe.xssExecuted).toBeFalsy();
    expect(markdownProbe.html).not.toContain("##");
    expect(markdownProbe.html).not.toContain("**");

    await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "01-ai-engine-clean-1640x900.png"),
        fullPage: false
    });

    // 仅在专门授权的邮箱验收环境读取摘要，避免把主题或发件人写入报告和截图。
    if (process.env.PW_CHECK_OWNED_MAIL === "1") {
        const response = page.waitForResponse(item =>
            /\/apiengine\/mci_ai_data_assistant(?:\?|$)/i.test(item.url())
            && item.request().postData()?.includes("今天有哪些邮件要回"), { timeout: 45000 });
        await assistant.locator("textarea:visible").first().fill("帮我看看今天有哪些邮件要回");
        await assistant.getByTestId("unified-ai-send").click();
        const result = await (await response).json();
        expect(result.Code).toBe(1);
        expect(result.Data.Analysis.CalculationSource).toBe("mci-email");
        expect(result.Data.UsedAi).toBe(false);
        await expect(assistant.getByRole("button", { name: "朗读", exact: true })).toBeVisible();
        await expect(assistant.getByText("根据主题、标星和已发送记录初筛", {exact: false})).toBeVisible();
    }

    await openRoute(page, "/mic-home-work-todo");
    await expect(page.getByRole("heading", { name: "我的工作", exact: true })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole("button", { name: "批量审批", exact: true })).toBeVisible();
    await expect(page.getByRole("table").first()).toBeVisible({ timeout: 45_000 });

    const labels = ["我的待办", "我发起的", "我处理的", "抄送我的", "与我相关"];
    for (const label of labels) {
        const tab = page.getByRole("tab", { name: new RegExp(`^${label}(?:\\s|$)`) });
        await expect(tab).toBeVisible();
        await tab.click();
        await expect(tab).toHaveAttribute("aria-selected", "true");
        await page.waitForTimeout(350);
    }
    await expect(page.getByRole("table").first()).toBeVisible({ timeout: 45_000 });
    await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "02-form-module-workcenter-1640x900.png"),
        fullPage: false
    });

    expect(serverErrors, `server errors: ${serverErrors.join("\n")}`).toEqual([]);
    expect(pageErrors, `page errors: ${pageErrors.join("\n")}`).toEqual([]);
});
