import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
    createFormMetadataCache, standardFormMetadataContext, workflowStartMetadataContext
} from "../src/views/form-engine/form-metadata-cache.js";
import {
    buildListFormPreview, makeListFormOpen, stageListFormPage, takeListFormPage
} from "../src/views/form-engine/form-list-preview.js";

const routes = { GetDiyTableModel: "/table", GetDiyField: "/fields", GetSysMenuModel: "/menu" };
const field = (name, overrides = {}) => ({
    Id: `field-${name}`, Name: name, Label: name, Component: "Text", Visible: 1, AppVisible: 1, ...overrides
});
const childAuth = (index, Parent = null) => ({
    ParentSysMenuId: "parent-menu", ParentTableId: "parent-table", ParentRowId: "parent-row",
    ParentFieldId: `child-field-${index}`, ParentValue: "parent-row", ParentFormMode: "View", Parent
});

function reply(url, data) {
    if (url === routes.GetDiyTableModel) return { Code: 1, Data: { Id: data.Id, Tabs: [], ApiReplace: {} } };
    if (url === routes.GetDiyField) return { Code: 1, Data: [field("Name")] };
    return { Code: 1, Data: { Id: data.Id, FormBtns: [] } };
}

function fixture(post = request => reply(request.url, request.data)) {
    let session = "first";
    let base = "https://api.example.test";
    let tenant = "tenant";
    let lang = "zh";
    const calls = [];
    const vm = {
        TableId: "table-1", SysMenuId: "menu-1", DiyApi: routes,
        GetCurrentUser: { Id: "user", Level: 1, RoleIds: ["reader"] },
        DiyCommon: {
            GetOsClient: () => tenant,
            GetApiBase: () => base,
            GetCurrentLang: () => lang,
            getToken: () => session,
            async PostAsync(request) { calls.push(request); return post(request); }
        }
    };
    return {
        vm, calls,
        context: () => standardFormMetadataContext(vm),
        setSession: value => { session = value; },
        setBase: value => { base = value; },
        setTenant: value => { tenant = value; },
        setLang: value => { lang = value; }
    };
}

test("parallel opens share all three metadata requests and mutate independent copies", async () => {
    const f = fixture();
    const cache = createFormMetadataCache();
    const context = f.context();
    const [first, second] = await Promise.all([cache.load(context), cache.load(context)]);
    assert.deepEqual(f.calls.map(request => request.data), [
        { _SysMenuId: "menu-1", _RawMetadata: false, Id: "table-1", FormEngineKey: "Diy_Table" },
        { _SysMenuId: "menu-1", _RawMetadata: false, TableId: "table-1" },
        { Id: "menu-1" }
    ]);
    assert.ok(f.calls.every(request => request.suppressErrorNotification && request.suppressAuthFailure));
    first.menu.Data.FormBtns.push({ IsVisible: true });
    first.fields.Data[0].Visible = 0;
    assert.equal(second.fields.Data[0].Visible, 1);
    assert.deepEqual((await cache.load(context)).menu.Data.FormBtns, []);
    assert.equal(f.calls.length, 3);
});

test("workflow start warms both the form and its own authorized start node in the same bounded queue", async () => {
    let active = 0;
    let peak = 0;
    const f = fixture(async ({ url, data }) => {
        peak = Math.max(peak, ++active);
        await delay(8);
        active--;
        return url.endsWith("getStartWFNode")
            ? { Code: 1, Data: { Id: "start", FlowDesignId: data.FlowDesignId, FieldsConfig: "[]" } }
            : reply(url, data);
    });
    const cache = createFormMetadataCache();
    const form = f.context();
    const start = workflowStartMetadataContext(form, "flow-1");
    cache.prefetch(form, () => true);
    cache.prefetch(start, () => true);
    const deadline = Date.now() + 1500;
    while (!cache.peek(start) && Date.now() < deadline) await delay(25);
    assert.ok(await cache.load(form));
    assert.equal((await cache.load(start)).FieldsConfig, "[]");
    assert.deepEqual(f.calls.map(request => request.url), [
        routes.GetDiyTableModel, routes.GetDiyField, routes.GetSysMenuModel, "/api/WorkFlow/getStartWFNode"
    ]);
    assert.equal(peak, 3);
    assert.equal(cache.peek(workflowStartMetadataContext(form, "flow-2")), null);
    f.setSession("second");
    assert.equal(cache.peek(workflowStartMetadataContext(f.context(), "flow-1")), null);
});

