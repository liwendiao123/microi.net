import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { compileStyle, parse } from '@vue/compiler-sfc';
import { AI_IMAGE_PRIMARY_TOOLS, AI_IMAGE_TOOL_DIRECTORY } from '../src/views/ai-engine/ai-image-tool-directory.js';

const path = relative => fileURLToPath(new URL('../' + relative, import.meta.url));
const read = relative => readFileSync(path(relative), 'utf8');
const homeStyle = read('src/views/page-engine/engine/components/form-designer/widget/ai-home-mobile.css');
const styles = ['element-plus/dist/index.css', 'element-plus/theme-chalk/dark/css-vars.css'];
const libraries = ['vue/dist/vue.global.prod.js', 'element-plus/dist/index.full.min.js', '@element-plus/icons-vue/dist/global.iife.min.js'];

// 在无网络的独立测试页编译真实模板和 scoped 样式，历史数据用夹具，避免依赖特定客户账号。
async function fixture(t, file, width) {
    const browser = await chromium.launch({headless: true});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport: {width, height: 640}, offline: true});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error') console.error(message.text().slice(0, 250));
    });
    t.after(() => assert.deepEqual(errors, []));
    const {descriptor} = parse(read(file));
    await page.setContent('<!doctype html><html lang="zh-CN"><body><div id="root"></div></body></html>');
    for (const name of libraries) await page.addScriptTag({path: path('node_modules/' + name)});
    for (const name of styles) await page.addStyleTag({path: path('node_modules/' + name)});
    await page.addStyleTag({content: `body { margin: 0; padding: 8px; background:var(--el-bg-color);
        color:var(--el-text-color-primary); font:14px 'Microsoft YaHei',sans-serif; }
        * { transition: none !important; animation: none !important; }`});
    await page.addStyleTag({content: homeStyle});
    for (const style of descriptor.styles) {
        const compiled = compileStyle({filename: file, source: style.content, scoped: true, id: 'data-v-pda', preprocessLang: style.lang});
        assert.deepEqual(compiled.errors, []);
        await page.addStyleTag({content: compiled.code});
    }
    if (descriptor.script) await page.addScriptTag({content: descriptor.script.content.replace('export default', 'window.component =')});
    await page.evaluate(template => {
        const component = window.component || {};
        component.template = template;
        component.__scopeId = 'data-v-pda';
        window.mountFixture = (root, options = {}) => {
            const app = Vue.createApp(root);
            app.use(ElementPlus);
            for (const [name, icon] of Object.entries(ElementPlusIconsVue)) app.component(name, icon);
            app.directive('mci-loading', {});
            app.directive('safe-html', {mounted(node, value) { node.textContent = value.value; }});
            app.component('Fixture', {...component, ...options});
            app.mount('#root');
        };
    }, descriptor.template.content);
    return page;
}

async function capture(page, name) {
    if (process.env.MICROI_PDA_SCREENSHOTS) {
        await page.screenshot({path: `${process.env.MICROI_PDA_SCREENSHOTS}/${name}.png`});
    }
}

