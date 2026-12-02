import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse, compileScript, compileStyle, compileTemplate, babelParse as parseJavaScript } from '@vue/compiler-sfc';
import { compileString } from 'sass';
import { build } from 'esbuild';

test.use({ channel: process.platform === 'win32' ? 'msedge' : undefined });
const client = fileURLToPath(new URL('../', import.meta.url));
const read = relative => readFileSync(path.join(client, 'src', relative), 'utf8');
const compile = (text, relative, scoped = false) => {
    const css = compileString(text, { url: pathToFileURL(path.join(client, 'src', relative)), logger: { warn() {}, debug() {} } }).css;
    const result = compileStyle({ source: css, scoped, id: 'data-v-compact' });
    if (result.errors.length) throw result.errors[0];
    return result.code;
};
const vueCss = relative => parse(read(relative)).descriptor.styles.map(style => compile(style.content, relative, style.scoped)).join('\n');
const layoutSource = parse(read('layout/index.vue')).descriptor.script.content;
const layoutObject = parseJavaScript(layoutSource, { sourceType: 'module' }).program.body.find(node => node.type === 'ExportDefaultDeclaration').declaration;
const layoutMethods = layoutObject.properties.find(node => node.key?.name === 'methods').value.properties;
const offsetMethods = ['GetMenuBg', 'GetMainContainerMicroiStyle'].map(name => {
    const node = layoutMethods.find(node => node.key?.name === name);
    if (!node) throw Error(`Missing actual shell offset method: ${name}`);
    return layoutSource.slice(node.start, node.end);
}).join(',\n');
const css = readFileSync(path.join(client, 'node_modules/element-plus/dist/index.css'), 'utf8')
    + vueCss('layout/components/Navbar.vue') + vueCss('layout/components/TopNavigation.vue')
    + vueCss('views/form-engine/form-view-blocks/standard-form-banner.vue')
    + compile(read('views/form-engine/styles/diy-form-full.global.scss'), 'views/form-engine/styles/diy-form-full.global.scss')
    + compile(read('styles/ui-density.scss'), 'styles/ui-density.scss');
