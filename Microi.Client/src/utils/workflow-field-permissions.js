// 节点配置是可见字段白名单；设计器会省略全部未勾选的行，[] 不能解释成未配置。
export function parseWorkflowFieldPermissions(raw) {
    if (raw == null || raw === "") {
        return { enabled: false, showFields: [], readonlyFields: [], hideFields: [] };
    }
    const rows = typeof raw === "string" ? JSON.parse(raw) : raw;
    // 老设计器也曾把未配置保存成 JSON 字符串 null，仍按未配置兼容。
    if (rows === null) return { enabled: false, showFields: [], readonlyFields: [], hideFields: [] };
    if (!Array.isArray(rows)) throw new Error("工作流节点字段配置必须为数组");
    const enabledValue = value => value === true || value === 1 || value === "1" || value === "true";
    const showFields = new Set();
    const readonlyFields = new Set();
    const hideFields = new Set();
    for (const row of rows) {
        if (!row || typeof row.Name !== "string" || !row.Name.trim()) {
            throw new Error("工作流节点字段配置缺少字段名");
        }
        if (enabledValue(row.Display)) showFields.add(row.Name);
        else hideFields.add(row.Name);
        // 未明确允许编辑的字段保持只读，兼容历史的布尔、数字及字符串存储。
        if (!enabledValue(row.Edit)) readonlyFields.add(row.Name);
    }
    return { enabled: true, showFields: [...showFields], readonlyFields: [...readonlyFields], hideFields: [...hideFields] };
}
