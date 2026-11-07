import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, compileStyle } from '@vue/compiler-sfc';
import { compileString } from 'sass';

const client = fileURLToPath(new URL('../', import.meta.url));
const source = fs.readFileSync(path.join(client, 'src/views/form-engine/left-right/LeftTreeJoinRightForm.vue'), 'utf8');
const style = parse(source).descriptor.styles[0];
const compiled = compileStyle({ source: compileString(style.content, { logger: { warn() {}, debug() {} } }).css,
    scoped: style.scoped, id: 'data-v-scroll-fixture' });
if (compiled.errors.length) throw compiled.errors[0];
const element = fs.readFileSync(path.join(client, 'node_modules/element-plus/dist/index.css'), 'utf8');

async function mount(page, { mode = 'TopSide', mobile = false, table = false } = {}) {
    // WebOS 项代表窗口内的内容视口；使用较小尺寸，不能把最大化桌面的通过重复计作嵌入验收。
    const size = mobile ? { width: 390, height: 844 } : mode === 'WebOS embedded'
        ? { width: 980, height: 600 } : mode === 'Side' ? { width: 1366, height: 768 } : { width: 1440, height: 900 };
    await page.setViewportSize(size);
    const cards = Array.from({ length: 18 }, (_, i) => `<div class="card-wrapper-desktop" style="width:50%;padding:6px;box-sizing:border-box"><article style="height:185px;background:#eef3fb">账户 ${i + 1}</article></div>`).join('');
    await page.setContent(`<!doctype html><style>${element}${compiled.code}
     html,body{margin:0;width:100%;height:100%;overflow:hidden}header{height:44px}nav{height:28px}
     .frame{height:calc(100vh - 72px);overflow:hidden}.left-right-layout{display:flex;flex-wrap:nowrap}
     .right-table-col{flex:1;min-width:0}.toolbar{flex:0 0 40px}.el-pagination{height:36px;box-sizing:border-box}
     .table-card-el-row{display:flex;flex-wrap:wrap}.el-table{min-height:0}
     @media(max-width:767px){html,body{height:auto;overflow:auto}.frame{height:auto;overflow:visible}}
    </style><header>${mode} navigation</header><nav>workspace tabs</nav><main class="frame">
    <div class="forklift-management left-right-page"><div class="main-container left-right-layout role-tree-layout">
     <aside class="left-right-col left-tree-col" style="width:180px"><div class="box-card left-tree-card"><div class="el-card__body">组织树</div></div></aside>
     <section class="left-right-col right-table-col"><div class="products-card right-content-card"><div class="el-card__body"><div class="right-content-body"><div class="left-right-table-host">
      <div class="diy-table left-right-diy-table"><div class="table-rowlist-tabs"><div class="el-tabs__content"></div><div class="box-card-table-row-list"><div class="el-card__body">
       <div class="toolbar">搜索和操作</div>${table ? '<div class="el-table" style="overflow-y:auto"><div style="height:1800px">表格行</div></div>' : `<div class="table-card-el-row">${cards}</div>`}
       <footer class="el-pagination">分页，第 1 页，共 18 条</footer>
      </div></div></div></div>
     </div></div></div></div></section>
    </div></div></main>`);
    await page.locator('body *').evaluateAll(nodes => nodes.forEach(node => node.setAttribute('data-v-scroll-fixture', '')));
}

for (const mode of ['Side', 'TopSide', 'WebOS embedded']) {
    test(`${mode}: only the right card collection scrolls, keeping the last card and pagination reachable`, async ({ page }) => {
        await mount(page, { mode });
        const row = page.locator('.table-card-el-row'), footer = page.locator('.el-pagination');
        const before = await page.locator('body').evaluate(() => ({ nav: document.querySelector('header').getBoundingClientRect().top, tags: document.querySelector('nav').getBoundingClientRect().top, footer: document.querySelector('footer').getBoundingClientRect().top }));
        expect(await row.evaluate(el => getComputedStyle(el).overflowY)).toBe('auto');
        await row.hover(); await page.mouse.wheel(0, 8000);
        await expect.poll(() => row.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
        const after = await row.evaluate(el => ({ last: el.lastElementChild.getBoundingClientRect().bottom, bottom: el.getBoundingClientRect().bottom, bodyScroll: document.scrollingElement.scrollTop }));
        expect(after.last).toBeLessThanOrEqual(after.bottom + 2);
        expect(after.bodyScroll).toBe(0);
        expect(await page.locator('header').evaluate(el => el.getBoundingClientRect().top)).toBe(before.nav);
        expect(await page.locator('nav').evaluate(el => el.getBoundingClientRect().top)).toBe(before.tags);
        expect(await footer.evaluate(el => el.getBoundingClientRect().top)).toBe(before.footer);
        expect(await footer.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(page.viewportSize().height);
    });
}

test('table mode retains its existing row scrollbar', async ({ page }) => {
    await mount(page, { table: true });
    const table = page.locator('.el-table');
    await table.evaluate(el => { el.scrollTop = 600; });
    expect(await table.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
});

test('mobile cards retain natural document scrolling', async ({ page }) => {
    await mount(page, { mobile: true });
    expect(await page.locator('.table-card-el-row').evaluate(el => getComputedStyle(el).overflowY)).toBe('visible');
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
});
