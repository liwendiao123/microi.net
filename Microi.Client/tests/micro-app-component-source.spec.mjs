import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { compileScript, compileTemplate, parse } from "@vue/compiler-sfc";
import { buildMicroAppComponentSourceInfo, findLegacyMicroAppPage } from "../src/utils/microAppDevComponentResolver.js";
import { buildMicroAppEntryUrl } from "../src/utils/microAppEntryUrl.js";

function harness(read, post = async () => { throw new Error("unexpected scoped resolve"); }) {
    const state = { api: "https://tenant.example/api", tenant: "a", token: "session-a", now: 1000, user: { Id: "operator", Level: 0 } };
    const common = {
        GetApiBase: () => state.api, GetOsClient: () => state.tenant, getToken: () => state.token,
        DecodeJwtPayload: () => state.claims,
        PostAsync: post,
        FormEngine: { GetTableData: read }
    };
    const useDiyStore = () => ({ GetCurrentUser: state.user, Token: state.token });
    const source = fs.readFileSync(new URL("../src/utils/microAppComponentSource.js", import.meta.url), "utf8")
        .replace(/^import .+;\r?$/gm, "").replace(/^export /gm, "");
    const api = new Function("DiyCommon", "buildMicroAppEntryUrl", "buildMicroAppComponentSourceInfo",
        "findLegacyMicroAppPage", "Date", "useDiyStore", "pinia",
        `${source}\nreturn { loadMicroAppComponentPages, loadMicroAppComponentSourceInfo, resolveMicroAppComponent, getMicroAppComponentScope };`
    )(common, buildMicroAppEntryUrl, buildMicroAppComponentSourceInfo, findLegacyMicroAppPage, { now: () => state.now }, useDiyStore, {});
    return { api, common, state, useDiyStore };
}

test("component source cache deduplicates requests but expires and isolates endpoint, tenant and user", async () => {
    let calls = 0;
    const { api, state } = harness(async () => ({ Code: 1, Data: [{ Id: ++calls }] }));
    const first = api.loadMicroAppComponentPages();
    assert.equal(first, api.loadMicroAppComponentPages());
    await first;
    assert.equal(calls, 1);
    state.now += 30001;
    await api.loadMicroAppComponentPages();
    assert.equal(calls, 2);
    for (const key of ["tenant", "token", "api"]) {
        state[key] += "-other";
        await api.loadMicroAppComponentPages();
    }
    assert.equal(calls, 5);
});

test("failed metadata requests never poison subsequent source discovery", async () => {
    let calls = 0;
    const { api } = harness(async () => {
        calls += 1;
        if (calls === 1) return { Code: 1002 };
        if (calls === 2) throw new Error("temporary network failure");
        return { Code: 1, Data: [] };
    });
    assert.equal((await api.loadMicroAppComponentPages()).Code, 1002);
    await assert.rejects(api.loadMicroAppComponentPages(), /temporary network/);
    assert.equal((await api.loadMicroAppComponentPages()).Code, 1);
    assert.equal(calls, 3);
});

test("optional service metadata failure preserves known coordinates and exposes no session secrets", async () => {
    const { api } = harness(async () => { throw new Error("metadata denied"); });
    const info = await api.loadMicroAppComponentSourceInfo({
        MicroServiceKey: "counting", PageKey: "inventory", RoutePath: "/inventory", BuildVersion: "stale-version"
    }, "/loctek/CountingDetails.vue");
    assert.equal(info.appKey, "counting");
    assert.equal(info.routePath, "/inventory");
    assert.equal(info.version, "");
    assert.equal(info.sourcePath, "AI应用/counting");
    assert.doesNotMatch(JSON.stringify(info), /session-a|metadata denied/);
});

const form = {
    osClient: "a",
    componentPath: "/legacy/BOM.vue",
    sysMenuId: "dispatch",
    fieldId: "bom-field",
    tableId: "dispatch-table",
    recordId: "visible-order",
    formMode: "View"
};

