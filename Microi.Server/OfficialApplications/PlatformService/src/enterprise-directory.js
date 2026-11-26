export const enterpriseDirectoryKinds = Object.freeze({
    sys_user: 'User', sys_dept: 'Department', diy_job: 'Job', sys_role: 'Role', sys_osclients: 'Tenant'
});

export function directoryKind(tableName) {
    return enterpriseDirectoryKinds[String(tableName || '').toLowerCase()] || '';
}

export function directoryIsProtected(record) {
    return Number(record?.Level || 0) >= 9999 || /^admin$/i.test(String(record?.Account || ''));
}

export function directoryIsAssignablePerson(record) {
    return Boolean(record?.Id && record.Account && Number(record.State) === 1
        && Number(record.IsDeleted) !== 1 && !/^admin$/i.test(String(record.Account).trim()));
}

export function directoryAssignments(people, systems, rolesBySystem, managedSystems) {
    const personIds = [...new Set(people.filter(Boolean))];
    const targets = [...new Set(systems.filter(Boolean))];
    const managed = new Set(managedSystems.map(system => system.OsClient));
    if (!personIds.length || !targets.length) throw new Error('请选择企业人员和所属系统。');
    if (targets.some(target => !managed.has(target))) throw new Error('所选系统的纳管状态已变化，请刷新后重选。');
    return targets.map(target => ({
        target,
        people: personIds,
        roleIds: [...new Set(rolesBySystem[target] || [])]
    }));
}

export async function directoryConcurrent(items, run, concurrency = 3) {
    const output = new Array(items.length);
    let position = 0;
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (position < items.length) {
            const index = position++;
            output[index] = await run(items[index]);
        }
    }));
    return output;
}

export async function directoryAddMembers(assignments, { call, requestIdFor }) {
    const memberResult = (target, sourceUserId, member, existing) => ({
        target, sourceUserId,
        status: Number(member?.Enabled) !== 1 ? 'disabled' : existing ? 'existing' : 'added'
    });
    const results = await directoryConcurrent(assignments, async ({ target, people, roleIds }) => {
        const results = [];
        for (const sourceUserId of people) {
            try {
                const result = await call('AddMember', {
                    Target: target, SourceUserId: sourceUserId, RoleIds: roleIds,
                    RequestId: requestIdFor(target, sourceUserId)
                });
                if (!result?.Member) throw new Error('接口未返回成员回执。');
                results.push(memberResult(target, sourceUserId, result.Member, result.Existing));
            } catch (error) {
                try {
                    const members = await call('Members', { Target: target });
                    const member = members.find(item => item.SourceUserId === sourceUserId);
                    if (member) {
                        results.push(memberResult(target, sourceUserId, member, true));
                        continue;
                    }
                    results.push({ target, sourceUserId, status: 'failed', message: error.message });
                } catch {
                    results.push({ target, sourceUserId, status: 'unknown', message: '未能回读成员状态，请核对后再试。' });
                }
            }
        }
        return results;
    });
    return results.flat();
}

export function directoryCanonical(value) {
    if (Array.isArray(value)) return value.map(directoryCanonical);
    if (value && typeof value === 'object')
        return Object.fromEntries(Object.keys(value).sort().map(key => [key, directoryCanonical(value[key])]));
    return value;
}

export async function directoryHash(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(directoryCanonical(value)));
    return sha256(bytes);
}

export function directoryRequestId(random = globalThis.crypto) {
    if (typeof random?.randomUUID === 'function') return random.randomUUID();
    if (typeof random?.getRandomValues !== 'function')
        throw new Error('浏览器无法生成安全随机数，请使用受支持的浏览器重试。');
    const bytes = random.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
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
        Disposition: 'KeepLocal',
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

const standardRolePermissions = ['Read', 'Add', 'Edit', 'Del', 'Export', 'Import'];
export const directoryRoleButtonGroups = ['MoreBtns', 'ExportMoreBtns', 'BatchSelectMoreBtns', 'PageBtns', 'PageTabs', 'FormBtns'];

export function setRoleMenuChecked(row, checked) {
    row._Check = Boolean(checked);
    row.Permission = checked ? [...new Set([
        ...standardRolePermissions,
        ...directoryRoleButtonGroups.flatMap(group => (row[group] || []).map(button => button.Id).filter(Boolean))
    ])] : [];
    for (const child of row._Child || []) setRoleMenuChecked(child, checked);
}

export function ensureRoleMenuPathReadable(row, parentById) {
    for (let node = row; node; node = parentById[node.Id]) {
        node._Check = true;
        const permissions = node.Permission || [];
        node.Permission = [...new Set(['Read', ...permissions])];
    }
}
import sha256 from 'js-sha256';

