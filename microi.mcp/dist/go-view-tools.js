import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { goViewCatalog, goViewSchema, normalizeGoViewDesign, goViewHash } from './go-view-design.js';
const result = (v, error = false) => ({ content: [{ type: 'text', text: JSON.stringify(v, null, 2) }], isError: error });
const rows = (r) => Array.isArray(r.Data) ? r.Data : Array.isArray(r.Data?.Data) ? r.Data.Data : [];
const row = (r) => rows(r)[0] || r.Data?.Data || r.Data;
/** 注册原生集成GoView工具，不创建独立容器，也不将mic_page冒充GoView项目。 */
export function registerGoViewTools(server, client, osClient) {
    const query = async (q, administrative = false) => {
        // GetTableData/admin-query use _Where for one row; a top-level Id is not an authoritative filter.
        const { Id, ...rest } = q;
        const filter = Id ? { ...rest, _Where: [['Id', '=', Id]] } : rest;
        return administrative ? client.administerTableData({ operation: 'query', tableName: 'mic_data_dashboard', query: filter }) : client.getTableData('mic_data_dashboard', filter);
    };
    server.tool('microi_get_go_view_schema', `Discover the bundled GoView engine, native JSON schema, exact installed component identities and routes for ${osClient}. No standalone GoView container/port is required. This is NOT Page Engine mic_page.`, { component: z.string().optional() }, async ({ component }) => result({ Code: 1, Data: { ...goViewSchema(), components: component ? goViewCatalog.filter(c => c.key === component) : goViewCatalog } }));
    server.tool('microi_validate_go_view_design', `Validate native GoView ContentData (editCanvasConfig/componentList/requestGlobalConfig) against installed components. Rejects duplicate ids, invalid geometry, frontend SQL, executable event/filter code and persisted secrets.`, { json: z.unknown() }, async ({ json }) => { const r = normalizeGoViewDesign(json); return result(r, !r.ok); });
    server.tool('microi_list_go_view_projects', `List native mic_data_dashboard projects for ${osClient}, without large ContentData. Bundled under /mic/data-dashboard/design/:Id and /preview/:Id. Ordinary permissions by default; administrative=true uses the backend's independently revalidated Level>=9999 boundary.`, { keyword: z.string().optional(), page: z.number().int().min(1).optional(), pageSize: z.number().int().min(1).max(100).optional(), administrative: z.boolean().optional() }, async (i) => { const r = await query({ _Where: i.keyword ? [['ProjectName', 'Like', i.keyword]] : [], _SelectFields: ['Id', 'ProjectName', 'State', 'Remarks', 'UpdateTime'], _PageIndex: i.page || 1, _PageSize: i.pageSize || 20 }, i.administrative); return result(r, r.Code !== 1); });
    server.tool('microi_get_go_view_project', `Read full native GoView JSON, hash, designer/preview routes for one current-tenant project. Always read before editing; do not infer engine absence from Docker containers or page-engine menus.`, { projectId: z.string().min(1), administrative: z.boolean().optional() }, async (i) => { const r = await query({ Id: i.projectId, _PageSize: 1 }, i.administrative); if (r.Code !== 1)
        return result(r, true); const d = row(r); if (!d?.Id)
        return result({ Code: 2, Msg: 'GoView项目不存在或无读取权限。' }, true); return result({ Code: 1, Data: { ...d, ContentHash: goViewHash(String(d.ContentData || '')), DesignerRoute: `/mic/data-dashboard/design/${d.Id}`, PreviewRoute: `/mic/data-dashboard/preview/${d.Id}` } }); });
    server.tool('microi_save_go_view_design', `Create/update one native GoView project in mic_data_dashboard for ${osClient}. Declarative JSON only. Updates require current ContentData SHA256 preflight; this is a client preflight, not a database-atomic CAS. Readback must match. Backend enforces ordinary permissions or explicit administrator mode.`, { projectId: z.string().min(1).optional(), title: z.string().min(1).max(50), json: z.unknown(), remarks: z.string().max(4000).optional(), expectedContentHash: z.string().regex(/^[a-f0-9]{64}$/i).optional(), administrative: z.boolean().optional(), confirmExecution: z.string().optional() }, async (i) => {
        const valid = normalizeGoViewDesign(i.json);
        if (!valid.ok || !valid.json)
            return result(valid, true);
        if (i.confirmExecution !== i.title)
            return result({ dryRun: true, requiredConfirmation: i.title, validation: valid }, true);
        const id = i.projectId || randomUUID();
        const before = await query({ Id: id, _PageSize: 1 }, i.administrative);
        if (before.Code !== 1)
            return result(before, true);
        const current = row(before);
        const exists = !!current?.Id;
        if (exists && (!i.expectedContentHash || goViewHash(String(current.ContentData || '')) !== i.expectedContentHash))
            return result({ Code: 0, Msg: '当前设计已变化或缺少expectedContentHash，请重新读取并合并。' }, true);
        const payload = { Id: id, ProjectName: i.title, ContentData: valid.json, Remarks: i.remarks ?? current?.Remarks ?? '', ...(!exists ? { State: '1' } : {}) };
        let response;
        let uncertain;
        try {
            await client.writeAuditLog('microi_save_go_view_design', id, JSON.stringify({ sha256: valid.sha256, componentCount: valid.componentCount }));
            response = i.administrative ? await client.administerTableData({ operation: exists ? 'update' : 'add', tableName: 'mic_data_dashboard', row: payload, id: exists ? id : undefined, confirmExecution: exists ? `UPDATE:mic_data_dashboard:${id}` : 'ADD:mic_data_dashboard' }) : exists ? await client.updateFormData('mic_data_dashboard', payload) : await client.addFormData('mic_data_dashboard', payload);
        }
        catch (e) {
            uncertain = e instanceof Error ? e.message : String(e);
        }
        // 未知传输结果先独立回读已知Id，不能自动再创建另一条示例或盲重传。
        const after = await query({ Id: id, _PageSize: 1 }, i.administrative);
        const saved = row(after);
        const verified = after.Code === 1 && saved?.Id === id && saved?.ProjectName === i.title && saved?.ContentData === valid.json
            && String(saved?.Remarks ?? '') === String(payload.Remarks) && (exists || String(saved?.State) === '1');
        return result({ Code: verified ? 1 : 0, Msg: verified ? 'GoView设计已保存并回读一致。' : uncertain || response?.Msg || '未确认保存成功；保留projectId并先回读。', Data: { Id: id, ContentHash: valid.sha256, Verified: verified, DesignerRoute: `/mic/data-dashboard/design/${id}`, PreviewRoute: `/mic/data-dashboard/preview/${id}` } }, !verified);
    });
}
//# sourceMappingURL=go-view-tools.js.map