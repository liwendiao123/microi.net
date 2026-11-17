export const enterpriseDirectoryKinds = Object.freeze({
    sys_user: 'User', sys_dept: 'Department', diy_job: 'Job', sys_role: 'Role', sys_osclients: 'Tenant'
});

export function directoryKind(tableName) {
    return enterpriseDirectoryKinds[String(tableName || '').toLowerCase()] || '';
}

export function directoryCanonical(value) {
    if (Array.isArray(value)) return value.map(directoryCanonical);
    if (value && typeof value === 'object')
        return Object.fromEntries(Object.keys(value).sort().map(key => [key, directoryCanonical(value[key])]));
    return value;
}

export async function directoryHash(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(directoryCanonical(value)));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function directoryIds(value) {
    if (value == null || value === '') return [];
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (!Array.isArray(parsed)) throw new Error('目录关联数据格式无效。');
    const result = [];
    const visit = item => {
        if (Array.isArray(item)) item.forEach(visit);
        else if (typeof item === 'string' && item) result.push(item);
        else if (item?.Id) result.push(item.Id);
        else if (item != null) throw new Error('目录关联缺少稳定 Id。');
    };
    parsed.forEach(visit);
    return [...new Set(result)];
}

export function directoryResolutionRows(plan) {
    const summary = JSON.parse(plan.SummaryJson || '{}');
    return (summary.Candidates || []).map(candidate => ({
        ...candidate,
        Disposition: candidate.Protected ? 'KeepLocal' : '',
        SourceId: '',
        NewAccount: ''
    }));
}

export function validateDirectoryResolutions(rows) {
    const unresolved = rows.filter(row => !row.Protected &&
        (!['Bind', 'Import', 'KeepLocal'].includes(row.Disposition)
            || (row.Disposition === 'Bind' && !row.SourceId)));
    if (unresolved.length) throw new Error(`还有 ${unresolved.length} 条记录需要核对，不能自动按同名合并。`);
    return rows.filter(row => !row.Protected).map(({ Kind, TargetId, Disposition, SourceId, NewAccount }) =>
        ({ Kind, TargetId, Disposition, SourceId, NewAccount }));
}

export const directoryModeLabels = Object.freeze({
    Independent: '独立管理', Prepared: '接入准备中', Managed: '统一纳管', Detaching: '退出处理中', Observed: '仅汇总查看'
});

export function directoryRoleTree(catalog, roleId) {
    const limits = new Map((catalog.Limits || []).filter(limit => limit.RoleId === roleId && limit.Type === 'Menu')
        .map(limit => [limit.FkId, directoryIds(limit.Permission)]));
    const nodes = new Map((catalog.Menus || []).map(menu => [menu.Id,
        { ...structuredClone(menu), _Child: [], Permission: limits.get(menu.Id) || [], _Check: (limits.get(menu.Id) || []).length > 0 }]));
    const roots = [];
    for (const node of nodes.values()) {
        const seen = new Set([node.Id]);
        let ancestor = nodes.get(node.ParentId);
        while (ancestor) {
            if (seen.has(ancestor.Id)) throw new Error('目标菜单存在循环，不能编辑权限。');
            seen.add(ancestor.Id);
            ancestor = nodes.get(ancestor.ParentId);
        }
        const parent = nodes.get(node.ParentId);
        if (parent) parent._Child.push(node);
        else roots.push(node);
    }
    return { roots, parentById: Object.fromEntries([...nodes.values()].map(node => [node.Id, nodes.get(node.ParentId)])) };
}

export function directoryMenuGrants(rows) {
    const result = [];
    const visit = nodes => {
        for (const node of nodes) {
            if (node._Check || node.Permission?.length)
                result.push({ Id: node.Id, Permission: JSON.stringify([...new Set(['Read', ...(node.Permission || [])])]) });
            visit(node._Child || []);
        }
    };
    visit(rows);
    return result;
}
