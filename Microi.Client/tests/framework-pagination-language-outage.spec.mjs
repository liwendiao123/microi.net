import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { resolvePageSizeConfig } from "../src/utils/page-size-config.js";
import { formatApiErrorMessage, readApiServiceBusy } from "../src/utils/api-error-message.js";
import { refreshDynamicMenuRoutes } from "../src/utils/dynamic-menu-routes.js";
import { hasCustomJoinSql } from "../src/utils/data-permission-config.js";
import { platformUiMessages } from "../src/lang/platform-ui.js";

test("an absent, cleared or invalid pagination configuration starts at fifteen", () => {
    const defaults = { pageSizes: [15, 20, 30, 50, 100], defaultPageSize: 15 };
    for (const PageSizes of [undefined, null, "", "[]", "malformed", "[0,-1,0.5]", {}]) {
        assert.deepEqual(resolvePageSizeConfig({ PageSizes }), defaults);
    }
    assert.deepEqual(
        resolvePageSizeConfig({ PageSizes: '[80,"25",40,25]', DefaultPageSize: 40 }),
        { pageSizes: [25, 40, 80], defaultPageSize: 40 }
    );
    assert.deepEqual(
        resolvePageSizeConfig({ DefaultPageSize: 25 }),
        { pageSizes: [15, 20, 25, 30, 50, 100], defaultPageSize: 25 }
    );
});

test("a delayed menu response cannot replace the routes for the last selected language", async () => {
    const pending = new Map();
    const installed = [];
    const permissionStore = {
        generateRoutes(_roles, { locale, isCurrent }) {
            return new Promise(resolve => pending.set(locale, () => resolve(
                isCurrent() ? [{ name: "menu_bom", meta: { title: locale } }] : null
            )));
        }
    };
    const router = {
        currentRoute: { value: { fullPath: "/bomguanl" } },
        getRoutes: () => [],
        addRoute: route => installed.push(route.meta.title),
        replace: async path => assert.equal(path, "/bomguanl")
    };
    let locale = "zh-CN";
    const reload = target => refreshDynamicMenuRoutes({
        permissionStore, router, locale: target, isCurrent: () => locale === target
    });
    const old = reload(locale);
    locale = "vi";
    const current = reload(locale);
    pending.get("vi")();
    await current;
    pending.get("zh-CN")();
    assert.equal(await old, null);
    assert.deepEqual(installed, ["vi"]);
});

test("structured memory pressure and proxy failures have distinct readable messages", () => {
    const message = "当前服务节点内存压力较高，请稍后重试。";
    const response = {
        status: 503,
        data: { Code: 0, Msg: message, DataAppend: { Busy: true, LimitType: "ProcessMemory", RetryAfterSeconds: 10 } }
    };
    assert.deepEqual(readApiServiceBusy(response), { reason: message, retryAfterSeconds: 10 });
    assert.equal(formatApiErrorMessage({ response }), message);
    assert.match(formatApiErrorMessage({ response: { status: 502, data: "<html>nginx</html>" } }), /网关未能连接/);
    assert.match(formatApiErrorMessage({ response: { status: 504 } }), /等待后端 API 服务响应超时/);
    assert.match(formatApiErrorMessage({ response: { status: 503 } }), /暂时不可用/);
    assert.match(formatApiErrorMessage({ code: "ERR_NETWORK" }), /检查网络/);
});

test("legacy notifications treat API messages as text", async () => {
    const source = await readFile(new URL("../src/utils/diy.common.js", import.meta.url), "utf8");
    assert.match(source, /dangerouslyUseHTMLString: option\?\.plainText !== true/);
    const calls = [...source.matchAll(/DiyCommon\.Tips\(formatApiErrorMessage\(error\),[^;\n]+/g)];
    assert.ok(calls.length);
    for (const [call] of calls) assert.match(call, /\{ plainText: true \}/);
});

test("graphical equality joins remain editable while legacy function joins and extra predicates are protected", () => {
    const generated = "LEFT JOIN product_language B ON A.ProductNo = B.ProductNo";
    assert.equal(hasCustomJoinSql("", generated), false);
    assert.equal(hasCustomJoinSql("left join product_language B on A.ProductNo=B.ProductNo", generated), false);
    assert.equal(hasCustomJoinSql(`${generated} AND B.Locale = '$CurrentUser.Lang$'`, generated), true);
    assert.equal(hasCustomJoinSql("LEFT JOIN product_language B ON TRIM(A.ProductNo) = B.ProductNo", generated), true);
});

test("an empty HTTP language bundle is retried and only valid messages reach storage", async () => {
    const source = await readFile(new URL("../src/utils/diy.common.js", import.meta.url), "utf8");
    const start = source.indexOf("    LoadLangBundle: function");
    const end = source.indexOf("    ChangeLang:", start);
    const saved = new Map();
    const responses = [{}, { "Msg.Add": "Thêm" }];
    const DiyCommon = {
        GetOsClient: () => "tenant",
        GetApiBase: () => "https://api.test",
        _LangBundleStatus: {},
        _LangBundlePromises: {},
        ApplyLangBundle: (_, bundle) => Boolean(bundle?.["Msg.Add"]),
        PostAsync: async () => ({ Code: 1, Data: responses.shift() })
    };
    const methods = vm.runInNewContext(`({${source.slice(start, end)}})`, {
        DiyCommon,
        normalizeLocale: value => value,
        localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) }
    });
    assert.equal(await methods.LoadLangBundle("vi"), null);
    assert.equal(saved.size, 0);
    assert.equal((await methods.LoadLangBundle("vi"))["Msg.Add"], "Thêm");
    assert.equal(saved.size, 1);
});

test("Vietnamese list numbering has a fallback when an older tenant bundle omits it", () => {
    assert.equal(platformUiMessages.vi.Msg.SerialNo, "STT");
});
