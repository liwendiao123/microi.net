const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** 复用已有展示配置保存两个导航开关；只合并目标键，避免覆盖旧配置或新增物理列。 */
export function setFormNavigationVisibility(table, key, value) {
    if (!['HideCount', 'HideBadge'].includes(key)) throw new Error('未知的分组导航开关');
    if (typeof value !== 'boolean') throw new Error('分组导航开关必须为布尔值');
    let config = table.FormPresentation;
    if (config == null || config === '') config = {};
    if (typeof config === 'string') {
        try { config = JSON.parse(config); }
        catch { throw new Error('现有表单展示配置不是有效 JSON，请先修复配置'); }
    }
    // 损坏的旧配置不能静默重置；否则切换一个开关会丢失其它展示设置。
    if (!isRecord(config) || (config.Navigation != null && !isRecord(config.Navigation))) {
        throw new Error('现有表单展示配置结构不正确，请先修复配置');
    }
    table.FormPresentation = JSON.stringify({ ...config, Navigation: { ...config.Navigation, [key]: value } });
    return table.FormPresentation;
}
