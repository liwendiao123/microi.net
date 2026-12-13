import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { loadClientModule } from "./helpers/load-client-module.mjs";
import { metricShortLabel } from "../src/utils/framework-status-presentation.mjs";
import { withRequestTenant } from "../src/utils/request-tenant-context.js";
import {
    localizeTableTemplateValue,
    resolveListPresentationHeader
} from "../src/views/form-engine/form-view-blocks/module-presentation-runtime.js";

// 保留真实的切换、缓存和 Vue I18n，隔离浏览器持久化及租户网络。
async function languageSession(post) {
    const locale = await loadClientModule(new URL("../src/lang/index.js", import.meta.url));
    const source = await readFile(new URL("../src/utils/diy.common.js", import.meta.url), "utf8");
    const methods = source.slice(source.indexOf("    GetCurrentLang: function"), source.indexOf("    SetWebTitle("));
    const saved = new Map();
    const DiyCommon = {
        GetApiBase: () => "https://api.test",
        GetOsClient: () => "tenant",
        PostAsync: post,
        _LangBundleCacheMinutes: 30,
        _LangBundleStatus: {},
        _LangBundlePromises: {}
    };
    Object.assign(DiyCommon, vm.runInNewContext(`({${methods}})`, {
        ...locale, i18n: locale.default, DiyCommon, console, pinia: {},
        localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) },
        LocalStorageManager: { set() {} },
        useDiyStore: () => ({ setLang() {} }),
        useAppStore: () => ({ setLanguage() {} })
    }));
    return { common: DiyCommon, saved, i18n: locale.default.global, locale };
}

test("switching languages repeatedly keeps status cells, automatic metrics and shell labels in sync", async () => {
    const calls = [];
    const { common, saved, i18n } = await languageSession(async ({ data }) => {
        calls.push(data._Lang);
        return { Code: 1, Data: {
            "Msg.FormPresentation": "old group",
            "Msg.FrameworkLabels": "Msg.FrameworkLabels",
            "Msg.DevDesign": "Msg.DevDesign",
            "Msg.SerialNo": " ",
            "Msg.Add": `Add-${data._Lang}`
        } };
    });
    const field = { Name: "State", _RawLabel: "单据状态", Label: "单据类型", Component: "Text" };
    const row = Object.freeze({ State: "完成", State_TmpEngineResult: '<span style="color:green">完成</span>' });
    const expected = [
        ["zh-CN", "完成", "筛选结果", "本页完成", "至", "内存", "序号", "开发设计"],
        ["vi", "Hoàn thành", "Kết quả lọc", "Hoàn thành trên trang này", "đến", "Bộ nhớ", "STT", "Thiết kế phát triển"],
        ["en", "Completed", "Filtered results", "Completed on this page", "to", "Memory", "No.", "Dev Design"]
    ];
    for (let cycle = 0; cycle < 4; cycle++) {
        for (const [lang, status, filtered, count, separator, memory, serial, design] of expected) {
            assert.equal(await common.ChangeLang(lang, true), lang);
            const text = (key, params) => i18n.t(`Msg.FormPresentation.${key}`, params || {});
            const banner = resolveListPresentationHeader({
                menu: { Name: "Report" }, fields: [field], rows: Array(15).fill(row),
                presentationText: (key, _fallback, params) => text(key, params)
            });
            assert.equal(localizeTableTemplateValue(field, row, text), `<span style="color:green">${status}</span>`);
            assert.equal(banner.Metrics[0].Label, filtered);
            assert.equal(banner.Metrics[1].Label, count);
            assert.equal(banner.Metrics[1].DefaultValue, 15);
            assert.equal(text("dateRangeSeparator"), separator);
            assert.equal(metricShortLabel({ id: "memory.usedPercent" }, key => i18n.t(`Msg.FrameworkLabels.${key}`)), memory);
            assert.equal(i18n.t("Msg.SerialNo"), serial);
            assert.equal(i18n.t("Msg.DevDesign"), design);
            assert.equal(i18n.t("Msg.Add"), `Add-${lang}`);
        }
    }
    assert.deepEqual(calls, ["zh-CN", "vi", "en"]);
    assert.equal(saved.size, 3);
});

test("a legacy cache can override individual leaves without replacing groups or polluting later bundles", async () => {
    const { common, saved, i18n } = await languageSession(async () => ({ Code: 1, Data: { "Msg.Add": "Thêm" } }));
    const data = {
        Msg: { FormPresentation: { statusCompleted: "Đã xong" }, FrameworkLabels: { memory: "RAM" } },
        "Msg.FormPresentation.fieldTotal": "Cộng {label}",
        "Msg.FormPresentation.dateRangeSeparator": "Msg.FormPresentation.dateRangeSeparator",
        "Msg.FrameworkLabels": "Legacy",
        "Msg.__proto__.unsafe": "unsafe",
        "Msg.constructor.prototype.unsafe": "unsafe"
    };
    saved.set("Microi.LangBundle:v2:https://api.test:tenant:vi", JSON.stringify({ Data: data, Time: Date.now() }));
    await common.ChangeLang("vi-VN", true);
    assert.equal(i18n.t("Msg.FormPresentation.statusCompleted"), "Đã xong");
    assert.equal(i18n.t("Msg.FormPresentation.fieldTotal", { label: "SL" }), "Cộng SL");
    assert.equal(i18n.t("Msg.FormPresentation.dateRangeSeparator"), "đến");
    assert.equal(i18n.t("Msg.FrameworkLabels.memory"), "RAM");
    assert.equal(i18n.t("Msg.FrameworkLabels.systemDisk"), "Ổ hệ thống");
    assert.equal(i18n.getLocaleMessage("vi").Msg.unsafe, undefined);
    assert.equal({}.unsafe, undefined);
    await common.LoadLangBundle("vi", { force: true });
    assert.equal(i18n.t("Msg.FormPresentation.statusCompleted"), "Hoàn thành");
    assert.equal(i18n.t("Msg.FrameworkLabels.memory"), "Bộ nhớ");
    assert.equal(i18n.t("Msg.Add"), "Thêm");
    assert.equal(common.ApplyLangBundle("vi", { "Msg.Add": "", "Msg.FormPresentation": "invalid" }), false);
    assert.equal(i18n.t("Msg.Add"), "Thêm");
});

