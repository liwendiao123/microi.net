import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { compileTemplate, parse } from "@vue/compiler-sfc";
import elementViLocale from "element-plus/dist/locale/vi.mjs";
import { resolvePageSizeConfig } from "../src/utils/page-size-config.js";
import { formatApiErrorMessage, readApiServiceBusy, shouldNotifyApiError } from "../src/utils/api-error-message.js";
import { getLocalizedMenuProjection, refreshDynamicMenuRoutes } from "../src/utils/dynamic-menu-routes.js";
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

test("legacy menu requests isolate each locale without changing the selected fields", () => {
    const fields = ["Id", "Name", "ParentId", "Url", "Sort"];
    const locales = ["zh-CN", "zh-TW", "en", "ja", "ko", "vi"].map(value => ({ value }));
    const legacyKeys = new Set();
    for (const { value } of locales) {
        const projection = getLocalizedMenuProjection(fields, value, locales);
        assert.deepEqual([...new Set(projection)], fields);
        assert.deepEqual(getLocalizedMenuProjection(fields, value, locales), projection);
        legacyKeys.add(JSON.stringify(projection.sort()));
    }
    assert.equal(legacyKeys.size, locales.length);
    assert.ok(!legacyKeys.has(JSON.stringify([...fields].sort())));
});

test("language reloads update the list Banner snapshot and preserve the current page", async () => {
    const source = await readFile(new URL("../src/views/form-engine/mixins/diy-table-data.mixin.js", import.meta.url), "utf8");
    const start = source.indexOf("        async GetAllData(");
    const end = source.indexOf("        GetDiyTableMaxHeight(", start);
    const methods = vm.runInNewContext(`({${source.slice(start, end)}})`);
    const ok = Data => ({ Code: 1, Data });
    for (const separateHost of [false, true]) {
        const hostTab = { Id: "keep", Name: "原名称", IsVisible: false, V8Code: "original" };
        const context = {
            ...methods,
            SysMenuId: separateHost ? "current-menu" : "host-menu",
            TableId: separateHost ? "current-table" : "host-table",
            PageTabHostSysMenuId: "host-menu",
            PageTabHostTableId: "host-table",
            PageTabHostTableModel: { Description: "中文说明" },
            PageTabHostMenuModel: { Name: "中文模块" },
            PageTabHostTabs: [hostTab],
            DiyTableRowPageIndex: 4,
            DiyApi: { GetSysMenuModel: "menu", GetDiyTableModel: "table", GetDiyFieldByDiyTables: "fields" },
            DiyCommon: {
                GetCurrentLang: () => "vi",
                Result: response => response.Code === 1,
                ForConvertSysMenu() {},
                async PostAllAsync(requests) {
                    assert.equal(requests.length, separateHost ? 5 : 3);
                    const results = [
                        ok({ Name: "Tác vụ" }),
                        ok({ Description: separateHost ? "Mô tả trang con" : "Mô tả mô-đun" }),
                        ok([])
                    ];
                    if (separateHost) {
                        assert.equal(requests[3].Param.Id, "host-menu");
                        assert.equal(requests[4].Param._SysMenuId, "host-menu");
                        results.push(ok({ Name: "Mô-đun", PageTabs: [{ Id: "keep", Name: "Đã dịch", IsVisible: true }] }),
                            ok({ Description: "Mô tả mô-đun" }));
                    }
                    return results;
                }
            },
            ApplyTableChildAuthContext: param => param,
            GetSysMenuModelAfter(_result, options) {
                assert.equal(options.EstablishPageTabHost, !separateHost);
                assert.equal(options.UsePageTabHost, separateHost);
            },
            GetDiyTableModelAfter() {},
            GetDiyFieldAfter() {},
            EnsureSearchFieldsLoaded() {},
            LoadUserTableColumnPreference() {},
            GetDiyTableRow({ _PageIndex }) { assert.equal(_PageIndex, 4); },
            $nextTick(callback) { callback(); }
        };
        assert.equal((await context.GetAllData({ IsLangChange: true })).Ok, true);
        assert.equal(context.PageTabHostTableModel.Description, "Mô tả mô-đun");
        if (separateHost) {
            assert.equal(context.PageTabHostMenuModel.Name, "Mô-đun");
            assert.equal(context.PageTabHostTabs[0].Name, "Đã dịch");
            assert.equal(context.PageTabHostTabs[0].IsVisible, false);
            assert.equal(context.PageTabHostTabs[0].V8Code, hostTab.V8Code);
        }
    }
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

test("concurrent node pressure notifications share one retry window per deployment", () => {
    const response = { status: 503, data: { Code: 0, DataAppend: { Busy: true, LimitType: "NodeMemory", RetryAfterSeconds: 10 } } };
    assert.match(formatApiErrorMessage({ response }), /内存压力/);
    const notify = time => shouldNotifyApiError({ response }, "https://api.example", "tenant", time);
    assert.equal(notify(1000), true);
    assert.equal(notify(1001), false);
    assert.equal(notify(10999), false);
    assert.equal(shouldNotifyApiError({ response: { status: 401 } }, "https://api.example", "tenant", 5000), true);
    assert.equal(notify(11000), true);
    assert.equal(shouldNotifyApiError({ response }, "https://api.example", "other", 11001), true);
    assert.equal(shouldNotifyApiError({ response }, "https://other.example", "other", 11002), true);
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

test("date range filters use the selected language for both inputs and the separator", async () => {
    const filename = "diy-search.vue";
    const [source, localeSource] = await Promise.all([
        readFile(new URL(`../src/views/form-engine/${filename}`, import.meta.url), "utf8"),
        readFile(new URL("../src/lang/index.js", import.meta.url), "utf8")
    ]);
    const { descriptor, errors } = parse(source, { filename });
    assert.deepEqual(errors, []);
    const template = compileTemplate({ filename, source: descriptor.template.content, id: "search-locale" });
    assert.deepEqual(template.errors, []);
    assert.match(template.code, /\$t\(['"]el\.datepicker\.startDate['"]\)/);
    assert.match(template.code, /\$t\(['"]el\.datepicker\.endDate['"]\)/);
    assert.match(template.code, /\$t\(['"]Msg\.FormPresentation\.dateRangeSeparator['"]\)/);
    assert.match(localeSource, /vi:\s*\{\s*\.\.\.elementViLocale,\s*\.\.\.platformUiMessages\.vi\s*\}/);
    assert.equal(elementViLocale.el.datepicker.startDate, "Ngày bắt đầu");
    assert.equal(elementViLocale.el.datepicker.endDate, "Ngày kết thúc");
    assert.equal(platformUiMessages.vi.Msg.FormPresentation.dateRangeSeparator, "đến");
});
