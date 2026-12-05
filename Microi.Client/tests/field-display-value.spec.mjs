import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
    getFormFieldDisplayValue,
    getInferredFormBannerTagValue,
    getFormRecordDisplayTitle,
    hasFormBannerConfig
} from "../src/views/form-engine/field-display-value.js";

test("inferred Banner tags omit unresolved identifiers and retain known labels", () => {
    const id = "de8f1f6d-7339-41ab-9239-be5646c56a1a";
    const field = { Name: "Owner", Component: "Select", Config: { SelectLabel: "Name", SelectSaveField: "Id" } };
    assert.equal(getInferredFormBannerTagValue({ Owner: id }, field), "");
    assert.equal(getInferredFormBannerTagValue({ Owner: { Id: id, Name: "项目负责人" } }, field), "项目负责人");
    assert.equal(getInferredFormBannerTagValue({ Owner: "运营" }, field), "运营");
});

test("read-only rendering preserves code text and masks password-style fields", () => {
    const code = '[\n  {"value": 0}\n]';
    assert.equal(getFormFieldDisplayValue({ Code: code }, { Name: "Code", Component: "CodeEditor" }), code);
    const password = { Name: "Secret", Component: "Text", Config: { TextShowPassword: true } };
    const title = { Name: "Name", Component: "Text" };
    const row = { Secret: "sample-value", Name: "业务标题" };
    assert.equal(getFormFieldDisplayValue(row, password), "••••••");
    assert.equal(getFormFieldDisplayValue({}, password), "—");
    assert.equal(getFormRecordDisplayTitle(row, [], [password, title]), "业务标题");
});

test("standard view resolves stored option ids to labels", function () {
    const field = {
        Name: "Status",
        Component: "Select",
        Config: { SelectSaveField: "Id", SelectLabel: "Name" },
        Data: [
            { Id: "draft", Name: "草稿" },
            { Id: "approved", Name: "已审批" }
        ]
    };
    assert.equal(getFormFieldDisplayValue({ Status: "approved" }, field), "已审批");
    assert.equal(getFormFieldDisplayValue({ Status: '{"Id":"draft","Name":"草稿"}' }, field), "草稿");
});

test("只读详情按保存字段解析占位对象及历史 JSON 对象", function () {
    const field = {
        Name: "Category", Component: "Select",
        Config: { DataSource: "Sql", SelectSaveFormat: "Text", SelectSaveField: "Key", SelectLabel: "Value" },
        Data: [{ Key: "category-a", Value: "分类甲" }]
    };
    const form = { Category: { Key: "category-a", Value: "category-a" } };
    const before = JSON.stringify({ form, field });
    assert.equal(getFormFieldDisplayValue(form, field), "分类甲");
    assert.equal(getFormFieldDisplayValue({ Category: JSON.stringify(form.Category) }, field), "分类甲");
    assert.equal(JSON.stringify({ form, field }), before, "名称解析不能改写保存值或选项");
});

test("异步选项加载后详情和标题更新名称且保留原保存值", function () {
    const field = {
        Name: "Category", Component: "Select",
        Config: { SelectSaveField: "Key", SelectLabel: "Value" }, Data: []
    };
    const form = { Category: { Key: "category-a", Value: "category-a" } };
    assert.equal(getFormFieldDisplayValue(form, field), "category-a");
    field.Data = [{ Key: "category-a", Value: "分类甲" }];
    assert.equal(getFormFieldDisplayValue(form, field), "分类甲");
    assert.equal(getFormRecordDisplayTitle(form, [field], [field]), "分类甲");
    assert.equal(form.Category.Key, "category-a");
    assert.equal(form.Category.Value, "category-a");
});

test("当前选项名称优先于保存对象中的旧名称", function () {
    const field = {
        Name: "Category", Component: "Select",
        Config: { SelectSaveField: "Code", SelectLabel: "Title" },
        Data: [{ Code: "a", Title: "当前名称" }]
    };
    assert.equal(getFormFieldDisplayValue({ Category: { Code: "a", Title: "历史名称" } }, field), "当前名称");
});

test("占位对象只能按身份匹配选项不能借用另一选项的同名标签", function () {
    const field = {
        Name: "Category", Component: "Select",
        Config: { SelectSaveField: "Key", SelectLabel: "Value" },
        Data: [{ Key: "a", Value: "b" }, { Key: "b", Value: "分类乙" }]
    };
    assert.equal(getFormFieldDisplayValue({ Category: { Key: "b", Value: "b" } }, field), "分类乙");
    assert.equal(getFormFieldDisplayValue({ Category: { Key: "missing", Value: "b" } }, field), "b");
});