test('related data renders visible changes, compact comments and a single row of accessible version actions', async t => {
    const page = await fixture(t, 'src/views/form-engine/form-right-panel.vue', 330);
    await page.evaluate(() => {
        window.activity = {active: 0, peak: 0, reads: [], actions: []};
        const rows = Array.from({length: 34}, (_, index) => ({
            Id: String(index + 1), Action: 'Update', Type: 'Update', Version: `1.3.${33 - index}`,
            CreateTime: '2026-12-09 22:58:42', HistoryContentMode: 'OnDemand'
        }));
        window.mountFixture({
            data: () => ({
                tab: 'DataLog', logs: rows.slice(0, 15), versions: structuredClone(rows),
                comments: [{Id: '1', UserName:'质检员', Content:'已复核，请安排发货。', CreateTime: rows[0].CreateTime}]
            }),
            methods: {
                read(item) {
                    item.ContentLoading = true;
                    activity.peak = Math.max(activity.peak, ++activity.active);
                    activity.reads.push(item.Id);
                    setTimeout(() => {
                        item.Content = [{Name:'Status', Label:'状态', OVal:'待确认', NVal:'已确认'}];
                        item.HistoryContentMode = 'Authorized';
                        item.ContentLoading = false;
                        activity.active--;
                    }, 30);
                },
                act(action) { activity.actions.push(action); }
            },
            template: `<div style="height:540px;overflow:auto">
                <Fixture v-model="tab" enable-data-log enable-data-comment enable-data-version
                    :related-counts="{DataLog:15,DataComment:1,DataVersion:34}" :data-log-list="logs"
                    :data-comment-list="comments" :data-version-list="versions" @read-data-log="read"
                    @preview-data-version="act('preview')" @diff-data-version="act('diff')" @load-data-version="act('load')"/>
                </div>`
        });
    });
    await page.locator('.log-new').first().waitFor({timeout: 3000});
    await page.waitForFunction(() => activity.active === 0, null, {timeout: 3000});
    const state = await page.evaluate(() => window.activity);
    assert.ok(state.peak <= 2 && state.reads.length > 1 && state.reads.length < 15);
    await capture(page, '日志');
    await page.getByRole('tab', {name: /评论/}).click();
    await page.getByText('已复核，请安排发货。').waitFor({timeout: 3000});
    await capture(page, '评论');
    await page.getByRole('tab', {name: /版本/}).click();
    const actions = page.locator('.version-card').first().locator('button');
    assert.equal(await actions.count(), 3);
    const geometry = await actions.evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
    assert.equal(new Set(geometry).size, 1);
    for (let i = 0; i < 3; i++) await actions.nth(i).click();
    assert.deepEqual(await page.evaluate(() => activity.actions), ['preview', 'diff', 'load']);
    await capture(page, '版本');
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await capture(page, '版本-深色');
});

test('PDA home fits a 320px viewport and keeps composer tools aligned when resized', async t => {
    const page = await fixture(t, 'src/views/ai-engine/index.vue', 320);
    const tools = AI_IMAGE_PRIMARY_TOOLS.map(id => AI_IMAGE_TOOL_DIRECTORY.find(item => item.id === id)).filter(Boolean);
    await page.evaluate(primaryImageTools => {
        window.mountFixture({template: '<div class="aiengine-widget"><Fixture /></div>'}, {
            setup: () => ElementPlusIconsVue,
            // 模板夹具不会启动真实助手。让全部入口可见，按工具栏最拥挤的状态验收窄屏。
            methods: { handleEnter() {}, visible() { return true; } },
            data: () => ({
                voiceState: { listening: false, playing: null },
                activeWorkspace: 'chat', messages: [], compact: true, embedded: true,
                isLanding: true, workspaceTitle: 'AI 创作中心', selectedFiles: [], quickPrompts: [],
                primaryImageTools,
                sendDisabled: true, inputText: '', composerSettingSummary: '默认设置'
            })
        });
    }, tools);
    await page.locator('.full-assistant-btn').waitFor({timeout: 3000});
    for (const width of [320, 360, 390, 480, 768]) {
        await page.setViewportSize({width, height: 640});
        const size = await page.evaluate(() => {
            const rect = selector => document.querySelector(selector).getBoundingClientRect();
            const button = rect('.full-assistant-btn');
            return {
                right: button.right, innerRight: rect('.ai-engine-main').right,
                overlap: rect('.workspace-heading').right > button.left,
                toolbarDelta: Math.abs(rect('.composer-left').y - rect('.composer-right').y),
                overflow: document.documentElement.scrollWidth - innerWidth,
                clipped: Array.from(document.querySelectorAll('.ai-engine-header, .composer-footer, .creation-category button, .compact-tool-row button'))
                    .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)
            };
        });
        if (width === 320 || width === 390) await capture(page, '首页-' + width);
        assert.ok(!size.overlap && size.right <= size.innerRight + 1 && size.toolbarDelta < 6
            && !size.overflow && !size.clipped.length, JSON.stringify({width, size}));
    }
});
