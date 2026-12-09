import { DiyCommon } from "@/utils/diy.common";
import pinia, { useDiyStore } from "@/pinia";
import { buildMicroAppEntryUrl } from "./microAppEntryUrl.js";
import { buildMicroAppComponentSourceInfo, findLegacyMicroAppPage } from "./microAppDevComponentResolver.js";

// One bounded cache per active authenticated endpoint. Never reuse another
// tenant/user's page aliases or retain an unsuccessful metadata response.
let cacheScope = "";
const cache = new Map();
function cached(key, read) {
    const scope = getMicroAppComponentScope();
    if (scope !== cacheScope) { cache.clear(); cacheScope = scope; }
    const existing = cache.get(key);
    if (existing && existing.until > Date.now()) return existing.promise;
    const entry = { until: Date.now() + 30000 };
    entry.promise = read().then(result => {
        if (Number(result?.Code) !== 1 && cache.get(key) === entry) cache.delete(key);
        return result;
    }).catch(error => {
        if (cache.get(key) === entry) cache.delete(key);
        throw error;
    });
    if (cache.size >= 64) cache.delete(cache.keys().next().value);
    cache.set(key, entry);
    return entry.promise;
}

export function loadMicroAppComponentPages() {
    return cached("pages", () => DiyCommon.FormEngine.GetTableData("sys_microiservice_page", {
        _Where: [["IsEnable", "=", 1]],
        _SelectFields: ["Id", "MicroServiceId", "MicroServiceKey", "PageKey", "PageTitle", "RoutePath", "EntryPath", "IsEnable", "BuildVersion", "RouteMetaJson"],
        _PageIndex: 1,
        _PageSize: 5000
    }));
}

function hasComponentContext(context) {
    return Boolean(context.sysMenuId && context.tableId && context.fieldId)
        && context.loadMode !== "Design";
}

function getComponentRecordId(context) {
    if (/^(add|insert)$/i.test(context.formMode || "")) return "";
    if (!context.recordId && /^(view|edit)$/i.test(context.formMode || "")) {
        throw new Error("未取得当前表单记录，无法加载微应用组件。");
    }
    return context.recordId || "";
}

function responseError(result, message) {
    return new Error(result?.Msg || message);
}

function isLegacyComponentResolveUnsupported(result) {
    // An old Resolve looks for an AppKey before looking up anything. A new
    // resolver's not-found, login or permission result must end the request.
    const reason = result?.Data?.ReasonCode ?? result?.DataAppend?.ReasonCode;
    return Number(result?.Code) === 0 && (reason === "MICRO_APP_COMPONENT_RESOLVE_UNSUPPORTED"
        || (!reason && result?.Msg === "OsClient and AppKey are required."));
}

export function getMicroAppComponentScope() {
    const tenant = DiyCommon.GetOsClient();
    const token = DiyCommon.getToken();
    const user = useDiyStore(pinia).GetCurrentUser;
    const claims = DiyCommon.DecodeJwtPayload?.(token);
    // The session key only guards client responses. The server still checks
    // the live role and form authorization on every scoped resolution.
    const sameUser = user?.Id && String(claims?.UserId) === String(user.Id)
        && String(claims?.OsClient).toLowerCase() === String(tenant).toLowerCase();
    const session = sameUser && claims.MicroiSessionId ? claims.MicroiSessionId : token;
    return JSON.stringify([DiyCommon.GetApiBase(), tenant, user?.Id, session, user?.Level, user?.RoleIds]);
}