test("多选占位对象和数字零均可回显且未知值保持可见", function () {
    const field = {
        Name: "Category", Component: "MultipleSelect",
        Config: '{"SelectSaveField":"Key","SelectLabel":"Value"}',
        Data: [{ Key: "a", Value: "分类甲" }, { Key: 0, Value: "零类别" }]
    };
    const form = { Category: [{ Key: "a", Value: "a" }, { Key: 0, Value: 0 }, "missing"] };
    assert.equal(getFormFieldDisplayValue(form, field), "分类甲、零类别、missing");
});

test("选项不可用时保留已有名称和历史纯文本兼容", function () {
    const field = {
        Name: "Category", Component: "Select",
        Config: { SelectSaveField: "Key", SelectLabel: "Value" },
        Data: [{ Key: "a", Value: "分类甲" }]
    };
    assert.equal(getFormFieldDisplayValue({ Category: { Key: "removed", Value: "历史分类" } }, field), "历史分类");
    assert.equal(getFormFieldDisplayValue({ Category: "分类甲" }, field), "分类甲");
    field.Data = [];
    assert.equal(getFormFieldDisplayValue({ Category: { Key: "a", Value: "已知名称" } }, field), "已知名称");
});

test("standard view recursively resolves department and tree ids", function () {
    const field = {
        Name: "DeptId",
        Component: "Department",
        Config: {
            SelectSaveField: "Id",
            SelectLabel: "Name",
            Department: { EmitPath: false }
        },
        Data: [{
            Id: "root",
            Name: "集团",
            _Child: [{ Id: "rd", Name: "研发中心" }]
        }]
    };
    assert.equal(getFormFieldDisplayValue({ DeptId: "rd" }, field), "研发中心");
    assert.equal(getFormFieldDisplayValue({ DeptId: '["root","rd"]' }, field), "研发中心");
});

test("business translations and auxiliary labels take precedence over raw ids", function () {
    const field = { Name: "OwnerId", Component: "Select" };
    assert.equal(getFormFieldDisplayValue({ OwnerId: "u1", OwnerIdName: "张三" }, field), "张三");
    assert.equal(getFormFieldDisplayValue({ OwnerId: "u1", _BusinessTranslations: { OwnerId: "李四" } }, field), "李四");
});

test("empty values and banner compatibility remain deterministic", function () {
    assert.equal(getFormFieldDisplayValue({}, { Name: "Missing", Component: "Text" }), "—");
    assert.equal(hasFormBannerConfig({}), true);
    assert.equal(hasFormBannerConfig({ Visible: false, Title: "隐藏" }), false);
    assert.equal(hasFormBannerConfig({ TitleField: "OrderNo" }), true);
});

test("configured switch displays inherited null as enabled without changing other switches", function () {
    const inherited = {
        Name: "MqttEnable", Component: "Switch",
        Config: '{"Switch":{"NullValue":1,"ActiveText":"开启","InactiveText":"关闭"}}'
    };
    assert.equal(getFormFieldDisplayValue({ MqttEnable: null }, inherited), "开启");
    assert.equal(getFormFieldDisplayValue({}, inherited), "开启");
    assert.equal(getFormFieldDisplayValue({ MqttEnable: 0 }, inherited), "关闭");
    assert.equal(getFormFieldDisplayValue({ MqttEnable: 1 }, inherited), "开启");
    assert.equal(getFormFieldDisplayValue({ MqttEnable: null }, { Name: "MqttEnable", Component: "Switch" }), "—");
});

test("record heading follows query-column order and skips non-readable controls", function () {
    const fields = [
        { Id: "layout", Name: "Layout", Component: "CollapseGroup" },
        { Id: "cover", Name: "Cover", Component: "ImgUpload" },
        { Id: "name", Name: "ApiName", Component: "Text" },
        { Id: "status", Name: "Status", Component: "Select", Config: { SelectSaveField: "Id", SelectLabel: "Name" }, Data: [{ Id: "on", Name: "启用" }] }
    ];
    const configured = [{ Id: "layout" }, { Id: "cover" }, { Id: "name" }, { Id: "status" }];
    assert.equal(getFormRecordDisplayTitle({ ApiName: "平台登录事件", Status: "on" }, configured, fields), "平台登录事件");
    assert.equal(getFormRecordDisplayTitle({ ApiName: "", Status: "on" }, configured, fields), "启用");
});

test("record heading resolves option JSON labels and never exposes raw JSON", function () {
    const fields = [
        { Id: "status", Name: "Status", Component: "Select", Config: { SelectLabel: "Label", SelectSaveField: "Id" } },
        { Id: "fallback", Name: "Fallback", Component: "Text" }
    ];
    assert.equal(getFormRecordDisplayTitle(
        { Status: '{"Id":"approved","Label":"已审批"}', Fallback: "备用标题" },
        ["status", "fallback"],
        fields
    ), "已审批");
    assert.equal(getFormRecordDisplayTitle(
        { Status: '{"Id":"approved","Payload":{"x":1}}', Fallback: "备用标题" },
        ["status", "fallback"],
        fields
    ), "备用标题");
});

