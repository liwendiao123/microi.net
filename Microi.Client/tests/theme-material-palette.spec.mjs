import assert from 'node:assert/strict';
import test from 'node:test';
import {
    buildThemeMaterialPalette,
    getThemeMaterialWorstCaseModel,
    THEME_MATERIAL_PRESETS,
    THEME_MATERIAL_PALETTE_KEYS,
    THEME_MATERIAL_LAYER_BUDGET
} from '../src/utils/theme-material-palette.js';

// 断言仅消费公开CSS输出，使用独立的sRGB/合成公式，不拿实现返回的“通过”标记证明自身。
const color = input => {
    if (input.startsWith('#')) return { rgb: [1, 3, 5].map(index => parseInt(input.slice(index, index + 2), 16)), alpha: 1 };
    const match = input.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/);
    assert.ok(match, `非颜色CSS变量：${input}`);
    return { rgb: match.slice(1, 4).map(Number), alpha: Number(match[4]) };
};
const compose = (rgba, background) => background.map((value, index) => value * (1 - rgba.alpha) + rgba.rgb[index] * rgba.alpha);
const relativeLuminance = rgb => {
    const linear = rgb.map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4));
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
};
const ratio = (first, second) => {
    const values = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
};
function saturation(rgb, value) {
    // CSS saturate滤镜的独立3x3矩阵；极端彩色壁纸不能只当成黑白灰处理。
    const matrices = [
        [0.213 + 0.787 * value, 0.715 - 0.715 * value, 0.072 - 0.072 * value],
        [0.213 - 0.213 * value, 0.715 + 0.285 * value, 0.072 - 0.072 * value],
        [0.213 - 0.213 * value, 0.715 - 0.715 * value, 0.072 + 0.928 * value]
    ];
    return matrices.map(row => Math.max(0, Math.min(255, row.reduce((sum, coefficient, index) => sum + coefficient * rgb[index], 0))));
}
const walls = [
    ...Array.from({ length: 256 }, (_, value) => [value, value, value]),
    ...[0, 51, 102, 153, 204, 255].flatMap(red => [0, 51, 102, 153, 204, 255].flatMap(green => [0, 51, 102, 153, 204, 255].map(blue => [red, green, blue])))
];
const modes = ['light', 'dark'];
const materials = ['Glass', 'Frosted', 'Liquid'];
const brands = ['#409EFF', '#FFFFFF', '#000000', '#B51220', '#16A34A'];
const preferences = ['Auto', 'Light', 'Dark'];

function backgrounds(palette, paths) {
    const amount = Number(palette['--mci-material-saturation']);
    if (!paths.length) return walls;
    // 独立外壳只滤一次；高光最弱/最强端点均验算，内层hover/控制项不再处理背景。
    const sheenKey = paths[0].startsWith('menu-') ? '--mci-material-menu-sheen-alpha' : '--mci-material-sheen-alpha';
    return walls.flatMap(wall => [0, Number(palette[sheenKey])].map(sheen => {
        let result = compose(color(palette[`--mci-material-${paths[0]}`]), saturation(wall, amount));
        result = compose({ rgb: [255, 255, 255], alpha: sheen }, result);
        for (const key of paths.slice(1)) result = compose(color(palette[`--mci-material-${key}`]), result);
        return result;
    }));
}

test('纯函数不依赖DOM且不修改输入，Solid/System/未知材质返回空映射供宿主完整恢复', () => {
    for (const material of ['Solid', 'System', null, '', 'invalid', 'Glass; background:red']) assert.deepEqual(buildThemeMaterialPalette({ material }), {});
    assert.deepEqual(buildThemeMaterialPalette(null), {});
    const input = Object.freeze({ material: ' glass ', mode: 'DARK', menuTextColor: 'light', accent: '#abc' });
    const first = buildThemeMaterialPalette(input), second = buildThemeMaterialPalette(input);
    assert.deepEqual(first, second);
    assert.notEqual(first, second);
    assert.equal(input.accent, '#abc');
    assert.deepEqual(Object.keys(first).sort(), [...THEME_MATERIAL_PALETTE_KEYS].sort());
    assert.ok(THEME_MATERIAL_PALETTE_KEYS.every(key => key.startsWith('--mci-material-')));
    assert.ok(Object.values(first).every(value => typeof value === 'string'));
    for (const accent of ['rgba(0,0,0,0)', 'url(https://example.invalid)', '<style>', '#12', { color: 'red' }]) assert.deepEqual(buildThemeMaterialPalette({ material: 'Glass', accent }), buildThemeMaterialPalette({ material: 'Glass' }));
});

