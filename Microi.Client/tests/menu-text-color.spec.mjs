import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as theme from '../src/utils/theme-color.js';
import * as preferences from '../src/utils/user-visual-preferences.js';

function fixture() {
    const properties = new Map(), attributes = new Map();
    globalThis.document = { documentElement: { style: { setProperty: (k,v) => properties.set(k,v) }, classList: { add() {}, remove() {} }, setAttribute: (k,v) => attributes.set(k,v), getAttribute: k => attributes.get(k) } };
    globalThis.localStorage = { getItem: () => null, setItem() {} };
    globalThis.getComputedStyle = () => ({ getPropertyValue: k => properties.get(k) || '' });
    return { properties, attributes };
}

test('菜单前景独立于按钮文字，深色主题色默认白字，浅色主题色默认深字', () => {
    const { properties } = fixture();
    for (const color of ['#111827', '#334155', '#B51220', '#0F766E', '#2563EB', '#409EFF', '#4F46E5', '#7C3AED', '#336699']) {
        theme.setThemeColor(color, { mode: 'light', menuTextColor: 'Auto' });
        assert.equal(properties.get('--sidebar-text-color'), '#FFFFFF', color);
        assert.equal(properties.get('--sidebar-active-text-color'), '#FFFFFF', color);
    }
    theme.setThemeColor('#F8FAFC', { mode: 'light', menuTextColor: 'Auto' });
    assert.equal(properties.get('--sidebar-text-color'), '#111827');
});

test('显式浅/深文字覆盖普通与选中菜单，切换主题和显示模式仍保留', () => {
    const { properties } = fixture();
    for (const [choice, expected] of [['Light','#FFFFFF'], ['Dark','#111827']]) {
        theme.setThemeColor('#7C3AED', { mode: 'light', menuTextColor: choice });
        assert.equal(properties.get('--sidebar-text-color'), expected);
        theme.setThemeColor('#B51220', { mode: 'dark' });
        assert.equal(properties.get('--sidebar-text-color'), expected);
        assert.equal(properties.get('--sidebar-active-text-color'), expected);
        theme.setThemeMode('light', { persist: false });
        assert.equal(properties.get('--sidebar-text-color'), expected);
    }
});

test('个人菜单文字偏好使用账号值，未安装字段才使用设备回退', () => {
    assert.equal(preferences.resolveUserMenuTextColor({ Id:'a', MenuTextColor:'Dark' }, 'Light', 'Auto'), 'Dark');
    assert.equal(preferences.resolveUserMenuTextColor({ Id:'b', MenuTextColor:null }, 'Dark', 'Auto'), 'Auto');
    assert.equal(preferences.resolveUserMenuTextColor({ Id:'a' }, 'Light', 'Auto'), 'Light');
    assert.equal(preferences.resolveUserMenuTextColor({ Id:'a', MenuTextColor:'Auto' }, 'Dark', 'Light'), 'Auto');
    assert.equal(preferences.resolveUserMenuTextColor({ Id:'a', MenuTextColor:'url(evil)' }, '', 'Auto'), 'Auto');
});

test('主题面板提供菜单文字选择，密度保留一组滑杆', () => {
    const panel = readFileSync(new URL('../src/layout/components/ThemeSelect.vue', import.meta.url),'utf8');
    const density = readFileSync(new URL('../src/layout/components/UiDensitySelect.vue', import.meta.url),'utf8');
    assert.match(panel, /changeMenuTextColor/);
    assert.match(panel, /menuTextColor/);
    assert.match(density, /<el-slider/);
    assert.doesNotMatch(density, /ui-density-actions|v-for="preset in presets"/);
});
