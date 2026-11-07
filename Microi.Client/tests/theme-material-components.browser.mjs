import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileString } from 'sass';
import { chromium } from '@playwright/test';
import { parse } from '@vue/compiler-sfc';
import { buildThemeMaterialPalette } from '../src/utils/theme-material-palette.js';

const stylesRoot = new URL('../src/styles/', import.meta.url);
const sourcePath = new URL('../src/styles/theme-material-components.scss', import.meta.url);
const componentSource = process.env.MICROI_TEST_COMPONENTS_SCSS
    ? readFileSync(process.env.MICROI_TEST_COMPONENTS_SCSS, 'utf8')
    : existsSync(sourcePath) ? readFileSync(sourcePath, 'utf8') : '';
const compile = source => compileString(source, { loadPaths: [fileURLToPath(stylesRoot)], logger: { warn() {}, debug() {} } }).css;
const css = compile(componentSource);
// 生产主样式会@use组件样式；夹具已精准注入当前/旧组件正文，排除这一个重复入口，
// 避免“验证旧源码”时又从主样式偷偷载入当前修复而得到假通过。其余根样式完整保留。
const materialRootCss = compile(readFileSync(new URL('../src/styles/theme-material.scss', import.meta.url), 'utf8')
    .replace(/^@use\s+['"]\.\/theme-material-components\.scss['"];\s*/u, ''));
const cssRgb = hex => `rgb(${hex.replace('#', '').match(/../g).map(value => parseInt(value, 16)).join(', ')})`;
const productionBase = compile(`@use "mci-design"; @use "mci-admin-theme";`)
    + compile(readFileSync(new URL('../src/views/form-engine/styles/diy-form-full.global.scss', import.meta.url), 'utf8'));

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

const tokens = `--mci-material-control-edge:rgba(143,164,187,.26);--mci-material-depth-shadow:0 12px 36px rgba(0,0,0,.16);--mci-material-surface:rgba(24,27,32,.16);--mci-material-overlay:rgba(24,27,32,.68);--mci-material-floating-surface:rgba(0,0,0,.68);--mci-material-modal-veil:rgba(0,0,0,.22);--mci-material-control:rgba(16,19,24,.24);--mci-material-row-hover:rgba(7,10,14,.3);--mci-material-text:#f1f4f8;--mci-material-text-secondary:#d8dfe8;--mci-material-text-muted:#bdc7d5;--mci-material-border:rgba(0,0,0,.3);--mci-material-control-border:rgba(0,0,0,.6);--mci-material-focus:#79b8ff;--mci-material-primary-bg:rgba(20,70,120,.7);--mci-material-primary-hover:rgba(20,70,120,.8);--mci-material-primary-text:#f1f4f8;--mci-material-blur:12px;--mci-material-saturation:1.1;`;
async function fixture(body) {
    const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
    await page.setContent(`<html data-mci-material="glass" data-theme="dark"><head><style>:root{${tokens}}body{background:linear-gradient(120deg,#0c1523,#8198ab);margin:0}${productionBase}
      .fixture-original{background:#fff;color:#273142}.diy-standard-form-banner,.mci-entity-hero{background:linear-gradient(135deg,#142238,#263a55);color:white}.diy-standard-form-banner h2{color:white}.diy-form-presentation-main,.diy-form-section-nav,.diy-collapse-group,.diy-field-tabs{background:#fff}.el-input__inner{background:#fff}.settings-page{--personal-surface:#fff;--personal-soft:#f4f7fb;--bg:var(--personal-soft);--panel:var(--personal-surface);--text:#182234;--muted:#58677b;background:var(--bg);color:var(--text)}.settings-panel,.security-card,.modal-shell{background:var(--panel)}.marketplace,.system-settings{--bg:#f4f7fb;--panel:rgba(255,255,255,.96);--ink:#182234;--text:#182234;background:var(--bg);color:var(--text)}.config-card,.app-card{background:var(--panel)}
      ${css}</style></head><body>${body}</body></html>`);
    return page;
}
const rgba = value => value.match(/[\d.]+/g)?.map(Number);

test('Teleport表单子表使用真实Loading与分页且Banner指标不重复铺白采样，Solid/草稿/所有权保持', async () => {
    const origin = process.env.MICROI_TEST_VITE_URL || 'http://localhost:61500';
    const url = new URL('/__mci_material_subtable_fixture__', origin).href;
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
        const elementCss = readFileSync(new URL('../node_modules/element-plus/dist/index.css', import.meta.url), 'utf8');
        const loadingCss = compile(readFileSync(new URL('../src/styles/mci-loading.scss', import.meta.url), 'utf8'));
        const tableCss = compile(readFileSync(new URL('../src/styles/diy-table.scss', import.meta.url), 'utf8'));
        const rootCss = materialRootCss;
        await page.route('https://business.example.test/hero.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path fill="#913225" d="M0 0h10v10H0z"/></svg>' }));
        await page.route(url, route => route.fulfill({ contentType: 'text/html', body: `<html data-mci-material="solid" data-theme="light"><head><style>${elementCss}${productionBase}${loadingCss}${tableCss}${rootCss}${css}</style></head><body><div id="subtable-fixture"></div></body></html>` }));
        await page.goto(url);
        await page.evaluate(async () => {
            const [{ createApp, h, ref, withDirectives }, { ElDialog, ElTable, ElTableColumn, ElPagination }, { MciLoadingDirective }, { default: Banner }] = await Promise.all([
                import('/node_modules/.vite/deps/vue.js'), import('/node_modules/.vite/deps/element-plus.js'),
                import('/src/utils/mci-loading.js'), import('/src/views/form-engine/form-view-blocks/standard-form-banner.vue')
            ]);
            const loading = ref(false), draft = ref('尚未提交的字段'), current = ref(1);
            window.subtableFixture = { loading, draft, current, directive: MciLoadingDirective };
            createApp({ setup: () => () => h(ElDialog, { modelValue: true, appendToBody: true, modalClass: 'mci-global-overlay--plain', width: 1000, class: 'diy-form-container' }, () => h('div', { class: 'itdos-diy-form' }, [
                h(Banner, { config: { Enabled: true, Title: '售后部', Metrics: [{ Key: 'employees', Label: '员工信息数量', Value: 0 }] } }),
                h(Banner, { id: 'custom-image-banner', config: { Enabled: true, Title: '业务自定义背景', Background: 'https://business.example.test/hero.svg', Metrics: [{ Key: 'business', Label: '业务值', Value: 7 }] } }),
                h('div', { id: 'parent-loading-owner', class: 'diy-form-presentation-main' }, [h('div', { class: 'diy-table diy-child-table' }, [
                    withDirectives(h(ElTable, { id: 'real-child-table', data: [{ Name: '旧正文应隐藏' }], style: { width: '100%' } }, () => h(ElTableColumn, { prop: 'Name', label: '出差信息' })), [[MciLoadingDirective, loading.value, 'table']]),
                    h(ElPagination, { background: true, total: 30, pageSize: 10, currentPage: current.value, layout: 'total, prev, pager, next, jumper', 'onUpdate:currentPage': value => { current.value = value; } }),
                    h('input', { 'aria-label': '保留子表草稿', value: draft.value, onInput: event => { draft.value = event.target.value; } })
                ])])
            ])) }).mount('#subtable-fixture');
        });
        await page.locator('.diy-standard-form-banner__metric').first().waitFor({ state: 'visible' });
        await page.locator('#custom-image-banner.has-background-image').waitFor({ state: 'visible' });
        await page.waitForFunction(() => document.getAnimations().every(a => a.playState === 'finished'));
        const state = () => page.evaluate(() => {
            const style = selector => { const s = getComputedStyle(document.querySelector(selector)); return { bg: s.backgroundColor, image: s.backgroundImage, blur: s.backdropFilter, color: s.color }; };
            return { shell: style('.el-dialog'), pagination: style('.el-pagination'), metric: style('.diy-standard-form-banner__metric'), draft: document.querySelector('[aria-label="保留子表草稿"]').value };
        });
        const solid = await state();
        const customImage = await page.locator('#custom-image-banner').evaluate(el => getComputedStyle(el).backgroundImage);
        for (const mode of ['light', 'dark']) for (const material of ['Glass', 'Frosted', 'Liquid']) {
            const palette = buildThemeMaterialPalette({ mode, material });
            await page.locator('html').evaluate((root, { mode, material, palette }) => { root.dataset.theme = mode; root.dataset.mciMaterial = material.toLowerCase(); for (const [key,value] of Object.entries(palette)) root.style.setProperty(key,value); }, { mode, material, palette });
            await page.evaluate(() => { window.subtableFixture.loading.value = true; });
            const skeleton = page.locator('#real-child-table > .mci-loading-skeleton');
            await skeleton.waitFor({ state: 'visible' });
            const loaded = await state();
            const skeletonStyle = await skeleton.evaluate(el => { const s = getComputedStyle(el); return { bg: s.backgroundColor, blur: s.backdropFilter }; });
            assert.equal(rgba(skeletonStyle.bg)[3], 0, 'Teleport内已有独立表单玻璃，真实骨架不能再铺整块主表面');
            assert.equal(skeletonStyle.blur, 'none', '真实指令的骨架只保留占位条，不能在窗口里再采样');
            assert.equal(rgba(loaded.pagination.bg)[3], 0, '实际Element分页不再绘制白色底板');
            assert.ok(rgba(loaded.metric.bg)[3] <= .3, '实际Banner指标保留轻填充而不是主表面');
            assert.equal(loaded.metric.blur, 'none', '指标文字不经过额外局部模糊');
            assert.equal(loaded.metric.image, 'none');
            assert.equal(await page.locator('#custom-image-banner').evaluate(el => getComputedStyle(el).backgroundImage), customImage, '显式业务背景图片保留原像素，不被玻璃修复通杀');
            assert.equal(await page.locator('#real-child-table .el-table__body-wrapper').evaluate(el => getComputedStyle(el).visibility), 'hidden');
            await page.evaluate(() => window.subtableFixture.directive.mounted(document.querySelector('#parent-loading-owner'), { value: true, arg: 'form' }));
            assert.equal(await page.locator('.mci-loading-skeleton:not([hidden])').count(), 1, '嵌套父子请求只保留一个实际绘制所有者');
            await page.evaluate(() => window.subtableFixture.directive.updated(document.querySelector('#parent-loading-owner'), { value: false, arg: 'form' }));
            assert.equal(await skeleton.isVisible(), true, '父请求完成时仍在加载的子表接管');
            await page.evaluate(() => { window.subtableFixture.loading.value = false; });
            await skeleton.waitFor({ state: 'hidden' });
            assert.equal(await page.getByLabel('保留子表草稿').inputValue(), solid.draft);
            assert.equal(await page.locator('#real-child-table .el-table__body-wrapper').evaluate(el => getComputedStyle(el).visibility), 'visible');
        }
        await page.locator('html').evaluate(root => { root.dataset.mciMaterial = 'solid'; root.dataset.theme = 'light'; });
        const restored = await state();
        assert.equal(restored.pagination.bg, solid.pagination.bg, '退出材质恢复真实分页原色');
        assert.equal(restored.metric.bg, solid.metric.bg, '退出材质恢复原Banner指标');
        await page.locator('html').evaluate(root => { root.dataset.mciMaterial = 'glass'; });
        await page.emulateMedia({ forcedColors: 'active' });
        assert.equal(await page.locator('.el-dialog').evaluate(el => getComputedStyle(el).backdropFilter), 'none');
        await page.evaluate(() => { window.subtableFixture.loading.value = true; });
        assert.equal(await page.locator('#real-child-table > .mci-loading-skeleton').evaluate(el => getComputedStyle(el).backdropFilter), 'none');
        await page.evaluate(() => { window.subtableFixture.loading.value = false; });
        await page.emulateMedia({ forcedColors: 'none' });
        await page.locator('html').evaluate(root => { root.dataset.mciMaterial = 'solid'; });
        await page.locator('.el-pager li').nth(1).click();
        assert.equal(await page.evaluate(() => window.subtableFixture.current.value), 2, '不改变真实分页事件');
    } finally { await page.close(); }
});