async function resolveRegisteredComponent(context) {
    const result = await DiyCommon.PostAsync({
        url: "/api/MicroApp/Resolve",
        suppressAuthFailure: true,
        suppressErrorNotification: true,
        signal: context.signal,
        data: {
            OsClient: context.osClient,
            LegacyComponentPath: context.componentPath,
            SysMenuId: context.sysMenuId,
            FieldId: context.fieldId,
            TableId: context.tableId,
            RecordId: getComponentRecordId(context),
            ...(context.tableChildAuth ? { TableChildAuth: context.tableChildAuth } : {})
        }
    });
    if (isLegacyComponentResolveUnsupported(result)) return null;
    if (Number(result?.Code) !== 1) {
        throw responseError(result, "无法读取当前表单的微应用组件。");
    }
    const runtime = result.Data;
    const sourcePage = runtime?.Page;
    if (!runtime?.AppKey || !runtime.Version || !sourcePage?.Id || !sourcePage.RoutePath
        || String(runtime.OsClient || "").toLowerCase() !== context.osClient.toLowerCase()) {
        throw new Error("微应用组件解析结果不完整，请检查前后端版本。");
    }
    return {
        Id: sourcePage.Id,
        PageKey: sourcePage.PageKey,
        PageTitle: sourcePage.PageTitle,
        RoutePath: sourcePage.RoutePath,
        EntryPath: sourcePage.EntryPath,
        MicroServiceKey: runtime.AppKey,
        BuildVersion: runtime.Version
    };
}

async function resolveLegacyComponent(componentPath) {
    const result = await loadMicroAppComponentPages();
    if (Number(result?.Code) !== 1) {
        throw responseError(result, "当前账号无法读取微应用组件目录。");
    }
    const page = findLegacyMicroAppPage(result, componentPath);
    if (!page?.MicroServiceKey) throw new Error(`组件未找到: ${componentPath}`);
    if (!page.BuildVersion) {
        const serviceResult = await DiyCommon.FormEngine.GetTableData("sys_microiservice", {
            _Where: [["MsKey", "=", page.MicroServiceKey]],
            _SelectFields: ["Id", "MsKey", "BuildVersion", "IsEnable"],
            _PageIndex: 1,
            _PageSize: 1
        });
        if (Number(serviceResult?.Code) !== 1) {
            throw responseError(serviceResult, "当前账号无法读取微应用服务配置。");
        }
        const service = serviceResult.Data?.[0];
        if (!service || Number(service.IsEnable) === 0) {
            throw new Error(`微服务未发布或已停用: ${page.MicroServiceKey}`);
        }
        page.BuildVersion = service.BuildVersion || "";
    }
    return page;
}

export async function resolveMicroAppComponent(context, isCurrent = () => true) {
    const sessionScope = getMicroAppComponentScope();
    const isActive = () => isCurrent() && getMicroAppComponentScope() === sessionScope;
    // A scoped resolve rechecks the active record's authorization. Only the
    // old, permission-checked catalog keeps its short endpoint/session cache.
    if (hasComponentContext(context)) {
        try {
            const page = await resolveRegisteredComponent(context);
            if (!isActive()) return null;
            if (page) return { page, legacy: false };
        } catch (error) {
            if (!isActive()) return null;
            const failure = error?.response;
            if (failure?.status !== 404 || failure.data?.Code != null
                || failure.data?.Data?.ReasonCode || failure.data?.DataAppend?.ReasonCode) throw error;
        }
    }
    if (!isActive()) return null;
    try {
        const page = await resolveLegacyComponent(context.componentPath);
        return isActive() ? { page, legacy: true } : null;
    } catch (error) {
        if (!isActive()) return null;
        throw error;
    }
}

export async function loadMicroAppComponentSourceInfo(page, componentPath) {
    const context = {
        componentPath,
        apiBase: DiyCommon.GetApiBase(),
        osClient: DiyCommon.GetOsClient()
    };
    let service = {};
    // Descriptive metadata is best effort. A denied/legacy metadata endpoint
    // must not prevent a component that already has a valid entry from loading.
    try {
        const result = await cached(`service:${page.MicroServiceKey}`, () => DiyCommon.FormEngine.GetTableData("sys_microiservice", {
            _Where: [["MsKey", "=", page.MicroServiceKey]],
            _SelectFields: ["Id", "MsKey", "MsName", "BuildVersion", "IsEnable", "StorageMode"],
            _PageIndex: 1, _PageSize: 1
        }));
        if (Number(result?.Code) === 1) service = result.Data?.[0] || {};
    } catch (_) { /* Keep known alias and runtime coordinates. */ }
    context.entryUrl = buildMicroAppEntryUrl({
        ...context, appKey: page.MicroServiceKey, version: page.BuildVersion || service.BuildVersion
    });
    return buildMicroAppComponentSourceInfo(page, service, context);
}