test("only the related-list OpenTable enters the native form warm path", async () => {
    const source = (await import("node:fs")).readFileSync(
        new URL("../src/views/form-engine/mixins/diy-table-data.mixin.js", import.meta.url), "utf8");
    const start = source.indexOf("        GetListFormMetadataContext() {");
    const end = source.indexOf("        CancelListFormPrefetch()", start);
    const { GetListFormMetadataContext } = new Function("standardFormMetadataContext",
        `return ({${source.slice(start, end)}});`)(standardFormMetadataContext);
    const { vm } = fixture();
    Object.assign(vm, { PropsTableType: "OpenTable", IsTableChild: () => false });
    assert.equal(GetListFormMetadataContext.call(vm), null, "ordinary selection lists stay lightweight");
    vm.PropsIsTableChildPopup = true;
    const context = GetListFormMetadataContext.call(vm);
    const cache = createFormMetadataCache();
    const metadata = await cache.load(context);
    assert.ok(metadata);
    const row = { Name: "已显示的名称" };
    assert.deepEqual(Object.keys(makeListFormOpen(context, metadata, "child-row", row, { listedOnly: true }).preview.values), []);
    const preview = makeListFormOpen(context, metadata, "child-row", row,
        { listedOnly: true, listFieldIds: ["field-Name"] }).preview;
    assert.equal(preview.values.Name, row.Name);
    vm.PropsEmbedded = true;
    assert.equal(GetListFormMetadataContext.call(vm), null);
});

test("only successful whole snapshots survive; the next foreground open retries", async () => {
    let fail = true;
    const f = fixture(({ url, data }) => {
        if (fail && url === routes.GetDiyField) throw new Error("offline");
        if (fail && url === routes.GetSysMenuModel) return { Code: 0, Msg: "denied" };
        return reply(url, data);
    });
    const cache = createFormMetadataCache();
    assert.equal(await cache.load(f.context()), null);
    assert.equal(cache.peek(f.context()), null);
    fail = false;
    assert.ok(await cache.load(f.context()));
    assert.equal(f.calls.length, 6);
    cache.invalidate(f.context());
    assert.equal(cache.peek(f.context()), null);
});

test("aliases or overrides with different field or authorization contexts cannot reuse the default cache", () => {
    const f = fixture();
    for (const props of [
        { TableChildAuth: { Parent: { RecordId: "parent" } } },
        { LoadMode: "Design" },
        { RawMetadata: true },
        { PageType: "Report" },
        { ApiReplace: { GetDiyField: "/custom-fields" } },
        { SelectFields: ["Name"] }
    ]) {
        assert.equal(standardFormMetadataContext({ ...f.vm, ...props }), null);
    }
});

test("API, tenant, language, session and permission scope partition cached metadata", async () => {
    const f = fixture();
    const cache = createFormMetadataCache();
    for (const change of [
        () => f.setBase("https://second.example.test"),
        () => f.setTenant("other"),
        () => f.setLang("en"),
        () => f.setSession("new session"),
        () => { f.vm.GetCurrentUser.RoleIds = ["other role"]; },
        () => { f.vm.GetCurrentUser.Id = "second-user"; }
    ]) {
        const before = f.context();
        assert.ok(await cache.load(before));
        change();
        assert.equal(cache.peek(before), null);
        assert.equal(cache.peek(f.context()), null);
    }
});

test("late metadata from the previous session cannot replace a same-menu response", async () => {
    let release;
    const deferred = new Promise(resolve => { release = resolve; });
    const f = fixture(async ({ url, data }) => {
        if (f.calls.length <= 3) await deferred;
        return reply(url, data);
    });
    const cache = createFormMetadataCache();
    const old = cache.load(f.context());
    f.setSession("second");
    assert.ok(await cache.load(f.context()));
    release();
    assert.equal(await old, null);
    assert.ok(cache.peek(f.context()));
    assert.equal(f.calls.length, 6);
});

