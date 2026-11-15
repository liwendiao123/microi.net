import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';

const frontend = process.env.PW_WORKFLOW_DELETE_FRONTEND || 'http://localhost:61500';
const fixtureFile = process.env.PW_WORKFLOW_DELETE_FIXTURE || '';
const output = path.resolve(process.env.PW_WORKFLOW_DELETE_OUTPUT || '../.tmp/microi-e2e/workflow-designer-delete');

// 夹具必须预先通过目标租户 MCP 创建为本任务停用草稿；真实用户流程不作为可删除夹具。
test('requirement 2: workflow deletion stays consistent across UI and the real tenant', async ({ page }) => {
    expect(fixtureFile, 'An explicit owned fixture manifest is required').not.toBe('');
    const fixture = JSON.parse(await fs.readFile(fixtureFile, 'utf8'));
    expect(fixture.owner).toBe('system-engines-fixes-20261115/workflow-delete-browser');
    expect(fixture.isEnable).toBe(0);
    expect(fixture.apiBase).toBe('https://api.microi.net');
    expect(fixture.osClient).toBe('microi_demo');
    expect(fixture.flowId).not.toBe('01M71PM7WMPE8HEQPFV3Z2E7DX');
    const password = process.env.PW_TEST_PASSWORD || '';
    expect(password.length, 'A protected real login password is required').toBeGreaterThan(0);
    const receipt = { requirement: 2, frontend, apiBase: fixture.apiBase, osClient: fixture.osClient, flowId: fixture.flowId,
        startedAtUtc: new Date().toISOString(), checks: [], pageErrors: [], failedHttp: [], deleteRequests: [], authFailures: [], routes: [], metadataRequests: [], realReads: [] };
    const apiHost = new URL(fixture.apiBase).host;
    const tokenFingerprint = value => value ? createHash('sha256').update(value).digest('hex').slice(0, 16) : '';
    await fs.mkdir(output, { recursive: true });
    const snapshot = async name => page.screenshot({ path: path.join(output, name), fullPage: true });
    const safeUrl = url => { const value = new URL(url); return `${value.origin}${value.pathname}`; };
    page.on('pageerror', error => receipt.pageErrors.push(error.message.slice(0, 400)));
    page.on('response', response => {
        if (response.status() >= 400 && [apiHost, new URL(frontend).host].includes(new URL(response.url()).host)) {
            receipt.failedHttp.push({ url: safeUrl(response.url()), status: response.status() });
        }
        if (new URL(response.url()).host === apiHost && /\/api\/|\/apiengine\//i.test(response.url()) && !/\/Login(?:\?|$)/i.test(response.url())) {
            response.json().then(value => {
                if ([1001, 1002].includes(Number(value?.Code))) receipt.authFailures.push({ url: safeUrl(response.url()), code: value.Code,
                    reason: String(value.Msg || '').replace(/[a-z0-9_.-]{36,}/gi, '<redacted>').slice(0, 180) });
                if (/\/api\/FormEngine\/GetDiyField/i.test(response.url())) receipt.metadataRequests.push({ completedAt: new Date().toISOString(), response: safeUrl(response.url()),
                    code: value?.Code, reason: String(value?.Msg || '').replace(/[a-z0-9_.-]{36,}/gi, '<redacted>').slice(0, 180),
                    requestTokenFingerprint: tokenFingerprint(response.request().headers().authorization), responseTokenFingerprint: tokenFingerprint(response.headers().authorization),
                    tableId: response.request().postDataJSON()?.TableId });
            }).catch(() => {});
        }
    });
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) receipt.routes.push({ at: new Date().toISOString(), url: safeUrl(frame.url()), hash: new URL(frame.url()).hash }); });
    page.on('request', request => {
        if (/\/api\/FormEngine\/GetDiyField/i.test(request.url())) receipt.metadataRequests.push({ url: safeUrl(request.url()),
            authorizationPresent: !!request.headers().authorization, tenant: request.headers().osclient || '', method: request.method() });
        if (/\/api\/FormEngine\/DelFormData(?:\?|$)/i.test(request.url())) {
            const body = request.postDataJSON();
            receipt.deleteRequests.push({ table: body.TableName || body.FormEngineKey, id: body.Id, ids: body.Ids });
        }
    });
    await page.route(`${fixture.apiBase}/api/SysUser/Login**`, async route => {
        // 只启用后端已存在的自动化验证码策略，账号及密码仍由真实登录接口校验。
        const body = route.request().postDataJSON();
        await route.continue({ postData: JSON.stringify({ ...body, _AutomationTestLogin: true }) });
    });
    const realApi = async (endpoint, body) => {
        // 只读验收也走本独立页面的真实 SDK，确保响应续签正常归还会话，而非在测试进程复制旧 Token。
        const result = await page.evaluate(async ({ endpoint, body }) => {
            const common = document.querySelector('#app_microi')?.__vue_app__?.config?.globalProperties?.DiyCommon;
            if (!common || typeof common.PostAsync !== 'function') throw new Error('Current page SDK is unavailable');
            return common.PostAsync(`/api/FormEngine/${endpoint}`, body);
        }, { endpoint, body });
        receipt.realReads.push({ endpoint, table: body.FormEngineKey || body.TableName, id: body.Id, code: result?.Code,
            reason: String(result?.Msg || '').replace(/[a-z0-9_.-]{36,}/gi, '<redacted>').slice(0, 180) });
        return result;
    };
    const ownedRowExists = async (tableName, id) => {
        // 系统表权威读回使用已授权的同源 MCP profile；凭据留在受保护存储，不从浏览器复制 Token。
        const profile = process.env.PW_WORKFLOW_DELETE_MCP_PROFILE || 'microi_microi_demo';
        expect(profile).toBe('microi_microi_demo');
        const envelope = await new Promise((resolve, reject) => {
            const command = process.platform === 'win32' ? 'microi.cmd' : 'microi';
            const child = spawn(command, ['mcp', 'call', 'microi_admin_table_data', '--params-stdin', '--profile', profile,
                '--workspace', path.resolve(import.meta.dirname, '../..'), '--json'], { windowsHide: true,
                shell: process.platform === 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
            let stdout = '';
            const timer = setTimeout(() => { child.kill(); reject(new Error('Protected MCP readback timed out')); }, 30_000);
            child.stdout.on('data', chunk => { stdout += chunk.toString(); });
            child.stderr.resume();
            child.on('error', error => { clearTimeout(timer); reject(error); });
            child.on('close', () => {
                clearTimeout(timer);
                try { resolve(JSON.parse(stdout)); } catch { reject(new Error('Protected MCP readback did not return JSON')); }
            });
            child.stdin.end(JSON.stringify({ operation: 'get', tableName, id, readbackFields: ['Id', 'FlowDesignId'] }));
        });
        expect(envelope.profile).toBe(profile);
        const text = envelope.content?.filter(item => item.type === 'text').map(item => item.text).join('\n') || '';
        const result = JSON.parse(text);
        if (result.Code === 2 && String(result.Msg || '').startsWith('NoExistData')) {
            receipt.realReads.push({ endpoint: 'microi_admin_table_data', table: tableName, id, code: 2 });
            return false;
        }
        expect(result.Operation).toBe('get');
        expect(result.Data?.Id).toBe(id);
        expect(result.Data?.FlowDesignId).toBe(fixture.flowId);
        receipt.realReads.push({ endpoint: 'microi_admin_table_data', table: tableName, id, code: 1 });
        return true;
    };
    const node = id => page.locator(`#itdos_flowchart [id="${id}"]`);
    const deleteButton = () => page.getByRole('button', { name: '删除当前节点', exact: true });
    const confirmBox = () => page.locator('.el-message-box').filter({ hasText: /确定删除当前/ });
    try {
        const query = new URLSearchParams({ OsClient: fixture.osClient, ApiBase: fixture.apiBase });
        await page.goto(`${frontend}/?${query}#/login`, { waitUntil: 'domcontentloaded' });
        const account = page.locator('input[placeholder*="用户名"], input[placeholder*="账号"], input[placeholder*="帐号"], input[placeholder*="user name" i]').first();
        await expect(account).toBeVisible({ timeout: 40_000 });
        const runtime = await page.evaluate(() => window.__MICROI_RUNTIME_ENDPOINT__);
        receipt.runtime = runtime;
        expect(String(runtime?.apiBase || runtime?.ApiBase || '').replace(/\/$/, '')).toBe(fixture.apiBase);
        expect(runtime?.osClient || runtime?.OsClient).toBe(fixture.osClient);
        await account.fill(process.env.PW_TEST_ACCOUNT || 'admin');
        await page.locator('input[type="password"]').first().fill(password);
        const privacy = page.locator('.privacy-policy-wrapper .el-checkbox').first();
        if (await privacy.isVisible().catch(() => false) && !await privacy.locator('input').isChecked()) await privacy.click();
        const loginResponse = page.waitForResponse(response => /\/api\/SysUser\/Login(?:\?|$)/i.test(response.url()));
        await page.getByRole('button', { name: /^登\s*录$/ }).click();
        const loginHttp = await loginResponse;
        const login = await loginHttp.json();
        expect(login.Code, 'The real target tenant must accept the supplied credentials').toBe(1);
        await expect(page).not.toHaveURL(/#\/login/, { timeout: 40_000 });
        receipt.checks.push({ name: 'real-ui-login', passed: true });
        if (process.env.PW_WORKFLOW_DELETE_DIAGNOSTICS === '1') await page.evaluate(() => {
            const common = document.querySelector('#app_microi').__vue_app__.config.globalProperties.DiyCommon;
            window.__workflowDeleteAuthEvents = [];
            const originalResult = common.Result;
            common.Result = function (result) {
                if (result?.Code !== 1) window.__workflowDeleteAuthEvents.push({ name: 'Result', code: result?.Code,
                    reason: String(result?.Msg || '').replace(/[a-z0-9_.-]{36,}/gi, '<redacted>').slice(0, 180), stack: new Error().stack });
                return originalResult.apply(this, arguments);
            };
            for (const name of ['setToken', 'removeToken', 'OpenLogin']) {
                const original = common[name];
                common[name] = function (...args) {
                    if (name !== 'setToken' || !args[0]) window.__workflowDeleteAuthEvents.push({ name, at: new Date().toISOString(), stack: new Error().stack });
                    return original.apply(this, args);
                };
            }
        });
        const flow = await realApi('GetFormData', { FormEngineKey: 'wf_flowdesign', Id: fixture.flowId });
        expect(flow.Code).toBe(1);
        expect(Number(flow.Data.IsEnable)).toBe(0);
        expect(flow.Data.FlowName).toBe(fixture.flowName);
        receipt.metadataPreflight = [];
        for (const [endpoint, params] of [['GetDiyFieldList', { TableId: fixture.tableId }], ['GetDiyFieldByDiyTables', { TableIds: [fixture.tableId] }]]) {
            const metadata = await realApi(endpoint, params);
            receipt.metadataPreflight.push({ endpoint, code: metadata.Code, reason: String(metadata.Msg || '').replace(/[a-z0-9_.-]{36,}/gi, '<redacted>').slice(0, 180) });
        }
        await page.evaluate(id => { location.hash = `#/wf/flow-design/${encodeURIComponent(id)}`; }, fixture.flowId);
        await expect(node(fixture.nodes.isolated)).toBeVisible({ timeout: 45_000 });
        await expect(node(fixture.nodes.cancel)).toBeVisible();
        await snapshot('02-workflow-owned-draft-before.png');

        await test.step('cancel preserves its exact owned node and sends no deletion', async () => {
            await node(fixture.nodes.cancel).click();
            const count = receipt.deleteRequests.length;
            await deleteButton().click();
            await expect(confirmBox()).toBeVisible();
            await confirmBox().getByRole('button', { name: '取消', exact: true }).click();
            await expect(confirmBox()).not.toBeVisible();
            expect(receipt.deleteRequests.length).toBe(count);
            await expect(node(fixture.nodes.cancel)).toBeVisible();
            receipt.checks.push({ name: 'cancel-no-server-delete', passed: true });
        });

        await test.step('a controlled server rejection stays visible and preserves the real row', async () => {
            const rejectOne = async route => {
                const body = route.request().postDataJSON();
                if (body.Id === fixture.nodes.error) {
                    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': new URL(frontend).origin },
                        body: JSON.stringify({ Code: 0, Data: null, DataAppend: {}, Msg: '节点当前不可删除，请稍后重试。' }) });
                } else await route.continue();
            };
            await page.route('**/api/FormEngine/DelFormData', rejectOne);
            await node(fixture.nodes.error).click(); await deleteButton().click();
            await confirmBox().getByRole('button', { name: '确定', exact: true }).click();
            await expect(page.getByText('节点当前不可删除，请稍后重试。', { exact: true }).last()).toBeVisible();
            await expect(node(fixture.nodes.error)).toBeVisible();
            await snapshot('02-workflow-controlled-rejection.png');
            await page.unroute('**/api/FormEngine/DelFormData', rejectOne);
            receipt.checks.push({ name: 'controlled-business-rejection', passed: true, simulatedResponse: true });
        });

        await test.step('first isolated-node deletion updates canvas and backend without a second click', async () => {
            await node(fixture.nodes.isolated).click();
            await deleteButton().click();
            await confirmBox().getByRole('button', { name: '确定', exact: true }).click();
            await expect(node(fixture.nodes.isolated)).toHaveCount(0, { timeout: 8_000 });
            // 此断言会在旧版界面真实失败：服务端已无记录，画布仍显示同一节点。
            await expect(node(fixture.nodes.isolated)).toHaveCount(0, { timeout: 8_000 });
            await expect(page.getByText('节点删除成功！', { exact: true }).last()).toBeVisible();
            expect(receipt.deleteRequests.filter(row => row.id === fixture.nodes.isolated).length).toBe(1);
            await expect(deleteButton()).toHaveCount(0);
            await snapshot('02-workflow-isolated-delete-after.png');
            receipt.checks.push({ name: 'isolated-first-delete-ui-and-backend', passed: true });
        });

        await test.step('line deletion clears the actual line and one pending request cannot double-submit', async () => {
            await page.getByText(fixture.lineName, { exact: true }).first().click();
            const lineButton = page.getByRole('button', { name: '删除当前条件', exact: true });
            const pauseOne = async route => { await new Promise(resolve => setTimeout(resolve, 500)); await route.continue(); };
            await page.route('**/api/FormEngine/DelFormData', pauseOne);
            await lineButton.click();
            await confirmBox().getByRole('button', { name: '确定', exact: true }).click();
            await expect(lineButton).toBeDisabled();
            await lineButton.click({ force: true }).catch(() => {});
            await expect(page.getByText(fixture.lineName, { exact: true })).toHaveCount(0);
            await expect(page.getByText(fixture.lineName, { exact: true })).toHaveCount(0);
            expect(receipt.deleteRequests.filter(row => row.id === fixture.lineId).length).toBe(1);
            await page.unroute('**/api/FormEngine/DelFormData', pauseOne);
            await snapshot('02-workflow-line-delete-after.png');
            receipt.checks.push({ name: 'line-delete-and-pending-repeat', passed: true });
        });
        expect(receipt.pageErrors).toEqual([]);
        expect(receipt.failedHttp).toEqual([]);
        // 浏览器操作完成并关闭本任务页面后才执行独立 MCP 回读，避免其它终端认证影响正在验收的页面会话。
        await page.close();
        expect(await ownedRowExists('WF_Node', fixture.nodes.cancel)).toBe(true);
        expect(await ownedRowExists('WF_Node', fixture.nodes.error)).toBe(true);
        expect(await ownedRowExists('WF_Node', fixture.nodes.isolated)).toBe(false);
        expect(await ownedRowExists('WF_Line', fixture.lineId)).toBe(false);
        receipt.passed = true;
    } catch (error) {
        receipt.passed = false;
        receipt.failure = String(error.message || error).slice(0, 1000);
        receipt.failureUrl = safeUrl(page.url());
        if (process.env.PW_WORKFLOW_DELETE_DIAGNOSTICS === '1') receipt.authMutationEvents = await page.evaluate(() => window.__workflowDeleteAuthEvents || []).catch(() => []);
        await snapshot('02-workflow-failure.png').catch(() => {});
        throw error;
    } finally {
        receipt.completedAtUtc = new Date().toISOString();
        await fs.writeFile(path.join(output, 'browser-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    }
});
