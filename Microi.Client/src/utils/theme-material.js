import { hasInstalledUserPreference } from './user-visual-preferences.js';
import { getContrastRatio, hexToRgb, mixColors, normalizeHexColor } from './theme-color.js';

export const THEME_MATERIALS = Object.freeze(['Solid', 'Glass', 'Frosted', 'Liquid']);

export function normalizeThemeMaterial(value, fallback = 'System') {
    const key = String(value ?? '').trim().toLowerCase();
    return THEME_MATERIALS.find(item => item.toLowerCase() === key) || fallback;
}

export function resolveThemeMaterial(user = {}, system = {}, local = {}) {
    // 材质与明暗/颜色正交；已安装字段的空值必须继承租户，不能复活设备旧值。
    const value = hasInstalledUserPreference(user, 'ThemeMaterial') ? user.ThemeMaterial : local.ThemeMaterial;
    const personal = normalizeThemeMaterial(value);
    return personal === 'System' ? normalizeThemeMaterial(system.ThemeMaterial, 'Solid') : personal;
}

export function applyThemeMaterial(material, root = globalThis.document?.documentElement) {
    const normalized = normalizeThemeMaterial(material, 'Solid');
    root?.setAttribute('data-mci-material', normalized.toLowerCase());
    return normalized;
}

export function materialWallpaper(rows, preferredId, systemUrl, resolveUrl) {
    // 个人只保存目录Id；URL只来自已校验的目录或当前租户全局背景，不能拼接外部地址。
    const item = rows.find(row => row.Id === String(preferredId || ''));
    return item?.Url || resolveUrl(systemUrl) || '';
}

export function cssWallpaperValue(url) {
    // CSS字符串单独转义，阻止图片地址结束url()或引入额外样式。
    return url ? `url(${JSON.stringify(String(url))})` : 'none';
}

export function materialMenuColors(background, foreground) {
    const text = normalizeHexColor(foreground) || '#FFFFFF';
    const base = normalizeHexColor(background) || '#304156';
    const tint = getContrastRatio(text, '#000000') > getContrastRatio(text, '#FFFFFF') ? '#000000' : '#FFFFFF';
    // 既保留手选菜单文字色，又对最亮/最暗壁纸验算半透明底色；不借改全站文字色掩盖对比不足。
    const opacity = .94;
    let solid = base;
    for (let step = 0; step <= 100; step++) {
        solid = mixColors(base, tint, step / 100);
        if (['#000000', '#FFFFFF'].every(behind => getContrastRatio(text, mixColors(solid, behind, 1 - opacity)) >= 4.7)) break;
    }
    const rgba = color => { const {r,g,b} = hexToRgb(color); return `rgba(${r}, ${g}, ${b}, ${opacity})`; };
    return { solid, surface: rgba(solid), hover: rgba(mixColors(solid, tint, .05)), active: rgba(mixColors(solid, tint, .1)) };
}

export function applyMaterialMenuColors(root = globalThis.document?.documentElement) {
    if (!root?.style) return;
    const css = typeof getComputedStyle === 'function' ? getComputedStyle(root) : root.style;
    const colors = materialMenuColors(css.getPropertyValue?.('--sidebar-bg-color'), css.getPropertyValue?.('--sidebar-text-color'));
    for (const [key,value] of Object.entries(colors)) root.style.setProperty(`--mci-material-menu-${key}`, value);
}
