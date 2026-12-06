const TTL_MS = 120_000;
const WORKFLOW_START_TTL_MS = 30_000;
const MAX_ENTRIES = 16;
const MAX_CHARS = 2 * 1024 * 1024;
const PREFETCH_DELAY_MS = 120;
const MAX_QUEUED = 8;

export function formSessionKey(vm) {
    const api = vm.DiyCommon;
    const user = vm.diyStore?.GetCurrentUser || vm.GetCurrentUser;
    const storeToken = vm.diyStore?.Token;
    const token = api?.getToken?.() || storeToken;
    const tenant = api?.GetOsClient?.();
    const base = api?.GetApiBase?.();
    if (!base || !tenant || !user?.Id || !token) return "";
    const claims = api.DecodeJwtPayload?.(token);
    const session = String(claims?.UserId) === String(user.Id)
        && String(claims?.OsClient).toLowerCase() === String(tenant).toLowerCase()
        ? claims.MicroiSessionId || token : token;
    // 续签沿用会话标识；账号、租户、语言或身份范围变化后不能消费之前的运行态元数据。
    return JSON.stringify([base, tenant, api.GetCurrentLang?.(), user.Id, session,
        user.Level, user.RoleIds, user.DeptId, user.DeptIds, user.Jobs]);
}

export function standardFormMetadataContext(vm, selectFields = vm.SelectFields) {
    if (!vm.TableId || !vm.SysMenuId || ("RawMetadata" in vm && vm.RawMetadata)
        || ("LoadMode" in vm && vm.LoadMode === "Design")
        || ("PageType" in vm && vm.PageType === "Report") || selectFields?.length
        || vm.ApiReplace?.GetDiyTableModel || vm.ApiReplace?.GetDiyField) return null;
    const scope = formSessionKey(vm);
    if (!scope) return null;
    const childAuth = snapshotTableChildAuthorization(vm.TableChildAuth);
    if (vm.TableChildAuth && !childAuth) return null;
    const authorization = JSON.stringify(childAuth);
    const tableId = String(vm.TableId);
    const menuId = String(vm.SysMenuId);
    return {
        scope, tableId, menuId, key: JSON.stringify([tableId, menuId, authorization]),
        childAuth,
        current: () => formSessionKey(vm) === scope && Boolean(vm.TableChildAuth) === Boolean(childAuth)
            && JSON.stringify(snapshotTableChildAuthorization(vm.TableChildAuth)) === authorization,
        api: vm.DiyCommon,
        routes: vm.DiyApi
    };
}

export const workflowStartNodeKey = Symbol("workflow-start-node");

export function workflowStartMetadataContext(formContext, designId) {
    if (!formContext || !designId) return null;
    return {
        ...formContext,
        key: JSON.stringify([...JSON.parse(formContext.key), String(designId)]),
        workflowDesignId: String(designId)
    };
}

async function readMetadata(context, post) {
    const { tableId, menuId, childAuth, routes, workflowDesignId } = context;
    if (workflowDesignId) {
        const result = await post("/api/WorkFlow/getStartWFNode", { FlowDesignId: workflowDesignId });
        return result?.Code === 1 && result.Data?.Id
            && String(result.Data.FlowDesignId).toLowerCase() === workflowDesignId.toLowerCase()
            ? result.Data : null;
    }
    const authorization = childAuth ? { _TableChildAuth: childAuth } : {};
    const tableContext = { ...authorization, _SysMenuId: menuId, _RawMetadata: false };
    const results = await Promise.allSettled([
        post(routes.GetDiyTableModel, { ...tableContext, Id: tableId, FormEngineKey: "Diy_Table" }),
        post(routes.GetDiyField, { ...tableContext, TableId: tableId }),
        post(routes.GetSysMenuModel, { ...authorization, Id: menuId })
    ]);
    const [table, fields, menu] = results.map(result => result.value);
    const sameId = (data, id) => String(data?.Id || "").toLowerCase() === id.toLowerCase();
    return table?.Code === 1 && sameId(table.Data, tableId)
        && fields?.Code === 1 && Array.isArray(fields.Data)
        && menu?.Code === 1 && sameId(menu.Data, menuId)
        ? { table, fields, menu } : null;
}

function snapshotTableChildAuthorization(context, depth = 0) {
    if (!context) return null;
    const { ParentSysMenuId, ParentTableId, ParentFieldId, ParentRowId, ParentValue, ParentFormMode, Parent } = context;
    if (depth >= 8 || !ParentSysMenuId || !ParentTableId || !ParentFieldId || !ParentRowId
        || ParentValue == null || ParentValue === "" || /^(add|insert)$/i.test(ParentFormMode)) return null;
    const parent = snapshotTableChildAuthorization(Parent, depth + 1);
    if (Parent && !parent) return null;
    return {
        ParentSysMenuId, ParentTableId, ParentFieldId, ParentRowId, ParentValue, ParentFormMode,
        Parent: parent
    };
}

