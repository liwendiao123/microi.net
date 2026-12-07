import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileString } from 'sass';
import { chromium } from '@playwright/test';

const client = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const compile = file => compileString(fs.readFileSync(file, 'utf8'), { loadPaths: [path.join(client, 'src/styles')], importers: [{ findFileUrl(url) { return url.startsWith('@/') ? pathToFileURL(path.join(client, 'src', url.slice(2))) : null; } }], logger: { warn() {}, debug() {} } }).css;
const css = compile(process.env.MICROI_TEST_FORMNAV_SCSS || path.join(client, 'src/views/form-engine/styles/diy-form.scss')) + compile(path.join(client, 'src/views/form-engine/styles/diy-form-full.global.scss'));
const titles = ['表单信息', '事件', '工作台与分组', '标题、说明与记录切换', '表单 Banner'];
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });
async function fixture(viewportWidth = 1440) {
    const page = await browser.newPage({ viewport: { width: viewportWidth, height: 900 } });
    await page.setContent(`<html data-mci-ui-density="90"><head><style>:root{--mci-ui-scale:.9;--el-text-color-primary:#172033;--el-text-color-secondary:#596779;--el-text-color-regular:#263348;--el-border-color-lighter:#e1e8f0;--el-bg-color:#fff;--el-fill-color-extra-light:#f4f7fb}*{box-sizing:border-box}body{margin:0}#pane{width:320px}${css}</style></head><body><section id="pane"><div class="itdos-diy-form diy-form--modern diy-form--controlcenter diy-form--raw-metadata"><div class="diy-form-presentation-layout is-control-center has-section-nav section-nav-top"><aside class="diy-form-section-nav" aria-label="表单分组导航"><div class="diy-form-section-nav__head"><span>表单分组</span><small>5 项</small></div><div class="diy-form-section-nav__items">${titles.map((title, index) => `<button type="button" class="diy-form-section-nav__item${index === 0 ? ' active' : ''}"><span class="diy-form-section-nav__icon">□</span><span class="diy-form-section-nav__copy"><b>${title}</b><small>12 项</small></span><span class="diy-form-section-nav__count">12</span></button>`).join('')}</div></aside><main class="diy-form-presentation-main">真实属性内容区域</main></div></div></section></body></html>`);
    return page;
}

test('桌面窄属性栏按自身宽度折行，保留全部业务标题且五档密度无横向滚动', async () => {
    const page = await fixture();
    try {
        for (const density of [90, 95, 100, 105, 110]) {
            await page.locator('html').evaluate((root, density) => { root.dataset.mciUiDensity = String(density); root.style.setProperty('--mci-ui-scale', String(density / 100)); }, density);
            const result = await page.evaluate(() => {
                const nav = document.querySelector('.diy-form-section-nav'), pane = document.querySelector('#pane');
                return { head: getComputedStyle(document.querySelector('.diy-form-section-nav__head')).display, countDisplays: [...document.querySelectorAll('.diy-form-section-nav__count')].map(el => getComputedStyle(el).display), navOverflow: nav.scrollWidth - nav.clientWidth, paneOverflow: pane.scrollWidth - pane.clientWidth, businessTitles: [...document.querySelectorAll('.diy-form-section-nav__copy b')].map(el => ({ title: el.textContent, width: el.getBoundingClientRect().width, visible: getComputedStyle(el).visibility, wrapping: getComputedStyle(el).whiteSpace })) };
            });
            assert.equal(result.head, 'none', `${density}: duplicate overview must not reserve 126px`);
            assert.ok(result.countDisplays.every(display => display === 'none'));
            assert.ok(result.navOverflow <= 1 && result.paneOverflow <= 1, JSON.stringify(result));
            assert.deepEqual(result.businessTitles.map(row => row.title), titles);
            assert.ok(result.businessTitles.every(row => row.width > 0 && row.visible === 'visible' && row.wrapping === 'normal'));
        }
        await page.locator('#pane').evaluate(el => { el.style.width = '1000px'; });
        assert.notEqual(await page.locator('.diy-form-section-nav__head').evaluate(el => getComputedStyle(el).display), 'none', 'a wide form retains its overview');
        assert.notEqual(await page.locator('.diy-form-section-nav__count').first().evaluate(el => getComputedStyle(el).display), 'none');
    } finally { await page.close(); }
});

test('手机窄导航保留44px点击目标与原生键盘按钮', async () => {
    const page = await fixture(390);
    try {
        const heights = await page.locator('.diy-form-section-nav__item').evaluateAll(items => items.map(el => el.getBoundingClientRect().height));
        assert.ok(heights.every(height => height >= 44));
        await page.keyboard.press('Tab');
        assert.equal(await page.locator('.diy-form-section-nav__item').first().evaluate(el => el === document.activeElement), true);
        assert.equal(await page.getByRole('button').count(), titles.length);
    } finally { await page.close(); }
});