test('不再用全屏雾化换对比：一层可读外壳与轻控制项同时满足透射预算', () => {
    for (const mode of modes) for (const material of materials) {
        const palette = buildThemeMaterialPalette({ mode, material });
        const veil = color(palette['--mci-material-veil']), surface = color(palette['--mci-material-surface']);
        assert.equal(veil.alpha, 0, '裸壁纸不承担正文底色');
        assert.ok(surface.alpha >= .45 && surface.alpha <= (mode === 'light' ? .82 : .65));
        for (const key of ['control', 'row-hover', 'menu-hover', 'menu-active']) {
            const rgba = color(palette[`--mci-material-${key}`]);
            assert.ok(rgba.alpha <= 0.30, `${mode}/${material}/${key}不再是低alpha表面`);
            assert.deepEqual(rgba.rgb, mode === 'dark' ? [0,0,0] : [248,250,253], '中性珍珠或暗玻璃，不采用主题蓝大块');
        }
        const sheenTransmission = 1 - Number(palette['--mci-material-sheen-alpha']);
        const minimumPrimary = mode === 'light' ? THEME_MATERIAL_LAYER_BUDGET.lightMinimumPrimaryWallpaperTransmission : THEME_MATERIAL_LAYER_BUDGET.minimumPrimaryWallpaperTransmission;
        const minimumNested = mode === 'light' ? THEME_MATERIAL_LAYER_BUDGET.lightMinimumNestedControlTransmission : THEME_MATERIAL_LAYER_BUDGET.minimumNestedControlTransmission;
        assert.ok((1 - veil.alpha) * (1 - surface.alpha) * sheenTransmission >= minimumPrimary);
        for (const inner of ['control', 'row-hover', 'card']) assert.ok((1 - surface.alpha) * (1 - color(palette[`--mci-material-${inner}`]).alpha) * sheenTransmission >= minimumNested);
    }
    assert.equal(THEME_MATERIAL_PRESETS.Frosted.blur > THEME_MATERIAL_PRESETS.Glass.blur, true);
    assert.equal(THEME_MATERIAL_LAYER_BUDGET.maxTintedSurfaceAncestors, 2);
});

test('472种极端灰阶/彩色壁纸：workspace外壳、浮层、内层控制项与hover所有正文至少4.5，功能边界及focus至少3', () => {
    assert.equal(walls.length, 472);
    for (const mode of modes) for (const material of materials) for (const accent of brands) {
        const palette = buildThemeMaterialPalette({ mode, material, accent });
        for (const path of [['surface'], ['surface', 'control'], ['surface', 'row-hover'], ['surface', 'card'], ['overlay']]) {
            const surfaces = backgrounds(palette, path);
            for (const key of ['text', 'text-secondary', 'text-muted', 'accent', 'tone-primary', 'tone-info', 'tone-success', 'tone-warning', 'tone-danger']) {
                const text = color(palette[`--mci-material-${key}`]).rgb;
                const worst = Math.min(...surfaces.map(bg => ratio(text, bg)));
                assert.ok(worst >= 4.5, `${mode}/${material}/${accent}/${path}/${key}=${worst}`);
            }
            for (const key of ['control-border', 'focus']) {
                const stroke = color(palette[`--mci-material-${key}`]).rgb;
                const worst = Math.min(...surfaces.map(bg => ratio(stroke, bg)));
                assert.ok(worst >= 3, `${mode}/${material}/${path}/${key}=${worst}`);
            }
        }
    }
});

