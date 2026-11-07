/**
 * 玻璃的对比度由独立外壳负责，不先用全屏灰雾抹平壁纸。
 * 外壳只采样一次背景，内部控件轻填充；正文、细边与方向反光分别定义。
 * 本模块不读 DOM、不存偏好、不处理媒体查询；Solid 返回空对象，由调用方清理旧变量。
 */
export const THEME_MATERIAL_PRESETS = Object.freeze({
    // 浅色用局部珍珠色控制壁纸染色，不能沿用暗玻璃的透射比例把整页染成紫灰；暗色参数保持原样。
    Glass: Object.freeze({ alpha: 0.78, darkAlpha: 0.60, overlayAlpha: 0.80, darkOverlayAlpha: 0.64, floatingAlpha: 0.84, darkFloatingAlpha: 0.70, blur: 18, saturation: 1.24 }),
    Frosted: Object.freeze({ alpha: 0.82, darkAlpha: 0.64, overlayAlpha: 0.84, darkOverlayAlpha: 0.68, floatingAlpha: 0.86, darkFloatingAlpha: 0.76, blur: 32, saturation: 1.16 }),
    Liquid: Object.freeze({ alpha: 0.76, darkAlpha: 0.58, overlayAlpha: 0.78, darkOverlayAlpha: 0.62, floatingAlpha: 0.82, darkFloatingAlpha: 0.68, blur: 12, saturation: 1.30 })
});

export const THEME_MATERIAL_LAYER_BUDGET = Object.freeze({
    maxTintedSurfaceAncestors: 2,
    minimumPrimaryWallpaperTransmission: 0.35,
    minimumNestedControlTransmission: 0.30,
    // 浅色与暗色分别验算；包含最亮方向反光和卡片轻填充，不能用降低全局对比度门槛换视觉。
    lightMinimumPrimaryWallpaperTransmission: 0.17,
    lightMinimumNestedControlTransmission: 0.14,
    normalText: 4.5,
    functionalBoundary: 3
});

