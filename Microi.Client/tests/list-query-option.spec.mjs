import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { readListQueryOption } from "../src/views/form-engine/utils/table-presentation-query.js";
import { appendWhereList, buildSearchWhere, normalizeMixedWhereList } from "../src/views/form-engine/utils/diy-table-where.js";

const option = {
    Label: "任务时效",
    Placeholder: "全部时效",
    ApiEngineKey: "task-timeliness-query",
    Options: [{ Value: "overdue", Label: "超时" }, { Value: "onTime", Label: "未超时" }]
};

test("计算条件兼容对象和 JSON 并限制接口为当前租户的接口引擎 Key", () => {
    const config = { Views: [], ListQueryOption: option };
    assert.deepEqual(readListQueryOption(config), option);
    assert.deepEqual(readListQueryOption(JSON.stringify(config)), option);
    for (const key of ["https://other.example/data", "../data", "task?OsClient=other", ""]) {
        assert.equal(readListQueryOption({ ListQueryOption: { ...option, ApiEngineKey: key } }), null);
    }
    assert.equal(readListQueryOption("{bad"), null);
    assert.equal(readListQueryOption({ Views: [] }), null);
    const withExport = { ...option, ExportApiEngineKey: "task-timeliness-query" };
    assert.deepEqual(readListQueryOption({ ListQueryOption: withExport }), withExport);
    assert.deepEqual(readListQueryOption({ ListQueryOption: { ...withExport, ExportApiEngineKey: "https://other.example/data" } }), option);
});

test("更多搜索从第一页刷新，选中时合并当前菜单和已有条件，标准导出不会忽略该条件", () => {
    const source = (file) => readFileSync(new URL("../src/views/form-engine/" + file, import.meta.url), "utf8");
    const table = source("diy-table.vue");
    assert.match(table, /search-more-group[\s\S]+v-model="ListQueryOptionValue"[\s\S]+@change="GetDiyTableRow\(\{ _PageIndex: 1 \}\)"/);
    const data = source("mixins/diy-table-data.mixin.js");
    assert.match(data, /if \(self.ActiveListQueryOption\) \{[\s\S]+param\._SysMenuId = self.SysMenuId;[\s\S]+param\.ListQueryOption = self.ListQueryOptionValue;/);
    const operations = source("mixins/diy-table-operations.mixin.js");
    assert.match(operations, /InitSearch\(\) \{[\s\S]+self.ListQueryOptionValue = ""/);
    assert.match(operations, /ExportDiyTableRow\(btn\) \{[\s\S]+if \(activeOption && !optionExportKey\)[\s\S]+清除/);
});

test("计算条件的导出携带时效和现有筛选，清除后继续走标准导出", async () => {
    const source = readFileSync(new URL("../src/views/form-engine/mixins/diy-table-operations.mixin.js", import.meta.url), "utf8");
    const scripts = source.replace(/^import[\s\S]*?from ["'][^"']+["'];\s*/gm, "").replace("export default", "mixin =");
    const sandbox = { appendWhereList, buildSearchWhere, normalizeMixedWhereList };
    vm.runInNewContext(scripts, sandbox);
    const dates = { YujiSHSJ: ["2026-11-01", "2026-11-30"] };
    const calls = [];
    const table = {
        DiyCommon: {
            IsNull: (value) => value == null || value === "",
            GetApiBase: () => "https://tenant.example/",
            FormExportFileV2: async (url, payload, _callback, _name, type) => calls.push({ url, payload, type })
        },
        SysMenuModel: { Name: "售后任务", ModuleEngineKey: "tasks" },
        diyStore: { OsClient: "tenant" },
        SysMenuId: "task-menu",
        TableId: "task-table",
        GetCurrentUser: { Id: "employee" },
        SearchModel: { KehuMC: "客户" },
        SearchDateTime: dates,
        SearchWhere: [{ Name: "Leixing", Type: "=", Value: "维修" }],
        Where: [["ShifouZQXSH", "=", 1]],
        Keyword: "维修",
        SearchCheckbox: {},
        SearchEqual: {},
        ListQueryOptionValue: "overdue",
        ActiveListQueryOption: { ...option, ExportApiEngineKey: "task-timeliness-query" },
        ApplyTableChildAuthContext() {},
        applyTableOrderParams(payload) { payload._OrderBys = { FinishTime: "DESC" }; },
        cloneWhereItem: (value) => structuredClone(value),
        cloneWhereList: (value) => structuredClone(value)
    };
    const run = () => sandbox.mixin.methods.ExportDiyTableRow.call(table);
    await run();
    assert.equal(calls[0].url, "https://tenant.example/apiengine/task-timeliness-query");
    const { payload } = calls[0];
    assert.equal(payload.ListQueryOption, "overdue");
    assert.equal(payload.ListQueryDownload, true);
    assert.equal(payload._SysMenuId, "task-menu");
    assert.equal(payload._Keyword, "维修");
    assert.equal(payload._SearchDateTime, dates);
    assert.equal(payload._OrderBys.FinishTime, "DESC");
    assert.ok(JSON.stringify(payload._Where).includes("维修") && JSON.stringify(payload._Where).includes("ShifouZQXSH"));
    assert.equal(payload._PageSize, undefined);
    assert.equal(calls[0].type, "json");
    table.ActiveListQueryOption = null;
    await run();
    assert.match(calls[1].url, /\/api\/FormEngine\/ExportDiyTableRow$/);
    assert.equal(calls[1].payload.ListQueryOption, undefined);
    assert.equal(table.BtnExportLoading, false);
});
