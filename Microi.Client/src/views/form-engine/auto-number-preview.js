export function getAutoNumberConfigurationError(field) {
    const numeric = /^(?:tinyint|smallint|mediumint|int|integer|bigint|decimal|numeric|float|double|real)/i.test(String(field?.Type || "").trim());
    return numeric && (String(field?.Config?.AutoNumberFixed || "").trim() || Number(field?.Config?.AutoNumberLength) > 1)
        ? "自动编号包含前缀或补零位数，数值字段无法原样保存；请将字段类型调整为 varchar 后再试。"
        : "";
}

export function buildAutoNumberPreviewRequest(context = {}) {
    const { field, fields = [], form = {}, table = {} } = context;
    if (!field?.Id || context.loadMode === "Design" || context.ready === false || getAutoNumberConfigurationError(field)) return null;
    if (!["Add", "Insert"].includes(context.formMode) && form._IsInTableAdd !== true) return null;
    const actual = form[field.AsName || field.Name] !== undefined ? form[field.AsName || field.Name] : form[field.Name];
    if (actual !== undefined && actual !== null && actual !== "" && actual !== 0 && actual !== "0") return null;
    const key = table.Name || table.Id || context.tableId;
    if (!key || !context.sysMenuId) return null;
    let related = field.Config?.AutoNumberFields || [];
    if (typeof related === "string") {
        try { related = JSON.parse(related); } catch { related = related.split(","); }
    }
    if (!Array.isArray(related)) related = [related];
    const data = Object.create(null);
    for (const item of related) {
        const definition = fields.find(candidate => candidate && [candidate.Id, candidate.Name, candidate.AsName].includes(String(item)));
        if (!definition?.Name || ["__proto__", "constructor", "prototype"].includes(definition.Name)) continue;
        const value = form[definition.AsName || definition.Name] !== undefined ? form[definition.AsName || definition.Name] : form[definition.Name];
        if (value !== undefined) data[definition.Name] = value;
    }
    // 仅发送分组所需的当前值，不把整张表单或客户端Config送入权威编号计算。
    // 复制普通传输数据，既不写表单模型，也不把有循环引用的UI对象当请求。
    try {
        return JSON.parse(JSON.stringify({
            FormEngineKey: key,
            _SysMenuId: context.sysMenuId,
            FieldIds: [field.Id],
            _FormData: data,
            ...(context.tableChildAuth ? { _TableChildAuth: context.tableChildAuth } : {})
        }));
    } catch { return null; }
}

export function readAutoNumberPreviewValue(result, fieldId) {
    let response = result;
    if (typeof response === "string") {
        try { response = JSON.parse(response); } catch { return ""; }
    }
    // 必须明确只读、不占号；普通保存响应或旧版非预估响应不能伪装成预览。
    if (response?.Code !== 1 || response.Data?.IsEstimate !== true || response.Data?.Reserved !== false) return "";
    const value = response.Data.Values?.[fieldId];
    return typeof value === "string" && value.trim() ? value : "";
}
