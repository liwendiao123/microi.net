import test from 'node:test';
import assert from 'node:assert/strict';
import { buildThemeMaterialPalette } from '../src/utils/theme-material-palette.js';

const rgba = value => {
    const match = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(value || '');
    assert.ok(match, `Expected a bounded translucent surface, got ${value}`);
    return { rgb: match.slice(1, 4).map(Number), alpha: Number(match[4]) };
};
const luminance = channels => channels.map(channel => channel / 255)
    .map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
    .reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0);
const contrast = (first, second) => {
    const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
    return (values[0] + .05) / (values[1] + .05);
};
const hex = value => [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16));

test('弹窗与下拉浮层自身隔离正文，不依赖全屏雾化或变成实色白板', () => {
    for (const mode of ['light', 'dark']) for (const material of ['Glass', 'Frosted', 'Liquid']) {
        const palette = buildThemeMaterialPalette({ material, mode });
        const page = rgba(palette['--mci-material-surface']);
        for (const key of ['overlay', 'floating-surface']) {
            const layer = rgba(palette[`--mci-material-${key}`]);
            assert.ok(layer.alpha >= .52 && layer.alpha <= (mode === 'light' ? .86 : .80), `${material}/${mode}/${key}: text isolation`);
            assert.ok(layer.alpha > page.alpha, '独立窗口比workspace稍清楚，不再重复全屏veil');
            for (const wallpaper of [[0, 0, 0], [255, 255, 255], [66, 20, 161], [205, 35, 89]]) {
                const behind = layer.rgb.map((value, index) => value * layer.alpha + wallpaper[index] * (1 - layer.alpha));
                assert.ok(contrast(hex(palette['--mci-material-text']), behind) >= 4.5);
            }
        }
    }
});

test('静态控件用单层低alpha细边，功能焦点仍独立可辨；壁纸色调只在背景调理', () => {
    for (const mode of ['light', 'dark']) for (const material of ['Glass', 'Frosted', 'Liquid']) {
        const palette = buildThemeMaterialPalette({ material, mode });
        const edge = rgba(palette['--mci-material-control-edge']);
        assert.ok(edge.alpha >= .15 && edge.alpha <= .32, 'control border must not be solid black/white');
        assert.notEqual(palette['--mci-material-control-edge'], palette['--mci-material-focus']);
        assert.equal(Number(palette['--mci-material-wallpaper-saturation']), 1);
        assert.ok(!/255, 255, 255/.test(palette['--mci-material-depth-shadow']));
    }
    assert.deepEqual(buildThemeMaterialPalette({ material: 'Solid' }), {});
});

test('无全屏遮罩的浮层单独抑制底层正文，整页保持透底并提高明暗分离', () => {
    for (const mode of ['light', 'dark']) for (const material of ['Glass', 'Frosted', 'Liquid']) {
        const palette = buildThemeMaterialPalette({ material, mode });
        const floating = rgba(palette['--mci-material-floating-surface']);
        assert.ok(floating.alpha >= .65 && floating.alpha <= (mode === 'light' ? .86 : .80));
        assert.ok(1 - floating.alpha >= (mode === 'light' ? .14 : .19) - Number.EPSILON, '按明暗分别保留玻璃透底');
        assert.equal(rgba(palette['--mci-material-veil']).alpha, 0, '不再通过灰雾抹平原背景');
        assert.equal(Number(palette['--mci-material-wallpaper-saturation']), 1);
    }
});