const script = (await build({ stdin: { resolveDir: client, loader: 'js', contents: `
import {createApp,nextTick,reactive,ref} from 'vue/dist/vue.esm-bundler.js';
import {ElButton,ElInput,ElSelect,ElOption,ElDropdown,ElDropdownMenu,ElDropdownItem,ElMenu,ElMenuItem,ElSubMenu,ElIcon} from 'element-plus';
import {createMemoryHistory,createRouter} from 'vue-router';
import TopNavigation from './src/layout/components/TopNavigation.vue';
import {platformUiMessages} from './src/lang/platform-ui.js';
import {applyUiDensity} from './src/utils/ui-density.js';
const shellOffsets={${offsetMethods}};
window.mountCompact = async density => {
 const app=createApp({components:{ElButton,ElInput,ElSelect,ElOption,ElDropdown,ElDropdownMenu,ElDropdownItem},data:()=>({record:'记录名称',search:'',clicked:[]}),template:\`
 <div class="navbar-microi"><nav class="mci-top-navigation"><a class="mci-top-brand"><strong>工作台</strong></a><div class="mci-top-menu el-menu--horizontal"><button class="nav-hit">系统管理</button></div></nav><div class="right-menu"><button class="right-menu-item" aria-label="主题设置">⚙</button></div></div>
 <aside id="offset-probe-side"/><aside id="offset-probe-main"/>
 <main>
  <section class="diy-form-page-header diy-form-page-header--embedded" style="display:flex;justify-content:space-between">
   <div class="diy-form-dialog-title is-embedded"><span class="diy-form-workbench-title-icon">▤</span><div class="diy-form-dialog-title__copy"><span class="diy-form-dialog-title__eyebrow">EDIT RECORD</span><div class="diy-form-dialog-title__heading"><span>编辑 - 可读业务记录名称</span></div><p class="diy-form-dialog-title__description">业务字段和操作保持完整可读</p></div></div>
   <div class="form-actions diy-form-dialog-actions diy-form-toolbar"><el-button @click="clicked.push('保存')">保存</el-button><el-dropdown><el-button>更多</el-button><template #dropdown><el-dropdown-menu><el-dropdown-item>更多操作</el-dropdown-item></el-dropdown-menu></template></el-dropdown><div class="diy-form-record-selector diy-form-record-selector--dialog"><el-select v-model="record"><el-option label="记录名称" value="记录名称"/></el-select><span class="diy-form-record-count">共 12 条</span></div><div class="diy-form-header-search"><el-input v-model="search" placeholder="搜索字段"/></div><el-button @click="clicked.push('关闭')">关闭</el-button></div>
  </section>
  <section class="diy-standard-form-banner has-metrics"><div class="diy-standard-form-banner__content"><header class="diy-standard-form-banner__header"><div class="diy-standard-form-banner__identity"><div class="diy-standard-form-banner__avatar">▤</div><div class="diy-standard-form-banner__copy"><h2>项目基本资料</h2><p>真实业务副标题保持可见</p></div></div><div class="diy-standard-form-banner__tags"><span class="diy-standard-form-banner__tag">启用</span></div></header><div class="diy-standard-form-banner__metrics"><div v-for="n in 3" class="diy-standard-form-banner__metric"><span class="diy-standard-form-banner__metric-icon">≡</span><div class="diy-standard-form-banner__metric-copy"><strong>128</strong><small>相关明细数量</small></div></div></div></div></section>
 </main>\`});
 const instance=app.mount('#fixture');applyUiDensity(density,{persist:false});await nextTick();document.querySelectorAll('#fixture *').forEach(e=>e.setAttribute('data-v-compact',''));const state={isHybridNavigation:true,ShowClassicTop:1,showSidebar:false,hideShellForAnonymous:false};Object.assign(document.querySelector('#offset-probe-side').style,shellOffsets.GetMenuBg.call(state));Object.assign(document.querySelector('#offset-probe-main').style,shellOffsets.GetMainContainerMicroiStyle.call(state));window.compactApp=app;window.setCompactDensity=value=>applyUiDensity(value,{persist:false});window.compactClicked=()=>instance.clicked;window.destroyCompact=()=>app.unmount();
};
window.mountTopNavigation = async (routes, hybrid, tools) => {
 const diy = reactive({Lang:'zh-CN', SysConfig:{SysShortTitle:'工作台'}});
 const permissions = reactive({routes});
 const active = ref('');
 const router = createRouter({history:createMemoryHistory(), routes:[{path:'/:pathMatch(.*)*',component:{render:()=>null}}]});
 window.topNavigationFixture = {diy, permissions, active};
 const app = createApp({
  components:{TopNavigation},
  setup:()=>({active,hybrid,tools,toolClicks:ref(0)}),
  template:\`<div class="navbar-microi" data-v-compact>
   <TopNavigation :hybrid="hybrid" :active-root="active" @select-root="active=$event.path" />
   <div class="right-menu" data-v-compact>
    <button v-for="item in tools" :key="item" type="button" class="right-menu-item" data-v-compact @click="toolClicks++">⚙</button>
    <output>{{toolClicks}}</output>
   </div>
  </div>\`
 });
 for(const component of [ElMenu,ElMenuItem,ElSubMenu,ElIcon]) app.component(component.name,component);
 app.config.globalProperties.$t=key=>key==='Msg.Home'
  ? (diy.Lang==='vi'?'Nhà':'首页')
  : platformUiMessages[diy.Lang].Msg.FrameworkLabels.navigation;
 app.config.globalProperties.$te=()=>false;
 app.config.errorHandler=error=>{throw error;};
 app.use(router);
 await router.isReady();
 app.mount('#fixture');
 window.destroyCompact=()=>app.unmount();
};` },
    bundle: true, write: false, format: 'iife', logLevel: 'silent',
    alias: { '@': path.join(client, 'src') },
    define: { 'process.env.NODE_ENV': '"production"', __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' },
    plugins: [{ name: 'shell-components', setup(builder) {
        builder.onResolve({ filter: /^@\/pinia$|^@\/utils\/(?:microi\.net\.import|diy\.common)$/ }, args => ({ path: args.path, namespace: 'shell-boundary' }));
        builder.onLoad({ filter: /.*/, namespace: 'shell-boundary' }, args => ({
            contents: args.path === '@/pinia'
                ? 'export const useDiyStore=()=>window.topNavigationFixture.diy; export const usePermissionStore=()=>window.topNavigationFixture.permissions;'
                : 'export const DiyCommon={GetServerPath:()=>""};'
        }));
        builder.onLoad({ filter: /\.vue$/ }, args => {
            const descriptor = parse(readFileSync(args.path, 'utf8'), { filename: args.path }).descriptor;
            const compiled = compileScript(descriptor, { id: 'compact', inlineTemplate: true, genDefaultAs: '__component' });
            let contents = compiled.content;
            if (!descriptor.scriptSetup) {
                const result = compileTemplate({
                    source: descriptor.template.content, filename: args.path, id: 'compact',
                    compilerOptions: { bindingMetadata: compiled.bindings }
                });
                if (result.errors.length) throw result.errors[0];
                contents += '\n' + result.code + '\n__component.render = render;';
            }
            return { contents: contents + '\nexport default __component;', loader: 'js', resolveDir: path.dirname(args.path) };
        });
    } }]
})).outputFiles[0].text;
async function mount(page, density = 90, width = 1440) {
    await page.setViewportSize({ width, height: 900 });
    await page.setContent(`<style>${css}</style><style>body{margin:0;font-family:Arial,sans-serif}main{padding:12px}.nav-hit{height:100%;padding:0 12px;border:0;background:transparent}.diy-form-page-header{width:100%;}.diy-form-dialog-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}.diy-form-dialog-title{min-width:0!important}.diy-standard-form-banner{margin-top:8px}#offset-probe-side,#offset-probe-main{position:fixed;width:1px;visibility:hidden;pointer-events:none}</style><div id="fixture"></div>`);
    await page.addScriptTag({ content: script });
    await page.evaluate(value => window.mountCompact(value), density);
}
test.afterEach(async ({ page }) => { await page.evaluate(() => window.destroyCompact?.()); });

test('90小密度顶导航44px，正常/大档50px，功能热区不被压缩', async ({ page }, info) => {
    await mount(page);
    const measurements = [];
    for (const density of [90, 100, 110]) {
        await page.evaluate(value => window.setCompactDensity(value), density);
        const value = await page.locator('.navbar-microi').evaluate(e => ({ density: document.documentElement.dataset.mciUiDensity, header: e.getBoundingClientRect().height, navigation: e.querySelector('nav').getBoundingClientRect().height, hit: e.querySelector('.right-menu-item').getBoundingClientRect().height, sidebarTop: document.querySelector('#offset-probe-side').getBoundingClientRect().top, sidebarHeight: document.querySelector('#offset-probe-side').getBoundingClientRect().height, mainHeight: document.querySelector('#offset-probe-main').getBoundingClientRect().height }));
        measurements.push(value);
        expect(value.header).toBe(density === 90 ? 44 : 50);
        expect(value.navigation).toBe(value.header);
        expect(value.hit).toBeGreaterThanOrEqual(40);
        expect(value.sidebarTop).toBe(value.header);
        expect(value.sidebarHeight).toBe(900 - value.header);
        expect(value.mainHeight).toBe(900 - value.header);
    }
    await info.attach('density-navigation-geometry', { body: JSON.stringify(measurements), contentType: 'application/json' });
});

test('小密度表单标题和三项指标Banner真实紧凑，原字段操作可点击', async ({ page }, info) => {
    await mount(page);
    const measurements = [];
    for (const density of [90, 100, 110]) {
        await page.evaluate(value => window.setCompactDensity(value), density);
        const value = await page.locator('main').evaluate(e => {
            const box = selector => e.querySelector(selector).getBoundingClientRect();
            return { density: document.documentElement.dataset.mciUiDensity, header: box('.diy-form-page-header').height, banner: box('.diy-standard-form-banner').height, metric: box('.diy-standard-form-banner__metric').height };
        }); measurements.push(value);
        if (density === 90) { expect(value.header).toBeLessThanOrEqual(48); expect(value.banner).toBeLessThanOrEqual(44); }
    }
    expect(measurements[1].header).toBeGreaterThan(measurements[0].header);
    expect(measurements[2].banner).toBeGreaterThan(measurements[1].banner);
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.getByRole('button', { name: '更多', exact: true }).click();
    await expect(page.getByText('更多操作', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByPlaceholder('搜索字段').fill('相关字段');
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    expect(await page.evaluate(() => [...window.compactClicked()])).toEqual(['保存', '关闭']);
    await info.attach('density-form-geometry', { body: JSON.stringify(measurements), contentType: 'application/json' });
    // 窄的是弹层内容容器，不一定是浏览器：指标允许自然换行，不以固定高度裁剪。
    await page.evaluate(() => window.setCompactDensity(90));
    await page.locator('main').evaluate(e => { e.style.width = '520px'; e.style.boxSizing = 'border-box'; });
    const narrow = await page.locator('.diy-standard-form-banner').evaluate(e => ({ client: e.clientWidth, scroll: e.scrollWidth, height: e.getBoundingClientRect().height, metricCount: e.querySelectorAll('.diy-standard-form-banner__metric').length }));
    expect(narrow.scroll).toBeLessThanOrEqual(narrow.client + 1);
    expect(narrow.height).toBeGreaterThan(44);
    expect(narrow.metricCount).toBe(3);
});

test('窄表单标题与操作自然换行，移动操作仍44px可命中', async ({ page }) => {
    await mount(page, 90, 390);
    const header = page.locator('.diy-form-page-header');
    const overflow = await header.evaluate(e => ({ client: e.clientWidth, scroll: e.scrollWidth, height: e.getBoundingClientRect().height }));
    expect(overflow.scroll).toBeLessThanOrEqual(overflow.client + 1);
    expect(overflow.height).toBeGreaterThan(44);
    const buttons = header.getByRole('button');
    for (let index = 0; index < await buttons.count(); index++) expect((await buttons.nth(index).boundingBox()).height).toBeGreaterThanOrEqual(44);
    await header.getByRole('button', { name: '保存', exact: true }).click();
    await header.getByRole('button', { name: '关闭', exact: true }).click();
    expect(await page.evaluate(() => [...window.compactClicked()])).toEqual(['保存', '关闭']);
});

for (const [hybrid, viewportWidth, tools] of [[true, 1920, 12], [false, 1920, 12], [true, 1024, 5], [false, 1024, 5]]) {
    test(`顶部导航${hybrid ? '混合' : '全顶部'}在${viewportWidth}px切换越南语后重新收纳，工具栏和末项可操作`, async ({ page }, info) => {
        await page.setViewportSize({ width: viewportWidth, height: 900 });
        await page.setContent(`<style>${css}</style><style>body{margin:0;font-family:Arial,sans-serif}</style><div id="fixture"></div>`);
        await page.addScriptTag({ content: script });
        const menuRoutes = titles => titles.map((title, index) => ({ path: `/section-${index}`, meta: { Id: `section-${index}`, title } }));
        const menuCount = viewportWidth === 1920 ? 13 : 9;
        const chinese = menuRoutes(['首页', ...Array.from({ length: menuCount - 1 }, (_, i) => `${i + 1}`)]);
        const vietnameseTitles = [
            '首页', 'Quản lý chất lượng', 'Quản lý nhân viên', 'Quản lý nhà kho',
            'Thông tin cơ bản', 'Quản lý sản xuất', 'Công việc của tôi',
            'Công cụ hệ thống', 'Thu thập dữ liệu IoT', 'Trình diễn dữ liệu',
            'Quản lý mua hàng', 'Quản lý hệ thống', 'Trình quản lý từ điển dịch'
        ];
        const vietnamese = menuRoutes(vietnameseTitles.slice(0, menuCount));
        await page.evaluate(({ chinese, hybrid, tools }) => window.mountTopNavigation(chinese, hybrid, tools), { chinese, hybrid, tools });
        const overflow = page.locator('.mci-top-menu > .el-sub-menu__hide-arrow');
        const toolbarButton = page.locator('.right-menu button').first();
        const menu = page.locator('.mci-top-menu');
        const shortLast = menu.getByText(chinese.at(-1).meta.title, { exact: true });
        await expect(shortLast).toBeVisible();
        await expect(overflow).toHaveCount(0);
        const width = (await menu.boundingBox()).width;
        const geometry = [];
        for (let iteration = 1; iteration <= 3; iteration++) {
            // 本地词条先更新，服务端菜单翻译随后返回。两次更新均发生在同一个菜单外框宽度内。
            await page.evaluate(() => { window.topNavigationFixture.diy.Lang = 'vi'; });
            await expect(menu.getByText('Nhà', { exact: true })).toBeVisible();
            await page.evaluate(routes => { window.topNavigationFixture.permissions.routes = routes; }, vietnamese);
            await expect(overflow).toBeVisible();
            expect((await menu.boundingBox()).width).toBeCloseTo(width, 0);
            const boxes = await menu.evaluate(node => ({
                toolbarLeft: document.querySelector('.right-menu').getBoundingClientRect().left,
                menuRight: Math.max(...Array.from(node.children, child => child.getBoundingClientRect().right))
            }));
            geometry.push({ iteration, viewportWidth, ...boxes });
            expect(boxes.menuRight).toBeLessThanOrEqual(boxes.toolbarLeft + 1);
            if (iteration < 3) {
                await page.evaluate(routes => {
                    window.topNavigationFixture.diy.Lang = 'zh-CN';
                    window.topNavigationFixture.permissions.routes = routes;
                }, chinese);
                await expect(overflow).toHaveCount(0);
                await expect(shortLast).toBeVisible();
            }
        }
        await info.attach('navigation-toolbar-geometry', { body: JSON.stringify(geometry), contentType: 'application/json' });
        await toolbarButton.press('Enter');
        await expect(page.locator('.right-menu output')).toHaveText('1');

        await overflow.hover();
        const last = page.getByText(vietnamese.at(-1).meta.title, { exact: true });
        await expect(last).toBeVisible();
        await last.click();
        if (hybrid) {
            expect(await page.evaluate(() => window.topNavigationFixture.active.value)).toBe(vietnamese.at(-1).path);
        } else {
            await expect(page.locator(`a[href="${vietnamese.at(-1).path}"] .el-menu-item`)).toHaveClass(/is-active/);
        }
        await page.mouse.move(0, 120);
        await page.evaluate(routes => {
            window.topNavigationFixture.diy.Lang = 'zh-CN';
            window.topNavigationFixture.permissions.routes = routes;
        }, chinese);
        await expect(overflow).toHaveCount(0);
        await expect(shortLast).toBeVisible();
    });
}
