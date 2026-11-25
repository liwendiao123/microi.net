import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileTemplate, parse } from "@vue/compiler-sfc";
import { createRenderer, h, nextTick, reactive } from "vue";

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

function fixture({ keyValue = false, blurCode = "", tableInEdit = false, initialValue = "Alice", propMode = "modelValue", isNewRow = false } = {}) {
    const state = reactive({ row: { Id: "participant", User: initialValue, UserId: "user-a", Supplier: "Supplier A", _IsInTableAdd: isNewRow } });
    const events = [];
    const saves = [];
    const model = { Id: "user-b", Name: "Bob", SupplierName: "Supplier B" };
    const field = reactive({
        Name: "User", Component: "Autocomplete",
        Config: { V8Code: "fill-related-fields", V8CodeBlur: blurCode, DataSource: keyValue ? "KeyValue" : "Sql", SelectLabel: "Name" },
        Data: keyValue ? [{ Key: 0, Value: "Zero" }, { Key: "b", Value: "Bob" }] : []
    });
    let vm;
    // 真实表单通过父级 v-model 回传更新值；只传 FormDiyTableModel 会漏掉组件 watcher 的回归。
    const app = renderer.createApp({
        render() {
            const bindings = {};
            if (propMode !== "ModelProps") {
                bindings.modelValue = state.row.User;
                bindings["onUpdate:modelValue"] = value => { state.row.User = value; };
            }
            if (propMode !== "modelValue") {
                bindings.ModelProps = state.row.User;
                bindings.onModelChange = value => { state.row.User = value; };
            }
            return h(component, {
                ...bindings, ref: instance => { vm = instance; },
                field, FormDiyTableModel: state.row, FormMode: "Edit", TableInEdit: tableInEdit,
                onCallbackInTableEditSave: payload => {
                    saves.push(payload);
                    payload.handled = true;
                },
                onCallbackRunV8Code: event => {
                    events.push(event);
                    if (event.v8codeKey === "V8CodeBlur") return;
                    const value = event.thisValue;
                    // 与业务表单相同的映射：选择对象携带关联列，普通字符串没有这些属性。
                    state.row.UserId = value?.Id;
                    state.row.Supplier = value?.SupplierName;
                }
            });
        }
    });
    app.config.globalProperties.DiyCommon = {
        IsNull: value => value === null || value === undefined || value === "",
        UptDiyTableRow: () => { throw new Error("Unexpected persistence"); }
    };
    app.mount({});
    return {
        app, state, get vm() { return vm; }, get row() { return state.row; }, field, events, saves, model,
        input(value) {
            // Element Plus 先发 input，随后 update:modelValue；此处同时走业务事件和内部 v-model。
            vm.InputInputEvent(value, field);
            vm.ModelValue = value;
        },
        select(item) {
            const label = item[keyValue ? "Value" : field.Config.SelectLabel || "value"];
            this.input(label);
            vm.handleSelect(item, field);
        }
    };
}

test("selecting a user followed by change and blur preserves the selected row's related fields", async () => {
    const f = fixture();
    try {
        f.vm.InputInputEvent("Bo", f.field);
        f.select(f.model);
        f.vm.InputChangeEvent("Bob", f.field);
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
        f.vm.InputChangeEvent("Bob", f.field);
        assert.equal(f.events.length, 1);
        f.vm.handleSelect(f.model, f.field);
        f.vm.handleSelect({ ...f.model, Id: "another-bob", SupplierName: "Other supplier" }, f.field);
        assert.equal(f.row.Supplier, "Other supplier");
        f.vm.InputInputEvent("", f.field);
        f.vm.InputChangeEvent("", f.field);
        f.vm.InputOnBlur({ type: "blur" }, f.field);
        assert.equal(f.events.length, 4);
    } finally { f.app.unmount(); }
});

test("KeyValue zero remains the saved key and label after the real parent v-model echo", async () => {
    const f = fixture({ keyValue: true });
    try {
        const selected = { Key: 0, Value: "Zero", Id: "zero", SupplierName: "Zero supplier" };
        f.select(selected);
        await nextTick();
        f.vm.InputChangeEvent("Zero", f.field);
        f.vm.InputInputEvent("Zero", f.field);
        f.vm.InputOnBlur({ type: "blur" }, f.field);
        assert.equal(f.row.User, 0);
        assert.equal(f.vm.ModelValue, "Zero");
        assert.equal(f.row.Supplier, "Zero supplier");
        assert.equal(f.events.at(-1).thisValue, selected);
    } finally { f.app.unmount(); }
});