const page = {
    Id: "bom-page",
    PageKey: "bom",
    PageTitle: "Bill of materials",
    RoutePath: "/bom",
    EntryPath: "index.html",
    SourceFile: "src/Bom.vue",
    IsEnable: 1,
    MicroServiceKey: "runtime-app",
    BuildVersion: "v1.1.76",
    RouteMetaJson: JSON.stringify({ LegacyComponentPaths: [form.componentPath] })
};

const resolved = (record = page) => ({
    Code: 1,
    Data: { OsClient: "a", AppKey: "runtime-app", Version: "v1.1.76", Page: record }
});

test("a normal form operator resolves its registered component without permission to list the catalog", async () => {
    const calls = [];
    const { api } = harness(async () => assert.fail("normal users cannot list platform metadata"), async request => {
        calls.push(request);
        return resolved();
    });
    const lookup = await api.resolveMicroAppComponent(form);
    const { IsEnable, RouteMetaJson, SourceFile, ...runtimePage } = page;
    assert.deepEqual(lookup, { page: runtimePage, legacy: false });
    assert.equal(calls[0].url, "/api/MicroApp/Resolve");
    assert.deepEqual(calls[0].data, {
        OsClient: "a", LegacyComponentPath: form.componentPath, SysMenuId: "dispatch",
        FieldId: "bom-field", TableId: "dispatch-table", RecordId: "visible-order"
    });
    assert.equal(calls[0].suppressAuthFailure, true);
    assert.equal(calls[0].suppressErrorNotification, true);
    await api.resolveMicroAppComponent(form);
    assert.equal(calls.length, 2, "every reopen must revalidate record authorization");
});

test("the resolver binds a real record or a create form, with the parent authorization when embedded", async () => {
    const calls = [];
    const { api } = harness(async () => assert.fail("forms must not use the catalog"), async request => {
        calls.push(request.data);
        return resolved();
    });
    const tableChildAuth = {
        ParentSysMenuId: "dispatch-main",
        ParentTableId: "parent-table",
        ParentFieldId: "child-field",
        ParentRowId: "visible-parent",
        ParentValue: "parent-reference",
        ParentFormMode: "Edit"
    };
    await api.resolveMicroAppComponent({ ...form, formMode: "Edit", tableChildAuth });
    assert.equal(calls[0].RecordId, "visible-order");
    assert.deepEqual(calls[0].TableChildAuth, tableChildAuth);
    for (const formMode of ["Add", "Insert"]) {
        await api.resolveMicroAppComponent({ ...form, formMode, recordId: "temporary-draft" });
        assert.equal(calls.at(-1).RecordId, "");
    }
    await assert.rejects(api.resolveMicroAppComponent({ ...form, recordId: "" }), /当前表单记录/);
    assert.equal(calls.length, 3);
});

test("explicit denials, missing pages and invalid scoped responses never query the catalog", async () => {
    const cases = [
        { reply: { Code: 1002, Msg: "no access" }, message: /no access/ },
        { reply: { Code: 1001, Msg: "sign in" }, message: /sign in/ },
        { reply: { Code: 0, Data: { ReasonCode: "MICRO_APP_COMPONENT_NOT_AVAILABLE" }, Msg: "not available to this user" }, message: /not available to this user/ },
        { reply: { Code: 0, DataAppend: { ReasonCode: "TENANT_MISMATCH" }, Msg: "OsClient and AppKey are required." }, message: /AppKey/ },
        { reply: { Code: 0, Msg: "scope rejected" }, message: /scope rejected/ },
        { reply: { Code: 1, Data: {} }, message: /解析结果不完整/ }
    ];
    for (const { reply, message } of cases) {
        const { api } = harness(async () => assert.fail("denied scope must not fall back"), async () => reply);
        await assert.rejects(api.resolveMicroAppComponent(form), message);
    }
    const denial = Object.assign(new Error("typed denial"), { response: { status: 404, data: { Code: 2 } } });
    const serverFailure = Object.assign(new Error("temporary server failure"), { response: { status: 503 } });
    for (const failure of [denial, serverFailure]) {
        const { api } = harness(async () => assert.fail("new endpoint failures must not fall back"), async () => { throw failure; });
        await assert.rejects(api.resolveMicroAppComponent(form), failure);
    }
});

