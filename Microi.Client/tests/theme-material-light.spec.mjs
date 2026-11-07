import test from 'node:test';
import assert from 'node:assert/strict';
import { buildThemeMaterialPalette } from '../src/utils/theme-material-palette.js';

const rgba = value => value.match(/[\d.]+/g).map(Number);
test('浅色玻璃在深紫壁纸上保持明亮中性，而不是把整个业务画布等量染成紫灰', () => {
    // 用户实页的深紫底景取代表区间；独立合成输出，不读取实现的通过标记。
    const wallpaper = [50, 18, 122];
    for (const material of ['Glass', 'Frosted', 'Liquid']) {
        const palette = buildThemeMaterialPalette({ material, mode: 'light' });
        const fill = rgba(palette['--mci-material-surface']);
        const amount = Number(palette['--mci-material-saturation']);
        const luma = wallpaper.reduce((sum, channel, index) => sum + channel * [.213, .715, .072][index], 0);
        const background = wallpaper.map(channel => Math.max(0, Math.min(255, luma + (channel - luma) * amount)));
        const result = background.map((channel, index) => channel * (1 - fill[3]) + fill[index] * fill[3]);
        assert.ok(Math.min(...result) >= 190, `${material}: 浅色画布仍过暗 (${result})`);
        assert.ok(Math.max(...result) - Math.min(...result) <= 36, `${material}: 壁纸色污染过强 (${result})`);
        assert.ok(fill[3] < .9, '独立表面仍保留真实透射，不可改成实色白板');
        assert.equal(rgba(palette['--mci-material-veil'])[3], 0, '不在整屏壁纸上叠加白雾');
    }
});
