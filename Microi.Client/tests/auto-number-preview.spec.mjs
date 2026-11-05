import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse, compileTemplate } from "@vue/compiler-sfc";
import { createRenderer, nextTick, reactive } from "vue";
import { buildAutoNumberPreviewRequest, getAutoNumberConfigurationError, readAutoNumberPreviewValue } from "../src/views/form-engine/auto-number-preview.js";

const field = { Id: "number", Name: "ProjectNo", Type: "varchar(50)", Config: { AutoNumberFixed: "P", AutoNumberLength: 4, AutoNumberFields: ["customer"] } };
const context = { field, fields: [{ Id: "customer", Name: "CustomerId" }], form: { ProjectNo: 0, CustomerId: "customer-A", Secret: "must-not-send" }, table: { Name: "Project" }, sysMenuId: "menu", formMode: "Add", ready: true };

test("AutoNumber preview sends only dependent fields and current form authority context", () => {
    const request = buildAutoNumberPreviewRequest(context);
    assert.deepEqual(request, { FormEngineKey: "Project", _SysMenuId: "menu", FieldIds: ["number"], _FormData: { CustomerId: "customer-A" } });
    assert.equal(context.form.ProjectNo, 0);
    assert.equal(Object.hasOwn(request, "Config"), false);
    assert.equal(buildAutoNumberPreviewRequest({ ...context, fields: [{ Id: "customer", Name: "CustomerId", AsName: "CustomerAlias" }] })._FormData.CustomerId, "customer-A");
});

test("existing records, designer, incomplete authority and int-prefix mismatch cannot fake a preview", () => {
    for (const change of [{ formMode: "Edit" }, { loadMode: "Design" }, { ready: false }, { sysMenuId: "" }, { form: { ProjectNo: "P0099" } }, { field: { ...field, Type: "int" } }]) {
        assert.equal(buildAutoNumberPreviewRequest({ ...context, ...change }), null);
    }
    assert.match(getAutoNumberConfigurationError({ ...field, Type: "int" }), /数值字段.*varchar/);
    assert.equal(getAutoNumberConfigurationError(field), "");
    assert.ok(getAutoNumberConfigurationError({ ...field, Type: "int", Config: { AutoNumberFixed: "", AutoNumberLength: 4 } }));
    assert.equal(getAutoNumberConfigurationError({ ...field, Type: "int", Config: { AutoNumberFixed: "", AutoNumberLength: 1 } }), "");
});

test("only explicit server estimate without reservation may be displayed", () => {
    const response = { Code: 1, Data: { Values: { number: "P0080" }, IsEstimate: true, Reserved: false } };
    assert.equal(readAutoNumberPreviewValue(JSON.stringify(response), "number"), "P0080");
    for (const response of [{ Code: 0 }, { Code: 1001 }, { Code: 1, Data: { Values: { number: "P0080" }, Reserved: true, IsEstimate: true } }, { Code: 1, Data: { Values: { number: "P0080" } } }, "invalid-json"]) {
        assert.equal(readAutoNumberPreviewValue(response, "number"), "");
    }
});

test("runtime estimate remains display-only and stops late updates after unmount", () => {
    const filename = new URL("../src/views/form-engine/diy-field-component/diy-autonumber.vue", import.meta.url);
    const source = readFileSync(filename, "utf8");
    const descriptor = parse(source).descriptor;
    const result = compileTemplate({ source: descriptor.template.content, filename: filename.pathname, id: "auto-preview" });
    assert.deepEqual(result.errors, []);
    assert.ok(descriptor.template.content.includes(':model-value="AutoNumberDisplayValue"'));
    assert.ok(descriptor.template.content.includes('预计'));
    assert.ok(source.includes('PreviewAutoNumbers'));
    assert.ok(source.includes('AutoNumberPreviewDisposed'));
});

test("real Vue lifecycle applies a preview without mutating the form and rejects stale/unmounted responses", async () => {
    const filename = new URL("../src/views/form-engine/diy-field-component/diy-autonumber.vue", import.meta.url);
    const script = parse(readFileSync(filename, "utf8")).descriptor.script.content.replace(/^import .*;\s*$/gm, "").replace("export default", "return");
    const component = new Function("_", "WarningFilled", "buildAutoNumberPreviewRequest", "getAutoNumberConfigurationError", "readAutoNumberPreviewValue", script)({}, {}, buildAutoNumberPreviewRequest, getAutoNumberConfigurationError, readAutoNumberPreviewValue);
    component.render = () => null;
    const renderer = createRenderer({
        createComment: () => ({}), createText: text => ({ text }), createElement: () => ({}),
        insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null,
        setText() {}, setElementText() {}, patchProp() {}
    });
    const form = reactive({ ...context.form });
    const calls = [];
    let resolveResponse;
    const app = renderer.createApp(component, { field, DiyFieldList: context.fields, FormDiyTableModel: form, DiyTableModel: context.table, SysMenuId: "menu", FormMode: "Add" });
    app.config.globalProperties.DiyCommon = { GetApiBase: () => "https://localhost:61501", GetOsClient: () => "iTdos", Http: { Post: request => { calls.push(request); return new Promise(resolve => { resolveResponse = resolve; }); } } };
    const vm = app.mount({});
    try {
        clearTimeout(vm.AutoNumberPreviewTimer); vm.AutoNumberPreviewTimer = null;
        let loading = vm.LoadAutoNumberPreview(vm.AutoNumberPreviewRequest, vm.AutoNumberPreviewGeneration);
        resolveResponse({ Code: 1, Data: { Values: { number: "P0080" }, IsEstimate: true, Reserved: false } });
        await loading;
        assert.equal(vm.AutoNumberDisplayValue, "P0080");
        assert.equal(form.ProjectNo, 0);
        assert.equal(calls[0].Url, "/api/FormEngine/PreviewAutoNumbers");
        assert.deepEqual(calls[0].PostParam._FormData, { CustomerId: "customer-A" });
        form.CustomerId = "customer-B";
        await nextTick();
        clearTimeout(vm.AutoNumberPreviewTimer); vm.AutoNumberPreviewTimer = null;
        assert.equal(vm.AutoNumberPreviewValue, "");
        const generation = vm.AutoNumberPreviewGeneration;
        loading = vm.LoadAutoNumberPreview(vm.AutoNumberPreviewRequest, generation);
        vm.AutoNumberPreviewGeneration++;
        resolveResponse({ Code: 1, Data: { Values: { number: "STALE" }, IsEstimate: true, Reserved: false } });
        await loading;
        assert.equal(vm.AutoNumberPreviewValue, "");
        loading = vm.LoadAutoNumberPreview(vm.AutoNumberPreviewRequest, vm.AutoNumberPreviewGeneration);
        app.unmount();
        resolveResponse({ Code: 1, Data: { Values: { number: "UNMOUNTED" }, IsEstimate: true, Reserved: false } });
        await loading;
        assert.equal(vm.AutoNumberPreviewValue, "");
        assert.equal(form.ProjectNo, 0);
    } finally {
        if (!vm.AutoNumberPreviewDisposed) app.unmount();
    }
});