for (const propMode of ["modelValue", "ModelProps", "both"]) {
    test(`${propMode}: external fill resets the baseline without consuming the next user edit`, async () => {
        const f = fixture({ propMode });
        try {
            f.row.User = "Bob";
            await nextTick();
            assert.equal(f.vm.ModelValue, "Bob");
            assert.equal(f.events.length, 0, "external fills do not run field V8");
            f.input("Alice");
            await nextTick();
            assert.equal(f.row.User, "Alice", "typing an earlier value must update the actual parent model");
            assert.equal(f.vm.ModelValue, "Alice");
            assert.equal(f.events.length, 1);
            f.vm.InputChangeEvent("Alice", f.field);
            assert.equal(f.events.length, 1, "the parent echo must preserve input/change deduplication");
        } finally { f.app.unmount(); }
    });
}

test("FormSet's immediate component callback uses its assigned value before the parent watcher runs", async () => {
    const f = fixture();
    try {
        // diy-form.FormSet 先写父模型，再同步调用控件事件，不能等异步 watcher 才建立本次值。
        f.row.User = "Bob";
        f.vm.CommonV8CodeChange("Bob", f.field);
        assert.equal(f.events.length, 1);
        assert.equal(f.events[0].thisValue, "Bob");
        assert.equal(f.vm.ModelValue, "Bob");
        f.vm.CommonV8CodeChange("Bob", f.field);
        assert.equal(f.events.length, 2, "explicit same-value FormSet remains an active callback");
        await nextTick();
        f.vm.CommonV8CodeChange("Bob", f.field);
        assert.equal(f.events.length, 3, "active callbacks also work after the parent watcher has caught up");
        f.vm.InputChangeEvent("Bob", f.field);
        f.vm.InputOnBlur({ type: "blur" }, f.field);
        assert.equal(f.events.length, 3, "DOM change and ordinary blur cannot replay an active assignment");
        f.row.User = "Carol";
        await nextTick();
        assert.equal(f.events.length, 3, "an external fill alone still does not invoke component V8");
        assert.equal(f.vm.ModelValue, "Carol");
    } finally { f.app.unmount(); }
});

test("FormSet uses the saved KeyValue key while display notifications retain selection deduplication", async () => {
    const f = fixture({ keyValue: true });
    try {
        f.field.Data.push({ Key: "another-zero", Value: "Zero" });
        f.row.User = 0;
        f.vm.CommonV8CodeChange(0, f.field);
        assert.equal(f.events.length, 1);
        assert.equal(f.events[0].thisValue, 0);
        assert.equal(f.vm.ModelValue, "Zero");
        await nextTick();
        f.vm.CommonV8CodeChange(0, f.field);
        assert.equal(f.events.length, 2, "explicit same-key FormSet still invokes V8 with Key=0");
        f.vm.InputChangeEvent("Zero", f.field);
        f.vm.InputOnBlur({ type: "blur" }, f.field);
        assert.equal(f.events.length, 2);
        f.row.User = "another-zero";
        f.vm.CommonV8CodeChange("another-zero", f.field);
        assert.equal(f.events.length, 3, "a different assigned key is an active assignment even with the same label");
        assert.equal(f.events[2].thisValue, "another-zero");
        await nextTick();
        f.vm.InputChangeEvent("Zero", f.field);
        assert.equal(f.events.length, 3);
        assert.equal(f.row.User, "another-zero");
    } finally { f.app.unmount(); }
});

test("reusing the component for another record resets its display and inline comparison baseline", async () => {
    const f = fixture();
    try {
        const componentBefore = f.vm;
        f.state.row = { Id: "another-record", User: "Bob", UserId: "other", Supplier: "Other" };
        await nextTick();
        assert.equal(f.vm, componentBefore, "exercise reuse instead of hiding watcher issues by remounting");
        assert.equal(f.vm.ModelValue, "Bob");
        assert.equal(f.vm.LastModelValue, "Bob");
        f.input("Alice");
        await nextTick();
        assert.equal(f.row.User, "Alice");
        assert.equal(f.events.length, 1);
    } finally { f.app.unmount(); }
});

test("switching records to the same text during an input echo still resets the save baseline", async () => {
    const f = fixture();
    try {
        f.input("Bob");
        f.state.row = { Id: "same-text-new-record", User: "Bob", UserId: "other", Supplier: "Other" };
        await nextTick();
        assert.equal(f.vm.ModelValue, "Bob");
        assert.equal(f.vm.LastModelValue, "Bob", "a new record is not the previous record's parent echo");
        assert.equal(f.events.length, 1);
        f.vm.InputChangeEvent("Bob", f.field);
        assert.equal(f.events.length, 1);
    } finally { f.app.unmount(); }
});

