// 登录前只保留渲染所需标量；快照绝不进入 CurrentUser、权限判断或请求身份。
export const LOGIN_APPEARANCE_FIELDS = Object.freeze([
    'ThemeMode', 'ThemeMaterial', 'ThemeColor', 'MenuTextColor', 'CornerStyle', 'NavigationLayout',
    'MenuChildExpandMode', 'UiDensityScale', 'DisableGradient', 'DisableShadow',
    'DisableButtonIcon', 'LoginStyle', 'LoginWallpaper'
]);

export function loginAppearanceStorageKey(store) {
    let api = '';
    try {
        const url = new URL(String(store.ApiBase || '').trim());
        // 域名大小写等价，API路径可能大小写敏感；地址中的凭据/查询不进入设备键。
        if (/^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash) {
            api = url.origin + url.pathname.replace(/\/+$/, '');
        }
    } catch { /* 未确定运行目标前不读写上一个目标的外观。 */ }
    const tenant = String(store.OsClient || '').trim().toLowerCase();
    return api && tenant ? `microi:login-appearance:${api}|${tenant}` : '';
}

function projectAppearance(value) {
    const projected = {};
    for (const key of LOGIN_APPEARANCE_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(value || {}, key)) continue;
        const item = value[key];
        if (item === null || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))
            || (typeof item === 'string' && item.length <= 100)) projected[key] = item;
    }
    return projected;
}

export function rememberLoginAppearance(store, user) {
    const key = loginAppearanceStorageKey(store);
    // 仅真实会话的成功用户投影/偏好回执更新快照；退出和失败不会清空最后外观。
    if (!key || !store.Token || !user?.Id) return;
    try {
        localStorage.setItem(key, JSON.stringify({ version: 1, userId: String(user.Id), preferences: projectAppearance(user) }));
    } catch { /* 禁用设备存储时，本次会话仍正常显示。 */ }
}

export function rememberLoginAppearancePatch(store, patch) {
    const user = store.GetCurrentUser || {};
    if (!store.Token || !user.Id) return;
    let confirmed = {};
    try {
        const key = loginAppearanceStorageKey(store);
        const snapshot = key ? JSON.parse(localStorage.getItem(key) || 'null') : null;
        if (snapshot?.version === 1 && snapshot.userId === String(user.Id)) confirmed = projectAppearance(snapshot.preferences);
    } catch { /* 快照丢失时只记录本次已确认字段，不采集其它仍在保存中的乐观值。 */ }
    rememberLoginAppearance(store, { Id: user.Id, ...confirmed, ...projectAppearance(patch) });
}

export function getLoginAppearanceUser(store) {
    const actual = store.GetCurrentUser || {};
    const hasSession = actual.Id && (store.Token || typeof store.Token === 'undefined');
    if (hasSession && !store.loginAppearanceActive) return actual;
    // 直接访问登录路由时可能仍有旧会话；登录页仅使用其安全外观，且允许本次匿名预览。
    let appearance = hasSession ? { Id: actual.Id, ...projectAppearance(actual) } : {};
    try {
        const key = loginAppearanceStorageKey(store);
        const snapshot = key ? JSON.parse(localStorage.getItem(key) || 'null') : null;
        if (!hasSession && snapshot?.version === 1 && typeof snapshot.userId === 'string' && snapshot.userId) {
            appearance = { Id: snapshot.userId, ...projectAppearance(snapshot.preferences) };
        }
    } catch { /* 损坏或旧版快照安全回退租户配置，不影响登录。 */ }
    const preview = projectAppearance(store.loginAppearancePreview);
    // 虚拟 Id 仅供 hasInstalledUserPreference 判断空值继承，绝不能作为登录身份。
    return Object.keys(preview).length ? { ...appearance, Id: appearance.Id || 'login-preview', ...preview } : appearance;
}