// 保留旧CSS键以便已有宿主完整恢复；透明veil不再承担可读性或改变壁纸原色。
const VEIL_ALPHA = Object.freeze({ light: 0, dark: 0 });
const SHEEN_ALPHA = Object.freeze({ light: 0.035, dark: 0.025 });
const TONES = Object.freeze({
    light: Object.freeze({
        rgb: [248, 250, 253], text: '#080C11', secondary: '#111827', muted: '#111827',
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

function readableAccent(accent, mode, alpha) {
    const base = rgb(accent), target = rgb(TONES[mode].text);
    const tinted = over(TONES[mode].rgb, alpha, mode === 'dark' ? [255, 255, 255] : [0, 0, 0]);
    const worstCanvas = mode === 'dark' ? over([255, 255, 255], SHEEN_ALPHA.dark, tinted) : tinted;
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
    const alpha = mode === 'dark' ? preset.darkAlpha : preset.alpha;
    const menuAlpha = menuMode === 'dark' ? preset.darkAlpha : preset.alpha;
    const surface = rgba(tone.rgb, alpha);
    const overlayAlpha = mode === 'dark' ? preset.darkOverlayAlpha : preset.overlayAlpha;
    const floatingAlpha = mode === 'dark' ? preset.darkFloatingAlpha : preset.floatingAlpha;
    // 高光只在表面改变极少量亮度，文字本身不透明；暗色按高光最亮包络校验。
    const sheenFor = scheme => `linear-gradient(132deg, rgba(255, 255, 255, ${SHEEN_ALPHA[scheme]}) 0%, rgba(255, 255, 255, 0) 46%, rgba(255, 255, 255, 0) 100%)`;
    const depth = mode === 'dark' ? '0 18px 48px rgba(0, 0, 0, 0.34)' : '0 14px 38px rgba(15, 23, 42, 0.18)';
    return {
        '--mci-material-surface': surface,
        // 弹窗拥有自己的玻璃，不依赖全屏veil；其内部不能再铺一张完整外壳。
        '--mci-material-overlay': rgba(tone.rgb, overlayAlpha),
        '--mci-material-control': rgba(tone.rgb, 0.08),
        '--mci-material-card': rgba(tone.rgb, mode === 'light' ? 0.18 : 0.08),
        '--mci-material-card-shadow': mode === 'light' ? '0 4px 14px rgba(20, 28, 48, 0.055)' : 'none',
        '--mci-material-row-hover': rgba(tone.rgb, 0.13),
        '--mci-material-text': tone.text,
        '--mci-material-text-secondary': tone.secondary,
        '--mci-material-text-muted': tone.muted,
        '--mci-material-border': tone.border,
        '--mci-material-control-edge': tone.controlEdge,
        '--mci-material-control-border': tone.controlBorder,
        '--mci-material-focus': tone.focus,
        '--mci-material-accent': readableAccent(accent, mode, Math.min(alpha, overlayAlpha, floatingAlpha)),
        // 语义色作为小字前景也必须配对；不能把Solid的亮蓝/浅绿直接放在透色玻璃上。
        ...Object.fromEntries(Object.entries({ primary: accent, info: '#2196F3', success: '#16834A', warning: '#A46312', danger: '#B4233D' })
            .map(([name, value]) => [`--mci-material-tone-${name}`, readableAccent(value, mode, Math.min(alpha, overlayAlpha, floatingAlpha))])),
        ...primaryPair(accent, mode),
        '--mci-material-veil': rgba(tone.rgb, VEIL_ALPHA[mode]),
        '--mci-material-wallpaper-saturation': '1',
        '--mci-material-sheen': sheenFor(mode),
        '--mci-material-sheen-alpha': String(SHEEN_ALPHA[mode]),
        '--mci-material-depth-shadow': depth,
        '--mci-material-panel-shadow': `inset 0 1px 0 rgba(255, 255, 255, ${mode === 'dark' ? 0.07 : 0.08}), inset 0 -1px 0 rgba(0, 0, 0, 0.08), ${depth}`,
        // 遮罩只表达前后层级，不在包含窗口的祖先上模糊或再铺大块白雾。
        '--mci-material-modal-veil': 'rgba(0, 0, 0, 0.16)',
        // 浮层没有全屏遮罩，后方可能正好是业务白字或黑字；独立局部调理保证最差背景可读。
        '--mci-material-floating-surface': rgba(tone.rgb, floatingAlpha),
        '--mci-material-blur': `${preset.blur}px`,
        '--mci-material-saturation': String(preset.saturation),
        // 用户选择细暗边。装饰线不承担控件识别职责，亦不能把功能边界降为这条低对比线。
        '--mci-material-edge': material === 'Liquid' ? 'inset 0 1px 0 rgba(0, 0, 0, 0.08)' : 'none',
        '--mci-material-fallback-surface': tone.fallback,
        '--mci-material-menu-surface': rgba(menuTone.rgb, menuAlpha),
        '--mci-material-menu-sheen': sheenFor(menuMode),
        '--mci-material-menu-sheen-alpha': String(SHEEN_ALPHA[menuMode]),
        '--mci-material-menu-hover': rgba(menuTone.rgb, 0.08),
        '--mci-material-menu-active': rgba(menuTone.rgb, 0.14),
        '--mci-material-menu-text': menuTone.text,
        '--mci-material-menu-text-secondary': menuTone.secondary,
        '--mci-material-menu-control': rgba(menuTone.rgb, 0.08),
        '--mci-material-menu-control-border': menuTone.controlBorder,
        '--mci-material-menu-focus': menuTone.focus,
        '--mci-material-menu-accent': readableAccent(accent, menuMode, menuAlpha),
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
 * 只读数学审计，不是浏览器截图回执。canvas指真实workspace可读外壳而非裸壁纸；
 * 独立外壳只采样一次，子层不重复滤镜或高光，文字不受父容器opacity/filter影响。
 */
export function getThemeMaterialWorstCaseModel(options = {}) {
    const normalized = normalizeOptions(options), palette = buildThemeMaterialPalette(options);
    if (!normalized.material) return { applicable: false, material: 'Solid' };
    const surface = parseColor(palette['--mci-material-surface']);
    const control = parseColor(palette['--mci-material-control']);
    const hover = parseColor(palette['--mci-material-row-hover']);
    const saturation = Number(palette['--mci-material-saturation']);
    const paths = {
        canvas: [surface], surface: [surface], nestedSurface: [surface, control],
        control: [surface, control], rowHover: [surface, hover],
        overlay: [parseColor(palette['--mci-material-overlay'])]
    };
    const result = {};
    for (const [name, layers] of Object.entries(paths)) {
        const backgrounds = wallpaperCases().flatMap(wallpaper => [0, SHEEN_ALPHA[normalized.mode]].map(sheen => {
            const base = over(layers[0].color, layers[0].alpha, saturate(wallpaper, saturation));
            return layers.slice(1).reduce((bg, layer) => over(layer.color, layer.alpha, bg), over([255, 255, 255], sheen, base));
        }));
        result[name] = {
            transmission: layers.reduce((value, layer) => value * (1 - layer.alpha), 1) * (1 - SHEEN_ALPHA[normalized.mode]),
            text: Object.fromEntries(['text', 'text-secondary', 'text-muted', 'accent'].map(key => [key, Math.min(...backgrounds.map(background => contrast(rgb(palette[`--mci-material-${key}`]), background)))])),
            controlBorder: Math.min(...backgrounds.map(background => contrast(rgb(palette['--mci-material-control-border']), background))),
            focus: Math.min(...backgrounds.map(background => contrast(rgb(palette['--mci-material-focus']), background)))
        };
    }
    result.menu = {};
    for (const key of ['surface', 'hover', 'active']) {
        const base = parseColor(palette['--mci-material-menu-surface']);
        const state = key === 'surface' ? null : parseColor(palette[`--mci-material-menu-${key}`]);
        const backgrounds = wallpaperCases().flatMap(wallpaper => [0, SHEEN_ALPHA[normalized.menuMode]].map(sheen => {
            const behind = over([255, 255, 255], sheen, over(base.color, base.alpha, saturate(wallpaper, saturation)));
            return state ? over(state.color, state.alpha, behind) : behind;
        }));
        result.menu[key] = {
            transmission: (1 - base.alpha) * (1 - (state?.alpha || 0)) * (1 - SHEEN_ALPHA[normalized.menuMode]),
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
            const background = layers.reduce((bg, item, index) => over(item.color, item.alpha, index === 0 ? saturate(bg, saturation) : bg), wallpaper);
            return over(layer.color, layer.alpha, background);
        }));
        result.primary[key] = { text: Math.min(...buttonBackgrounds.map(background => contrast(rgb(palette['--mci-material-primary-text']), background))) };
    }
    return { applicable: true, ...normalized, wallpaperCases: wallpaperCases().length, layerBudget: THEME_MATERIAL_LAYER_BUDGET, paths: result };
}
