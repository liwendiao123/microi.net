import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileString } from 'sass';
import { chromium } from '@playwright/test';

const index = readFileSync(process.env.MICROI_TEST_STARTUP_INDEX || new URL('../index.html', import.meta.url), 'utf8');
const startupCss = [...index.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(match => match[1]).join('\n');
const materialCss = compileString(readFileSync(new URL('../src/styles/theme-material.scss', import.meta.url), 'utf8'), { loadPaths: [fileURLToPath(new URL('../src/styles/', import.meta.url))], logger: { warn() {}, debug() {} } }).css;
const loader = readFileSync(new URL('../public/static/js/microi.loading.js', import.meta.url), 'utf8');
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

test('Android 首个模块收到提前注入的原生脚本时立即提示，重新加载后可恢复', async () => {
    const page = await browser.newPage({
        viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true,
        userAgent: 'Mozilla/5.0 (Linux; Android 15; wv) Chrome/150.0 Mobile Html5Plus/1.0 MicroiApp'
    });
    try {
        // 模拟 Vite 把模块移到 head，浏览器按严格模式解析真实的外部模块。
        const tag = '<script type="module" src="/src/entry.js"></script>';
        const html = index.replace(tag, '').replace('</head>', tag + '</head>');
        const errors = [];
        let attempts = 0;
        page.on('pageerror', error => errors.push(error.name));
        await page.route('https://app.example/**', route => {
            const path = new URL(route.request().url()).pathname;
            const script = body => route.fulfill({ contentType: 'text/javascript', body });
            if (path === '/') return route.fulfill({ contentType: 'text/html', body: html });
            if (path === '/static/js/microi.loading.js') return script(loader);
            if (path === '/static/js/microi.startup-logo.js') return script('');
            if (path === '/src/entry.js') {
                attempts++;
                if (attempts === 1) return script('javascript:function __load__plus__(){}; export default 1;');
                return script(`document.getElementById('app_microi').textContent = '登录';
                    window.dispatchEvent(new Event('microi:app-mounted'));
                    window.dispatchEvent(new Event('microi:app-ready'));`);
            }
            return route.fulfill({ status: 204 });
        });
        await page.goto('https://app.example/');
        await page.locator('#startupRetry').waitFor({ state: 'visible', timeout: 3000 });
        assert.deepEqual(errors, ['SyntaxError']);
        assert.doesNotMatch(await page.locator('#startupErrorMessage').innerText(), /Ctrl|360|电脑/);
        await page.locator('#startupRetry').tap();
        await page.locator('#microi_loading').waitFor({ state: 'detached', timeout: 5000 });
        assert.equal(attempts, 2);
        assert.equal(await page.locator('#app_microi').innerText(), '登录');
    } finally {
        await page.close();
    }
});

test('真实启动层在进度未满、后端等待和明确失败时均隔绝登录与壁纸，100%就绪后才退出', async () => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 720 } });
    try {
        await page.setContent(`<html class="is-loading"><head><style>${startupCss}\n${materialCss}</style></head><body><div style="position:fixed;inset:0;background:repeating-linear-gradient(30deg,#e11d48 0 20px,#093 20px 40px)">登录与壁纸不应透出</div><div id="microi_loading"><b id="loadPercent">0%</b><div id="progressBar"></div><div class="mci-app-subtitle"></div><div id="startupStatus"></div><div id="startupError"></div><button id="startupRetry"></button></div></body></html>`);
        await page.addScriptTag({ content: loader });
        for (const mode of ['light', 'dark']) for (const material of ['solid', 'glass', 'frosted', 'liquid']) {
            await page.locator('html').evaluate((el, values) => { el.dataset.theme = values.mode; el.dataset.mciMaterial = values.material; }, { mode, material });
            const state = await page.locator('#microi_loading').evaluate(el => ({ bg: getComputedStyle(el).backgroundColor, opacity: getComputedStyle(el).opacity, cover: el.getBoundingClientRect().width === innerWidth && el.getBoundingClientRect().height === innerHeight }));
            assert.match(state.bg, /^rgb\(/, `${mode}/${material} 启动表面必须完全不透明，不能继承玻璃透明画布`);
            assert.equal(state.opacity, '1'); assert.equal(state.cover, true);
        }
        await page.evaluate(() => { window.__MICROI_APP_MOUNTED__ = true; window.dispatchEvent(new Event('microi:app-mounted')); window.loadingRate = 100; window.waitForAppReady(); });
        assert.match(await page.locator('#startupStatus').textContent(), /租户配置/, JSON.stringify(await page.evaluate(() => ({ mounted: window.__MICROI_APP_MOUNTED__, rate: window.loadingRate, completion: window.completionStarted, status: document.querySelector('#startupStatus').textContent }))));
        assert.equal(await page.locator('#microi_loading').evaluate(el => el.classList.contains('fade-out')), false);
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('microi:app-boot-failed', { detail: { message: '租户配置失败' } })));
        assert.equal(await page.locator('#microi_loading').evaluate(el => el.classList.contains('startup-failed')), true);
        assert.match(await page.locator('#microi_loading').evaluate(el => getComputedStyle(el).backgroundColor), /^rgb\(/);
        await page.evaluate(() => window.dispatchEvent(new Event('microi:app-ready')));
        assert.equal(await page.locator('#loadPercent').textContent(), '100%');
        assert.equal(await page.locator('#microi_loading').evaluate(el => el.classList.contains('fade-out')), false);
        await page.locator('#microi_loading').waitFor({ state: 'detached' });
        assert.equal(await page.locator('html').evaluate(el => el.classList.contains('is-loading')), false);
    } finally { await page.close(); }
});

