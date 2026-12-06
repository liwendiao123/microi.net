import { moduleFieldAccess, permissionIds, resolvedModuleFieldAccess } from "../../utils/module-field-permissions.js";
import { getFormFieldDisplayValue, getFormRecordDisplayTitle } from "./field-display-value.js";

const PREVIEW_VALUE_COMPONENTS = new Set([
    "Text", "Textarea", "AutoNumber", "NumberText", "DateTime", "Date", "Time", "Switch",
    "Select", "Radio", "MultipleSelect", "Checkbox"
]);
function parseJson(value, fallback) {
    if (typeof value !== "string") return value || fallback;
    try { return JSON.parse(value) || fallback; } catch { return fallback; }
}

function isVisible(value) {
    return value === true || value === 1 || value === "1" || value === "true";
}

export function buildListFormPreview(metadata, row, { user, phone, hideFields = [], titleFields = [], auditFields = [], listFieldIds = [], listedOnly = false } = {}) {
    const table = metadata.table.Data;
    const menu = metadata.menu.Data;
    const fieldAccess = metadata.fields.DataAppend?.FieldAccess;
    const roles = new Set(permissionIds(user?._Roles || user?.RoleIds));
    const hidden = new Set(Array.isArray(hideFields) ? hideFields : []);
    const audit = new Set(Array.isArray(auditFields) ? auditFields : []);
    const listFields = new Set(Array.isArray(listFieldIds) ? listFieldIds.map(String) : []);
    const hasFormIn = Boolean(table.InFormV8);
    const titleSelection = parseJson(titleFields, []);
    const columns = Array.isArray(titleSelection) ? titleSelection : [];
    const formColumnNames = new Set(["id", ...Array.from(audit, name => String(name).toLowerCase())]);
    for (const field of metadata.fields.Data) {
        if (field?.Name) formColumnNames.add(field.Name.toLowerCase());
    }
    const aliasesByFieldId = new Map();
    const aliasOwners = new Map();
    // 查询可以用 AsName 代替物理字段名。只还原单一归属、且不占用其他表单列名的别名。
    for (const column of columns) {
        const alias = typeof column?.AsName === "string" ? column.AsName.trim() : "";
        if (!column?.Id || !alias) continue;
        const key = alias.toLowerCase();
        aliasOwners.set(key, aliasOwners.has(key) ? null : column.Id);
        if (!formColumnNames.has(key)) aliasesByFieldId.set(column.Id, { column, alias, key });
    }
    const tabs = parseJson(table.Tabs, []);
    const hiddenTabs = new Set((Array.isArray(tabs) ? tabs : [])
        .filter(tab => tab && [false, 0, "0"].includes(tab.Display))
        .flatMap(tab => [tab.Id, tab.Name]).filter(Boolean));
    const visibleFields = metadata.fields.Data.filter(field => {
        if (!field?.Name || !PREVIEW_VALUE_COMPONENTS.has(field.Component) || hidden.has(field.Name) || hiddenTabs.has(field.Tab)
            || !isVisible(phone ? field.AppVisible : field.Visible)
            || (!isVisible(table.DisplayDefaultField) && audit.has(field.Name))) return false;
        // FormIn 可能按照完整记录调整显隐。先复用正在展示的列表列，把其他字段留给正式初始化。
        if ((hasFormIn || listedOnly) && (!row || !listFields.has(String(field.Id)))) return false;
        const bindRoles = permissionIds(field.BindRole);
        if (bindRoles.length && user?._IsAdmin !== true && !bindRoles.some(role => roles.has(role))) return false;
        const access = resolvedModuleFieldAccess(fieldAccess, field.Name)
            || moduleFieldAccess(menu.FieldPermissions, user, field.Name);
        return access.visible;
    });
    const readableFields = [];
    const values = Object.create(null);
    // 只取普通字段的短标量值。列表装饰、文件地址、选项保存键、模板和自定义控件不进入预览。
    for (const field of visibleFields) {
        if (!row || field.V8TmpEngineForm || field.V8TmpEngineTable) continue;
        const fieldKey = field.Name.toLowerCase();
        const aliasedColumn = aliasesByFieldId.get(field.Id);
        const safeAlias = aliasedColumn?.column.Name === field.Name
            && (!aliasedColumn.column.TableId || !field.TableId || aliasedColumn.column.TableId === field.TableId)
            && aliasOwners.get(aliasedColumn.key) === field.Id;
        const hasCanonicalValue = Object.hasOwn(row, field.Name)
            && (!aliasOwners.has(fieldKey) || aliasOwners.get(fieldKey) === field.Id);
        const key = hasCanonicalValue ? field.Name : safeAlias ? aliasedColumn.alias : "";
        if (!key || !Object.hasOwn(row, key)) continue;
        const config = parseJson(field.Config, {});
        const value = row[key];
        if (config.DevComponentName || config.Password || config.ShowPassword
            || [config.InputType, config.Type, config.TextType, config.Text?.Type]
                .some(type => typeof type === "string" && type.toLowerCase() === "password")
            || /pwd|password|passphrase|secret|token|credential|(?:api|access|client|private)[_-]?key|connectionstring/i.test(field.Name)
            || !["number", "string", "boolean"].includes(typeof value)
            || (typeof value === "string" && /^\s*[\[{]/.test(value))) continue;
        const definition = { ...field, AsName: undefined, Config: config, Data: parseJson(field.Data, []) };
        values[field.Name] = typeof value === "string" ? value.slice(0, 240) : value;
        if (!getFormFieldDisplayValue(values, definition, { emptyText: "", requireOptionLabel: true })) {
            delete values[field.Name];
            continue;
        }
        readableFields.push(definition);
    }
    const titleOrder = columns.map(item => typeof item === "object" ? item?.Id || item?.Name : item)
        .map(id => readableFields.find(field => field.Id === id || field.Name === id)).filter(Boolean);
    const title = getFormRecordDisplayTitle(values, titleOrder, readableFields);
    return { title, values };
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
        preview: buildListFormPreview(metadata, row, { ...options, listedOnly: Boolean(context.childAuth) || options?.listedOnly })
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