test("saving one table clears its cached and pending form layouts across menus", async () => {
    let release;
    const pendingTable = new Promise(resolve => { release = resolve; });
    let formStyle = "Table";
    const f = fixture(async ({ url, data }) => {
        const result = reply(url, data);
        if (url === routes.GetDiyTableModel) {
            result.Data.FormStyle = formStyle;
            if (data._SysMenuId === "pending-menu") await pendingTable;
        }
        return result;
    });
    const cache = createFormMetadataCache();
    const context = f.context();
    const pending = standardFormMetadataContext({ ...f.vm, SysMenuId: "pending-menu" });
    const other = standardFormMetadataContext({ ...f.vm, TableId: "other-table" });
    await Promise.all([cache.load(context), cache.load(other)]);
    const beforeSave = cache.load(pending);
    cache.invalidateTable("different-session", context.tableId);
    assert.equal(cache.peek(context).table.Data.FormStyle, "Table");

    formStyle = "Card";
    cache.invalidateTable(context.scope, context.tableId);
    assert.equal(cache.peek(context), null);
    assert.equal(cache.peek(other).table.Data.FormStyle, "Table");
    release();
    assert.equal(await beforeSave, null);
    for (const saved of [context, pending]) {
        assert.equal((await cache.load(saved)).table.Data.FormStyle, "Card");
    }
});

test("saving a module drops the old toolbar flags across that module's parent contexts", async () => {
    let hide = 0;
    const f = fixture(({ url, data }) => {
        const result = reply(url, data);
        if (url === routes.GetSysMenuModel) result.Data.HideFormRecordCount = hide;
        return result;
    });
    const cache = createFormMetadataCache();
    const context = f.context();
    const delegated = standardFormMetadataContext({ ...f.vm, TableChildAuth: childAuth(1) });
    const anotherMenu = standardFormMetadataContext({ ...f.vm, SysMenuId: "another-menu" });
    await Promise.all([cache.load(context), cache.load(delegated), cache.load(anotherMenu)]);
    hide = 1;
    cache.invalidateMenu(context.scope, context.menuId);
    assert.equal(cache.peek(context), null);
    assert.equal(cache.peek(delegated), null);
    assert.equal(cache.peek(anotherMenu).menu.Data.HideFormRecordCount, 0);
    assert.equal((await cache.load(context)).menu.Data.HideFormRecordCount, 1);
});

test("a 120-menu session stays at 16 entries and refreshes the least-recently-used choice", async () => {
    const f = fixture();
    const cache = createFormMetadataCache();
    const contexts = Array.from({ length: 120 }, (_, index) =>
        standardFormMetadataContext({ ...f.vm, SysMenuId: `menu-${index}` }));
    for (const context of contexts) await cache.load(context);
    assert.equal(contexts.filter(context => cache.peek(context)).length, 16);
    assert.ok(cache.peek(contexts[104]));
    await cache.load(f.context());
    assert.equal(cache.peek(contexts[105]), null);
    assert.ok(cache.peek(contexts[104]));
});

test("TTL and serialized size cap expiry and unusually large metadata", async () => {
    const f = fixture();
    const cache = createFormMetadataCache({ ttl: 20, maxChars: 430 });
    await cache.load(f.context());
    assert.ok(cache.peek(f.context()));
    f.vm.SysMenuId = "menu-2";
    await cache.load(f.context());
    assert.equal(cache.peek(standardFormMetadataContext({ ...f.vm, SysMenuId: "menu-1" })), null);
    assert.ok(cache.peek(f.context()));
    await delay(30);
    assert.equal(cache.peek(f.context()), null);

    const oversized = fixture(({ url, data }) => ({
        ...reply(url, data), DataAppend: { text: "*".repeat(600) }
    }));
    assert.ok(await cache.load(oversized.context()));
    assert.equal(cache.peek(oversized.context()), null);
});

