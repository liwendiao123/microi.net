// 历史 JsonTable 的角色值有 JSON 字符串和数组两种格式。载入选项不应触发表单写回。
export function uploadRoleIds(raw) {
    if (raw == null || raw === '') return [];
    let ids = raw;
    if (typeof raw === 'string') {
        try { ids = JSON.parse(raw); } catch { return [raw]; }
    }
    if (!Array.isArray(ids)) return [String(raw)];
    return [...new Set(ids.map(item => String(item?.Id ?? item ?? '').trim()).filter(Boolean))];
}

export function uploadDirectories(folders, tenant, parent = '') {
    const prefix = `${String(tenant).toLowerCase()}/`;
    const options = new Set();
    // 存储服务返回带租户的物理前缀，规则只写业务相对目录。每次只显示当前层。
    for (const folder of folders || []) {
        const full = String(folder.FullPath || '').replace(/^\/+|\/+$/g, '');
        if (!full.startsWith(prefix)) continue;
        const path = full.slice(prefix.length);
        const parts = path.split('/');
        if (parts.slice(0, -1).join('/') !== parent || parts.some(part => !part || part.startsWith('_') || ['.', '..'].includes(part))) continue;
        if (/^(?:micro-app$|ai-app|database-backups$|app-store$)/i.test(parts[0]) || /[\\?*{}[\]]/.test(path)) continue;
        options.add(path);
    }
    return [...options].sort((left, right) => left.localeCompare(right, 'zh-CN'));
}