test('显式菜单Light/Dark只由菜单外壳配对，hover/active不再重复叠完整玻璃；五种品牌均可读', () => {
    for (const mode of modes) for (const material of materials) for (const menuTextColor of preferences) for (const accent of brands) {
        const palette = buildThemeMaterialPalette({ mode, material, menuTextColor, accent });
        const surface = color(palette['--mci-material-menu-surface']);
        assert.ok(surface.alpha >= .45 && surface.alpha <= .82);
        assert.ok(surface.alpha < .9, '显式字色仍保留背景透射');
        if (menuTextColor === 'Light') assert.ok(relativeLuminance(color(palette['--mci-material-menu-text']).rgb) > 0.9);
        if (menuTextColor === 'Dark') assert.ok(relativeLuminance(color(palette['--mci-material-menu-text']).rgb) < 0.02);
        for (const state of ['surface', 'hover', 'active']) {
            const surfaces = backgrounds(palette, state === 'surface' ? ['menu-surface'] : ['menu-surface', `menu-${state}`]);
            // 菜单控件只添加8%同调表面，不重复叠菜单局部conditioner。
            const controlled = surfaces.map(bg => compose(color(palette['--mci-material-menu-control']), bg));
            for (const bg of [...surfaces, ...controlled]) {
                for (const key of ['menu-text', 'menu-text-secondary', 'menu-accent']) assert.ok(ratio(color(palette[`--mci-material-${key}`]).rgb, bg) >= 4.5, `${mode}/${material}/${menuTextColor}/${accent}/${key}`);
                for (const key of ['menu-control-border', 'menu-focus']) assert.ok(ratio(color(palette[`--mci-material-${key}`]).rgb, bg) >= 3);
            }
        }
    }
});