test("full form title consumes the shared readable-record resolver", async function () {
    const [dialogMixin, titleStyles] = await Promise.all([
        readFile(new URL("../src/views/form-engine/mixins/diy-form-full-dialog.mixin.js", import.meta.url), "utf8"),
        readFile(new URL("../src/views/form-engine/styles/diy-form-full.global.scss", import.meta.url), "utf8")
    ]);
    assert.match(dialogMixin, /getFormRecordDisplayTitle/u);
    assert.match(dialogMixin, /SysMenuModel\s*&&\s*self\.SysMenuModel\.SelectFields/u);
    assert.match(dialogMixin, /recordTitle\s*\|\|\s*tableTitle/u);
    assert.match(titleStyles, /\.diy-form-dialog-title__heading\s*>\s*span\s*\{[\s\S]*text-overflow:\s*ellipsis;[\s\S]*white-space:\s*nowrap;/u);
});

test("empty option objects are rendered as empty text", function () {
    const field = { Name: "Category", Component: "Select", Config: {} };
    assert.equal(getFormFieldDisplayValue({ Category: {} }, field, { emptyText: "" }), "");
    assert.equal(getFormFieldDisplayValue({ Category: "{}" }, field, { emptyText: "" }), "");
});

test("option objects still expose their user-facing label", function () {
    const field = { Name: "Category", Component: "Select", Config: {} };
    assert.equal(getFormFieldDisplayValue({ Category: { Value: "A", Label: "分类A" } }, field, { emptyText: "" }), "分类A");
});

test("empty option objects cannot leak into a form title", function () {
    const fields = [
        { Name: "Category", Component: "Select", Config: {} },
        { Name: "Name", Component: "Text", Config: {} }
    ];
    assert.equal(getFormRecordDisplayTitle({ Category: {}, Name: "文档1" }, fields, fields), "文档1");
});

test("record headings skip primary ids, opaque identifiers and numeric fields in column order", () => {
    const fields = [
        { Name: "Id", Component: "Text" },
        { Name: "Opaque", Component: "Text" },
        { Name: "Amount", Component: "NumberText", Type: "decimal(18,2)" },
        { Name: "Counter", Component: "Text", Type: "int" },
        { Name: "BusinessTitle", Component: "Text" }
    ];
    const row = { Id: "ordinary-primary-key", Opaque: "01JZ75H0P4ZC99VKV7ZP9Y0XWE", Amount: 600, Counter: 2, BusinessTitle: "项目甲" };
    assert.equal(getFormRecordDisplayTitle(row, fields, fields), "项目甲");
    assert.equal(getFormRecordDisplayTitle({ ...row, Opaque: "aeb91a55-9c0e-47e0-94df-a908791c7a80" }, fields, fields), "项目甲");
});

test("unresolved dropdown storage keys cannot become record headings, but labels remain readable", () => {
    const fields = [{ Name: "OwnerId", Component: "Select", Config: { SelectSaveField: "Id", SelectLabel: "Name" } }, { Name: "Title", Component: "Text" }];
    assert.equal(getFormRecordDisplayTitle({ OwnerId: "owner-key", Title: "项目乙" }, fields, fields), "项目乙");
    assert.equal(getFormRecordDisplayTitle({ OwnerId: "owner-key", OwnerIdName: "张三", Title: "项目乙" }, fields, fields), "张三");
    assert.equal(getFormRecordDisplayTitle({ OwnerId: { Id: "owner-key", Name: "李四" }, Title: "项目乙" }, fields, fields), "李四");
    assert.equal(getFormRecordDisplayTitle({ OwnerId: "owner-key", OwnerIdName: "owner-key", Title: "项目乙" }, fields, fields), "项目乙");
    assert.equal(getFormRecordDisplayTitle({ OwnerId: { Id: "owner-key", Name: "owner-key" }, Title: "项目乙" }, fields, fields), "项目乙");
});

test("record headings preserve visible fallback order and never borrow hidden field values", () => {
    const fields = [{ Name: "Id", Component: "Text" }, { Name: "Secret", Component: "Text", _baseIsShow: false }, { Name: "BusinessName", Component: "Text" }];
    assert.equal(getFormRecordDisplayTitle({ Id: "opaque-key", Secret: "不应显示", BusinessName: "项目丙" }, ["Id"], fields), "项目丙");
});

test("record headings reject numeric text and opaque fallback values without modifying the row", () => {
    const fields = [{ Name: "Reference", Component: "Text" }, { Name: "Name", Component: "Text" }];
    const row = Object.freeze({ Reference: "1200", Name: "" });
    assert.equal(getFormRecordDisplayTitle(row, fields, fields), "");
    assert.equal(getFormRecordDisplayTitle({ Reference: "f6f27c40473d4cf2a4ff8657f03fd142" }, fields, fields), "");
});
