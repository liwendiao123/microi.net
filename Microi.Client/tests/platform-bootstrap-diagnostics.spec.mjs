import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { formatPlatformSysConfigFailure } from "../src/utils/platform-bootstrap-diagnostics.js";
import { postPlatformBootstrapRead } from "../src/utils/platform-sys-config.js";

test("legacy database backoff becomes an actionable Chinese message", () => {
    const message = formatPlatformSysConfigFailure({
        Code: 0,
        Msg: "Database connection is temporarily unavailable. Retry after 85 seconds.[GetTableData]"
    });

    assert.match(message, /数据库连接失败/);
    assert.match(message, /85 秒/);
    assert.match(message, /主租户/);
    assert.match(message, /数据库连接/);
    assert.match(message, /只读数据库连接/);
    assert.match(message, /Data Source\/Server/);
    assert.doesNotMatch(message, /temporarily unavailable/i);
});

test("structured invalid-host failure explains container-visible addresses and redacts raw details", () => {
    const message = formatPlatformSysConfigFailure({
        Code: 0,
        Msg: "Password=top-secret; Server=wrong-host",
        DataAppend: {
            ErrorType: "TenantDatabaseConnection",
            ErrorCode: "DatabaseHostInvalid",
            RetryAfterSeconds: 47
        }
    });

    assert.match(message, /数据库服务器地址无效/);
    assert.match(message, /后端容器解析和访问/);
    assert.match(message, /Docker 网络/);
    assert.match(message, /47 秒/);
    assert.doesNotMatch(message, /top-secret|wrong-host/);
});

test("startup distinguishes database errors using a redacted diagnostic reference", async () => {
    const source = await readFile(
        new URL("../public/static/js/microi.loading.js", import.meta.url),
        "utf8"
    );

    assert.match(source, /租户数据库连接失败/);
    assert.match(source, /系统无法读取当前租户配置/);
    assert.match(source, /发生时间和诊断编号供管理员查询/);
    assert.doesNotMatch(source, /修复租户数据库配置后点击/);
    const id = "cbf84bcb43f04a0ab317af84e3201baa";
    const message = formatPlatformSysConfigFailure({
        Code: 0,
        Msg: `Database connection is temporarily unavailable. Retry after 2 seconds. [ErrorCode=DatabasePoolExhausted] [DiagnosticId=${id}] Password=hidden-secret`
    });
    assert.match(message, /没有可用的数据库连接/);
    assert.match(message, new RegExp(id));
    assert.doesNotMatch(message, /hidden-secret|核对数据库账号和密码/);
});

test("boot reads retry a short circuit once on the same route and retain the timeout budget", async () => {
    const calls = [];
    const waits = [];
    const failure = {
        Code: 0, DataAppend: { ErrorCode: "DatabaseEndpointUnreachable", RetryAfterSeconds: 2 }
    };
    const response = await postPlatformBootstrapRead({
        PostAsync: async value => { calls.push(value); return failure; }
    }, { url: "/apiengine/platform-os-client-by-domain", timeout: 30000, skipAuthorization: true },
    async ms => { waits.push(ms); });
    assert.equal(response, failure);
    assert.equal(waits.length, 1);
    assert.ok(waits[0] >= 2000 && waits[0] < 2250);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, calls[0].url);
    assert.equal(calls[1].skipAuthorization, true);
    assert.ok(calls[1].timeout <= 10000);
});

test("boot handles a structured 503 once within its original budget", async () => {
    const request = { url: "/apiengine/platform-os-client-by-domain", skipAuthorization: true, timeout: 60000 };
    const error = Object.assign(new Error("HTTP 503"), {
        response: { status: 503, data: { Code: 0, DataAppend: { LimitType: "NodeMemory", Busy: true, RetryAfterSeconds: 10 } } }
    });
    const calls = [];
    const waits = [];
    const client = { PostAsync: async options => { calls.push(options); throw error; } };
    await assert.rejects(postPlatformBootstrapRead(client, request, async delay => waits.push(delay)), failure => failure === error);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, request.url);
    assert.equal(calls[1].skipAuthorization, true);
    assert.equal(waits.length, 1);
    assert.ok(waits[0] >= 10000 && waits[0] < 10250);
    await assert.rejects(postPlatformBootstrapRead(client, { ...request, timeout: 5000 }, async () => assert.fail("over budget")));
    assert.equal(calls.length, 3);
    error.response.data.DataAppend.Busy = false;
    await assert.rejects(postPlatformBootstrapRead(client, request, async () => assert.fail("proxy 503")));
    assert.equal(calls.length, 4);
});

test("boot reads do not retry long backoff or credential rejection", async () => {
    for (const failure of [
        { ErrorCode: "DatabaseCredentialsRejected", RetryAfterSeconds: 2 },
        { ErrorCode: "DatabaseEndpointUnreachable", RetryAfterSeconds: 55 }
    ]) {
        let calls = 0;
        await postPlatformBootstrapRead({
            PostAsync: async () => { calls++; return { Code: 0, DataAppend: failure }; }
        }, { timeout: 30000 }, async () => assert.fail("Unexpected retry"));
        assert.equal(calls, 1);
    }
});
