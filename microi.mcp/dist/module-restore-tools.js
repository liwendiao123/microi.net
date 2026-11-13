import { z } from 'zod';
/** 回收站是受控原生管理能力，不通过临时脚本或通用 SQL 恢复平台身份。 */
export function registerModuleRestoreTools(server, client) {
    const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
    server.tool('microi_restore_module', 'Inspect and restore one soft-deleted menu with its ORIGINAL Id, URL, binding and permissions (base server >=9.0.1; virtual personal-settings reference proof and safe DiagnosticId require >=9.0.2). Interactive current-tenant platform administrator only; access keys and delegated development roles are rejected. Inspect first. Restore requires the exact canonical expectedHash, returned retirePermissionIds and RESTORE_MODULE:<moduleId>:<hash>. An optional explicitly equivalent duplicate menu may be soft-retired together with only its administrator permission links; any children, JSON/preferences/metadata references, non-admin permissions, route conflicts or unknown reference containers fail closed. Virtual mappings are proven from exact current report/engine definitions, hash-bound and never executed. No arbitrary fields, tables, SQL or identity overrides. On timeout repeat Inspect; never generate a new hash to replay stale intent.', { action: z.enum(['Inspect', 'Restore']), moduleId: id, duplicateModuleId: id.optional(),
        expectedHash: z.string().regex(/^[a-f0-9]{64}$/).optional(), retirePermissionIds: z.array(id).max(100).optional(), confirmExecution: z.string().optional() }, async (input) => {
        const failure = (message) => ({ content: [{ type: 'text', text: message }], isError: true });
        if (input.duplicateModuleId === input.moduleId)
            return failure('duplicateModuleId必须与moduleId不同。');
        if (input.action === 'Inspect' && (input.expectedHash || input.retirePermissionIds || input.confirmExecution))
            return failure('Inspect不接受写入参数。');
        if (input.action === 'Restore' && (!input.expectedHash || !input.retirePermissionIds
            || new Set(input.retirePermissionIds).size !== input.retirePermissionIds.length
            || input.confirmExecution !== `RESTORE_MODULE:${input.moduleId}:${input.expectedHash}`))
            return failure('先Inspect，使用原expectedHash、返回的retirePermissionIds及精确确认。');
        try {
            const result = await client.restoreModule(input);
            // 只返回窄协议安全投影；后端异常或旧节点意外返回配置/脚本时不透传。
            const data = result.Data && typeof result.Data === 'object' ? result.Data : {};
            if (result.Code === 1 && data.Protocol !== 'ModuleRestore/1')
                return failure('后端未提供ModuleRestore/1协议。请先部署正式后端9.0.1以上，并核对当前会话；未确认恢复。');
            const safe = {};
            for (const key of ['Protocol', 'Tenant', 'ExpectedHash', 'HashFormat', 'CanRestore', 'ReasonCode',
                'OriginalPermissionsPreserved', 'Persisted', 'AlreadyApplied', 'Restored', 'CacheInvalidated']) {
                const value = data[key];
                if (value === null || ['string', 'number', 'boolean'].includes(typeof value))
                    safe[key] = value;
            }
            for (const key of ['RetirePermissionIds', 'ReferenceScope'])
                if (Array.isArray(data[key]))
                    safe[key] = data[key].filter(x => typeof x === 'string');
            if (typeof data.DiagnosticId === 'string' && /^[a-f0-9]{32}$/.test(data.DiagnosticId))
                safe.DiagnosticId = data.DiagnosticId;
            if (Array.isArray(data.VirtualReferenceMappings))
                safe.VirtualReferenceMappings = data.VirtualReferenceMappings.filter(x => x && typeof x === 'object').map(x => {
                    const row = x;
                    return Object.fromEntries(['VirtualTable', 'PhysicalSource'].filter(key => typeof row[key] === 'string' && /^[a-zA-Z0-9_]{1,80}$/.test(row[key])).map(key => [key, row[key]]));
                });
            if (Array.isArray(data.DuplicateReferences))
                safe.DuplicateReferences = data.DuplicateReferences.filter(x => x && typeof x === 'object').map(x => {
                    const row = x;
                    return { Table: typeof row.Table === 'string' ? row.Table : '', Id: typeof row.Id === 'string' ? row.Id : '', Fields: Array.isArray(row.Fields) ? row.Fields.filter(v => typeof v === 'string') : [] };
                });
            for (const key of ['Module', 'Duplicate']) {
                const row = data[key];
                if (row === null) {
                    safe[key] = null;
                    continue;
                }
                if (!row || typeof row !== 'object')
                    continue;
                const allowed = ['Id', 'Name', 'Url', 'ParentId', 'OpenType', 'ComponentPath', 'MicroServiceId', 'MicroServicePageId', 'MicroServiceRoutePath', 'IsDeleted'];
                safe[key] = Object.fromEntries(Object.entries(row).filter(([name, value]) => allowed.includes(name) && (value === null || ['string', 'number', 'boolean'].includes(typeof value))));
            }
            return { content: [{ type: 'text', text: JSON.stringify({ Code: result.Code, Data: safe }, null, 2) }], ...(result.Code !== 1 ? { isError: true } : {}) };
        }
        catch {
            return failure(input.action === 'Inspect' ? '菜单恢复检查不可用。请确认已部署正式后端9.0.1以上并核对当前会话；异常正文不会输出。' : '菜单恢复结果未知。请核对正式后端9.0.1以上并Inspect同一菜单，不换摘要自动重放；异常正文不会输出。');
        }
    });
}
//# sourceMappingURL=module-restore-tools.js.map