test("rapid navigation queues only the latest menu while at most three speculative reads run", async () => {
    let release;
    let signalStarted;
    const first = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { signalStarted = resolve; });
    let active = 0, peak = 0;
    const f = fixture(async ({ url, data }) => {
        active++;
        peak = Math.max(peak, active);
        if (f.calls.length === 3) signalStarted();
        await first;
        active--;
        return reply(url, data);
    });
    const cache = createFormMetadataCache();
    cache.prefetch(f.context(), () => true);
    await started;
    for (let index = 2; index < 120; index++) {
        f.vm.SysMenuId = `menu-${index}`;
        cache.prefetch(f.context(), () => true);
    }
    assert.equal(f.calls.length, 3);
    release();
    await delay(170);
    assert.equal(f.calls.length, 6);
    assert.equal(f.calls[5].data.Id, "menu-119");
    assert.equal(peak, 3);
});

test("each child metadata request carries the full parent chain and cache hits require that same chain", async () => {
    const f = fixture();
    f.vm.TableChildAuth = childAuth(1, childAuth(2));
    const cache = createFormMetadataCache();
    const before = f.context();
    const metadata = await cache.load(before);
    assert.ok(metadata);
    for (const request of f.calls) assert.deepEqual(request.data._TableChildAuth, f.vm.TableChildAuth);
    f.vm.TableChildAuth.Parent.ParentValue = "another-ancestor";
    const next = f.context();
    assert.notEqual(next.key, before.key);
    assert.equal(before.current(), false);
    assert.equal(cache.peek(next), null);
    assert.ok(await cache.load(next));
    assert.equal(f.calls.length, 6);
    f.vm.TableChildAuth.Parent.ParentFormMode = "Add";
    assert.equal(f.context(), null);
});

test("five sibling prefetches retain separate jobs and run at most three background requests at once", async () => {
    let active = 0;
    let peak = 0;
    const f = fixture(async ({ url, data }) => {
        peak = Math.max(peak, ++active);
        await delay(10);
        active--;
        return reply(url, data);
    });
    const cache = createFormMetadataCache();
    const children = Array.from({ length: 5 }, (_, index) =>
        standardFormMetadataContext({ ...f.vm, TableChildAuth: childAuth(index) }));
    for (const context of children) cache.prefetch(context, () => true);
    const deadline = Date.now() + 3000;
    while (children.some(context => !cache.peek(context)) && Date.now() < deadline) await delay(20);
    assert.equal(children.filter(context => cache.peek(context)).length, 5);
    assert.equal(f.calls.length, 15);
    assert.equal(peak, 3);
});

test("a burst of 120 child targets schedules only the last eight waiting jobs", async () => {
    const f = fixture();
    const cache = createFormMetadataCache();
    const targets = Array.from({ length: 120 }, (_, index) =>
        standardFormMetadataContext({ ...f.vm, TableChildAuth: childAuth(index) }));
    for (const context of targets) cache.prefetch(context, () => true);
    const deadline = Date.now() + 3000;
    while (!cache.peek(targets.at(-1)) && Date.now() < deadline) await delay(20);
    assert.deepEqual(targets.flatMap((context, index) => cache.peek(context) ? [index] : []),
        [112, 113, 114, 115, 116, 117, 118, 119]);
    assert.equal(f.calls.length, 24);
});

test("foreground opening joins an active child prefetch and bypasses queued siblings", async () => {
    let release, started;
    const finishFirst = new Promise(resolve => { release = resolve; });
    const firstStarted = new Promise(resolve => { started = resolve; });
    const f = fixture(async ({ url, data }) => {
        if (data._TableChildAuth.ParentFieldId === "child-field-1") {
            started();
            await finishFirst;
        }
        return reply(url, data);
    });
    const cache = createFormMetadataCache();
    const owner = Symbol();
    const first = standardFormMetadataContext({ ...f.vm, TableChildAuth: childAuth(1) });
    const second = standardFormMetadataContext({ ...f.vm, TableChildAuth: childAuth(2) });
    cache.prefetch(first, () => true, owner);
    cache.prefetch(second, () => true, owner);
    await firstStarted;
    const foreground = cache.load(first);
    assert.ok(await cache.load(second));
    cache.cancelPrefetch(owner);
    assert.equal(f.calls.length, 6);
    assert.ok(f.calls.every(request => !request.signal.aborted));
    release();
    assert.ok(await foreground);
});

