import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileString } from 'sass';
import { chromium } from '@playwright/test';

const stylesRoot = new URL('../src/styles/', import.meta.url);
const sourcePath = new URL('../src/styles/theme-material-components.scss', import.meta.url);
const componentSource = process.env.MICROI_TEST_COMPONENTS_SCSS
    ? readFileSync(process.env.MICROI_TEST_COMPONENTS_SCSS, 'utf8')
    : existsSync(sourcePath) ? readFileSync(sourcePath, 'utf8') : '';
const compile = source => compileString(source, { loadPaths: [fileURLToPath(stylesRoot)], logger: { warn() {}, debug() {} } }).css;
const css = compile(componentSource);
const productionBase = compile(`@use "mci-design"; @use "mci-admin-theme";`)
    + compile(readFileSync(new URL('../src/views/form-engine/styles/diy-form-full.global.scss', import.meta.url), 'utf8'));

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

const tokens = `--mci-material-surface:rgba(24,27,32,.16);--mci-material-overlay:rgba(24,27,32,.24);--mci-material-floating-surface:rgba(0,0,0,.57);--mci-material-modal-veil:rgba(0,0,0,.22);--mci-material-control:rgba(16,19,24,.24);--mci-material-row-hover:rgba(7,10,14,.3);--mci-material-text:#f1f4f8;--mci-material-text-secondary:#d8dfe8;--mci-material-text-muted:#bdc7d5;--mci-material-border:rgba(0,0,0,.3);--mci-material-control-border:rgba(0,0,0,.6);--mci-material-focus:#79b8ff;--mci-material-primary-bg:rgba(20,70,120,.7);--mci-material-primary-hover:rgba(20,70,120,.8);--mci-material-primary-text:#f1f4f8;--mci-material-blur:12px;--mci-material-saturation:1.1;`;
async function fixture(body) {
    const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
    await page.setContent(`<html data-mci-material="glass" data-theme="dark"><head><style>:root{${tokens}}body{background:linear-gradient(120deg,#0c1523,#8198ab);margin:0}${productionBase}
      .fixture-original{background:#fff;color:#273142}.diy-standard-form-banner,.mci-entity-hero{background:linear-gradient(135deg,#142238,#263a55);color:white}.diy-standard-form-banner h2{color:white}.diy-form-presentation-main,.diy-form-section-nav,.diy-collapse-group,.diy-field-tabs{background:#fff}.el-input__inner{background:#fff}.settings-page{--personal-surface:#fff;--personal-soft:#f4f7fb;--bg:var(--personal-soft);--panel:var(--personal-surface);--text:#182234;--muted:#58677b;background:var(--bg);color:var(--text)}.settings-panel,.security-card,.modal-shell{background:var(--panel)}.marketplace,.system-settings{--bg:#f4f7fb;--panel:rgba(255,255,255,.96);--ink:#182234;--text:#182234;background:var(--bg);color:var(--text)}.config-card,.app-card{background:var(--panel)}
      ${css}</style></head><body>${body}</body></html>`);
    return page;
}
const rgba = value => value.match(/[\d.]+/g)?.map(Number);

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
            assert.ok(rgba(values.shell.background)[3] <= .3);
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
        assert.equal(rgba(colors['.el-popper'].background)[3], .57, 'floating layer protects text without thickening outer form/table surfaces');
        for (const selector of ['.el-select-dropdown','.el-tree','.el-cascader-panel','.el-picker-panel','.monaco-editor-background']) assert.equal(rgba(colors[selector].background)[3],0,selector);
        for (const selector of ['.el-popper','.el-button','.el-radio__label']) assert.equal(colors[selector].color,'rgb(241, 244, 248)',selector);
        await page.keyboard.press('Tab');
        const focus=await page.locator('input').evaluate(el=>({focused:el===document.activeElement,outline:getComputedStyle(el).outlineStyle,wrapper:getComputedStyle(el.closest('.el-input__wrapper')).boxShadow}));
        assert.equal(focus.focused,true);assert.notEqual(focus.outline,'none');assert.match(focus.wrapper,/79, 184, 255|121, 184, 255/);
        await page.locator('button').click();assert.equal(await page.locator('button').textContent(),'已保存');
        assert.deepEqual(await page.locator('canvas').evaluate(el=>[...el.getContext('2d').getImageData(0,0,1,1).data]),[211,47,47,255]);
    } finally { await page.close(); }
});

test('visible micro-app-body maps only PlatformService roots, including sibling dialog portals', async () => {
    const page=await fixture(`<micro-app name="itdos-microi-platform-service-test"><micro-app-body><div data-mci-ui-root="microi-platform-service"><main class="settings-page"><div class="settings-panel"><div class="security-card">当前账号</div></div></main><main class="marketplace"><div class="app-card">应用</div></main><main class="system-settings"><div class="config-card">设置</div></main></div><section class="modal-shell">独立挂载弹窗</section></micro-app-body></micro-app><micro-app name="another-application"><micro-app-body><main class="marketplace"><div class="app-card" id="unrelated">无关应用</div></main></micro-app-body></micro-app>`);
    try {
        const values=await page.evaluate(()=>Object.fromEntries(['.settings-page','.settings-panel','.security-card','.system-settings','.config-card','.modal-shell','#unrelated'].map(selector=>{const s=getComputedStyle(document.querySelector(selector));return [selector,{bg:s.backgroundColor,color:s.color}];})));
        assert.equal(rgba(values['.settings-page'].bg)[3],0);
        for(const selector of ['.settings-panel','.security-card','.config-card','.modal-shell'])assert.ok(rgba(values[selector].bg)[3]<=.3,selector);
        assert.equal(values['.system-settings'].color,'rgb(241, 244, 248)');
        assert.equal(values['#unrelated'].bg,'rgba(255, 255, 255, 0.96)');
        await page.locator('html').evaluate(root=>root.dataset.mciMaterial='solid');
        assert.equal(await page.locator('.settings-page').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(244, 247, 251)');
    } finally {await page.close();}
});