test('真实玻璃背景组件消费随机配置，并与当前document已预载选择保持一致', async () => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 720 } });
    try {
        await page.route('http://localhost:61500/__wallpaper-fixture', route => route.fulfill({ contentType: 'text/html', body: '<html><body><div id="mount"></div></body></html>' }));
        await page.route('http://localhost:61500/__wallpaper-*.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><rect width="30" height="30" fill="#29a"/></svg>' }));
        await page.route('**/apiengine/platform-login-wallpapers*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ Code: 1, Data: ['one', 'two'].map(id => ({ Id: id, ImgUrl: `http://localhost:61500/__wallpaper-${id}.svg` })) }) }));
        await page.goto('http://localhost:61500/__wallpaper-fixture');
        await page.evaluate(async () => {
            const { createApp, nextTick } = await import('/node_modules/.vite/deps/vue.js');
            const { default: pinia, useDiyStore } = await import('/src/pinia/index.js');
            const { DiyCommon } = await import('/src/utils/diy.common.js');
            const { default: Backdrop } = await import('/src/components/MciMaterialBackdrop/index.vue');
            const store = useDiyStore(pinia); store.ApiBase = 'https://api.microi.net'; store.OsClient = 'iTdos'; store.CurrentUser = {}; store.Token = '';
            store.themeMaterial = 'Glass'; store.materialWallpaperId = '';
            store.SysConfig = { LoginBgImgRandom: 1, LoginBgImg: 'http://localhost:61500/__wallpaper-fixed.svg', FileServer: 'http://localhost:61500' };
            const rows = ['one', 'two'].map((id) => ({ Id: id, ImgUrl: `http://localhost:61500/__wallpaper-${id}.svg` }));
            window.wallpaperRequests = [];
            DiyCommon.PostAsync = async arg => { window.wallpaperRequests.push(arg); return { Code: 1, Data: rows }; };
            Math.random = () => .99;
            window.wallpaperFixture = { store, nextTick };
            createApp(Backdrop).use(pinia).mount('#mount');
        });
        await page.waitForFunction(() => document.querySelector('.mci-material-backdrop')?.getAttribute('style')?.includes('__wallpaper-two.svg'), null, { timeout: 10000 }).catch(async error => { console.log('wallpaper diagnostic', await page.evaluate(async () => { const {getWallpaperRuntime,resolveWallpaperPolicy}=await import('/src/utils/wallpaper-runtime.js');return { html:document.body.innerHTML,config:window.wallpaperFixture.store.SysConfig,requests:window.wallpaperRequests,policy:resolveWallpaperPolicy(window.wallpaperFixture.store,'login',v=>v),runtime:{...getWallpaperRuntime(window.wallpaperFixture.store)}}; })); throw error; });
        assert.match(await page.locator('.mci-material-backdrop').getAttribute('style'), /__wallpaper-two\.svg/);
        await page.evaluate(() => { window.wallpaperFixture.store.materialWallpaperId = 'one'; });
        await page.waitForFunction(() => document.querySelector('.mci-material-backdrop')?.getAttribute('style')?.includes('__wallpaper-one.svg'));
        assert.match(await page.locator('.mci-material-backdrop').getAttribute('style'), /__wallpaper-one\.svg/, '手动预览必须直接使用选定目录项');
    } finally { await page.close(); }
});
