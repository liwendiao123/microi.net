/**
 * 框架玻璃材质的纯色板：壁纸只经过一次全局明度调理，组件保持低 alpha。
 * 灰字、功能边界和装饰细边分别定义；不以近实色白底或白色发光描边换可读性。
 * 本模块不读 DOM、不存偏好、不处理媒体查询；Solid 返回空对象，由调用方清理旧变量。
 */
export const THEME_MATERIAL_PRESETS = Object.freeze({
    Glass: Object.freeze({ alpha: 0.08, overlayAlpha: 0.68, floatingAlpha: 0.78, blur: 12, saturation: 1.04 }),
    Frosted: Object.freeze({ alpha: 0.14, overlayAlpha: 0.76, floatingAlpha: 0.80, blur: 24, saturation: 1.02 }),
    Liquid: Object.freeze({ alpha: 0.10, overlayAlpha: 0.70, floatingAlpha: 0.80, blur: 16, saturation: 1.04 })
});

export const THEME_MATERIAL_LAYER_BUDGET = Object.freeze({
    maxTintedSurfaceAncestors: 2,
    minimumPrimaryWallpaperTransmission: 0.35,
    minimumNestedControlTransmission: 0.30,
    normalText: 4.5,
    functionalBoundary: 3
});

const VEIL_ALPHA = Object.freeze({ light: 0.59, dark: 0.59 });
const TONES = Object.freeze({
    light: Object.freeze({
        rgb: [255, 255, 255], text: '#080C11', secondary: '#111827', muted: '#111827',
        border: 'rgba(0, 0, 0, 0.12)', controlEdge: 'rgba(39, 56, 77, 0.24)', controlBorder: '#26364A', focus: '#1F344D',
        fallback: '#F2F4F7', menuSolid: '#F6F7F9'
    }),
    dark: Object.freeze({
        rgb: [0, 0, 0], text: '#FFFFFF', secondary: '#F4F7FB', muted: '#F4F7FB',
        border: 'rgba(0, 0, 0, 0.24)', controlEdge: 'rgba(143, 164, 187, 0.26)', controlBorder: '#BECCDD', focus: '#D0D9E5',
        fallback: '#16191F', menuSolid: '#171A1F'
    })
});

function normalizeOptions(input) {
    const options = input && typeof input === 'object' ? input : {};
    const material = Object.keys(THEME_MATERIAL_PRESETS)
        .find(value => value.toLowerCase() === String(options.material ?? '').trim().toLowerCase());
    const mode = String(options.mode ?? '').trim().toLowerCase() === 'dark' ? 'dark' : 'light';
    const preference = String(options.menuTextColor ?? 'Auto').trim().toLowerCase();
    const menuMode = preference === 'light' ? 'dark' : preference === 'dark' ? 'light' : mode;
    return { material, mode, menuMode, accent: normalizeHex(options.accent) || '#409EFF' };
}

