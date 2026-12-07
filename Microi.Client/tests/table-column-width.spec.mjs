import assert from "node:assert/strict";
import test from "node:test";
import diyTableUiMixin from "../src/views/form-engine/mixins/diy-table-ui.mixin.js";

const field = { Id: "field-1", Name: "BatchNo", TableId: "table-1", TableWidth: 127 };
const routes = {
    FormEngine: { GetFormData: "read", UptFormData: "update", UptFormDataByWhere: "compare-and-update" }
};

function fixture(menu, formField = field) {
    const current = structuredClone({ ...menu, Id: "menu-1" });
    const storedField = { ...formField };
    const requests = [];
    const tips = [];
    const context = {
        GetCurrentUser: { _IsAdmin: true },
        diyStore: { IsPhoneView: false },
        SysMenuId: current.Id,
        TableId: field.TableId,
        SysMenuModel: { ...current, SelectFields: JSON.parse(current.SelectFields || "[]") },
        DiyFieldList: [{ ...formField }],
        _colMenuField: { ...formField },
        columnMenuColumn: { width: 236, realWidth: 236 },
        columnMenuIsAudit: false,
        DiyApi: routes,
        DiyCommon: {
            Tips: (message, success) => tips.push({ message, success }),
            Result: result => result.Code === 1,
            PostAsync: async ({ url, data }) => {
                requests.push({ url, data });
                const row = data.FormEngineKey === "sys_menu" ? current : storedField;
                if (url === "read") return { Code: 1, Data: { ...row } };
                if (url === "compare-and-update") {
                    if (data._Where.some(([key, , expected]) => (row[key] ?? null) !== expected)) {
                        return { Code: 1, DataCount: 0 };
                    }
                    Object.assign(row, data._RowModel);
                }
                if (url === "update") row.TableWidth = data.TableWidth;
                return { Code: 1, DataCount: 1 };
            }
        },
        hideColHeaderMenu() {}
    };
    for (const [name, method] of Object.entries(diyTableUiMixin.methods)) {
        if (!context[name]) context[name] = method.bind(context);
    }
    return { context, current, storedField, requests, tips };
}

test("saving a grouped composite column persists the active view width and retains other configuration", async () => {
    const schema = {
        Extension: { Enabled: true },
        Views: [
            { Scene: "List", Device: "All", Layout: { List: { Columns: [{ Field: "BatchNo", MinWidth: 200 }] } } },
            { scene: "list", device: "pc", layout: { list: { columns: [
                { field: "BatchAlias", minWidth: 180, Extra: "keep", Lines: ["LineNo"] },
                { Field: "Other", MinWidth: 160 }
            ] } } },
            { Scene: "Card", Device: "Mobile", Layout: { Card: { TitleField: "BatchNo" } } }
        ]
    };
    const { context, current, storedField, requests, tips } = fixture(
        { ViewSchema: JSON.stringify(schema), ViewConfigVersion: 26 },
        { ...field, AsName: "BatchAlias" }
    );
    await context.colMenuSaveWidth();

    schema.Views[1].layout.list.columns[0].minWidth = 236;
    assert.deepEqual(JSON.parse(current.ViewSchema), schema);
    assert.equal(current.ViewConfigVersion, 27);
    assert.equal(storedField.TableWidth, 127);
    assert.deepEqual(requests.map(request => request.url), ["read", "compare-and-update", "read"]);
    assert.equal(tips.at(-1).success, true);
});

test("ordinary columns keep saving to the field and require a real rendered width", async () => {
    const { context, storedField, requests, tips } = fixture({});
    context.columnMenuColumn = {};
    await context.colMenuSaveWidth();
    assert.equal(requests.length, 0);
    assert.equal(tips.at(-1).success, false);

    context.columnMenuColumn = { width: 212 };
    await context.colMenuSaveWidth();
    assert.equal(storedField.TableWidth, 212);
    assert.equal(context.DiyFieldList[0].TableWidth, 212);
    assert.deepEqual(requests.map(request => request.url), ["read", "update", "read"]);
    assert.equal(tips.at(-1).success, true);
});

test("a legacy module column snapshot saves locally to the menu without changing shared fields", async () => {
    const selection = [{ Id: field.Id, Name: field.Name, TableWidth: 150, Extension: { label: "keep" } }];
    const { context, current, storedField, tips } = fixture({ SelectFields: JSON.stringify(selection) });
    await context.colMenuSaveWidth();

    selection[0].TableWidth = 236;
    assert.deepEqual(JSON.parse(current.SelectFields), selection);
    assert.equal(current.ViewConfigVersion, 1);
    assert.equal(storedField.TableWidth, 127);
    assert.equal(tips.at(-1).success, true);
});

test("a concurrent module configuration change rejects the stale write without mutating the field", async () => {
    const { context, current, storedField, requests, tips } = fixture({
        SelectFields: JSON.stringify([{ Id: field.Id, TableWidth: 150 }]), ViewConfigVersion: 10
    });
    const post = context.DiyCommon.PostAsync;
    context.DiyCommon.PostAsync = request => {
        if (request.url === "compare-and-update") current.ViewConfigVersion = 11;
        return post(request);
    };
    await context.colMenuSaveWidth();

    assert.equal(JSON.parse(current.SelectFields)[0].TableWidth, 150);
    assert.equal(storedField.TableWidth, 127);
    assert.deepEqual(requests.map(request => request.url), ["read", "compare-and-update"]);
    assert.equal(tips.at(-1).success, false);
});
