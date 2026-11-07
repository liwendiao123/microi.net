import assert from 'node:assert/strict';
import test from 'node:test';
import { buildThemeMaterialPalette } from '../src/utils/theme-material-palette.js';

const rgba = value => {
    const match = value.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/);
    assert.ok(match, value);
    return { rgb: match.slice(1, 4).map(Number), alpha: Number(match[4]) };
};

test('壁纸保留原色与明暗分区：对比不能通过全屏白雾、黑雾或去饱和换取', () => {
    for (const mode of ['light', 'dark']) for (const material of ['Glass', 'Frosted', 'Liquid']) {
        const tokens = buildThemeMaterialPalette({ material, mode });
        assert.equal(rgba(tokens['--mci-material-veil']).alpha, 0, `${material}/${mode}不应预先抹平壁纸`);
        assert.equal(Number(tokens['--mci-material-wallpaper-saturation']), 1);
        const surface = rgba(tokens['--mci-material-surface']);
        assert.ok(surface.alpha >= .45 && surface.alpha <= (mode === 'light' ? .82 : .65), '浅色珍珠与暗色玻璃分开配对，不由全屏遮罩调理');
        assert.ok(1 - surface.alpha >= (mode === 'light' ? .17 : .35), '独立面板仍需保留可见背景');
    }
});

test('玻璃具有独立方向性反光和深度而不靠白色发光轮廓，切回Solid清理所有光学变量', () => {
    for (const material of ['Glass', 'Frosted', 'Liquid']) for (const mode of ['light', 'dark']) {
        const tokens = buildThemeMaterialPalette({ material, mode });
        assert.match(tokens['--mci-material-sheen'], /^linear-gradient\(/);
        assert.match(tokens['--mci-material-panel-shadow'], /inset/);
        assert.ok(!/drop-shadow|glow/.test(tokens['--mci-material-panel-shadow']));
        assert.ok(Number(tokens['--mci-material-saturation']) >= 1.1, '玻璃本身保留背景色彩');
    }
    assert.deepEqual(buildThemeMaterialPalette({ material: 'Solid' }), {});
});
