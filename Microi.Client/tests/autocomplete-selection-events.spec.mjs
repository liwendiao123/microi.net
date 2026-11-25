import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileTemplate, parse } from "@vue/compiler-sfc";
import { createRenderer, nextTick, reactive } from "vue";

const filename = new URL("../src/views/form-engine/diy-field-component/diy-autocomplete.vue", import.meta.url);
const descriptor = parse(readFileSync(filename, "utf8"), { filename: filename.pathname }).descriptor;
const script = descriptor.script.content.replace(/^import .*;\s*$/gm, "").replace("export default", "return");
const component = new Function("_", "DiyDataSourceConfig", script)({}, {});
component.render = () => null;
const renderer = createRenderer({
    createComment: () => ({}), createText: text => ({ text }), createElement: () => ({}),
    insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null,
    setText() {}, setElementText() {}, patchProp() {}
});

function fixture({ keyValue = false, blurCode = "", tableInEdit = false } = {}) {
    const row = reactive({ Id: "participant", User: "Alice", UserId: "user-a", Supplier: "Supplier A" });
    const events = [];
    const model = { Id: "user-b", Name: "Bob", SupplierName: "Supplier B" };
    const field = reactive({
        Name: "User", Component: "Autocomplete",
        Config: { V8Code: "fill-related-fields", V8CodeBlur: blurCode, DataSource: keyValue ? "KeyValue" : "Sql", SelectLabel: "Name" },
        Data: keyValue ? [{ Key: 0, Value: "Zero" }, { Key: "b", Value: "Bob" }] : []
    });
    const app = renderer.createApp(component, {
        field, FormDiyTableModel: row, FormMode: "Edit", TableInEdit: tableInEdit,
        onModelChange: value => { row.User = value; },
        "onUpdate:modelValue": value => { row.User = value; },
        onCallbackRunV8Code: event => {
            events.push(event);
            if (event.v8codeKey === "V8CodeBlur") return;
            const value = event.thisValue;
            // 与业务表单相同的映射：选择对象携带关联列，普通字符串没有这些属性。
            row.UserId = value?.Id;
            row.Supplier = value?.SupplierName;
        }
    });
    app.config.globalProperties.DiyCommon = {
        IsNull: value => value === null || value === undefined || value === "",
        UptDiyTableRow: () => { throw new Error("Unexpected persistence"); }
    };
    const vm = app.mount({});
    return { app, vm, row, field, events, model };
}

test("selecting a user followed by change and blur preserves the selected row's related fields", async () => {
    const f = fixture();
    try {
        f.vm.InputInputEvent("Bo", f.field);
        f.vm.ModelValue = "Bob";
        f.vm.handleSelect(f.model, f.field);
        f.vm.CommonV8CodeChange("Bob", f.field);
        f.vm.InputOnBlur({ type: "blur" }, f.field);
        await nextTick();
        assert.equal(f.row.Supplier, "Supplier B");
        assert.equal(f.row.UserId, "user-b");
        assert.equal(f.events.filter(event => event.thisValue === f.model).length, 1);
        assert.equal(f.events.at(-1).thisValue, f.model);
    } finally { f.app.unmount(); }
});

test("focus and blur without editing must not run the value-change V8", () => {
    const f = fixture();
    try {
        f.vm.InputOnBlur({ type: "blur" }, f.field);
        assert.equal(f.events.length, 0);
        assert.equal(f.row.Supplier, "Supplier A");
    } finally { f.app.unmount(); }
});

test("an explicit blur script runs separately from the selection script", () => {
    const f = fixture({ blurCode: "validate" });
    try {
        f.vm.ModelValue = "Bob";
        f.vm.handleSelect(f.model, f.field);
        f.vm.InputOnBlur({ type: "blur" }, f.field);
        assert.equal(f.events.length, 2);
        assert.equal(f.events[0].thisValue, f.model);
        assert.equal(f.events[1].v8codeKey, "V8CodeBlur");
        assert.equal(f.row.Supplier, "Supplier B");
    } finally { f.app.unmount(); }
});

test("typing and clearing each notify once, while choosing a different row with the same label still notifies", () => {
    const f = fixture();
    try {
        f.vm.InputInputEvent("Bob", f.field);
        f.vm.CommonV8CodeChange("Bob", f.field);
        assert.equal(f.events.length, 1);
        f.vm.handleSelect(f.model, f.field);
        f.vm.handleSelect({ ...f.model, Id: "another-bob", SupplierName: "Other supplier" }, f.field);
        assert.equal(f.row.Supplier, "Other supplier");
        f.vm.InputInputEvent("", f.field);
        f.vm.CommonV8CodeChange("", f.field);
        f.vm.InputOnBlur({ type: "blur" }, f.field);
        assert.equal(f.events.length, 4);
    } finally { f.app.unmount(); }
});

test("KeyValue zero remains the saved key after selection and blur", () => {
    const f = fixture({ keyValue: true });
    try {
        f.vm.handleSelect({ Key: 0, Value: "Zero", Id: "zero", SupplierName: "Zero supplier" }, f.field);
        f.vm.InputOnBlur({ type: "blur" }, f.field);
        assert.equal(f.row.User, 0);
        assert.equal(f.vm.ModelValue, "Zero");
        assert.equal(f.row.Supplier, "Zero supplier");
        assert.equal(f.events.length, 1);
    } finally { f.app.unmount(); }
});

test("autocomplete template compiles with separate input, selection and blur handlers", () => {
    assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: filename.pathname, id: "autocomplete" }).errors, []);
});
