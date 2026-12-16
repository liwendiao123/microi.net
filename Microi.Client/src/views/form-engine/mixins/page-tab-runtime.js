export function getPageTabFilterWhere(tab, currentUserId) {
    if (tab?.TargetSysMenuId || !Array.isArray(tab?.FilterWhere) || !tab.FilterWhere.every(Array.isArray)) {
        return null;
    }
    const userId = String(currentUserId ?? "").trim();
    if (!userId && tab.FilterWhere.some(condition => condition.includes("$CurrentUser.Id$"))) {
        return [["AND", "Id", "=", "__no_logged_in_user__"]];
    }
    return tab.FilterWhere.map(condition => condition.map(value => value === "$CurrentUser.Id$" ? userId : value));
}

export function getVisiblePageTabs(pageTabs) {
    if (!Array.isArray(pageTabs)) return [];
    return pageTabs.filter((tab) => tab && tab.IsVisible == true);
}

export function resolveInitialPageTab(pageTabs, options = {}) {
    const visibleTabs = getVisiblePageTabs(pageTabs);
    if (visibleTabs.length === 0) return null;

    const queryTab = options.queryTab;
    if (queryTab !== undefined && queryTab !== null && String(queryTab) !== "") {
        const requestedTab = visibleTabs.find((tab) => String(tab.Name) === String(queryTab));
        if (requestedTab) return requestedTab;
    }

    const currentTabId = options.currentTabId;
    if (currentTabId !== undefined && currentTabId !== null && String(currentTabId) !== "") {
        const currentTab = visibleTabs.find((tab) => String(tab.Id) === String(currentTabId));
        if (currentTab) return currentTab;
    }

    return visibleTabs[0];
}