test("old APIs and callers without form context retain the authorized legacy path", async () => {
    const legacyReasons = [
        async () => ({ Code: 0, Msg: "OsClient and AppKey are required." }),
        async () => ({ Code: 0, Data: { ReasonCode: "MICRO_APP_COMPONENT_RESOLVE_UNSUPPORTED" } }),
        async () => { throw Object.assign(new Error("old route"), { response: { status: 404, data: "" } }); }
    ];
    for (const acknowledgeOldServer of legacyReasons) {
        const tables = [];
        const { api } = harness(async table => {
            tables.push(table);
            return { Code: 1, Data: [page] };
        }, acknowledgeOldServer);
        assert.deepEqual(await api.resolveMicroAppComponent(form), { page: { ...page, LegacyComponentPaths: [form.componentPath] }, legacy: true });
        assert.deepEqual(tables, ["sys_microiservice_page"]);
    }
    const { api } = harness(async () => ({ Code: 0, Msg: "metadata denied" }));
    await assert.rejects(api.resolveMicroAppComponent({ componentPath: form.componentPath }), /metadata denied/);
    await assert.rejects(api.resolveMicroAppComponent({ ...form, loadMode: "Design" }), /metadata denied/);
});

test("form resolution results are discarded when the context or signed-in identity changes", async () => {
    let firstActive = true;
    let finishFirst, finishSignedOut;
    let calls = 0;
    const { api, state } = harness(async () => assert.fail("normal form path must not use catalog"), async () => {
        calls += 1;
        if (calls === 1) return new Promise(resolve => { finishFirst = resolve; });
        if (calls === 2) return resolved({ ...page, Id: "next-page" });
        return new Promise(resolve => { finishSignedOut = resolve; });
    });
    const first = api.resolveMicroAppComponent(form, () => firstActive);
    firstActive = false;
    const second = await api.resolveMicroAppComponent({ ...form, recordId: "second-order", fieldId: "another-field" });
    finishFirst(resolved());
    assert.equal(await first, null);
    assert.equal(second.page.Id, "next-page");
    const signedOut = api.resolveMicroAppComponent(form);
    state.token = "";
    finishSignedOut(resolved());
    assert.equal(await signedOut, null);
});

test("a normal token renewal preserves authorization response ownership but a new login does not", async () => {
    let finish;
    const { api, state } = harness(async () => assert.fail("unexpected legacy request"), async () => new Promise(resolve => {
        finish = resolve;
    }));
    state.claims = { UserId: "operator", OsClient: "a", MicroiSessionId: "stable-session" };
    const first = api.resolveMicroAppComponent(form);
    state.token = "renewed-session";
    finish(resolved());
    assert.equal((await first).page.Id, "bom-page");
    const second = api.resolveMicroAppComponent(form);
    state.token = "different-login";
    state.claims.MicroiSessionId = "new-session";
    finish(resolved());
    assert.equal(await second, null);
});

test("legacy discovery and its catalog cache do not apply after tenant or identity changes", async () => {
    let finish;
    let reads = 0;
    const { api, state } = harness(async () => {
        reads += 1;
        if (reads > 1) return { Code: 1, Data: [{ ...page, Id: "new-catalog-page" }] };
        return new Promise(resolve => { finish = resolve; });
    }, async () => ({ Code: 0, Msg: "OsClient and AppKey are required." }));
    const stale = api.resolveMicroAppComponent(form);
    await new Promise(resolve => setImmediate(resolve));
    state.tenant = "b";
    state.token = "another-account";
    const next = await api.resolveMicroAppComponent({ ...form, osClient: "b" });
    assert.equal(next.page.Id, "new-catalog-page");
    finish({ Code: 1, Data: [page] });
    assert.equal(await stale, null);
    assert.equal(reads, 2);
});

