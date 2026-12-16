import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
    getPageTabFilterWhere,
    getVisiblePageTabs,
    resolveInitialPageTab
} from "../src/views/form-engine/mixins/page-tab-runtime.js";
import { canShowMenuButton, resolveV8ButtonVisibility, runV8ButtonVisibilityCode } from "../src/utils/v8-button-visibility.js";
import { normalizeNotShowFields } from "../src/views/form-engine/utils/not-show-fields.js";

const schemaSource = readFileSync(new URL("../src/views/form-engine/mixins/diy-table-schema.mixin.js", import.meta.url), "utf8");
const schema = new Function("getVisiblePageTabs", "resolveInitialPageTab", "normalizeNotShowFields",
    schemaSource.replace(/import\s+[\s\S]*?\s+from\s+["'][^"']+["'];/g, "").replace("export default", "return")
)(getVisiblePageTabs, resolveInitialPageTab, normalizeNotShowFields);
const actionsSource = readFileSync(new URL("../src/views/form-engine/mixins/diy-table-actions.mixin.js", import.meta.url), "utf8");
const actions = new Function("getPageTabFilterWhere", "canShowMenuButton", "resolveV8ButtonVisibility", "runV8ButtonVisibilityCode", "_u",
    actionsSource.replace(/import\s+[\s\S]*?\s+from\s+["'][^"']+["'];/g, "").replace("export default", "return")
)(getPageTabFilterWhere, canShowMenuButton, resolveV8ButtonVisibility, runV8ButtonVisibilityCode, {});

function setupMenuContext(query = {}) {
    const executed = [];
    const context = {
        $route: { query },
        diyStore: { IsPhoneView: false },
        DiyCommon: { ForConvertSysMenu() {}, IsNull: value => value == null || value === "" },
        SysMenuId: "host",
        TableId: "first-table",
        HandlerBtns(items) {
            for (const tab of items || []) if (tab.IsVisible === undefined) tab.IsVisible = true;
        },
        ApplyPageTab: actions.methods.ApplyPageTab,
        HasBatchSelectMoreBtns: () => false,
        IsTableChild: () => false,
        GetPageTabTargetSysMenuId: tab => tab.TargetSysMenuId,
        RunPageTabV8Code: async code => { executed.push(code); }
    };
    const load = (PageTabs, options) => schema.methods.GetSysMenuModelAfter.call(context, { Data: { PageTabs } }, options);
    return { context, executed, load };
}

const tabs = [
    { Id: "all", Name: "全部", IsVisible: false },
    { Id: "pending", Name: "未审核", IsVisible: true },
    { Id: "approved", Name: "已审核", IsVisible: true }
];

test("ordinary users select the first authorized PageTab instead of the first configured PageTab", () => {
    assert.deepEqual(getVisiblePageTabs(tabs).map((tab) => tab.Id), ["pending", "approved"]);
    assert.equal(resolveInitialPageTab(tabs)?.Id, "pending");
});

test("a visible PageTab from the URL is selected", () => {
    assert.equal(resolveInitialPageTab(tabs, { queryTab: "已审核" })?.Id, "approved");
});

test("a hidden PageTab from the URL is ignored", () => {
    assert.equal(resolveInitialPageTab(tabs, { queryTab: "全部" })?.Id, "pending");
});

test("an existing selection is preserved only while it remains visible", () => {
    assert.equal(resolveInitialPageTab(tabs, { currentTabId: "approved" })?.Id, "approved");
    assert.equal(resolveInitialPageTab(tabs, { currentTabId: "all" })?.Id, "pending");
});

test("zero authorized PageTabs returns a safe empty selection", () => {
    const hiddenTabs = tabs.map((tab) => ({ ...tab, IsVisible: false }));
    assert.equal(resolveInitialPageTab(hiddenTabs), null);
});

