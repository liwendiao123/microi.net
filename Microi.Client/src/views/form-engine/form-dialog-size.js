// 只接收安全CSS长度，不接受url/var/表达式或样式片段；无单位按px。
export function normalizeFormDialogHeight(value) {
    if (value === null || value === undefined || value === '') return '';
    const text = String(value).trim();
    const match = text.match(/^(\d+(?:\.\d+)?)\s*(px|%|vh|dvh|svh|lvh|vw|rem|em|vmin|vmax|cm|mm|in|pt|pc)?$/i);
    if (!match || !Number.isFinite(Number(match[1])) || Number(match[1]) <= 0 || Number(match[1]) > 100000) return '';
    return `${Number(match[1])}${(match[2] || 'px').toLowerCase()}`;
}

const layoutOnly = new Set(['Divider', 'Empty', 'StaticText', 'Html', 'HTML', 'Button', 'Alert']);
const tall = new Map([['Textarea', 104], ['RichText', 220], ['CodeEditor', 200], ['JsonTable', 220], ['TableChild', 260], ['ImgUpload', 120], ['FileUpload', 112], ['Map', 260], ['MapArea', 260]]);
function configOf(field) { try { return typeof field.Config === 'string' ? JSON.parse(field.Config) : field.Config || {}; } catch { return {}; } }

/** 按最大Tab的全部有效字段估算，不依赖当前选中Tab、加载中的DOM或字段值。 */
export function estimateFormDialogHeight(table = {}, fields = []) {
    const columns = Math.min(3, Math.max(1, Number(table.Column) || 2));
    const groups = new Map();
    let hasGrouping = false;
    for (const field of Array.isArray(fields) ? fields : []) {
        if (!field || [0, false, '0', 'false'].includes(field.Visible) || layoutOnly.has(field.Component)) continue;
        const tab = String(field.Tab || '');
        hasGrouping ||= !!tab;
        const group = groups.get(tab) || { height: 0, units: 0, rowHeight: 0 };
        if (['CollapseGroup', 'Tabs'].includes(field.Component)) {
            if (group.units) { group.height += group.rowHeight; group.units = 0; group.rowHeight = 0; }
            group.height += field.Component === 'CollapseGroup' ? 40 : 44;
        } else {
            const configuredSpan = Number(field.FormWidth);
            const full = configuredSpan >= 24 || tall.has(field.Component);
            const units = full ? columns : configuredSpan > 0 ? Math.max(1, Math.ceil(configuredSpan / (24 / columns))) : 1;
            if (group.units + units > columns) { group.height += group.rowHeight; group.units = 0; group.rowHeight = 0; }
            let height = tall.get(field.Component) || 46;
            if (field.Description) height += 18;
            if (field.Component === 'CodeEditor') height = Math.min(360, Math.max(height, Number(configOf(field).CodeEditor?.Height) || 0));
            group.rowHeight = Math.max(group.rowHeight, height);
            group.units += units;
            if (group.units >= columns) { group.height += group.rowHeight; group.units = 0; group.rowHeight = 0; }
        }
        groups.set(tab, group);
    }
    const groupHeight = group => group ? group.height + group.rowHeight : 0;
    const shared = hasGrouping ? groupHeight(groups.get('')) : 0;
    const largest = hasGrouping
        ? shared + Math.max(0, ...[...groups.entries()].filter(([tab]) => tab).map(([, group]) => groupHeight(group)))
        : groupHeight(groups.get(''));
    const chrome = 158 + (hasGrouping ? 44 : 0) + (table.FormBannerEnabled === 0 ? 0 : 64);
    return `${Math.max(280, Math.min(960, Math.ceil(largest + chrome)))}px`;
}

export function resolveFormDialogHeight({ height, table, fields } = {}) {
    return normalizeFormDialogHeight(height) || normalizeFormDialogHeight(table?.FormOpenHeight) || estimateFormDialogHeight(table, fields);
}