test("closing a parent aborts background transport and drops queued or stale sibling jobs", async () => {
    let started;
    const firstStarted = new Promise(resolve => { started = resolve; });
    const f = fixture(({ url, data, signal }) => new Promise(resolve => {
        if (data._TableChildAuth.ParentFieldId !== "child-field-0") {
            resolve(reply(url, data));
            return;
        }
        signal.addEventListener("abort", () => resolve(reply(url, data)), { once: true });
        started();
    }));
    const cache = createFormMetadataCache();
    const owner = Symbol();
    const context = index => standardFormMetadataContext({ ...f.vm, TableChildAuth: childAuth(index) });
    cache.prefetch(context(0), () => true, owner);
    await firstStarted;
    for (let index = 1; index <= 120; index++) cache.prefetch(context(index), () => true, owner);
    cache.cancelPrefetch(owner);
    cache.prefetch(context(121), () => false);
    cache.prefetch(context(122), () => true);
    const deadline = Date.now() + 3000;
    while (!cache.peek(context(122)) && Date.now() < deadline) await delay(20);
    assert.ok(cache.peek(context(122)));
    assert.ok(f.calls.slice(0, 3).every(request => request.signal.aborted));
    assert.equal(cache.peek(context(0)), null, "a late response from the closed form must be discarded");
    assert.deepEqual(f.calls.slice(3).map(request => request.data._TableChildAuth.ParentFieldId),
        Array(3).fill("child-field-122"));
});

test("child preview includes only authorized visible list columns and keeps full values for the detail read", async () => {
    const f = fixture(({ url, data }) => url === routes.GetDiyField
        ? { Code: 1, Data: [field("Name"), field("NotInList"), field("Denied")],
            DataAppend: { FieldAccess: { Version: 1, Fields: { Denied: { Visible: false } } } } }
        : reply(url, data));
    f.vm.TableChildAuth = childAuth(1);
    const context = f.context();
    const metadata = await createFormMetadataCache().load(context);
    const open = makeListFormOpen(context, metadata, "child-row",
        { Name: "already visible", NotInList: "detail only", Denied: "restricted" },
        { listFieldIds: ["field-Name", "field-Denied"] });
    assert.deepEqual({ ...open.preview.values }, { Name: "already visible" });
});

test("form preview shows available field values and leaves missing, denied and complex values out", () => {
    const metadata = {
        table: { Data: { Column: 2, Tabs: '[{"Id":"main","Name":"基本资料"},{"Id":"next","Name":"其他"}]' } },
        fields: {
            Data: [
                field("Name", { Tab: "main" }), field("Count", { Component: "NumberText" }), field("Notes"),
                field("Enabled", { Component: "Switch" }), field("OtherTab", { Tab: "next" }),
                field("Hidden"), field("AccessLimited"), field("Password"), field("Photo", { Component: "ImgUpload" }),
                field("Metadata"), field("Template", { V8TmpEngineForm: "return 1" }),
                field("MaskedValue", { V8TmpEngineTable: "return '***'" }), field("ApiKey"),
                field("Status", { Component: "Select", Data: '[{"Key":"active","Label":"启用"}]' }),
                field("Owner", { Component: "Select" })
            ],
            DataAppend: { FieldAccess: { Version: 1, Fields: { AccessLimited: { Visible: false } } } }
        },
        menu: { Data: {} }
    };
    const row = {
        Id: "row-1", Name: "列表名称", Count: 0, Enabled: false, Hidden: "隐藏",
        AccessLimited: "受限", Password: "敏感", Photo: "https://file.example.test/private",
        Metadata: { Key: "复杂内容" }, Template: "列表模板结果", MaskedValue: "原值", ApiKey: "内部凭据",
        Status: "active", Owner: "foreign-key"
    };
    const options = { hideFields: ["Hidden"] };
    const preview = buildListFormPreview(metadata, row, options);
    assert.equal(preview.title, "列表名称");
    assert.deepEqual({ ...preview.values }, { Name: "列表名称", Count: 0, Enabled: false, Status: "active" });
});