export function createFormMetadataCache({ ttl = TTL_MS, maxEntries = MAX_ENTRIES, maxChars = MAX_CHARS } = {}) {
    const entries = new Map();
    const pending = new Map();
    const queued = new Map();
    let scope = "";
    let chars = 0;
    let expiryTimer;
    let prefetchTimer;
    let activePrefetch;

    function remove(key) {
        chars -= entries.get(key)?.size || 0;
        entries.delete(key);
    }

    function scheduleExpiry() {
        clearTimeout(expiryTimer);
        if (!entries.size) return;
        const deadline = Math.min(...Array.from(entries.values(), entry => entry.expires));
        expiryTimer = setTimeout(() => {
            for (const [key, entry] of entries) {
                if (entry.expires <= Date.now()) remove(key);
            }
            scheduleExpiry();
        }, Math.max(0, deadline - Date.now()));
        expiryTimer.unref?.();
    }

    function useScope(context) {
        if (!context?.current()) return false;
        if (context.scope !== scope) {
            scope = context.scope;
            entries.clear();
            for (const key of pending.keys()) stopRequest(key);
            queued.clear();
            clearTimeout(prefetchTimer);
            prefetchTimer = undefined;
            chars = 0;
            scheduleExpiry();
        }
        return true;
    }

    function getEntry(context) {
        const entry = entries.get(context.key);
        if (!entry) return null;
        remove(context.key);
        if (entry.expires <= Date.now()) return null;
        entries.set(context.key, entry);
        chars += entry.size;
        return entry;
    }

    function peek(context) {
        if (!useScope(context)) return null;
        const entry = getEntry(context);
        // 表单会解码字段配置、修改 Tab 和按钮状态，每次打开从独立副本开始。
        return entry ? JSON.parse(entry.text) : null;
    }

    async function load(context, prefetchJob = null) {
        if (!useScope(context)) return null;
        const { key, api } = context;
        queued.delete(key);
        const cached = getEntry(context);
        if (cached) return prefetchJob ? null : JSON.parse(cached.text);

        let request = pending.get(key);
        if (!request) {
            const controller = new AbortController();
            request = { controller, prefetchJob };
            const post = (url, data) => api.PostAsync({
                url, data, signal: controller.signal,
                suppressErrorNotification: true, suppressAuthFailure: true, timeout: 8_000
            });
            pending.set(key, request);
            request.promise = (async () => {
                // 一个预热批次最多三笔并行读取，全部结束前不启动下一批。
                const metadata = await readMetadata(context, post);
                if (scope !== context.scope || !context.current() || pending.get(key) !== request) return null;
                if (request.prefetchJob && !request.prefetchJob.isCurrent()) return null;
                if (!metadata) return null;
                const text = JSON.stringify(metadata);
                const size = key.length + text.length;
                if (size <= maxChars) {
                    const entryTtl = context.workflowDesignId ? Math.min(ttl, WORKFLOW_START_TTL_MS) : ttl;
                    entries.set(key, { text, size, expires: Date.now() + entryTtl });
                    chars += size;
                    while (entries.size > maxEntries || chars > maxChars) remove(entries.keys().next().value);
                    scheduleExpiry();
                }
                return text;
            })().catch(() => null).finally(() => {
                if (pending.get(key) === request) pending.delete(key);
            });
        }
        // 点击详情可直接读取正在预热的批次，关闭发起预热的列表时由详情继续使用。
        if (!prefetchJob) request.prefetchJob = null;
        const text = await request.promise;
        return !prefetchJob && text && scope === context.scope && context.current() ? JSON.parse(text) : null;
    }

    function startPrefetch() {
        prefetchTimer = undefined;
        for (const [key, job] of queued) {
            queued.delete(key);
            if (!job.isCurrent()) continue;
            activePrefetch = job;
            load(job.context, job).finally(() => {
                activePrefetch = null;
                schedulePrefetch();
            });
            return;
        }
    }

    function schedulePrefetch() {
        if (!activePrefetch && prefetchTimer === undefined && queued.size) {
            prefetchTimer = setTimeout(startPrefetch, PREFETCH_DELAY_MS);
        }
    }

    function prefetch(context, isCurrent, owner) {
        if (!useScope(context) || getEntry(context) || pending.has(context.key)) return;
        for (const [key, job] of queued) {
            const isOtherMenu = context.menuId !== job.context.menuId || context.tableId !== job.context.tableId;
            if (!job.isCurrent() || (isOtherMenu && !context.childAuth && !job.context.childAuth)) queued.delete(key);
        }
        // 普通列表仅保留最近模块的表单与发起节点，子表保留同一父表下的同级任务。
        queued.set(context.key, { context, isCurrent, owner });
        if (queued.size > MAX_QUEUED) queued.delete(queued.keys().next().value);
        schedulePrefetch();
    }

    function stopRequest(key) {
        const request = pending.get(key);
        pending.delete(key);
        request?.controller.abort();
    }

    function cancelPrefetch(owner) {
        if (!owner) return;
        for (const [key, job] of queued) {
            if (job.owner === owner) queued.delete(key);
        }
        if (!queued.size) {
            clearTimeout(prefetchTimer);
            prefetchTimer = undefined;
        }
        if (activePrefetch?.owner === owner) {
            const key = activePrefetch.context.key;
            if (pending.get(key)?.prefetchJob === activePrefetch) stopRequest(key);
        }
    }

    function discard(key) {
        remove(key);
        stopRequest(key);
        queued.delete(key);
    }

    function invalidate(context) {
        if (!useScope(context)) return;
        discard(context.key);
    }

    function invalidateTarget(savedScope, targetId, keyIndex) {
        if (!savedScope || savedScope !== scope || !targetId) return;
        const id = String(targetId).toLowerCase();
        // 表单或模块设计保存后，连同不同父记录下的在途旧配置一起失效。
        const keys = new Set([...entries.keys(), ...pending.keys(), ...queued.keys()]);
        for (const key of keys) {
            if (JSON.parse(key)[keyIndex].toLowerCase() === id) discard(key);
        }
        scheduleExpiry();
    }

    return {
        peek, load, prefetch, cancelPrefetch, invalidate,
        invalidateTable: (savedScope, tableId) => invalidateTarget(savedScope, tableId, 0),
        invalidateMenu: (savedScope, menuId) => invalidateTarget(savedScope, menuId, 1)
    };
}

export const formMetadataCache = createFormMetadataCache();
