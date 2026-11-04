function fieldKey(field) {
    return String(field?.Id || field?.Name || "");
}

function searchableText(value) {
    return String(value || "").normalize("NFKC").replace(/<[^>]*>/g, " ").trim().toLowerCase();
}

function isSearchableField(field) {
    if (!field || !fieldKey(field) || field._baseIsShow === false) return false;
    if ([false, 0, "0"].includes(field.Visible)) return false;
    // 折叠/未激活页签只是呈现状态；权限/V8隐藏的字段不能进入建议，也不能被定位重新开启。
    return field._isShow !== false || field._collapseHidden === true || field._fieldTabsHidden === true;
}

function fuzzyMatch(text, query) {
    let position = 0;
    for (const character of query) {
        position = text.indexOf(character, position);
        if (position < 0) return false;
        position++;
    }
    return true;
}

export function getFormFieldSuggestions(fields, query, options = {}) {
    const normalized = searchableText(query);
    const tokens = normalized.split(/\s+/).filter(Boolean);
    const tabs = Array.isArray(options.tabs) ? options.tabs : [];
    return (Array.isArray(fields) ? fields : []).filter(isSearchableField).filter(field => {
        const tab = tabs.find(item => [item.Id, item.Name].includes(field.Tab));
        return !tab || ![false, 0, "0"].includes(tab.Display);
    }).map((field, index) => {
        const label = String(field.Label || field.AsName || field.Name || "").replace(/<[^>]*>/g, " ").trim();
        const primary = searchableText(label);
        const text = [label, field.Name, field.AsName, field.Description].map(searchableText).join(" ");
        if (!tokens.every(token => text.includes(token) || fuzzyMatch(text, token))) return null;
        const rank = !normalized || primary === normalized ? 0 : primary.startsWith(normalized) ? 1 : primary.includes(normalized) ? 2 : 3;
        return { value: label, name: String(field.AsName || field.Name || ""), fieldId: fieldKey(field), rank, index };
    }).filter(Boolean).sort((a, b) => a.rank - b.rank || a.index - b.index).slice(0, options.limit ?? (normalized ? 50 : 20));
}

export async function revealFormField(form, key, options = {}) {
    const isCurrent = () => !form?._isDestroyed && (typeof options.isCurrent !== "function" || options.isCurrent());
    if (!form || !isCurrent()) return false;
    const field = (form.DiyFieldList || []).find(item => fieldKey(item) === String(key || ""));
    if (!isSearchableField(field)) return false;
    const tab = (form.FormTabs || []).find(item => [item.Id, item.Name].includes(field.Tab));
    if (tab && [false, 0, "0"].includes(tab.Display)) return false;
    const tabKey = tab ? (tab.Id || tab.Name) : form.FieldActiveTab;
    if (tab && tabKey !== form.FieldActiveTab) form.tabClickField?.({ name: tabKey, index: (form.FormTabs || []).indexOf(tab) });
    // 从未打开的Tab可能尚未建立折叠/字段页签归属，先由原运行态计算一次，
    // 再展开目标；不得依赖上一Tab留下的元数据或借定位恢复被权限隐藏的字段。
    form.RefreshDiyFieldRuntimeState?.(tabKey);
    if (!isSearchableField(field)) return false;

    // 只展开目标字段所属容器，复用既有运行态状态机，不更改元数据/个人设置。
    if (field._collapsedByFieldId) form.CollapseGroupState = { ...form.CollapseGroupState, [field._collapsedByFieldId]: false };
    if (field._fieldTabsStateKey && field._fieldTabsPaneKey) {
        form.FieldTabsState = { ...form.FieldTabsState, [field._fieldTabsStateKey]: field._fieldTabsPaneKey };
    }
    form.EnsureTabRendered?.(tabKey);
    const tabFields = form.DiyFieldListGrouped?.[tabKey] || [];
    const index = tabFields.findIndex(item => fieldKey(item) === fieldKey(field));
    if (index >= 0) form.renderedFieldCounts = { ...form.renderedFieldCounts, [tabKey]: Math.max(Number(form.renderedFieldCounts?.[tabKey] || 0), index + 1) };
    form.RefreshDiyFieldRuntimeState?.(tabKey);
    await form.$nextTick();
    if (!isCurrent() || !isSearchableField(field) || field._isShow === false) return false;
    // Id只用于等值比较，不拼进CSS选择器，且只查本表单，避免命中后台同名字段或注入选择器。
    const element = [...(form.$el?.querySelectorAll?.("[data-field-id]") || [])].find(item => item.dataset?.fieldId === String(field.Id || ""));
    if (!element) return false;
    element.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
    const control = element.querySelector?.('input:not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex="0"]');
    if (control) control.focus({ preventScroll: true });
    else { element.setAttribute?.("tabindex", "-1"); element.focus?.({ preventScroll: true }); }
    element.classList?.add("mci-form-field-located");
    element.addEventListener?.("animationend", () => element.classList?.remove("mci-form-field-located"), { once: true });
    return true;
}
