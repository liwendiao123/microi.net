import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileString } from 'sass';
import { chromium } from '@playwright/test';

const read = name => readFileSync(new URL(`../src/styles/${name}`, import.meta.url), 'utf8');
// 复用遗留真实圆角规则与最后加载的主题桥接，防止只测新增覆盖却漏掉原始来源。
const legacy = read('itdos.diy.scss').match(/\.tags-view-container-microi\s*\{[^}]*border-radius:[^}]*\}/g);
assert.ok(legacy?.length, '真实遗留壳层规则存在');
const css = compileString(read('mci-admin-theme.scss'), {logger:{warn(){},debug(){}}}).css;
let browser;
before(async () => {browser = await chromium.launch({headless:true});});
after(async () => {await browser?.close();});
test('框架内容底部两角始终直角，保留顶部、业务卡片和弹窗自身的圆角', async () => {
    const page = await browser.newPage();
    try {
        await page.setContent(`<html><head><style>${legacy.join('\n')}${css}</style></head><body><main class="tags-view-container-microi" style="border-top-left-radius:14px;border-top-right-radius:14px">页签业务内容</main><section class="app-main-microi" style="border-radius:14px">无页签内容</section><div class="card-redesign" style="border-radius:14px">业务卡片</div><div class="el-dialog" style="border-radius:14px">表单弹窗</div></body></html>`);
        for (const mode of ['light','dark']) for (const material of ['solid','glass','frosted','liquid']) for (const shape of ['rounded','flat']) {
            await page.locator('html').evaluate((el,{mode,material,shape})=>{el.dataset.theme=mode;el.dataset.mciMaterial=material;el.dataset.mciShape=shape;},{mode,material,shape});
            for (const selector of ['.tags-view-container-microi','.app-main-microi']) {
                const result = await page.locator(selector).evaluate(el=>{const s=getComputedStyle(el);return [s.borderBottomLeftRadius,s.borderBottomRightRadius,s.borderTopLeftRadius,s.borderTopRightRadius];});
                assert.deepEqual(result,['0px','0px','14px','14px'],`${mode}/${material}/${shape}/${selector}`);
            }
            for(const selector of ['.card-redesign','.el-dialog']) assert.equal(await page.locator(selector).evaluate(el=>getComputedStyle(el).borderBottomLeftRadius),'14px','只修框架内容边界，不展开为全局取消圆角');
        }
    } finally {await page.close();}
});