test("an older language request resolving last cannot switch the active locale or leak into another locale", async () => {
    const pending = new Map();
    const { common, i18n } = await languageSession(({ data }) => new Promise(resolve => pending.set(data._Lang, resolve)));
    const first = common.ChangeLang("en-US", true);
    const last = common.ChangeLang("vn", true);
    pending.get("vi")({ Code: 1, Data: { "Msg.FormPresentation.statusCompleted": "Đã xong" } });
    assert.equal(await last, "vi");
    pending.get("en")({ Code: 1, Data: { "Msg.FormPresentation.statusCompleted": "Done" } });
    assert.equal(await first, null);
    assert.equal(common.GetCurrentLang(), "vi");
    assert.equal(i18n.t("Msg.FormPresentation.statusCompleted"), "Đã xong");
    assert.equal(i18n.getLocaleMessage("en").Msg.FormPresentation.statusCompleted, "Done");
});

test("expired legacy messages cannot poison a fresh response or the fallback for another language", async () => {
    const { common, saved, i18n } = await languageSession(async () => ({
        Code: 1, Data: { "Msg.Search": "Search again" }
    }));
    saved.set("Microi.LangBundle:v2:https://api.test:tenant:en", JSON.stringify({
        Time: 1, Data: { "Msg.FormPresentation": "old", "Msg.FrameworkLabels": "old", "Msg.Add": "previous" }
    }));
    await common.ChangeLang("en", true);
    assert.equal(i18n.t("Msg.Search"), "Search again");
    assert.equal(i18n.t("Msg.FormPresentation.statusCompleted"), "Completed");
    assert.equal(i18n.t("Msg.FrameworkLabels.memory"), "Memory");
    assert.equal(i18n.t("Msg.Add"), "Add");
    common.ApplyLangBundle("en", { "Msg.FormPresentation.statusCompleted": "Custom" });
    common.ApplyLangBundle("ja", { "Msg.Add": "追加" });
    assert.equal(i18n.getLocaleMessage("ja").Msg.FormPresentation.statusCompleted, "Completed");
});

test("page and print engine literal keys preserve dots in the original text", async () => {
    const { common, locale } = await languageSession();
    const source = "例如：{{metrics.count}}";
    locale.setI18nLocale("en");
    common.ApplyLangBundle("en", {
        Msg: { PageEngine: { literal: { [source]: "Page: {{metrics.count}}" } } },
        [`Msg.PrintEngine.literal.${source}`]: "Print: {{metrics.count}}"
    });
    assert.equal(locale.translateEngineLiteral("PageEngine", source), "Page: {{metrics.count}}");
    assert.equal(locale.translateEngineLiteral("PrintEngine", source), "Print: {{metrics.count}}");
    locale.setI18nLocale("zh-CN");
    assert.equal(locale.translateEngineLiteral("PageEngine", source), source);
});

test("the language bundle request sends the selected language in both the header and body", async () => {
    const { common, i18n, locale } = await languageSession();
    const source = await readFile(new URL("../src/utils/diy.common.js", import.meta.url), "utf8");
    const fragment = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
    const methods = fragment("    PostAsync: async function", "    Get: function")
        + fragment("    AttachLangParam: function", "    UseAxiosAll:");
    const sent = [];
    Object.assign(common, {
        GetDid: () => "test",
        IsNull: value => value == null || value === "",
        ApplyAuthorizationToken() {}, MarkAuthRequestToken() {}, IsTokenReplacedResult: () => false
    });
    Object.assign(common, vm.runInNewContext(`({${methods}})`, {
        ...locale, DiyCommon: common, withRequestTenant, getPortalFrame: () => null,
        LocalStorageManager: { get: () => "" }, reportApiServiceRecovered() {},
        axios: async request => {
            sent.push([request.headers.lang, request.data._Lang, request.headers.osclient]);
            return { headers: {}, data: { Code: 1, Data: { "Msg.Add": "Thêm" } } };
        }
    }));
    i18n.locale = "zh-CN";
    await common.ChangeLang("vi-VN", true);
    assert.deepEqual(sent, [["vi", "vi", "tenant"]]);
    assert.equal(i18n.t("Msg.Add"), "Thêm");
});
