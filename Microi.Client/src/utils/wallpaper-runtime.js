import { shallowReactive } from 'vue';
import { normalizeLoginWallpapers, pickNextLoginWallpaper } from './login-wallpaper.js';
import { resolveLoginResourceUrl } from './login-branding.js';

const sessions = new WeakMap();
const text = value => value == null ? '' : String(value).trim();

export function wallpaperFlag(value) {
    if (value === true || value === 1) return true;
    if (value === false || value === 0) return false;
    const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
    return null;
}

export function resolveWallpaperPolicy(store, scene, resolveUrl, user = store.GetCurrentUser || {}) {
    const system = store.SysConfig || {};
    const desktop = scene === 'desktop';
    // 随机与固定图片是两个独立配置；个人的明确0关闭随机，空/null才继承租户。
    const personalRandom = desktop ? wallpaperFlag(user.RandomDesktopBg) : null;
    const random = personalRandom ?? wallpaperFlag(system[desktop ? 'DesktopBgImgRandom' : 'LoginBgImgRandom']) ?? false;
    const preferredId = text(store.materialWallpaperId || user.LoginWallpaper);
    const personalUrl = desktop ? resolveUrl(user.DesktopBg) : '';
    const systemUrl = resolveUrl(system[desktop ? 'DesktopBgImg' : 'LoginBgImg']);
    return { random, preferredId, personalUrl, systemUrl, userId: text(user.Id) };
}

function session(store) {
    const endpoint = `${text(store.ApiBase).replace(/\/+$/, '')}|${text(store.OsClient).toLowerCase()}`;
    let value = sessions.get(store);
    if (!value || value.endpoint !== endpoint) {
        value = { endpoint, state: shallowReactive({ rows: [], loginUrl: '', desktopUrl: '' }), catalog: null, choices: new Map(), latest: new Map() };
        sessions.set(store, value);
    }
    return value;
}

export const getWallpaperRuntime = store => session(store).state;

export function preloadWallpaper(url, timeout = 4000) {
    if (!url || typeof Image === 'undefined') return Promise.resolve(false);
    return new Promise(resolve => {
        const image = new Image();
        let settled = false;
        const finish = success => {
            if (settled) return;
            settled = true; clearTimeout(timer); image.onload = null; image.onerror = null;
            resolve(success);
        };
        const timer = setTimeout(() => finish(false), timeout);
        image.onload = () => finish((image.naturalWidth || image.width) > 0);
        image.onerror = () => finish(false);
        image.src = url;
    });
}

export async function prepareRuntimeWallpaper(store, scene, { requestCatalog, resolveUrl, user, preload = preloadWallpaper, random = Math.random, forceCatalog = false } = {}) {
    const active = session(store);
    const policy = resolveWallpaperPolicy(store, scene, resolveUrl, user);
    const key = JSON.stringify([scene, policy]);
    active.latest.set(scene, key);
    const loadCatalog = () => {
        active.catalog ||= Promise.resolve().then(requestCatalog).then(result => {
            if (result?.Code === 1) active.state.rows = normalizeLoginWallpapers(result.Data, resolveUrl);
            return active.state.rows;
        }).catch(() => []);
        return active.catalog;
    };
    if (forceCatalog) await loadCatalog();
    let choice = active.choices.get(key);
    if (!choice) {
        // 一个document内只抽取一次；登录、启动等待、玻璃和WebOS复用同一个Promise，
        // 不能在computed重算/切材质时重抽，更不能把临时随机写回用户偏好。
        choice = (async () => {
            if (policy.random || policy.preferredId) {
                await loadCatalog();
            }
            const fixed = policy.personalUrl || active.state.rows.find(row => row.Id === policy.preferredId)?.Url || policy.systemUrl;
            let url = fixed;
            if (policy.random && active.state.rows.length) {
                const attempted = new Set();
                const deadline = Date.now() + 8000;
                for (let attempt = 0; attempt < 3 && Date.now() < deadline; attempt += 1) {
                    const row = pickNextLoginWallpaper(active.state.rows.filter(item => !attempted.has(item.Url)), '', random);
                    if (!row) break;
                    attempted.add(row.Url);
                    if (await preload(row.Url, Math.min(4000, Math.max(1, deadline - Date.now())))) { url = row.Url; break; }
                }
            }
            if (url && !policy.random) await preload(url);
            return url;
        })();
        active.choices.set(key, choice);
    }
    const url = await choice;
    // API/租户、账号或策略变化后，迟到结果不得覆盖当前场景；回到已解析策略直接复用原图。
    if (sessions.get(store) === active && active.latest.get(scene) === key) active.state[`${scene}Url`] = url;
    return active.state;
}

export function prepareFrameworkWallpaper(store, scene, client, options = {}) {
    return prepareRuntimeWallpaper(store, scene, {
        requestCatalog: () => client.PostAsync({ url: '/apiengine/platform-login-wallpapers', data: { OsClient: store.OsClient }, timeout: 8000, skipAuthorization: true, suppressAuthFailure: true, suppressErrorNotification: true }),
        resolveUrl: value => resolveLoginResourceUrl(value, (path, noImage) => client.GetServerPath(path, noImage)),
        ...options
    });
}

export function previewRuntimeWallpaper(store, scene, wallpaper) {
    // 明确手选只覆盖本次document；刷新仍重新按随机开关执行，不产生第二份持久偏好。
    const active = session(store);
    active.latest.set(scene, Symbol('preview'));
    active.state[`${scene}Url`] = text(wallpaper?.Url);
}
