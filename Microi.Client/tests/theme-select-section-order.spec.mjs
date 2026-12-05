import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from '@vue/compiler-sfc';
import { compile } from '@vue/compiler-dom';
import * as Vue from 'vue';
import { renderToString } from '@vue/server-renderer';

const componentUrl = new URL('../src/layout/components/ThemeSelect.vue', import.meta.url);

// 两个真实入口共用此模板；按渲染后的可访问组顺序验收，不依赖注释的位置。
test('login, desktop and mobile reuse the theme panel and expose density in the mobile sheet', async () => {
  const source = await readFile(process.env.MICROI_THEME_ORDER_SOURCE || componentUrl, 'utf8');
  const { descriptor } = parse(source);
  const { code } = compile(descriptor.template.content, { mode: 'function' });
  const render = new Function('Vue', code)(Vue);
  const shell = { setup: (_, { slots }) => () => Vue.h('section', slots.default?.()) };

  for (const { centered, mobileSheet } of [
    { centered: false, mobileSheet: false },
    { centered: true, mobileSheet: false },
    { centered: false, mobileSheet: true }
  ]) {
    const state = {
      centered, mobileSheet, anonymous: centered, showTrigger: false, showMode: true, ShowThemes: true,
      themeMode: 'light', themeColor: '#1677ff', materialPreference: 'Glass',
      cornerPreference: 'round', menuTextPreference: 'Auto', navigationPreference: 'TopSide',
      menuExpandPreference: 'Right', loginPreference: 'Original', wallpaperPreference: '',
      canOpenSystemSettings: !centered && !mobileSheet, canSyncThemePreferences: !centered,
      preferenceSaveState: 'saved', preferenceSaveError: '', preferenceSaveStatusText: 'saved',
      materialOptions: [{ value: 'Glass', labelKey: 'materialGlass' }],
      mciPresets: [{ key: 'blue', value: '#1677ff', swatch: '#1677ff', name: '蓝色' }],
      cornerOptions: [{ value: 'round', labelKey: 'round' }],
      menuTextOptions: [], navigationOptions: [], menuExpandOptions: [], loginOptions: [],
      appearanceSwitches: [], wallpaperItems: [], wallpaperLoading: false, wallpaperError: '',
      isActive: () => true,
      open() {}, loadWallpapers() {}, changeMaterial() {}, changeTheme() {},
      changeCornerStyle() {}, changeMode() {}, changeMenuTextColor() {}, changeDensity() {},
      changeNavigationLayout() {}, changeMenuChildExpandMode() {}, changeLoginStyle() {},
      resetVisualPreferences() {}, openSystemSettings() {}, changeWallpaper() {}
    };
    const app = Vue.createSSRApp({ data: () => state, render });
    app.config.warnHandler = () => {};
    app.config.globalProperties.$t = key => key;
    app.component('el-dialog', shell);
    app.component('el-popover', shell);
    app.component('el-drawer', shell);
    app.component('UiDensitySelect', { render: () => Vue.h('div', { 'data-testid': 'ui-density' }) });
    const html = await renderToString(app);
    const labels = [...html.matchAll(/role="group" aria-label="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(labels.slice(0, 4), [
      'Msg.Mobile.profile.displayMode', 'Msg.Mobile.profile.themeColor',
      'Msg.FrameworkAppearance.material', 'Msg.FrameworkAppearance.corner'
    ], centered ? 'anonymous login dialog' : 'signed-in framework popover');
    assert.ok(html.indexOf('mci-color-options') < html.indexOf('mci-material-section'));
    assert.equal((html.match(/class="mci-material-grid"/g) || []).length, 1);
    assert.match(html, /class="mci-material-option active" aria-pressed="true"/);
    assert.match(html, /class="mci-mode-btn active" aria-pressed="true"/);
    assert.equal(html.includes('data-testid="theme-system-settings"'), !centered && !mobileSheet);
    assert.equal(html.includes('is-local'), centered);
    assert.equal((html.match(/data-testid="ui-density"/g) || []).length, 1);
    if (mobileSheet) {
      assert.ok(html.indexOf('data-testid="ui-density"') < html.indexOf('mci-color-grid'));
      assert.doesNotMatch(html, /aria-label="Msg.FrameworkAppearance.navigation"/);
    }
  }

  const [login, navbar, mobileProfile] = await Promise.all([
    readFile(new URL('../src/views/login/index.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/layout/components/Navbar.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/views/mobile/profile.vue', import.meta.url), 'utf8')
  ]);
  assert.match(login, /<ThemeSelect\b[^>]*\bcentered\s+anonymous\b/);
  assert.match(navbar, /<ThemeSelect\b/);
  assert.match(mobileProfile, /<ThemeSelect\b[^>]*\bmobile-sheet\b/);
});