function normalizeHex(value) {
    if (typeof value !== 'string') return '';
    let text = value.trim();
    if (/^#[\da-f]{3}$/i.test(text)) text = '#' + [...text.slice(1)].map(char => char + char).join('');
    return /^#[\da-f]{6}$/i.test(text) ? text.toUpperCase() : '';
}
function rgb(hex) { return [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16)); }
function asHex(color) { return '#' + color.map(value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('').toUpperCase(); }
function rgba(color, alpha) { return `rgba(${color.join(', ')}, ${Number(alpha.toFixed(4))})`; }
function over(color, alpha, background) { return color.map((value, index) => value * alpha + background[index] * (1 - alpha)); }
function luminance(color) {
    return color.reduce((sum, channel, index) => {
        const value = channel / 255;
        return sum + (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][index];
    }, 0);
}
function contrast(a, b) {
    const first = luminance(a), second = luminance(b);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function readableAccent(accent, mode) {
    const base = rgb(accent), target = rgb(TONES[mode].text);
    const worstCanvas = over(TONES[mode].rgb, VEIL_ALPHA[mode], mode === 'dark' ? [255, 255, 255] : [0, 0, 0]);
    // 品牌色只作为前景/小范围强调。向强前景靠拢，不能把未经检查的品牌蓝用于玻璃灰底文字。
    // 以4.7留少量余量；整像素取整后的真实输出再次验算，避免只验证未输出的浮点色。
    for (let step = 0; step <= 100; step++) {
        const candidate = asHex(base.map((value, index) => value + (target[index] - value) * step / 100));
        if (contrast(rgb(candidate), worstCanvas) >= 4.7) return candidate;
    }
    return TONES[mode].text;
}

function primaryPair(accent, mode) {
    const base = rgb(accent);
    const foregroundModes = mode === 'dark' ? ['dark', 'light'] : ['light', 'dark'];
    // 小主按钮才允许较强品牌填充。对整个RGB背景包络检查，比依赖某张壁纸或卡片更严格。
    // 同一前景必须同时覆盖普通/hover；以最小品牌明度改动取得成对颜色，不能直接拿前景accent作底。
    for (let step = 0; step <= 100; step++) {
        for (const foregroundMode of foregroundModes) {
            const text = TONES[foregroundMode].text;
            const target = foregroundMode === 'dark' ? [0, 0, 0] : [255, 255, 255];
            const candidate = rgb(asHex(base.map((value, index) => value + (target[index] - value) * step / 100)));
            const passes = [0.68, 0.76].every(alpha => [[0, 0, 0], [255, 255, 255]].every(background => contrast(rgb(text), over(candidate, alpha, background)) >= 4.7));
            if (passes) return {
                '--mci-material-primary-bg': rgba(candidate, 0.68),
                '--mci-material-primary-hover': rgba(candidate, 0.76),
                '--mci-material-primary-text': text
            };
        }
    }
    // 黑白端点总有可行解，保留确定的兜底以避免未来前景改动输出未配对颜色。
    return {
        '--mci-material-primary-bg': 'rgba(0, 0, 0, 0.68)',
        '--mci-material-primary-hover': 'rgba(0, 0, 0, 0.76)',
        '--mci-material-primary-text': TONES.dark.text
    };
}

/**
 * @param {{ material?: string, mode?: string, menuTextColor?: string, accent?: string }} options
 * @returns {Record<string,string>} CSS变量字符串字典；Solid/System/未知材质均返回{}。
 */
export function buildThemeMaterialPalette(options = {}) {
    const { material, mode, menuMode, accent } = normalizeOptions(options);
    if (!material) return {};
    const preset = THEME_MATERIAL_PRESETS[material], tone = TONES[mode], menuTone = TONES[menuMode];
    // 默认导航与画布同调。只有用户显式选择相反菜单字色时，才在菜单局部增加中性调理。
    // 预合成RGBA使宿主直接background:var(--menu-surface)即可；这不是第二个全局veil。
    const menuConditioner = menuMode === mode ? 0 : VEIL_ALPHA[menuMode];
    const menuAlpha = alpha => 1 - (1 - menuConditioner) * (1 - alpha);
    const surface = rgba(tone.rgb, preset.alpha);
    return {
        '--mci-material-surface': surface,
        // 弹窗会悬在任意业务文字上，不能复用8%页面底；只增强这一层，内部画布仍透明。
        '--mci-material-overlay': rgba(tone.rgb, preset.overlayAlpha),
        '--mci-material-control': rgba(tone.rgb, 0.12),
        '--mci-material-row-hover': rgba(tone.rgb, Math.min(0.14, preset.alpha + 0.04)),
        '--mci-material-text': tone.text,
        '--mci-material-text-secondary': tone.secondary,
        '--mci-material-text-muted': tone.muted,
        '--mci-material-border': tone.border,
        '--mci-material-control-edge': tone.controlEdge,
        '--mci-material-control-border': tone.controlBorder,
        '--mci-material-focus': tone.focus,
        '--mci-material-accent': readableAccent(accent, mode),
        ...primaryPair(accent, mode),
        '--mci-material-veil': rgba(tone.rgb, VEIL_ALPHA[mode]),
        // 仅壁纸层消减艳色污染，不给文字/图标/业务图片套滤镜，保留透明玻璃后的纹理。
        '--mci-material-wallpaper-saturation': '0.38',
        '--mci-material-depth-shadow': mode === 'dark' ? '0 16px 44px rgba(0, 0, 0, 0.32)' : '0 12px 36px rgba(15, 23, 42, 0.16)',
        // 弹层下方还可能有白字/深字业务内容；单独轻调理其模糊结果，不改变整页壁纸veil。
        '--mci-material-modal-veil': rgba(tone.rgb, 0.18),
        // 浮层没有全屏遮罩，后方可能正好是业务白字或黑字；独立局部调理保证最差背景可读。
        '--mci-material-floating-surface': rgba(tone.rgb, preset.floatingAlpha),
        '--mci-material-blur': `${preset.blur}px`,
        '--mci-material-saturation': String(preset.saturation),
        // 用户选择细暗边。装饰线不承担控件识别职责，亦不能把功能边界降为这条低对比线。
        '--mci-material-edge': material === 'Liquid' ? 'inset 0 1px 0 rgba(0, 0, 0, 0.08)' : 'none',
        '--mci-material-fallback-surface': tone.fallback,
        '--mci-material-menu-surface': rgba(menuTone.rgb, menuAlpha(preset.alpha)),
        '--mci-material-menu-hover': rgba(menuTone.rgb, menuAlpha(Math.min(0.24, preset.alpha + 0.04))),
        '--mci-material-menu-active': rgba(menuTone.rgb, menuAlpha(Math.min(0.28, preset.alpha + 0.10))),
        '--mci-material-menu-text': menuTone.text,
        '--mci-material-menu-text-secondary': menuTone.secondary,
        '--mci-material-menu-control': rgba(menuTone.rgb, 0.08),
        '--mci-material-menu-control-border': menuTone.controlBorder,
        '--mci-material-menu-focus': menuTone.focus,
        '--mci-material-menu-accent': readableAccent(accent, menuMode),
        '--mci-material-menu-solid': menuTone.menuSolid
    };
}

export const THEME_MATERIAL_PALETTE_KEYS = Object.freeze(Object.keys(buildThemeMaterialPalette({ material: 'Glass' })));

function parseColor(value) {
    if (String(value).startsWith('#')) return { color: rgb(value), alpha: 1 };
    const values = String(value).match(/[\d.]+/g).map(Number);
    return { color: values.slice(0, 3), alpha: values[3] ?? 1 };
}
function saturate(color, amount) {
    const average = color.reduce((sum, value, index) => sum + value * [0.213, 0.715, 0.072][index], 0);
    return color.map(value => Math.max(0, Math.min(255, average + (value - average) * amount)));
}
const wallpaperCases = () => [
    ...Array.from({ length: 256 }, (_, value) => [value, value, value]),
    ...[0, 51, 102, 153, 204, 255].flatMap(r => [0, 51, 102, 153, 204, 255].flatMap(g => [0, 51, 102, 153, 204, 255].map(b => [r, g, b])))
];

/**
 * 只读数学审计，不是浏览器截图回执。覆盖裸画布、两层上限、控制项、hover及显式菜单字色；
 * 只对壁纸/背景进行saturate，文字始终不受父容器opacity/filter影响。
 */
export function getThemeMaterialWorstCaseModel(options = {}) {
    const normalized = normalizeOptions(options), palette = buildThemeMaterialPalette(options);
    if (!normalized.material) return { applicable: false, material: 'Solid' };
    const veil = parseColor(palette['--mci-material-veil']);
    const surface = parseColor(palette['--mci-material-surface']);
    const control = parseColor(palette['--mci-material-control']);
    const hover = parseColor(palette['--mci-material-row-hover']);
    const saturation = Number(palette['--mci-material-saturation']);
    const paths = {
        canvas: [], surface: [surface], nestedSurface: [surface, surface],
        control: [surface, control], rowHover: [surface, hover],
        overlay: [parseColor(palette['--mci-material-overlay'])]
    };
    const result = {};
    for (const [name, layers] of Object.entries(paths)) {
        const backgrounds = wallpaperCases().map(wallpaper => layers.reduce((bg, layer) => over(layer.color, layer.alpha, saturate(bg, saturation)), over(veil.color, veil.alpha, wallpaper)));
        result[name] = {
            transmission: (1 - veil.alpha) * layers.reduce((value, layer) => value * (1 - layer.alpha), 1),
            text: Object.fromEntries(['text', 'text-secondary', 'text-muted', 'accent'].map(key => [key, Math.min(...backgrounds.map(background => contrast(rgb(palette[`--mci-material-${key}`]), background)))])),
            controlBorder: Math.min(...backgrounds.map(background => contrast(rgb(palette['--mci-material-control-border']), background))),
            focus: Math.min(...backgrounds.map(background => contrast(rgb(palette['--mci-material-focus']), background)))
        };
    }
    result.menu = {};
    for (const key of ['surface', 'hover', 'active']) {
        const color = parseColor(palette[`--mci-material-menu-${key}`]);
        const backgrounds = wallpaperCases().map(wallpaper => over(color.color, color.alpha, saturate(over(veil.color, veil.alpha, wallpaper), saturation)));
        result.menu[key] = {
            transmission: (1 - veil.alpha) * (1 - color.alpha),
            text: Math.min(...backgrounds.map(background => contrast(rgb(palette['--mci-material-menu-text']), background))),
            secondary: Math.min(...backgrounds.map(background => contrast(rgb(palette['--mci-material-menu-text-secondary']), background))),
            accent: Math.min(...backgrounds.map(background => contrast(rgb(palette['--mci-material-menu-accent']), background))),
            controlBorder: Math.min(...backgrounds.map(background => contrast(rgb(palette['--mci-material-menu-control-border']), background))),
            focus: Math.min(...backgrounds.map(background => contrast(rgb(palette['--mci-material-menu-focus']), background)))
        };
    }
    result.primary = {};
    for (const key of ['bg', 'hover']) {
        const layer = parseColor(palette[`--mci-material-primary-${key}`]);
        const buttonBackgrounds = Object.values(paths).flatMap(layers => wallpaperCases().map(wallpaper => {
            const background = layers.reduce((bg, item) => over(item.color, item.alpha, saturate(bg, saturation)), over(veil.color, veil.alpha, wallpaper));
            return over(layer.color, layer.alpha, background);
        }));
        result.primary[key] = { text: Math.min(...buttonBackgrounds.map(background => contrast(rgb(palette['--mci-material-primary-text']), background))) };
    }
    return { applicable: true, ...normalized, wallpaperCases: wallpaperCases().length, layerBudget: THEME_MATERIAL_LAYER_BUDGET, paths: result };
}
