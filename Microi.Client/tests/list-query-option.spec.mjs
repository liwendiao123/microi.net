import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "@babel/parser";
import { parse as parseSfc } from "@vue/compiler-sfc";
import _u from "underscore";
import { createRenderer } from "vue";
import { standardFormMetadataContext } from "../src/views/form-engine/form-metadata-cache.js";
import tableState from "../src/views/form-engine/mixins/diy-table-state.mixin.js";
import * as queryTarget from "../src/views/form-engine/utils/diy-table-query-target.js";
import * as where from "../src/views/form-engine/utils/diy-table-where.js";
import { appendPresentationSelectFields, readListQueryOption } from "../src/views/form-engine/utils/table-presentation-query.js";

const source = (file) => readFileSync(new URL("../src/views/form-engine/" + file, import.meta.url), "utf8");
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
    const table = source("diy-table.vue");
    assert.ok(/search-more-group[\s\S]+v-model="ListQueryOptionValue"[\s\S]+@change="GetDiyTableRow\(\{ _PageIndex: 1 \}\)"/.test(table),
        "更多搜索应绑定计算条件，并在修改后从第一页刷新");
    const data = source("mixins/diy-table-data.mixin.js");
    assert.match(data, /if \(self.ActiveListQueryOption\) \{[\s\S]+param\._SysMenuId = self.SysMenuId;[\s\S]+param\.ListQueryOption = self.ListQueryOptionValue;/);
    const operations = source("mixins/diy-table-operations.mixin.js");
    assert.match(operations, /InitSearch\(\) \{[\s\S]+self.ListQueryOptionValue = ""/);
    assert.match(operations, /ExportDiyTableRow\(btn\) \{[\s\S]+if \(activeOption && !optionExportKey\)[\s\S]+清除/);
});

function readComponentMethods(script, section, names, dependencies) {
    const ast = parse(script, { sourceType: "module" });
    const component = ast.program.body.find(node => node.type === "ExportDefaultDeclaration").declaration;
    const properties = component.properties.find(node => node.key?.name === section).value.properties;
    const methods = names.map((name) => {
        const method = properties.find(node => node.key?.name === name);
        assert.ok(method, `列表组件应注册 ${name}`);
        return script.slice(method.start, method.end);
    });
    return new Function(...Object.keys(dependencies), `return ({${methods.join(",")}});`)(...Object.values(dependencies));
}

test("Vue 实例读取空条件后选择、清空，列表和导出使用同一计算条件", async () => {
    const script = parseSfc(source("diy-table.vue")).descriptor.script.content;
    const computed = readComponentMethods(script, "computed", ["ListQueryOption", "ActiveListQueryOption"], { readListQueryOption });
    const listMethods = readComponentMethods(source("mixins/diy-table-data.mixin.js"), "methods",
        ["GetDiyTableRow", "GetListFormMetadataContext", "cloneWhereItem", "cloneWhereList", "composeTableWhere"],
        { _u, ...queryTarget, ...where, appendPresentationSelectFields, standardFormMetadataContext });
    const exportMethods = readComponentMethods(source("mixins/diy-table-operations.mixin.js"), "methods", ["ExportDiyTableRow"], where);
    const dates = { YujiSHSJ: ["2026-11-01", "2026-11-30"] };
    const queries = [];
    const exports = [];
    const notices = [];
    const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} });
    const app = renderer.createApp({
        // 使用真实 data() 和计算属性。不能用普通对象手工赋 ActiveListQueryOption，
        // 否则首次读取为空后缺少响应式依赖时，测试仍会把筛选误判为成功。
        mixins: [{ data: tableState.data }],
        data: () => ({
            DiyCommon: {
                IsNull: (value) => value == null || value === "",
                GetApiBase: () => "https://tenant.example",
                GetOsClient: () => "tenant",
                GetCurrentLang: () => "zh-CN",
                Post: ({ url, data, dataType, signal }) => queries.push({ url, payload: data, type: dataType, signal }),
                FormExportFileV2: async (url, payload, _callback, _name, type) => exports.push({ url, payload, type }),
                Tips: (message) => notices.push(message)
            },
            DiyApi: { GetDiyTableRow: "/api/FormEngine/GetDiyTableRow" },
            SysMenuModel: { Name: "售后任务", ModuleEngineKey: "tasks",
                ViewSchema: { ListQueryOption: { ...option, ExportApiEngineKey: "task-timeliness-export" } } },
            diyStore: { OsClient: "tenant", IsPhoneView: false, Token: "fixture-session" },
            CurrentDiyTableModel: { Name: "diy_tasks" },
            SysMenuId: "task-menu",
            TableId: "task-table",
            GetCurrentUser: { Id: "employee" },
            SearchModel: { KehuMC: "客户" },
            SearchDateTime: dates,
            SearchWhere: [{ Name: "Leixing", Type: "=", Value: "维修" }],
            Where: [["ShifouZQXSH", "=", 1]],
            Keyword: "维修",
            DiyTableRowPageIndex: 3
        }),
        computed,
        methods: {
            ...listMethods, ...exportMethods,
            IsTableChild: () => false,
            ApplyTableChildAuthContext() {},
            applyTableOrderParams(payload) { payload._OrderBys = { FinishTime: "DESC" }; }
        },
        render: () => null
    });
    app.config.globalProperties.$route = { query: {} };
    const table = app.mount({});
    try {
        assert.equal(table.ActiveListQueryOption, null);
        // 调用同一个上下文入口，覆盖启用列表预取后的普通请求及自定义查询切换。
        assert.equal(table.GetListFormMetadataContext()?.menuId, "task-menu");
        table.GetDiyTableRow({});
        assert.equal(queries[0].url, "/api/FormEngine/GetTableData-tasks");
        assert.equal(queries[0].payload._PageIndex, 3);
        await table.ExportDiyTableRow();
        assert.match(exports[0].url, /\/api\/FormEngine\/ExportDiyTableRow$/);

        // 真实 v-model 将所选值赋给组件，随后 change 回调立即加载第一页。
        table.ListQueryOptionValue = "overdue";
        assert.equal(table.ActiveListQueryOption?.ApiEngineKey, "task-timeliness-query");
        table.GetDiyTableRow({ _PageIndex: 1 });
        assert.equal(queries[0].signal.aborted, true);
        assert.equal(queries[1].url, "/apiengine/task-timeliness-query");
        assert.equal(queries[1].payload._PageIndex, 1);
        assert.equal(queries[1].payload.ListQueryDownload, undefined);
        await table.ExportDiyTableRow();
        assert.equal(exports[1].url, "https://tenant.example/apiengine/task-timeliness-export");
        assert.equal(exports[1].payload.ListQueryDownload, true);
        assert.equal(exports[1].payload._PageSize, undefined);
        for (const { payload, type } of [queries[1], exports[1]]) {
            assert.equal(payload.ListQueryOption, "overdue");
            assert.equal(payload._SysMenuId, "task-menu");
            assert.equal(payload._Keyword, "维修");
            assert.deepEqual(payload._SearchDateTime, dates);
            assert.equal(payload._OrderBys.FinishTime, "DESC");
            assert.ok(JSON.stringify(payload._Where).includes("维修") && JSON.stringify(payload._Where).includes("ShifouZQXSH"));
            assert.equal(type, "json");
        }

        table.SysMenuModel.ViewSchema.ListQueryOption = option;
        await table.ExportDiyTableRow();
        assert.equal(exports.length, 2, "筛选没有专用导出接口时不能退回未筛选导出");
        assert.match(notices[0], /请先清除.*筛选再导出/);

        table.ListQueryOptionValue = "";
        assert.equal(table.ActiveListQueryOption, null);
        table.GetDiyTableRow({ _PageIndex: 1 });
        await table.ExportDiyTableRow();
        assert.equal(queries[1].signal.aborted, true);
        assert.equal(queries[2].url, "/api/FormEngine/GetTableData-tasks");
        assert.match(exports[2].url, /\/api\/FormEngine\/ExportDiyTableRow$/);
        for (const { payload } of [queries[2], exports[2]]) assert.equal(payload.ListQueryOption, undefined);
        assert.equal(table.BtnExportLoading, false);
    } finally {
        app.unmount();
    }
});