test("the standard list uses the design order for display and initial V8 despite old Sort values", async () => {
    const { context, executed, load } = setupMenuContext();
    const saved = [
        { Id: "all", Name: "全部", Sort: "3", V8Code: "all" },
        null,
        { Id: "daily", Name: "每日派工", Sort: 0, V8Code: "daily", TargetSysMenuId: "target" },
        { Id: "hidden", Name: "无权限", Sort: -1, IsVisible: false, V8Code: "hidden" }
    ];

    assert.equal((await load(saved, { EstablishPageTabHost: true })).PageTabModel.Id, "all");
    assert.deepEqual(context.SysMenuModel.PageTabs.map(tab => tab.Id), ["all", "daily", "hidden"]);
    assert.deepEqual(executed, ["all"]);
    assert.equal(saved[0].Id, "all");

    context.SysMenuId = "target";
    await load([{ Id: "target-local", Name: "不参与入口排序" }], { PageTabName: "每日派工" });
    assert.equal(context.SysMenuModel.PageTabs, context.PageTabHostTabs);
    assert.deepEqual(getVisiblePageTabs(context.SysMenuModel.PageTabs).map(tab => tab.Id), ["all", "daily"]);
    assert.equal(context.TableRowListActiveTab, "daily");
    assert.deepEqual(executed, ["all", "daily"]);
});

test("clearing PageTabs clears the active tab and leaves no synthetic tab to render", async () => {
    const { context, load } = setupMenuContext({ Tab: "已审核" });
    await load(structuredClone(tabs));
    assert.equal(context.CurrentTableRowListActiveTab.Id, "approved");
    assert.equal((await load(null)).PageTabModel, null);
    assert.deepEqual(context.SysMenuModel.PageTabs, []);
    assert.deepEqual(context.CurrentTableRowListActiveTab, {});
    assert.equal(context.TableRowListActiveTab, "none");
});

test("read-only filter tabs inherit menu access and preserve scripted button and target permissions", async () => {
    const { context, executed, load } = setupMenuContext({ Tab: "我的待办" });
    const filters = [];
    Object.assign(context, {
        HandlerBtns: actions.methods.HandlerBtns,
        LimitMoreBtn: actions.methods.LimitMoreBtn,
        GetCurrentUser: { Id: "staff", _RoleLimits: [{ FkId: "host", Type: "Menu", Permission: ["Read"] }] },
        SetV8DefaultValue(v8) { v8.ClientType = "PC"; },
        SearchSetFunc(where) { filters.push(where); }
    });
    context.DiyCommon.InitV8CodeSync = () => ({});
    const configured = [
        { Id: "all", Name: "全部有权", FilterWhere: [] },
        { Id: "todo", Name: "我的待办", FilterWhere: [["AssigneeId", "=", "$CurrentUser.Id$"]], V8Code: "legacy" },
        { Id: "mobile", Name: "移动端", FilterWhere: [], V8CodeShow: "return V8.ClientType !== 'PC';" },
        { Id: "cross", Name: "关联模块", TargetSysMenuId: "other-module", FilterWhere: [] },
        { Id: "scripted", Name: "脚本页签", V8Code: "scripted" }
    ];
    assert.equal((await load(configured)).PageTabModel.Id, "todo");
    assert.deepEqual(getVisiblePageTabs(context.SysMenuModel.PageTabs).map(tab => tab.Id), ["all", "todo"]);
    assert.deepEqual(filters, [[["AssigneeId", "=", "staff"]]]);
    assert.deepEqual(executed, []);
    assert.equal(configured[1].FilterWhere[0][2], "$CurrentUser.Id$");
    assert.equal(context.LimitMoreBtn(configured[0], {}, {}), false);

    context.$route.query.Tab = "关联模块";
    assert.equal((await load(configured)).PageTabModel.Id, "todo");
    assert.deepEqual(executed, []);
    await context.ApplyPageTab(configured[0]);
    assert.deepEqual(filters.at(-1), []);
});

test("a personal filter selects no records when the login identity is missing", () => {
    const tab = { FilterWhere: [["AssigneeId", "=", "$CurrentUser.Id$"]] };
    assert.deepEqual(getPageTabFilterWhere(tab), [["AND", "Id", "=", "__no_logged_in_user__"]]);
});
