import { hasInstalledUserPreference } from './user-visual-preferences.js';
import { getContrastRatio, normalizeHexColor } from './theme-color.js';
import { buildThemeMaterialPalette, THEME_MATERIAL_PALETTE_KEYS } from './theme-material-palette.js';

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
    const mode = getContrastRatio(text, '#000000') > getContrastRatio(text, '#FFFFFF') ? 'dark' : 'light';
    const palette = buildThemeMaterialPalette({ material: 'Glass', mode, accent: background });
    // 保留旧工具的返回形状，但对比必须连同一次性壁纸veil计算，不能再用94%实色导航冒充玻璃。
    return { solid: palette['--mci-material-menu-solid'], surface: palette['--mci-material-menu-surface'], hover: palette['--mci-material-menu-hover'], active: palette['--mci-material-menu-active'], veil: palette['--mci-material-veil'] };
}

export function applyMaterialMenuColors(root = globalThis.document?.documentElement, options = {}) {
    if (!root?.style) return;
    const palette = buildThemeMaterialPalette({
        material: root.getAttribute?.('data-mci-material'),
        mode: options.mode || root.getAttribute?.('data-theme'),
        menuTextColor: options.menuTextColor || 'Auto',
        // 读取主题解析器写入的原品牌色，避免从材质important映射值反复读回而逐次漂移。
        accent: root.style.getPropertyValue?.('--mci-brand-primary') || '#409EFF'
    });
    for (const key of THEME_MATERIAL_PALETTE_KEYS) {
        if (Object.hasOwn(palette, key)) root.style.setProperty(key, palette[key]);
        else root.style.removeProperty?.(key);
    }
}