test("initial and external KeyValue zero values use the same null-safe display conversion", async () => {
    const f = fixture({ keyValue: true, initialValue: 0 });
    try {
        assert.equal(f.vm.ModelValue, "Zero");
        f.field.Data.push({ Key: "numeric-label", Value: 0 });
        f.row.User = "numeric-label";
        await nextTick();
        assert.equal(f.vm.ModelValue, 0, "zero is a legitimate option label");
        f.row.User = 0;
        await nextTick();
        assert.equal(f.vm.ModelValue, "Zero");
        assert.equal(f.events.length, 0);
    } finally { f.app.unmount(); }
});

test("KeyValue clear and same-label different-key reselection retain keys after parent echoes", async () => {
    const f = fixture({ keyValue: true });
    try {
        const first = { Key: "first", Value: "Bob", Id: "first", SupplierName: "First supplier" };
        const second = { Key: "second", Value: "Bob", Id: "second", SupplierName: "Second supplier" };
        f.field.Data.push(first, second);
        f.select(first);
        await nextTick();
        f.select(second);
        await nextTick();
        assert.equal(f.row.User, "second");
        assert.equal(f.row.UserId, "second");
        assert.equal(f.vm.ModelValue, "Bob");
        const beforeDuplicate = f.events.length;
        f.vm.InputInputEvent("Bob", f.field);
        f.vm.InputChangeEvent("Bob", f.field);
        assert.equal(f.events.length, beforeDuplicate);
        assert.equal(f.row.User, "second", "duplicate display notifications cannot replace the saved key");
        // Element Input 的清除通知先有 change，随后才有 input；不应因此丢失清空或重复执行。
        f.vm.InputChangeEvent("", f.field);
        f.input("");
        await nextTick();
        f.vm.InputChangeEvent("", f.field);
        assert.equal(f.row.User, "");
        assert.equal(f.events.length, beforeDuplicate + 1);
        f.select(first);
        await nextTick();
        assert.equal(f.row.User, "first");
        assert.equal(f.row.Supplier, "First supplier");
    } finally { f.app.unmount(); }
});

test("a parent echo keeps free input intact even when it matches an existing KeyValue key", async () => {
    const f = fixture({ keyValue: true });
    try {
        f.input("b");
        await nextTick();
        assert.equal(f.row.User, "b");
        assert.equal(f.vm.ModelValue, "b", "an input echo is not an external request to resolve Key b to Bob");
        assert.equal(f.events.length, 1);
        f.vm.InputChangeEvent("b", f.field);
        assert.equal(f.events.length, 1);
    } finally { f.app.unmount(); }
});

test("inline selection saves once through the parent and external fills reset only the next comparison", async () => {
    const f = fixture({ tableInEdit: true });
    try {
        f.select(f.model);
        await nextTick();
        assert.equal(f.saves.length, 1);
        assert.equal(f.saves[0].oldValue, "Alice");
        assert.equal(f.saves[0].newValue, "Bob");
        f.vm.InputChangeEvent("Bob", f.field);
        f.vm.InputOnBlur({ type: "blur" }, f.field);
        assert.equal(f.saves.length, 1);
        f.row.User = "Carol";
        await nextTick();
        f.select({ ...f.model, Name: "Dave" });
        await nextTick();
        assert.equal(f.saves.length, 2);
        assert.equal(f.saves[1].oldValue, "Carol");
        assert.equal(f.saves[1].newValue, "Dave");
    } finally { f.app.unmount(); }
});

test("selection in a pending inline new row does not request immediate persistence", async () => {
    const f = fixture({ tableInEdit: true, isNewRow: true });
    try {
        f.select(f.model);
        await nextTick();
        assert.equal(f.saves.length, 0);
        assert.equal(f.row.User, "Bob");
        assert.equal(f.row.Supplier, "Supplier B");
    } finally { f.app.unmount(); }
});

test("the actual template routes DOM change through deduplication while FormSet keeps its active entry", async () => {
    const f = fixture();
    try {
        const expression = descriptor.template.content.match(/@change="\s*([^"]*)"/)?.[1];
        assert.ok(expression);
        // 运行模板本身的事件表达式，避免测试改调新方法、实际模板却仍误接主动入口。
        const dispatchChange = new Function("scope", "value", `with (scope) { return (${expression})(value); }`);
        f.select(f.model);
        await nextTick();
        const selectedCount = f.events.length;
        dispatchChange(f.vm, "Bob");
        f.vm.InputOnBlur({ type: "blur" }, f.field);
        assert.equal(f.events.length, selectedCount);
        assert.equal(f.row.Supplier, "Supplier B");
        f.vm.CommonV8CodeChange("Bob", f.field);
        assert.equal(f.events.length, selectedCount + 1);
        assert.equal(f.events.at(-1).thisValue, "Bob");
    } finally { f.app.unmount(); }
});

test("autocomplete template compiles with separate input, selection and blur handlers", () => {
    assert.deepEqual(compileTemplate({ source: descriptor.template.content, filename: filename.pathname, id: "autocomplete" }).errors, []);
});
