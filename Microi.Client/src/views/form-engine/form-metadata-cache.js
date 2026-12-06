const TTL_MS = 120_000;
const WORKFLOW_START_TTL_MS = 30_000;
const MAX_ENTRIES = 16;
const MAX_CHARS = 2 * 1024 * 1024;
const PREFETCH_DELAY_MS = 120;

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
    if (!vm.TableId || !vm.SysMenuId || vm.TableChildAuth || vm.RawMetadata || vm.LoadMode === "Design"
        || vm.PageType === "Report" || selectFields?.length
        || vm.ApiReplace?.GetDiyTableModel || vm.ApiReplace?.GetDiyField) return null;
    const scope = formSessionKey(vm);
    if (!scope) return null;
    const tableId = String(vm.TableId);
    const menuId = String(vm.SysMenuId);
    return {
        scope, tableId, menuId, key: JSON.stringify([tableId, menuId]),
        current: () => formSessionKey(vm) === scope,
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

export function createFormMetadataCache({ ttl = TTL_MS, maxEntries = MAX_ENTRIES, maxChars = MAX_CHARS } = {}) {
    const entries = new Map();
    const pending = new Map();
    let scope = "";
    let chars = 0;
    let expiryTimer;
    let prefetchTimer;
    const queued = new Map();
    let prefetchRunning = false;

    function remove(key) {
        chars -= entries.get(key)?.text.length || 0;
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
            pending.clear();
            queued.clear();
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
        chars += entry.text.length;
        return entry;
    }

    function peek(context) {
        if (!useScope(context)) return null;
        const entry = getEntry(context);
        // 表单会解码字段配置、修改 Tab 和按钮状态，每次打开从独立副本开始。
        return entry ? JSON.parse(entry.text) : null;
    }

    async function load(context) {
        if (!useScope(context)) return null;
        const { key, api } = context;
        queued.delete(key);
        const cached = getEntry(context);
        if (cached) return JSON.parse(cached.text);

        let request = pending.get(key);
        if (!request) {
            const post = (url, data) => api.PostAsync({
                url, data, suppressErrorNotification: true, suppressAuthFailure: true, timeout: 8_000
            });
            request = (async () => {
                // 一个预热批次最多三笔并行读取，全部结束前不启动下一批。
                const metadata = await readMetadata(context, post);
                if (!metadata || scope !== context.scope || !context.current() || pending.get(key) !== request) return null;
                const text = JSON.stringify(metadata);
                if (text.length <= maxChars) {
                    const entryTtl = context.workflowDesignId ? Math.min(ttl, WORKFLOW_START_TTL_MS) : ttl;
                    entries.set(key, { text, expires: Date.now() + entryTtl });
                    chars += text.length;
                    while (entries.size > maxEntries || chars > maxChars) remove(entries.keys().next().value);
                    scheduleExpiry();
                }
                return text;
            })().catch(() => null).finally(() => {
                if (pending.get(key) === request) pending.delete(key);
            });
            pending.set(key, request);
        }
        const text = await request;
        return text && scope === context.scope && context.current() ? JSON.parse(text) : null;
    }

    function startPrefetch() {
        prefetchTimer = undefined;
        if (prefetchRunning) return;
        for (const [key, job] of queued) {
            queued.delete(key);
            if (!job.isCurrent()) continue;
            prefetchRunning = true;
            load(job.context).finally(() => {
                prefetchRunning = false;
                if (queued.size) prefetchTimer = setTimeout(startPrefetch, PREFETCH_DELAY_MS);
            });
            return;
        }
    }

    function prefetch(context, isCurrent) {
        if (!useScope(context) || getEntry(context) || pending.has(context.key)) return;
        for (const [key, job] of queued) {
            if (!job.isCurrent() || context.tableId !== job.context.tableId || context.menuId !== job.context.menuId) {
                queued.delete(key);
            }
        }
        // 同一列表的表单和开始节点共用队列，快速切菜单仍只保留最新目标。
        queued.set(context.key, { context, isCurrent });
        if (queued.size > 2) queued.delete(queued.keys().next().value);
        if (!prefetchRunning && prefetchTimer === undefined) {
            prefetchTimer = setTimeout(startPrefetch, PREFETCH_DELAY_MS);
        }
    }

    function discard(key) {
        remove(key);
        pending.delete(key);
        queued.delete(key);
    }

    function invalidate(context) {
        if (!useScope(context)) return;
        discard(context.key);
    }

    function invalidateTable(savedScope, tableId) {
        if (!savedScope || savedScope !== scope || !tableId) return;
        const id = String(tableId).toLowerCase();
        // 同一张表可被多个菜单引用。保存设计后连同在途旧配置一起失效。
        const keys = new Set([...entries.keys(), ...pending.keys(), ...queued.keys()]);
        for (const key of keys) {
            if (JSON.parse(key)[0].toLowerCase() === id) discard(key);
        }
        scheduleExpiry();
    }

    return { peek, load, prefetch, invalidate, invalidateTable };
}

export const formMetadataCache = createFormMetadataCache();
