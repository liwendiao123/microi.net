import { moduleFieldAccess, permissionIds, resolvedModuleFieldAccess } from "../../utils/module-field-permissions.js";
import { getFormFieldDisplayValue, getFormRecordDisplayTitle } from "./field-display-value.js";

const PREVIEW_VALUE_COMPONENTS = new Set([
    "Text", "Textarea", "AutoNumber", "NumberText", "DateTime", "Date", "Time", "Switch",
    "Select", "Radio", "MultipleSelect", "Checkbox"
]);
const NON_FIELD_COMPONENTS = new Set([
    "Alert", "Button", "CollapseGroup", "Divider", "StaticText", "Tabs", "Html", "HTML"
]);
const FORM_COLUMNS = new Set([1, 2, 3, 4, 6]);

function parseJson(value, fallback) {
    if (typeof value !== "string") return value || fallback;
    try { return JSON.parse(value) || fallback; } catch { return fallback; }
}

function isVisible(value) {
    return value === true || value === 1 || value === "1" || value === "true";
}

export function buildListFormPreview(metadata, row, { user, phone, hideFields = [], titleFields = [], auditFields = [], listFieldIds = [] } = {}) {
    const table = metadata.table.Data;
    const menu = metadata.menu.Data;
    const fieldAccess = metadata.fields.DataAppend?.FieldAccess;
    const roles = new Set(permissionIds(user?._Roles || user?.RoleIds));
    const hidden = new Set(Array.isArray(hideFields) ? hideFields : []);
    const audit = new Set(Array.isArray(auditFields) ? auditFields : []);
    const listFields = new Set(Array.isArray(listFieldIds) ? listFieldIds.map(String) : []);
    const hasFormIn = Boolean(table.InFormV8);
    const visibleFields = metadata.fields.Data.filter(field => {
        if (!field?.Name || hidden.has(field.Name) || NON_FIELD_COMPONENTS.has(field.Component)
            || !isVisible(phone ? field.AppVisible : field.Visible)
            || (!isVisible(table.DisplayDefaultField) && audit.has(field.Name))) return false;
        // FormIn 可能按照完整记录调整显隐。先复用正在展示的列表列，把其他字段留给正式初始化。
        if (hasFormIn && (!row || !listFields.has(String(field.Id)))) return false;
        const bindRoles = permissionIds(field.BindRole);
        if (bindRoles.length && user?._IsAdmin !== true && !bindRoles.some(role => roles.has(role))) return false;
        const access = resolvedModuleFieldAccess(fieldAccess, field.Name)
            || moduleFieldAccess(menu.FieldPermissions, user, field.Name);
        return access.visible;
    });
    const previewFields = new Map();
    const values = Object.create(null);
    // 只取普通字段的短标量值。列表装饰、文件地址、选项保存键、模板和自定义控件不进入预览。
    for (const field of visibleFields) {
        if (!PREVIEW_VALUE_COMPONENTS.has(field.Component) || field.V8TmpEngineForm || field.V8TmpEngineTable
            || !row || !Object.hasOwn(row, field.Name)) continue;
        const config = parseJson(field.Config, {});
        const value = row[field.Name];
        if (config.DevComponentName || config.Password || config.ShowPassword
            || [config.InputType, config.Type, config.TextType, config.Text?.Type]
                .some(type => typeof type === "string" && type.toLowerCase() === "password")
            || /pwd|password|passphrase|secret|token|credential|(?:api|access|client|private)[_-]?key|connectionstring/i.test(field.Name)
            || !["number", "string", "boolean"].includes(typeof value)
            || (typeof value === "string" && /^\s*[\[{]/.test(value))) continue;
        values[field.Name] = typeof value === "string" ? value.slice(0, 240) : value;
        previewFields.set(field.Name, { ...field, AsName: undefined, Config: config, Data: parseJson(field.Data, []) });
    }
    const readableFields = [...previewFields.values()];
    const titleOrder = (Array.isArray(titleFields) ? titleFields : []).map(item => typeof item === "object" ? item?.Id || item?.Name : item)
        .map(id => readableFields.find(field => field.Id === id || field.Name === id)).filter(Boolean);
    const title = getFormRecordDisplayTitle(values, titleOrder, readableFields);
    const configuredTabs = parseJson(table.Tabs, []);
    const tabs = Array.isArray(configuredTabs) ? configuredTabs : [];
    const shownTabs = tabs.filter(tab => tab?.Name && ![false, 0, "0"].includes(tab.Display));
    const belongsToTab = (field, tab) => !field.Tab || field.Tab === tab.Id || field.Tab === tab.Name;
    const previewTabs = hasFormIn ? shownTabs.filter(tab => visibleFields.some(field => belongsToTab(field, tab))) : shownTabs;
    const first = previewTabs[0];
    const columns = Number(table.Column);
    const defaultSpan = FORM_COLUMNS.has(columns) ? 24 / columns : 24;
    const fields = visibleFields
        .filter(field => first ? belongsToTab(field, first) : !hasFormIn || !tabs.length || !field.Tab)
        .slice(0, 24)
        .map(field => ({
            name: field.Name,
            label: field.Label || field.Name,
            span: Math.min(24, Math.max(1, Math.trunc(Number(field.FormWidth)) || defaultSpan)),
            value: previewFields.has(field.Name)
                ? getFormFieldDisplayValue(values, previewFields.get(field.Name), { emptyText: "", requireOptionLabel: true })
                : ""
        }));
    return { title, tabs: previewTabs.slice(0, 12).map(tab => tab.Name), fields };
}

export function listFormOpenMatches(open, context, rowId) {
    return !!open && !!context && open.scope === context.scope && open.key === context.key
        && String(open.rowId || "") === String(rowId || "");
}

export function makeListFormOpen(context, metadata, rowId, row, options) {
    return {
        id: Symbol(),
        scope: context.scope,
        key: context.key,
        rowId,
        metadata,
        preview: buildListFormPreview(metadata, row, options)
    };
}

let pageOpen;
let pageOpenTimer;

// 页面跳转只移交正在打开的一条记录的展示投影，且只可消费一次。
export function stageListFormPage(open) {
    pageOpen = open;
    clearTimeout(pageOpenTimer);
    pageOpenTimer = setTimeout(() => { pageOpen = null; }, 5_000);
    pageOpenTimer.unref?.();
}

export function takeListFormPage(context, rowId) {
    if (!listFormOpenMatches(pageOpen, context, rowId)) return null;
    clearTimeout(pageOpenTimer);
    const open = pageOpen;
    pageOpen = null;
    return open;
}