test("form host replaces an in-flight record, preserves the runtime bridge and shows the scoped failure", async () => {
    let finishFirst;
    let startedSignal;
    const { api, common, useDiyStore } = harness(async () => assert.fail("unexpected catalog query"), async request => {
        if (request.data.RecordId === form.recordId) {
            startedSignal = request.signal;
            return new Promise(resolve => { finishFirst = resolve; });
        }
        if (request.data.RecordId === "other-order") {
            return resolved({ ...page, Id: "other-page" });
        }
        return { Code: 0, Data: { ReasonCode: "MICRO_APP_COMPONENT_NOT_AVAILABLE" }, Msg: "组件不可用或无访问权限" };
    });
    const raw = fs.readFileSync(new URL("../src/views/micro-app/dev-component.vue", import.meta.url), "utf8");
    const { descriptor } = parse(raw);
    const code = descriptor.script.content.replace(/import[\s\S]*?from\s+["'][^"']+["'];\s*/g, "")
        .replace("export default", "return");
    const host = new Function("DiyCommon", "buildMicroAppEntryUrl", "buildMicroAppComponentSourceInfo",
        "serializeMicroAppComponentData", "MicroAppLoadingSkeleton", "getMicroAppComponentScope",
        "resolveMicroAppComponent", "useDiyStore", code
    )(common, buildMicroAppEntryUrl, buildMicroAppComponentSourceInfo,
        attrs => ({ DataAppend: attrs.DataAppend }), {}, api.getMicroAppComponentScope, api.resolveMicroAppComponent, useDiyStore);
    const vm = {
        ...host.data(),
        legacyComponentPath: form.componentPath,
        componentResolutionContext: form,
        $attrs: { DataAppend: { productNo: "fixture-part" } },
        $route: { meta: { ModuleEngineKey: "dispatch-module" } },
        $emit() {}
    };
    for (const name of ["routePath", "componentData", "microAppData"]) {
        Object.defineProperty(vm, name, { get: () => host.computed[name].call(vm) });
    }
    const first = host.methods.resolvePage.call(vm);
    vm.componentResolutionContext = { ...form, recordId: "other-order" };
    await host.methods.resolvePage.call(vm);
    assert.equal(startedSignal.aborted, true);
    assert.equal(vm.page.Id, "other-page");
    assert.equal(vm.entryUrl, "https://tenant.example/api/micro-app/a/runtime-app/index.html?v=v1.1.76");
    assert.equal(vm.microAppData.token, common.getToken());
    assert.equal(vm.microAppData.currentUser.Id, "operator");
    assert.equal(vm.microAppData.componentMode, true);
    assert.deepEqual(vm.microAppData.permissionContext, {
        sysMenuId: "dispatch", moduleEngineKey: "dispatch-module", diyTableId: "dispatch-table"
    });
    assert.deepEqual(vm.microAppData.componentData, { DataAppend: { productNo: "fixture-part" } });
    finishFirst(resolved());
    await first;
    assert.equal(vm.page.Id, "other-page");
    vm.componentResolutionContext = { ...form, recordId: "not-authorized" };
    await host.methods.resolvePage.call(vm);
    assert.equal(vm.error, "组件不可用或无访问权限");
    assert.equal(vm.entryUrl, "");
    assert.equal(vm.loading, false);
});

test("the field and host SFCs compile with an explicit form context only for microservice fallback", () => {
    for (const file of ["views/form-engine/diy-field-component/diy-devcomponent.vue", "views/micro-app/dev-component.vue"]) {
        const source = fs.readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
        const { descriptor, errors } = parse(source);
        assert.deepEqual(errors, []);
        const script = compileScript(descriptor, { id: file });
        assert.deepEqual(compileTemplate({
            source: descriptor.template.content,
            filename: file,
            id: file,
            compilerOptions: { bindingMetadata: script.bindings }
        }).errors, []);
        if (file.endsWith("diy-devcomponent.vue")) {
            assert.match(descriptor.template.content, /v-bind="microAppFormContext"/);
            assert.match(script.content, /renderSourceType\.value === "microservice"/);
            assert.match(script.content, /sysMenuId: props\.SysMenuId/);
            assert.match(script.content, /recordId: props\.TableRowId/);
        }
    }
});