test('装饰边框是细暗边且不发白光；功能识别仍由独立冷灰边界承担，Solid/减少透明度实色成对', () => {
    for (const mode of modes) for (const material of materials) for (const menuTextColor of preferences) {
        const palette = buildThemeMaterialPalette({ mode, material, menuTextColor });
        const decorative = color(palette['--mci-material-border']);
        assert.ok(decorative.rgb.every(value => value <= 24));
        assert.ok(decorative.alpha <= 0.24);
        assert.notEqual(palette['--mci-material-border'], palette['--mci-material-control-border']);
        assert.ok(!/255\s*,\s*255\s*,\s*255|#fff/i.test(palette['--mci-material-edge']));
        const functional = color(palette['--mci-material-control-border']).rgb;
        assert.ok(Math.max(...functional) < 230, '功能框也使用冷灰而非白框');
        assert.ok(ratio(color(palette['--mci-material-text']).rgb, color(palette['--mci-material-fallback-surface']).rgb) >= 4.5);
        assert.ok(ratio(color(palette['--mci-material-menu-text']).rgb, color(palette['--mci-material-menu-solid']).rgb) >= 4.5);
    }
});

test('小主按钮保留局部品牌填充：五种品牌及light/dark所有最差壁纸和普通/hover用同一成对前景至少4.5', () => {
    for (const mode of modes) for (const material of materials) for (const accent of brands) {
        const palette = buildThemeMaterialPalette({ mode, material, accent });
        const foreground = color(palette['--mci-material-primary-text']).rgb;
        assert.notEqual(palette['--mci-material-primary-bg'], palette['--mci-material-accent']);
        for (const key of ['primary-bg', 'primary-hover']) {
            const fill = color(palette[`--mci-material-${key}`]);
            assert.ok(fill.alpha >= 0.65 && fill.alpha <= 0.80, '只对小主按钮允许局部更强填充');
            for (const path of [[], ['surface'], ['surface', 'surface'], ['surface', 'control'], ['surface', 'row-hover'], ['overlay']]) {
                for (const bg of backgrounds(palette, path)) assert.ok(ratio(foreground, compose(fill, bg)) >= 4.5, `${mode}/${material}/${accent}/${key}/${path}`);
            }
            // 与壁纸采样独立的全RGB亮度包络：任何背景都处于黑/白合成端点之间。
            for (const bg of [[0, 0, 0], [255, 255, 255]]) assert.ok(ratio(foreground, compose(fill, bg)) >= 4.7);
        }
        if (accent === '#409EFF') {
            const fill = color(palette['--mci-material-primary-bg']).rgb;
            assert.ok(fill[2] - fill[0] > 100 && fill[2] > fill[1], '默认品牌蓝不能退成中性灰');
        }
    }
    const naive = color('rgba(64, 158, 255, 0.78)');
    assert.ok(ratio(color('#FFFFFF').rgb, compose(naive, [255, 255, 255])) < 4.5, '旧白字透明品牌蓝应确实被失败回归识别');
    for (const key of ['primary-bg', 'primary-hover', 'primary-text']) assert.ok(THEME_MATERIAL_PALETTE_KEYS.includes(`--mci-material-${key}`), 'Solid恢复必须清理新增语义');
});

test('旧方案会触发真实失败：近实色叠层透底不足，低alpha若保留Solid灰字或原品牌蓝则不可读', () => {
    assert.ok((1 - 0.84) * (1 - 0.94) < 0.01);
    for (const mode of modes) {
        const palette = buildThemeMaterialPalette({ material: 'Glass', mode });
        const surfaces = backgrounds(palette, []);
        const oldRegular = color(mode === 'dark' ? '#CBD5E1' : '#334155').rgb;
        const oldMuted = color(mode === 'dark' ? '#94A3B8' : '#64748B').rgb;
        assert.ok(Math.min(...surfaces.map(bg => ratio(oldRegular, bg))) < 4.5);
        assert.ok(Math.min(...surfaces.map(bg => ratio(oldMuted, bg))) < 4.5);
        assert.ok(Math.min(...surfaces.map(bg => ratio(color('#409EFF').rgb, bg))) < 4.5);
    }
});

test('只读数学审计包含裸画布、叠层预算和实际输出的菜单状态，不把模型冒充浏览器验收', () => {
    assert.deepEqual(getThemeMaterialWorstCaseModel({ material: 'Solid' }), { applicable: false, material: 'Solid' });
    const model = getThemeMaterialWorstCaseModel({ material: 'Glass', mode: 'dark' });
    assert.equal(model.applicable, true);
    assert.equal(model.wallpaperCases, 472);
    assert.ok(model.paths.canvas.text['text-muted'] >= 4.5);
    assert.ok(model.paths.surface.transmission >= 0.35);
    assert.ok(model.paths.control.transmission >= 0.30);
    assert.deepEqual(Object.keys(model.paths.menu), ['surface', 'hover', 'active']);
    assert.ok(model.paths.primary.bg.text >= 4.5);
    assert.ok(model.paths.primary.hover.text >= 4.5);
});

test('无全屏遮罩的浮层保护任意业务底景，不能把下方白字/黑字误算成已调理壁纸', () => {
    for (const material of materials) for (const mode of modes) {
        const palette = buildThemeMaterialPalette({ material, mode });
        const floating = color(palette['--mci-material-floating-surface']);
        assert.ok(floating.alpha >= 0.62 && floating.alpha <= (mode === 'light' ? .86 : .8), '按明暗分别隔离正文，保留真实透底');
        for (const behind of walls) {
            const background = compose(floating, saturation(behind, Number(palette['--mci-material-saturation'])));
            for (const key of ['text', 'text-secondary', 'text-muted', 'accent']) {
                assert.ok(ratio(color(palette[`--mci-material-${key}`]).rgb, background) >= 4.5, `${material}/${mode}/${key}/${behind}`);
            }
        }
        const oldSurface = { rgb: mode === 'dark' ? [0, 0, 0] : [255, 255, 255], alpha: .08 };
        const oppositeBusinessInk = mode === 'dark' ? [255, 255, 255] : [0, 0, 0];
        assert.ok(ratio(color(palette['--mci-material-text']).rgb, compose(oldSurface, oppositeBusinessInk)) < 4.5);
    }
});