test('列头设置与行操作等自有浮层复用独立玻璃，不能继承透明画布并透出底层字', async () => {
    const page = await fixture(`<style>.global-col-menu-section-title {color:#909399}</style><div class="global-col-header-menu fixture-original" style="padding:20px"><header class="global-col-menu-head">列设置</header><div class="global-col-menu-item">升序排列</div><div class="global-col-menu-section-title">当页筛选条件</div><input value="筛选条件"></div><div class="global-more-menu fixture-original">行操作</div><div class="diy-search-popover fixture-original">搜索条件</div><div class="unrelated-business">业务内容</div>`);
    try {
        for (const mode of ['light','dark']) for (const material of ['Glass','Frosted','Liquid']) {
            const palette = buildThemeMaterialPalette({material,mode});
            await page.locator('html').evaluate((root,{palette,material,mode}) => {root.dataset.mciMaterial=material.toLowerCase();root.dataset.theme=mode;for(const [key,value]of Object.entries(palette))root.style.setProperty(key,value);},{palette,material,mode});
            for (const selector of ['.global-col-header-menu','.global-more-menu','.diy-search-popover']) {
                const actual = await page.locator(selector).evaluate(e=>{const s=getComputedStyle(e);return {background:s.backgroundColor,color:s.color,blur:s.backdropFilter,opacity:s.opacity};});
                assert.deepEqual(rgba(actual.background),rgba(palette['--mci-material-floating-surface']));
                assert.ok(/blur\(/.test(actual.blur));
                assert.equal(actual.opacity,'1','只处理背景，不降低整窗文字透明度');
            }
            assert.equal(await page.locator('.global-col-menu-section-title').evaluate(e=>getComputedStyle(e).color),cssRgb(palette['--mci-material-text-muted']),'有效筛选分节标题不能沿用低对比的禁用灰');
        }
        await page.locator('html').evaluate(root=>root.dataset.mciMaterial='solid');
        assert.equal(await page.locator('.global-col-header-menu').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(255, 255, 255)');
    } finally {await page.close();}
});

test('all three glass choices remove nested form/inline right-panel solid paint and restore Solid unchanged', async () => {
    const page = await fixture(`<div class="diy-form-container el-dialog diy-form-modern-dialog fixture-original"><header class="el-dialog__header">标题</header><section class="el-dialog__body"><div class="itdos-diy-form"><div class="diy-form-presentation-main"><div class="diy-standard-form-banner"><h2>项目信息</h2></div><div class="diy-collapse-group"><div class="diy-collapse-group__header">分组</div></div><div class="diy-field-tabs"><div class="el-tabs__header">Tab</div></div><div class="el-input"><div class="el-input__wrapper"><input class="el-input__inner" value="保留内容"></div></div></div><aside class="page-right-col diy-form-right-panel-col" style="background-color:rgb(245,247,250)">日志</aside></div></section></div>`);
    try {
        await page.locator('html').evaluate(root => root.dataset.mciMaterial = 'solid');
        const originalShell=await page.locator('.fixture-original').evaluate(el=>getComputedStyle(el).backgroundColor);
        for (const material of ['glass', 'frosted', 'liquid']) {
            await page.locator('html').evaluate((root, value) => root.dataset.mciMaterial = value, material);
            const values = await page.evaluate(() => {
                const style = selector => { const s = getComputedStyle(document.querySelector(selector));return {background:s.backgroundColor,color:s.color,shadow:s.boxShadow}; };
                return {shell:style('.el-dialog'),header:style('.el-dialog__header'),body:style('.el-dialog__body'),section:style('.diy-form-presentation-main'),right:style('.diy-form-right-panel-col'),input:style('.el-input__wrapper'),banner:style('.diy-standard-form-banner'),title:style('h2'),value:document.querySelector('input').value};
            });
            assert.ok(rgba(values.shell.background)[3] >= .62 && rgba(values.shell.background)[3] <= .8);
            for (const name of ['header','body','section','right']) assert.equal(rgba(values[name].background)[3], 0, name);
            assert.ok(rgba(values.input.background)[3] <= .3);
            assert.ok(rgba(values.banner.background)[3] <= .3);
            assert.equal(values.title.color, 'rgb(241, 244, 248)');
            assert.equal(values.value, '保留内容');
        }
        await page.locator('html').evaluate(root => root.dataset.mciMaterial = 'solid');
        assert.equal(await page.locator('.diy-form-right-panel-col').evaluate(el=>getComputedStyle(el).backgroundColor), 'rgb(245, 247, 250)');
        assert.equal(await page.locator('.fixture-original').evaluate(el=>getComputedStyle(el).backgroundColor), originalShell);
    } finally { await page.close(); }
});

test('Teleport-like popovers, controls and focus retain paired text/dark boundaries and real click behavior', async () => {
    const page = await fixture(`<div class="el-popper is-light"><div class="el-select-dropdown"><div class="el-select-dropdown__item">字段联想</div><div class="el-tree"><div class="el-tree-node__content">信息部</div></div><div class="el-cascader-panel"><div class="el-cascader-menu">组织</div></div><div class="el-picker-panel"><div class="el-date-table">日期</div></div></div></div><div class="el-input"><div class="el-input__wrapper"><input class="el-input__inner" aria-label="键盘输入"></div></div><button class="el-button el-button--primary" onclick="this.textContent='已保存'">保存</button><div class="el-switch is-checked"><span class="el-switch__core"><i class="el-switch__action"></i></span></div><span class="el-radio is-checked"><span class="el-radio__inner"></span><span class="el-radio__label">排除已删除</span></span><div class="monaco-editor"><div class="monaco-editor-background">代码</div></div><canvas id="business" width="1" height="1"></canvas>`);
    try {
        await page.locator('#business').evaluate(canvas => { const c=canvas.getContext('2d');c.fillStyle='#d32f2f';c.fillRect(0,0,1,1); });
        const colors = await page.evaluate(() => Object.fromEntries(['.el-popper','.el-select-dropdown','.el-tree','.el-cascader-panel','.el-picker-panel','.el-button','.el-radio__label','.monaco-editor-background'].map(selector=>{ const s=getComputedStyle(document.querySelector(selector));return [selector,{background:s.backgroundColor,color:s.color,border:s.borderColor}]; })));
        assert.equal(rgba(colors['.el-popper'].background)[3], .68, 'floating layer protects text without thickening outer form/table surfaces');
        for (const selector of ['.el-select-dropdown','.el-tree','.el-cascader-panel','.el-picker-panel','.monaco-editor-background']) assert.equal(rgba(colors[selector].background)[3],0,selector);
        for (const selector of ['.el-popper','.el-button','.el-radio__label']) assert.equal(colors[selector].color,'rgb(241, 244, 248)',selector);
        await page.keyboard.press('Tab');
        const focus=await page.locator('input').evaluate(el=>({focused:el===document.activeElement,outline:getComputedStyle(el).outlineStyle,wrapper:getComputedStyle(el.closest('.el-input__wrapper')).boxShadow}));
        assert.equal(focus.focused,true);assert.equal(focus.outline,'none');assert.match(focus.wrapper,/79, 184, 255|121, 184, 255/);
        await page.locator('button').click();assert.equal(await page.locator('button').textContent(),'已保存');
        assert.deepEqual(await page.locator('canvas').evaluate(el=>[...el.getContext('2d').getImageData(0,0,1,1).data]),[211,47,47,255]);
    } finally { await page.close(); }
});

test('visible micro-app-body maps only PlatformService roots, including sibling dialog portals', async () => {
    const page=await fixture(`<micro-app name="itdos-microi-platform-service-test"><micro-app-body><div data-mci-ui-root="microi-platform-service"><main class="settings-page"><div class="settings-panel"><div class="security-card">当前账号</div></div></main><main class="marketplace"><div class="app-card">应用</div></main><main class="system-settings"><div class="config-card">设置</div></main></div><section class="modal-shell">独立挂载弹窗</section></micro-app-body></micro-app><micro-app name="another-application"><micro-app-body><main class="marketplace"><div class="app-card" id="unrelated">无关应用</div></main></micro-app-body></micro-app>`);
    try {
        const values=await page.evaluate(()=>Object.fromEntries(['.settings-page','.settings-panel','.security-card','.system-settings','.config-card','.modal-shell','#unrelated'].map(selector=>{const s=getComputedStyle(document.querySelector(selector));return [selector,{bg:s.backgroundColor,color:s.color}];})));
        assert.equal(rgba(values['.settings-page'].bg)[3],0);
        for(const selector of ['.settings-panel','.security-card','.config-card'])assert.ok(rgba(values[selector].bg)[3]<=.3,selector);
        assert.equal(rgba(values['.modal-shell'].bg)[3],.68,'独立modal必须自行隔离后方正文，不能误用内联12%控件底');
        assert.equal(values['.system-settings'].color,'rgb(241, 244, 248)');
        assert.equal(values['#unrelated'].bg,'rgba(255, 255, 255, 0.96)');
        await page.locator('html').evaluate(root=>root.dataset.mciMaterial='solid');
        assert.equal(await page.locator('.settings-page').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(244, 247, 251)');
    } finally {await page.close();}
});

test('独立微服务modal有单一光学外壳，遮罩滤镜只跟随显式blurred且不阻断弹窗采样', async () => {
    const page = await fixture(`<style>.modal-backdrop{position:fixed;inset:20px;background:rgba(7,17,31,.62);backdrop-filter:blur(9px)}.modal-shell{padding:20px}.confirm-backdrop{position:fixed;inset:0;background:rgba(7,17,31,.62);backdrop-filter:blur(12px)}</style><micro-app-body><main data-mci-ui-root="microi-platform-service"></main><dialog class="modal-backdrop plain"><section class="modal-shell"><input aria-label="保留草稿" value="尚未提交"><button onclick="this.dataset.clicks=Number(this.dataset.clicks||0)+1">继续</button></section></dialog></micro-app-body><micro-app-body><section class="modal-shell unrelated-modal" style="background:rgb(18,45,67)">无关应用</section></micro-app-body>`);
    try {
        // 实际Classic应用位于工作区carrier内；完整主样式不能把独立弹窗当作内部卡片降透明。
        await page.addStyleTag({content:materialRootCss});
        await page.locator('micro-app-body').first().evaluate(body=>{
            const workspace=document.createElement('div');workspace.className='app-main-microi';
            body.replaceWith(workspace);workspace.append(body);
        });
        await page.locator('dialog').evaluate(dialog => dialog.showModal());
        for (const mode of ['light', 'dark']) for (const material of ['Glass', 'Frosted', 'Liquid']) {
            const palette = buildThemeMaterialPalette({ material, mode });
            await page.locator('html').evaluate((root, { palette, material, mode }) => {
                root.dataset.mciMaterial=material.toLowerCase();root.dataset.theme=mode;
                for(const [key,value]of Object.entries(palette))root.style.setProperty(key,value);
            },{palette,material,mode});
            const actual = await page.locator('dialog').evaluate(dialog => {
                const frame=getComputedStyle(dialog), mask=getComputedStyle(dialog,'::before'), nativeMask=getComputedStyle(dialog,'::backdrop');
                const shell=getComputedStyle(dialog.querySelector('.modal-shell'));
                return {frameBlur:frame.backdropFilter,frameBackground:frame.backgroundColor,maskBlur:mask.backdropFilter,nativeBlur:nativeMask.backdropFilter,nativeBackground:nativeMask.backgroundColor,shellBackground:shell.backgroundColor,shellBlur:shell.backdropFilter,shellOpacity:shell.opacity};
            });
            assert.deepEqual(rgba(actual.shellBackground),rgba(palette['--mci-material-overlay']));
            assert.match(actual.shellBlur,/blur\(/);
            assert.equal(actual.shellOpacity,'1');
            assert.equal(actual.frameBlur,'none','包含正文的祖先不能建立独立Backdrop Root');
            assert.equal(rgba(actual.frameBackground)[3],0,'背景仅由同级遮罩伪元素绘制一次');
            assert.equal(actual.maskBlur,'none','plain保持关闭FormMaskBlur');
            assert.equal(actual.nativeBlur,'none');
            assert.equal(rgba(actual.nativeBackground)[3],0,'原生dialog不能再叠第二个遮罩');
        }
        await page.locator('dialog').evaluate(dialog=>dialog.classList.replace('plain','blurred'));
        assert.match(await page.locator('dialog').evaluate(e=>getComputedStyle(e,'::before').backdropFilter),/blur\(/,'显式开启只作用于同级遮罩');
        assert.equal(await page.locator('dialog').evaluate(e=>getComputedStyle(e).backdropFilter),'none');
        assert.equal(await page.locator('.unrelated-modal').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(18, 45, 67)');
        await page.locator('input').fill('保留的填写内容');
        await page.getByRole('button',{name:'继续'}).click();
        assert.equal(await page.getByRole('button',{name:'继续'}).getAttribute('data-clicks'),'1');
        assert.equal(await page.locator('input').inputValue(),'保留的填写内容');
        await page.emulateMedia({forcedColors:'active'});
        assert.equal(await page.locator('.modal-shell').first().evaluate(e=>getComputedStyle(e).backdropFilter),'none');
        assert.equal(await page.locator('dialog').evaluate(e=>getComputedStyle(e,'::before').backdropFilter),'none');
    } finally {await page.close();}
});

test('Dialog和桌面窗内Banner与子表不重复采样，外部弹层和箭头保持独立材质', async () => {
    const page=await fixture(`<style>.el-table,.mci-card{background:#fff;backdrop-filter:blur(9px)}</style><article class="el-dialog"><section class="diy-standard-form-banner"><h2>项目</h2></section><div class="el-table">子表</div><div class="mci-card">卡片</div></article><article class="webos-app-window"><section class="diy-standard-form-banner">账号</section><div class="el-table">子表</div></article><div class="el-popper is-light"><i class="el-popper__arrow"></i><div class="el-select-dropdown">可读的选项</div></div><div id="unrelated-business" style="background:#125432">业务区</div>`);
    try {
        const actual=await page.evaluate(()=>{
            const get=e=>{const s=getComputedStyle(e);return {bg:s.backgroundColor,blur:s.backdropFilter,image:s.backgroundImage}};
            return {tables:[...document.querySelectorAll('.el-table,.mci-card')].map(get),banners:[...document.querySelectorAll('.diy-standard-form-banner')].map(get),floating:get(document.querySelector('.el-popper')),arrow:getComputedStyle(document.querySelector('.el-popper__arrow'),'::before').backgroundColor};
        });
        assert.ok(actual.tables.every(s=>rgba(s.bg)[3]===0&&s.blur==='none'),'父窗口已采样，内部子表和卡片保持透明画布');
        assert.ok(actual.banners.every(s=>rgba(s.bg)[3]<=.3&&s.blur==='none'),'Banner只用轻控件底，不能累计主表面');
        assert.equal(actual.arrow,actual.floating.bg,'箭头与浮层使用同一个表面，不出现另一种色块');
        assert.equal(await page.locator('#unrelated-business').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(18, 84, 50)');
        await page.locator('html').evaluate(root=>root.dataset.mciMaterial='solid');
        assert.equal(await page.locator('.el-table').first().evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(255, 255, 255)');
        assert.equal(await page.locator('.el-table').first().evaluate(e=>getComputedStyle(e).backdropFilter),'blur(9px)');
    } finally {await page.close();}
});

test('真实TagsView与AppMain内容壳承接工具栏和表格，弹窗遮罩保持fixed且不做祖先滤镜', async () => {
    const content=`<div class="diy-table"><div class="toolbar"><button class="el-button" onclick="this.dataset.clicked='1'">执行查询</button><div class="el-input"><div class="el-input__wrapper"><input class="el-input__inner" value="保留筛选"></div></div></div><div class="el-table">查询结果</div></div>`;
    const page=await fixture(`<div class="desktop-shell"><main class="main-container-microi"><div class="classic-workspace with-tags"><div id="tags-view-container-microi" class="tags-view-container-microi"><div class="tags-view-strip"><div class="el-tabs parent-tabs mci-tabs mci-tabs--workspace">工作区Tab</div></div><div class="mci-route-view-host">${content}</div></div></div></main></div><section class="app-main-microi">${content}</section><div class="el-overlay mci-global-overlay--plain"><div class="el-overlay-dialog"><article class="el-dialog">弹窗正文</article></div></div>`);
    try {
        const shellStyles=['../src/layout/components/TagsView/index.vue','../src/layout/components/AppMain.vue'].flatMap(file=>parse(readFileSync(new URL(file,import.meta.url),'utf8')).descriptor.styles.map(style=>compile(style.content))).join('\n');
        await page.addStyleTag({content:readFileSync(new URL('../node_modules/element-plus/dist/index.css',import.meta.url),'utf8')+'\n'+shellStyles+'\n'+materialRootCss});
        for(const mode of ['light','dark'])for(const material of ['Glass','Frosted','Liquid']){
            const palette=buildThemeMaterialPalette({mode,material});
            await page.locator('html').evaluate((root,{palette,mode,material})=>{
                root.dataset.mciMaterial=material.toLowerCase();root.dataset.theme=mode;
                for(const[k,v]of Object.entries(palette))root.style.setProperty(k,v);
            },{palette,mode,material});
            // 实际AppMain保留200ms主题色过渡，只读取完成帧，不能把中间插值当最终材质。
            await page.waitForFunction(()=>document.getAnimations().every(animation=>animation.playState==='finished'), null, { timeout: 2000 }).catch(async error=>{throw new Error(`${error.message}; animations=${JSON.stringify(await page.evaluate(()=>document.getAnimations().map(a=>({state:a.playState,name:a.animationName,target:a.effect?.target?.className}))))}`);});
            const actual=await page.evaluate(()=>{
                const style=e=>{const s=getComputedStyle(e);return {background:s.backgroundColor,color:s.color,filter:s.backdropFilter,position:s.position}};
                const owners = el => { let count=0; for(let current=el;current&&current!==document.body;current=current.parentElement)if(getComputedStyle(current).backdropFilter!=='none')count++;return count; };
                const classic=document.querySelector('.classic-workspace'),tags=document.querySelector('.tags-view-container-microi');
                return {hosts:[...document.querySelectorAll('.tags-view-container-microi,.app-main-microi')].map(host=>({self:style(host),table:style(host.querySelector('.el-table')),toolbar:style(host.querySelector('.toolbar')),input:style(host.querySelector('.el-input__wrapper')),owners:owners(host.querySelector('.toolbar'))})),inner:[...document.querySelectorAll('.mci-route-view-host,.tags-view-strip')].map(style),classicPadding:getComputedStyle(classic).paddingLeft,tagsPadding:getComputedStyle(tags).paddingLeft,leftGap:tags.getBoundingClientRect().left-classic.getBoundingClientRect().left,overlay:style(document.querySelector('.el-overlay')),dialog:style(document.querySelector('.el-dialog'))};
            });
            for(const host of actual.hosts){
                assert.deepEqual(rgba(host.self.background),rgba(palette['--mci-material-surface']),'真实TagsView外壳与无Tags的AppMain分支必须分别提供可读主表面');
                assert.match(host.self.filter,/blur\(/);
                assert.equal(host.owners,1,'工具栏只由真实祖先采样一次，内部route/strip不能再各铺一层');
                assert.equal(host.self.color,cssRgb(palette['--mci-material-text']));
                assert.equal(rgba(host.table.background)[3],0,'表格由外壳承接，不再重复加厚');
                assert.equal(host.table.filter,'none');
                assert.ok(rgba(host.input.background)[3]<=.3,'控件仍为轻填充');
            }
            for(const inner of actual.inner){assert.equal(rgba(inner.background)[3],0,'TagsView内部只负责布局');assert.equal(inner.filter,'none');}
            assert.equal(actual.classicPadding,'0px','玻璃必须覆盖原Classic左右留白而不露深色壁纸缝');
            assert.equal(actual.tagsPadding,'10px','原留白移入玻璃载体内，保留内容间距');
            assert.equal(actual.leftGap,0);
            assert.equal(actual.overlay.position,'fixed','材质不能改变真实Element遮罩的定位/命中边界');
            assert.equal(actual.overlay.filter,'none','窗口祖先不建立Backdrop Root');
            assert.match(actual.dialog.filter,/blur\(/,'独立窗口仍负责自己的背景采样');
        }
        await page.locator('.el-overlay').evaluate(e=>e.hidden=true);
        // 真实框架只使用TagsView或AppMain其中一条分支。两条均已核对计算样式，
        // 点击验证前移除互斥的替代夹具，避免其布局覆盖TagsView；不使用force click掩盖命中。
        await page.locator('.app-main-microi').evaluate(e=>e.remove());
        await page.getByRole('button',{name:'执行查询'}).first().click();
        assert.equal(await page.getByRole('button',{name:'执行查询'}).first().getAttribute('data-clicked'),'1');
        assert.equal(await page.locator('input').first().inputValue(),'保留筛选');
    } finally {await page.close();}
});

test('复合行和卡片标准Tone使用玻璃配对色，用户显式Color和Solid样式保持原义', async () => {
    const kinds=['module-composite-line','module-composite-chip','card-meta-item'];
    const body=kinds.map(kind=>`<span class="${kind} is-info" data-standard="${kind}">标准信息</span><span class="${kind} is-info" data-custom="${kind}" style="color:rgb(137,35,20)">自定义颜色</span>`).join('');
    const page=await fixture(`<main class="app-main-microi"><div class="diy-table">${body}</div></main>`);
    try {
        await page.addStyleTag({content:compile(readFileSync(new URL('../src/styles/diy-table.scss',import.meta.url),'utf8'))+'\n'+materialRootCss});
        const solid={};
        for(const mode of ['light','dark']){
            await page.locator('html').evaluate((root,mode)=>{root.dataset.mciMaterial='solid';root.dataset.theme=mode},mode);
            await page.waitForFunction(()=>document.getAnimations().every(animation=>animation.playState==='finished'));
            solid[mode]=await page.locator('[data-standard]').evaluateAll(nodes=>nodes.map(e=>getComputedStyle(e).color));
        }
        for(const mode of ['light','dark'])for(const material of ['Glass','Frosted','Liquid']){
            const palette=buildThemeMaterialPalette({material,mode});
            await page.locator('html').evaluate((root,{palette,mode,material})=>{
                root.dataset.mciMaterial=material.toLowerCase();root.dataset.theme=mode;
                for(const[k,v]of Object.entries(palette))root.style.setProperty(k,v);
            },{palette,mode,material});
            await page.waitForFunction(()=>document.getAnimations().every(animation=>animation.playState==='finished'));
            const actual=await page.locator('[data-standard]').evaluateAll(nodes=>nodes.map(e=>getComputedStyle(e).color));
            assert.deepEqual(actual,kinds.map(()=>cssRgb(palette['--mci-material-tone-info'])),'平台默认info不能沿用低对比亮蓝，chip也不能被important正文色抹去语义');
            assert.deepEqual(await page.locator('[data-custom]').evaluateAll(nodes=>nodes.map(e=>getComputedStyle(e).color)),kinds.map(()=>'rgb(137, 35, 20)'),'显式Color是用户配置，不能被主题important覆盖');
        }
        // 比较同一明暗下的原始样式，退出材质不能继续消费新Tone变量。
        for(const mode of ['light','dark']){
            await page.locator('html').evaluate((root,mode)=>{root.dataset.mciMaterial='solid';root.dataset.theme=mode},mode);
            await page.waitForFunction(()=>document.getAnimations().every(animation=>animation.playState==='finished'));
            assert.deepEqual(await page.locator('[data-standard]').evaluateAll(nodes=>nodes.map(e=>getComputedStyle(e).color)),solid[mode]);
        }
    } finally {await page.close();}
});

test('组合搜索控件只绘制一个柔和边界，旧模板胶囊透明但无关业务HTML保持原色', async () => {
    const pill='<span title="启用" style="display:inline-flex;border-radius:999px;background:#ecfdf5;color:#047857;border:1px solid #a7f3d0"><span aria-hidden="true" style="background:#10b981;box-shadow:0 0 0 3px #ecfdf5">●</span><span>启用</span></span>';
    const page=await fixture(`<div class="el-input el-input-group"><div class="el-input-group__prepend">名称</div><div class="el-input__wrapper"><input class="el-input__inner" aria-label="搜索名称"></div><div class="el-input-group__append">搜索</div></div><div class="mci-template-output">${pill}</div><div id="unrelated-business">${pill}</div>`);
    try {
        await page.getByRole('textbox',{name:'搜索名称'}).fill('组织');
        const values=await page.evaluate(()=>{
            const style=s=>{const cs=getComputedStyle(document.querySelector(s));return {background:cs.backgroundColor,border:cs.borderColor,borderWidth:cs.borderWidth,shadow:cs.boxShadow,outline:cs.outlineStyle}};
            return{group:style('.el-input-group'),inner:style('.el-input__inner'),wrapper:style('.el-input__wrapper'),pill:style('.mci-template-output > span'),dot:style('.mci-template-output > span > span'),unrelated:style('#unrelated-business > span'),value:document.querySelector('input').value};
        });
        assert.equal(values.inner.outline,'none');
        assert.equal(values.wrapper.shadow,'none','only the compound outer shell owns focus');
        assert.equal(values.group.borderWidth,'1px');
        assert.match(values.group.shadow,/121, 184, 255/);
        assert.ok(rgba(values.pill.background)[3] < .3);
        assert.equal(values.dot.background,'rgb(16, 185, 129)','semantic status dot is retained');
        assert.equal(values.dot.shadow,'none','opaque halo must not survive around the semantic dot');
        assert.equal(values.unrelated.background,'rgb(236, 253, 245)');
        assert.equal(values.value,'组织');
        await page.locator('html').evaluate(root=>root.dataset.mciMaterial='solid');
        assert.equal(await page.locator('.mci-template-output > span').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(236, 253, 245)');
    } finally { await page.close(); }
});

test('真实Element日期与时间范围输入由自身外壳保留键盘焦点环', async () => {
    // 复用源码联调Vite加载真实组件，不手写.range DOM来替代Element实现。
    const origin = process.env.MICROI_TEST_VITE_URL || 'http://localhost:61500';
    const url = new URL('/__mci_material_range_fixture__', origin).href;
    const page = await browser.newPage();
    try {
        const elementCss = readFileSync(new URL('../node_modules/element-plus/dist/index.css', import.meta.url), 'utf8');
        await page.route(url, route => route.fulfill({ contentType: 'text/html', body: `<html data-mci-material="glass" data-theme="dark"><head><style>:root{${tokens}}${elementCss}${productionBase}${css}</style></head><body><div id="range-fixture"></div></body></html>` }));
        await page.goto(url);
        await page.evaluate(async () => {
            const [{ createApp, h, ref }, { ElDatePicker, ElTimePicker }] = await Promise.all([
                import('/node_modules/.vite/deps/vue.js'), import('/node_modules/.vite/deps/element-plus.js')
            ]);
            createApp({ setup() {
                const dates = ref(null), times = ref(null);
                return () => h('main', [
                    h(ElDatePicker, { type: 'daterange', modelValue: dates.value, 'onUpdate:modelValue': value => { dates.value = value; }, startPlaceholder: '日期范围开始', endPlaceholder: '日期范围结束' }),
                    h(ElTimePicker, { isRange: true, modelValue: times.value, 'onUpdate:modelValue': value => { times.value = value; }, startPlaceholder: '时间范围开始', endPlaceholder: '时间范围结束' })
                ]);
            } }).mount('#range-fixture');
        });
        await page.keyboard.press('Tab');
        for (const placeholder of ['日期范围开始', '时间范围开始']) {
            const input = page.getByPlaceholder(placeholder, { exact: true });
            const state = await input.evaluate(el => {
                const wrapper = el.closest('.el-range-editor.el-input__wrapper');
                return { focused: el === document.activeElement, nativeRange: !!wrapper, regularInputAncestor: !!wrapper?.parentElement.closest('.el-input'), outline: getComputedStyle(el).outlineStyle, shadow: wrapper && getComputedStyle(wrapper).boxShadow, border: wrapper && getComputedStyle(wrapper).borderColor };
            });
            assert.equal(state.nativeRange, true, 'the production component uses a root range wrapper');
            assert.equal(state.regularInputAncestor, false, 'range controls have no ordinary .el-input ancestor');
            assert.equal(state.focused, true);
            assert.equal(state.outline, 'none', 'the inner input does not draw a duplicate frame');
            assert.match(state.shadow, /121, 184, 255/, 'the range wrapper owns the single high-contrast focus ring');
            assert.equal(state.border, 'rgb(121, 184, 255)');
            await page.keyboard.press('Escape');
            if (placeholder === '日期范围开始') {
                await page.keyboard.press('Tab'); // 日期结束输入
                await page.keyboard.press('Tab'); // 下一个时间范围组件
            }
        }
    } finally { await page.close(); }
});

test('显式相反菜单字色的侧栏弹层保留菜单配对，普通浮层仍独立隔离', async () => {
    const page = await fixture(`<div class="el-popper mci-sidebar-menu-popper"><ul class="el-menu el-menu--popup"><li class="el-menu-item">系统帐号</li></ul></div><div class="el-popper mci-sidebar-compact-flyout"><span>单级菜单</span></div><div class="el-popper ordinary-popup">普通选项</div>`);
    try {
        await page.addStyleTag({ content: materialRootCss });
        for (const mode of ['light', 'dark']) {
            const palette = buildThemeMaterialPalette({ material: 'Glass', mode, menuTextColor: mode === 'light' ? 'Light' : 'Dark' });
            await page.evaluate(({ mode, palette }) => {
                document.documentElement.dataset.theme = mode;
                for (const [name, value] of Object.entries(palette)) document.documentElement.style.setProperty(name, value);
            }, { mode, palette });
            const values = await page.evaluate(() => ['.mci-sidebar-menu-popper', '.mci-sidebar-compact-flyout', '.ordinary-popup'].map(selector => {
                const style = getComputedStyle(document.querySelector(selector));
                return { background: style.backgroundColor, color: style.color };
            }));
            for (const row of values.slice(0, 2)) {
                const actual = rgba(row.background), expected = rgba(palette['--mci-material-menu-surface']);
                assert.deepEqual(actual.slice(0, 3), expected.slice(0, 3), `${mode}: the menu must use its own paired RGB surface`);
                // Chromium将alpha按8位通道量化；容差只允许一个通道单位，不能换成通用overlay。
                assert.ok(Math.abs(actual[3] - expected[3]) <= 1 / 255, `${mode}: menu-specific alpha must win over generic .el-popper (${actual[3]} vs ${expected[3]})`);
                assert.equal(row.color, cssRgb(palette['--mci-material-menu-text']));
            }
            assert.deepEqual(rgba(values[2].background), rgba(palette['--mci-material-floating-surface']), 'ordinary popovers keep their isolated floating surface');
        }
    } finally { await page.close(); }
});

test('Monaco原生工具栏与AI按钮随玻璃明暗成对切换，Solid和代码像素保持原样', async () => {
    const editor = parse(readFileSync(new URL('../src/views/form-engine/diy-field-component/diy-code-editor.vue', import.meta.url), 'utf8')).descriptor;
    const editorCss = editor.styles.map(style => compile(style.content)).join('\n');
    const page = await fixture(`<style>${editorCss}</style><button id="focus-start">起点</button><button class="toolbar-btn" id="unrelated-toolbar" style="background:#892314;color:#fff">其它业务工具</button><section class="monaco-container"><div class="monaco-toolbar"><div class="toolbar-left"><button class="toolbar-btn" id="undo" onclick="this.dataset.clicks=Number(this.dataset.clicks||0)+1"><i class="el-icon">↶</i>撤销</button><button class="toolbar-btn ai-btn active">AI编程</button></div><div class="toolbar-right"><i class="el-icon">⛶</i></div></div><div class="editor-body"><div class="editor-main"><div class="monaco-editor"><span class="mtk1" style="color:#ce9178">return '代码';</span><canvas id="editor-canvas" width="1" height="1"></canvas></div></div></div><div class="resize-handle"><i class="el-icon">⌁</i></div></section>`);
    try {
        await page.locator('#editor-canvas').evaluate(canvas => { const context = canvas.getContext('2d'); context.fillStyle = '#b53049'; context.fillRect(0, 0, 1, 1); });
        for (const mode of ['light', 'dark']) for (const material of ['Glass', 'Frosted', 'Liquid']) {
            const palette = buildThemeMaterialPalette({ material, mode });
            await page.evaluate(({ material, mode, palette }) => {
                document.documentElement.dataset.mciMaterial = material.toLowerCase();
                document.documentElement.dataset.theme = mode;
                for (const [name, value] of Object.entries(palette)) document.documentElement.style.setProperty(name, value);
            }, { material, mode, palette });
            await page.mouse.move(950, 700);
            await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState === 'finished'));
            const values = await page.evaluate(() => {
                const style = selector => { const s = getComputedStyle(document.querySelector(selector)); return { background: s.backgroundColor, image: s.backgroundImage, color: s.color, shadow: s.boxShadow }; };
                return { toolbar: style('.monaco-toolbar'), normal: style('#undo'), ai: style('.ai-btn'), icon: style('.toolbar-right .el-icon'), resize: style('.resize-handle'), syntax: style('.mtk1'), outside: style('#unrelated-toolbar') };
            });
            for (const key of ['toolbar', 'normal', 'resize']) assert.ok(rgba(values[key].background)[3] <= .3, `${material}/${mode}: ${key} must not retain opaque grey paint`);
            assert.equal(values.normal.color, cssRgb(palette['--mci-material-text']));
            assert.equal(values.icon.color, values.normal.color);
            assert.equal(values.ai.image, 'none', 'the original purple gradient is replaced by the paired material primary');
            assert.deepEqual(rgba(values.ai.background), rgba(palette['--mci-material-primary-bg']));
            assert.equal(values.ai.color, cssRgb(palette['--mci-material-primary-text']));
            assert.equal(values.ai.shadow, 'none', 'active AI does not restore a white/glowing halo');
            assert.equal(values.syntax.color, 'rgb(206, 145, 120)', 'syntax token colors stay owned by Monaco');
            assert.equal(values.outside.background, 'rgb(137, 35, 20)', 'only .monaco-container chrome is targeted');
            await page.locator('.ai-btn').hover();
            await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState === 'finished'));
            const aiHover = await page.locator('.ai-btn').evaluate(el => ({ color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor }));
            assert.equal(aiHover.color, values.ai.color, 'AI hover keeps the primary paired foreground instead of the generic toolbar text');
            assert.deepEqual(rgba(aiHover.background), rgba(palette['--mci-material-primary-hover']));
        }
        await page.locator('#focus-start').focus();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        assert.equal(await page.locator('#undo').evaluate(el => el === document.activeElement), true);
        assert.equal(await page.locator('#undo').evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
        await page.locator('#undo').click();
        assert.equal(await page.locator('#undo').getAttribute('data-clicks'), '1', 'toolbar actions retain their real click behavior');
        assert.deepEqual(await page.locator('#editor-canvas').evaluate(el => [...el.getContext('2d').getImageData(0, 0, 1, 1).data]), [181, 48, 73, 255]);
        await page.locator('html').evaluate(root => root.dataset.mciMaterial = 'solid');
        await page.mouse.move(950, 700);
        await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState === 'finished'));
        assert.equal(await page.locator('.monaco-toolbar').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(30, 30, 30)');
        assert.equal(await page.locator('#undo').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(45, 45, 48)');
        assert.match(await page.locator('.ai-btn').evaluate(el => getComputedStyle(el).backgroundImage), /linear-gradient/);
    } finally { await page.close(); }
});