test("FormIn forms show authorized rendered list fields before record detail settles", () => {
    const metadata = {
        table: { Data: { Column: 2, InFormV8: "throw new Error('must wait for detail')", Tabs: [
            { Id: "main", Name: "基本信息" }, { Id: "advanced", Name: "高级配置", Display: false }
        ] } },
        fields: {
            Data: [
                field("Name", { Tab: "main" }),
                field("ApiAddress", { Tab: "main" }),
                field("Enabled", { Component: "Switch", Tab: "main" }),
                field("DetailsOnly", { Tab: "main" }),
                field("Denied", { Tab: "main" }),
                field("Advanced", { Tab: "advanced" }),
                field("RuntimeHidden", { Tab: "main" })
            ],
            DataAppend: { FieldAccess: { Version: 1, Fields: { Denied: { Visible: false } } } }
        },
        menu: { Data: {} }
    };
    const row = {
        Name: "物理表目录与加载", ApiAddress: "/apiengine/example-directory", Enabled: false,
        DetailsOnly: "仅在接口返回中", Denied: "禁止回显", Advanced: "隐藏分组", RuntimeHidden: "调用方隐藏"
    };
    const preview = buildListFormPreview(metadata, row, {
        listFieldIds: ["field-Name", "field-ApiAddress", "field-Enabled", "field-Denied", "field-Advanced", "field-RuntimeHidden"],
        hideFields: ["RuntimeHidden"]
    });
    assert.equal(preview.title, "物理表目录与加载");
    assert.deepEqual({ ...preview.values }, {
        Name: "物理表目录与加载", ApiAddress: "/apiengine/example-directory", Enabled: false
    });
    assert.deepEqual(Object.keys(buildListFormPreview(metadata, row).values), []);
});

test("首帧用列表字段别名还原项目名称，跳过被隐藏或有冲突的列", () => {
    const metadata = {
        table: { Data: { Id: "project", InFormV8: "/* 按完整数据调整显隐 */" } },
        fields: {
            Data: [
                field("ProjectName"), field("Owner"), field("Hidden", { Visible: 0 }),
                field("FirstNote"), field("SecondNote"), field("Description"),
                field("ListMasked", { V8TmpEngineTable: "return '***'" })
            ]
        },
        menu: { Data: {} }
    };
    const titleFields = [
        { Id: "field-ProjectName", Name: "ProjectName", AsName: "display_name" },
        { Id: "field-Owner", Name: "Owner" },
        { Id: "field-Hidden", Name: "Hidden", AsName: "internal_value" },
        { Id: "field-FirstNote", Name: "FirstNote", AsName: "note" },
        { Id: "field-SecondNote", Name: "SecondNote", AsName: "Note" },
        { Id: "field-Hidden", Name: "Hidden", AsName: "Description" },
        { Id: "field-ListMasked", Name: "ListMasked", AsName: "masked" }
    ];
    const row = {
        display_name: "列表中的项目", Owner: "负责人", internal_value: "内部值",
        note: "冲突值", Description: "占用了其他字段的别名", masked: "模板原值"
    };
    const options = { titleFields, listFieldIds: titleFields.map(field => field.Id) };
    const preview = buildListFormPreview(metadata, row, options);

    assert.equal(preview.title, "列表中的项目");
    assert.deepEqual({ ...preview.values }, { ProjectName: "列表中的项目", Owner: "负责人" });
    assert.equal(buildListFormPreview(metadata, { ...row, ProjectName: "原字段值" }, options).title, "原字段值");
    assert.equal(buildListFormPreview(metadata, row, { ...options, listFieldIds: ["field-Owner"] }).title, "负责人");
});

test("Page handoff can only be consumed once by its original authenticated table, menu and row", async () => {
    const f = fixture();
    const cache = createFormMetadataCache();
    const context = f.context();
    const open = makeListFormOpen(context, await cache.load(context), "row-1", { Name: "列表名称" });
    stageListFormPage(open);
    assert.equal(takeListFormPage(context, "row-2"), null);
    assert.equal(takeListFormPage({ ...context, key: "other-menu" }, "row-1"), null);
    assert.equal(takeListFormPage({ ...context, scope: "other-user" }, "row-1"), null);
    assert.equal(takeListFormPage(context, "row-1"), open);
    assert.equal(takeListFormPage(context, "row-1"), null);
});
