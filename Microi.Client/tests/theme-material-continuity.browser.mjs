import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileString } from 'sass';
import { chromium } from '@playwright/test';
import { buildThemeMaterialPalette } from '../src/utils/theme-material-palette.js';

const root = new URL('../src/styles/', import.meta.url);
const css = compileString(readFileSync(new URL('theme-material.scss', root), 'utf8'), {loadPaths:[fileURLToPath(root)],logger:{warn(){},debug(){}}}).css;
let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });
test('玻璃覆盖真实Classic外侧padding和页签下方间隔，导航与业务区域保持独立滚动', async () => {
    const page = await browser.newPage({viewport:{width:1200,height:800}});
    try {
        // 与真实混合导航的祖先关系相同；保留外侧10px padding和页签10px margin以触发旧漏缝。
        await page.setContent(`<html><head><style>body{margin:0;background:#28115e}*{box-sizing:border-box}.desktop-shell{height:800px}.navbar-microi{height:40px}.classic-workspace{height:760px;padding:0 10px}.tags-view-container-microi{height:100%;display:flex;flex-direction:column}.tags-view-strip{height:28px;flex:none;margin-bottom:10px}.mci-route-view-host{flex:1;min-height:0;overflow:auto}.business{height:1400px}.card-redesign{padding:12px}${css}</style></head><body><div id="app-microi"><div class="app-wrapper-microi desktop-shell hybrid-navigation-layout"><nav class="navbar-microi">导航</nav><div class="classic-workspace with-tags"><div id="tags-view-container-microi" class="tags-view-container-microi"><div class="tags-view-strip">标签页</div><div class="mci-route-view-host"><div class="card-redesign">卡片</div><main class="business">业务</main></div></div></div></div></div></body></html>`);
        for (const mode of ['light','dark']) for (const material of ['Glass','Frosted','Liquid']) {
            const palette = buildThemeMaterialPalette({material,mode});
            await page.locator('html').evaluate((html,{mode,material,palette}) => {html.dataset.theme=mode;html.dataset.mciMaterial=material.toLowerCase();for(const [key,value]of Object.entries(palette))html.style.setProperty(key,value);},{mode,material,palette});
            const values = await page.evaluate(() => {
                const get = selector => {const el=document.querySelector(selector),s=getComputedStyle(el),r=el.getBoundingClientRect();return {x:r.x,width:r.width,background:s.backgroundColor,blur:s.backdropFilter,paddingLeft:s.paddingLeft,paddingRight:s.paddingRight};};
                return {workspace:get('.classic-workspace'),owner:get('.tags-view-container-microi'),strip:get('.tags-view-strip'),route:get('.mci-route-view-host'),navbar:get('.navbar-microi'),card:get('.card-redesign')};
            });
            assert.equal(values.owner.x, values.workspace.x, '完整玻璃必须延伸至框架边缘，不能让padding直接透出原壁纸');
            assert.equal(values.owner.width,values.workspace.width);
            assert.equal(values.owner.paddingLeft,'10px','保留业务留白，只移动到玻璃内');
            assert.equal(values.owner.paddingRight,'10px');
            assert.match(values.owner.blur,/blur\(/,'真实外壳必须承担唯一背景采样');
            for(const key of ['route','strip']) {assert.equal(values[key].blur,'none',`${key}不能再滤一次`);assert.equal(values[key].background,'rgba(0, 0, 0, 0)',`${key}透明交给完整外壳`);}
            const navBefore=await page.locator('.navbar-microi').boundingBox();
            await page.locator('.mci-route-view-host').evaluate(el=>el.scrollTop=200);
            assert.deepEqual(await page.locator('.navbar-microi').boundingBox(),navBefore,'滚动只在业务区域');
        }
        await page.locator('html').evaluate(html=>html.dataset.mciMaterial='solid');
        assert.equal(await page.locator('.classic-workspace').evaluate(el=>getComputedStyle(el).paddingLeft),'10px','Solid恢复原布局');
        assert.equal(await page.locator('.tags-view-container-microi').evaluate(el=>getComputedStyle(el).backdropFilter),'none');
    } finally { await page.close(); }
});
