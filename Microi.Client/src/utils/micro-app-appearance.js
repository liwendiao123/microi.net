import { getUiDensitySnapshot } from './ui-density.js';
import { normalizeThemeMaterial } from './theme-material.js';
import { subscribeFrameworkAppearanceCommit } from './framework-appearance-commit.js';

// iframe 不继承宿主 CSS。通过既有主题消息发送可序列化的外观值，
// 菜单页和弹窗复用同一快照，不读取子应用或父窗口的私有 DOM。
export function getMicroAppAppearance(root = document.documentElement) {
    const material = normalizeThemeMaterial(root.dataset.mciMaterial, 'Solid').toLowerCase();
    const enabled = material !== 'solid';
    const styles = enabled && typeof getComputedStyle === 'function' ? getComputedStyle(root) : null;
    const read = key => styles?.getPropertyValue(key)?.trim() || '';
    return {
        uiDensity: getUiDensitySnapshot(),
        cornerStyle: root.dataset.mciCornerStyle || 'round',
        disableGradient: root.dataset.mciDisableGradient === 'true',
        disableShadow: root.dataset.mciDisableShadow === 'true',
        disableButtonIcon: root.dataset.mciDisableButtonIcon === 'true',
        // iframe只接收固定的语义表面，不传壁纸地址、CSS正文或用户身份；实色时清空旧材质令牌。
        material,
        materialSurface: read('--mci-material-surface'),
        materialOverlay: read('--mci-material-overlay'),
        materialControl: read('--mci-material-control'),
        materialRowHover: read('--mci-material-row-hover'),
        materialText: read('--mci-material-text'),
        materialTextSecondary: read('--mci-material-text-secondary'),
        materialTextMuted: read('--mci-material-text-muted'),
        // 独立文档不继承宿主CSS；固定骨架语义允许子应用与宿主Loading同时切换，Solid清空。
        skeletonSurface: read('--mci-skeleton-surface'),
        skeletonHeader: read('--mci-skeleton-header'),
        skeletonBase: read('--mci-skeleton-base'),
        skeletonHighlight: read('--mci-skeleton-highlight'),
        materialBorder: read('--mci-material-border'),
        materialControlBorder: read('--mci-material-control-border'),
        materialFocus: read('--mci-material-focus'),
        materialPrimaryBg: read('--mci-material-primary-bg'),
        materialPrimaryHover: read('--mci-material-primary-hover'),
        materialPrimaryText: read('--mci-material-primary-text'),
        materialBlur: read('--mci-material-blur') || '0px',
        materialSaturate: read('--mci-material-saturation') || '1',
        materialMenuSolid: read('--mci-material-menu-solid'),
        materialMenuSurface: read('--mci-material-menu-surface'),
        materialMenuHover: read('--mci-material-menu-hover'),
        materialMenuActive: read('--mci-material-menu-active'),
        materialMenuText: read('--sidebar-text-color'),
    };
}

const themeSubscribers = new Set();
let committedTheme;
let committedSignature;

function readMicroAppTheme(root) {
    const styles = getComputedStyle(root);
    const read = key => styles.getPropertyValue(key).trim();
    const themeColor = read('--mci-brand-primary') || read('--el-color-primary') || '#409eff';
    const themeTokens = {
        ...getMicroAppAppearance(root),
        palette: root.dataset.mciPalette || 'custom',
        onPrimary: read('--mci-text-on-primary') || '#ffffff',
        primaryText: read('--mci-color-primary-on-surface') || read('--mci-color-primary-readable') || read('--el-color-primary') || themeColor,
        primaryStrong: read('--mci-color-primary-strong') || read('--el-color-primary-dark-2') || themeColor,
        surface: read('--mci-bg-card') || read('--el-bg-color') || '#ffffff',
        surfaceSoft: read('--mci-bg-soft') || read('--el-fill-color-light') || '#f1f5f9',
        textPrimary: read('--mci-text-primary') || read('--el-text-color-primary') || '#0f172a',
        textSecondary: read('--mci-text-secondary') || read('--el-text-color-regular') || '#334155',
        border: read('--mci-border-color') || read('--el-border-color') || '#e2e8f0',
    };
    return {
        themeMode: root.classList.contains('dark') ? 'dark' : 'light',
        themeColor,
        themePalette: themeTokens.palette,
        themeOnPrimary: themeTokens.onPrimary,
        themePrimaryText: themeTokens.primaryText,
        themeColorStrong: themeTokens.primaryStrong,
        themeTokens,
        uiDensity: themeTokens.uiDensity,
    };
}

function deliverTheme(listener, changed) {
    const uiDensity = {
        ...committedTheme.uiDensity,
        variables: { ...committedTheme.uiDensity.variables },
    };
    const themeTokens = { ...committedTheme.themeTokens, uiDensity };
    listener({ ...committedTheme, themeTokens, uiDensity }, changed);
}

function captureCommittedTheme() {
    const root = globalThis.document?.documentElement;
    if (!root) return;
    const nextTheme = readMicroAppTheme(root);
    const signature = JSON.stringify(nextTheme);
    if (signature === committedSignature) return;
    committedTheme = nextTheme;
    committedSignature = signature;
    for (const listener of themeSubscribers) deliverTheme(listener, true);
}

// micro-app 沙箱会暴露宿主 documentElement。只有平台外观设置可以提交快照，
// 避免旧子应用回写 HTML 后触发宿主再次向子应用发送相同类型的消息。
subscribeFrameworkAppearanceCommit(captureCommittedTheme);

export function subscribeMicroAppTheme(listener) {
    if (!committedTheme) captureCommittedTheme();
    themeSubscribers.add(listener);
    if (committedTheme) deliverTheme(listener, false);
    return () => themeSubscribers.delete(listener);
}
