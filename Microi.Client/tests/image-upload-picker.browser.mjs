import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

// Real ElUpload + image-field SFC. The native chooser is opened, then cancelled;
// no tenant, upload endpoint, persisted setting or production file is written.
test('image field uses one primary native picker on desktop/mobile and retains camera capture', async () => {
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const origin = process.env.MICROI_TEST_VITE_URL || 'http://localhost:61500';
    const url = new URL('/__mci_image_picker_fixture__', origin).href;
    let networkWrites = 0;
    try {
        const css = readFileSync(new URL('../node_modules/element-plus/dist/index.css', import.meta.url), 'utf8');
        await page.route(url, route => route.fulfill({ contentType: 'text/html', body: `<html><head><style>${css}body{margin:32px}</style></head><body><div id="picker-fixture"></div></body></html>` }));
        await page.route('**/api/**', route => { networkWrites++; return route.abort(); });
        await page.goto(url);
        await page.evaluate(async () => {
            const [{ createApp, h, reactive }, { createPinia }, { createI18n }, ElementPlus, { default: ImageField }, { useDiyStore }] = await Promise.all([
                import('/node_modules/.vite/deps/vue.js'), import('/node_modules/.vite/deps/pinia.js'),
                import('/node_modules/.vite/deps/vue-i18n.js'), import('/node_modules/.vite/deps/element-plus.js'),
                import('/src/views/form-engine/diy-field-component/diy-imgupload.vue'), import('/src/pinia/modules/diy.js')
            ]);
            const state = reactive({ mode: 'Edit', mobile: false, visible: 1, multiple: false, maxCount: 5, tips: [] });
            const app = createApp({ setup: () => () => h(ImageField, {
                modelValue: '', FormMode: state.mode, FormDiyTableModel: {},
                field: { Id: 'owned-image-picker', Name: 'Image', Label: '图片', Visible: state.visible,
                    Config: { ImgUpload: { Multiple: state.multiple, MaxCount: state.maxCount, MaxSize: 10, Limit: true, Crop: { Enabled: false } } } }
            }) });
            const pinia = createPinia();
            app.use(pinia).use(createI18n({ legacy: false, locale: 'zh-CN', missingWarn: false, fallbackWarn: false })).use(ElementPlus.default);
            const store = useDiyStore(pinia);
            const common = { Authorization: () => '', IsNull: value => value === null || value === undefined || value === '', Tips: (...args) => state.tips.push(args), GetOsClient: () => 'fixture' };
            app.config.globalProperties.DiyCommon = common;
            app.config.globalProperties.DiyApi = { Upload: () => '/api/owned-picker-never-upload' };
            app.config.globalProperties.DosCommon = { get isMobile() { return state.mobile; } };
            app.config.globalProperties.DiyCommon = common;
            window.pickerFixture = { state, store, app };
            app.mount('#picker-fixture');
        });
        const trigger = page.locator('.mci-compact-upload .el-upload');
        await trigger.waitFor({ state: 'visible' });
        const choose = async action => {
            const [chooser] = await Promise.all([page.waitForEvent('filechooser'), action()]);
            const input = chooser.element();
            assert.equal(await input.getAttribute('accept'), 'image/*');
            assert.equal(await input.getAttribute('capture'), null, 'primary area must retain gallery/document selection');
            await chooser.setFiles([]);
            return chooser.isMultiple();
        };
        assert.equal(await choose(() => page.locator('[data-testid="image-upload-config-summary"]').click({ position: { x: 35, y: 25 } })), false);
        await trigger.focus();
        await choose(() => page.keyboard.press('Enter'));
        await trigger.focus();
        await choose(() => page.keyboard.press('Space'));
        assert.equal(await page.locator('[data-testid="image-upload-gallery-button"]').count(), 0, 'standalone chooser duplicates the primary upload area');
        assert.equal(await page.locator('.image-upload-actions').count(), 0, 'desktop has no empty action row');
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => { window.pickerFixture.state.mobile = true; window.pickerFixture.state.multiple = true; });
        await page.locator('[data-testid="image-upload-camera-button"]').waitFor({ state: 'visible' });
        assert.equal(await choose(() => page.locator('[data-testid="image-upload-config-summary"]').click({ position: { x: 35, y: 25 } })), true);
        const [camera] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-testid="image-upload-camera-button"]').click()]);
        assert.equal(await camera.element().getAttribute('capture'), 'environment');
        assert.equal(camera.isMultiple(), false);
        await camera.setFiles([]);
        let strayChooser = false;
        const onChooser = chooser => { strayChooser = true; chooser.setFiles([]); };
        page.on('filechooser', onChooser);
        await page.locator('[data-testid="image-crop-runtime-toggle"] .el-switch').click();
        await page.waitForTimeout(60);
        page.off('filechooser', onChooser);
        assert.equal(strayChooser, false, 'crop toggle must not accidentally open the picker');
        await page.evaluate(() => { window.pickerFixture.state.maxCount = 1; });
        const [limited] = await Promise.all([page.waitForEvent('filechooser'), trigger.click()]);
        await limited.setFiles(['first.png', 'second.png'].map(name => ({ name, mimeType: 'image/png', buffer: Buffer.from('owned chooser limit fixture') })));
        await page.waitForFunction(() => window.pickerFixture.state.tips.length > 0);
        assert.equal(networkWrites, 0, 'exceeding the configured image limit must not start an upload');
        await page.evaluate(() => { window.pickerFixture.state.visible = 0; });
        await page.waitForFunction(() => !document.querySelector('.mci-compact-upload'));
        assert.equal(await page.locator('input[type="file"]').count(), 0);
        await page.evaluate(() => { window.pickerFixture.state.visible = 1; });
        await trigger.waitFor({ state: 'visible' });
        await page.evaluate(() => { window.pickerFixture.state.mode = 'View'; });
        await page.waitForFunction(() => !document.querySelector('.mci-compact-upload'));
        assert.equal(await page.locator('input[type="file"]').count(), 0);
        assert.equal(networkWrites, 0);
    } finally {
        await context.close();
        await browser.close();
    }
});
