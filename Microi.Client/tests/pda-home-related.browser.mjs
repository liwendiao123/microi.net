import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { compileStyle, parse } from '@vue/compiler-sfc';
import { compileString, Logger } from 'sass';
import zh from '../src/lang/zh.js';
import { platformUiMessages } from '../src/lang/platform-ui.js';
import { AI_IMAGE_PRIMARY_TOOLS, AI_IMAGE_TOOL_DIRECTORY } from '../src/views/ai-engine/ai-image-tool-directory.js';

const path = relative => fileURLToPath(new URL('../' + relative, import.meta.url));
const read = relative => readFileSync(path(relative), 'utf8');
const homeStyle = read('src/views/page-engine/engine/components/form-designer/widget/ai-home-mobile.css');
const styles = ['element-plus/dist/index.css', 'element-plus/theme-chalk/dark/css-vars.css'];
const libraries = ['vue/dist/vue.global.prod.js', 'element-plus/dist/index.full.min.js', '@element-plus/icons-vue/dist/global.iife.min.js'];

// 在无网络的独立测试页编译真实模板和 scoped 样式，历史数据用夹具，避免依赖特定客户账号。
async function fixture(t, file, width, {globalCss = '', messages, checkConsole = false} = {}) {
    const browser = await chromium.launch({headless: true});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport: {width, height: 640}, offline: true});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.type() !== 'error') return;
        if (checkConsole) errors.push(message.text().slice(0, 250));
        else console.error(message.text().slice(0, 250));
    });
    t.after(() => assert.deepEqual(errors, []));
    const {descriptor} = parse(read(file));
    await page.setContent('<!doctype html><html lang="zh-CN"><body><div id="root"></div></body></html>');
    for (const name of libraries) await page.addScriptTag({path: path('node_modules/' + name)});
    for (const name of styles) await page.addStyleTag({path: path('node_modules/' + name)});
    if (globalCss) await page.addStyleTag({content: globalCss});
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
    await page.evaluate(({template, messages}) => {
        const component = window.component || {};
        component.template = template;
        component.__scopeId = 'data-v-pda';
        window.mountFixture = (root, options = {}) => {
            const app = Vue.createApp(root);
            app.use(ElementPlus);
            // 日志面板与客户端合并相同的中文词条，不依赖客户租户的语言包。
            if (messages) app.config.globalProperties.$t = key => key.split('.').reduce((obj, part) => obj?.[part], messages) ?? key;
            for (const [name, icon] of Object.entries(ElementPlusIconsVue)) app.component(name, icon);
            app.directive('mci-loading', {});
            app.directive('safe-html', {mounted(node, value) { node.textContent = value.value; }});
            app.component('Fixture', {...component, ...options});
            app.mount('#root');
        };
    }, {template: descriptor.template.content, messages});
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

test('log operators show a scoped profile and a quiet diff action in the narrow form panel', async t => {
    // 仅加载 Element Plus 时测不出平台的主按钮渐变和投影覆盖了 text 按钮。
    const css = compileString('@use "itdos.diy"; @use "mci-design"; @use "mci-admin-theme";',
        {loadPaths: [path('src/styles')], logger: Logger.silent}).css;
    const page = await fixture(t, 'src/views/form-engine/form-right-panel.vue', 330, {
        globalCss: css, messages: {Msg: {...zh.Msg, ...platformUiMessages['zh-CN'].Msg}}, checkConsole: true
    });
    page.setDefaultTimeout(3000);
    await page.setViewportSize({width: 330, height: 340});
    await page.evaluate(() => {
        // 已解析的头像在离线页使用固定 SVG，验证图片正常加载与无图时首字回退两条路径。
        const avatar = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36">
            <rect width="36" height="36" fill="#d3edea"/><path fill="#146f70" d="M4 36a14 12 0 1 1 28 0"/>
            <rect x="15" y="20" width="6" height="8" rx="3" fill="#e6ab8c"/>
            <rect x="10" y="6" width="16" height="18" rx="8" fill="#f7c8a5"/>
            <path fill="#173451" d="M9 16Q6 1 20 4Q31 5 26 17L23 10Q21 13 12 11Z"/>
            <path stroke="#493735" stroke-linecap="round" fill="none" d="M15 15v1m6-1v1m-5 3q2 2 4 0"/></svg>`);
        const row = (Id, UserName, Avatar, OperatorProfile, OVal, NVal) => ({
            Id, UserId: 'person-' + Id, UserName, Avatar, OperatorProfile, Type: 'Update',
            CreateTime: Id === 'a' ? '2026-12-18 12:24:30' : '2026-12-17 14:48:34', HistoryContentMode: 'Authorized',
            Content: [{Name: 'Description', Label: '接口说明', Component: 'Textarea', OVal, NVal}]
        });
        const logs = [
            row('a', '林工', avatar, {Name: '林工', Account: 'staff-a', DeptName: '工艺部', RoleNames: ['审核员', '值班长']}, 'test', 'test111'),
            row('b', '陈明', '', {Name: '陈明', Account: 'staff-b', DeptName: '质量部', RoleNames: ['质检员']}, '', 'test')
        ];
        window.mountFixture({
            data: () => ({tab: 'DataLog', logs}),
            mounted() {
                window.lengthenName = name => {
                    this.logs[1].UserName = name;
                    this.logs[1].OperatorProfile.Name = name;
                };
                window.switchRecord = () => { this.logs = [row('c', '何工', '', null, 'x', 'y')]; };
                window.showSummary = () => {
                    this.logs = [{Id: 'd', HistoryContentMode: 'MetadataOnly', Type: 'Update', CreateTime: '2026-12-18 12:24:30'}];
                };
            },
            template: `<div style="height:520px;overflow:auto">
                <Fixture v-model="tab" enable-data-log enable-data-comment enable-data-version
                    :related-counts="{DataLog:logs.length,DataComment:0,DataVersion:1}" :data-log-list="logs"/>
            </div>`
        });
    });
    const first = page.locator('.log-card[data-log-id="a"]');
    const operator = first.locator('.log-operator');
    const other = page.locator('[data-log-id="b"] .log-operator');
    const profile = page.locator('.log-operator-card:visible');
    const diff = first.locator('.log-diff-link');
    const checkLayout = async () => {
        const issues = await page.locator('.log-card, .log-operator-card, .log-operator, .log-diff-link, .log-heading time').evaluateAll(nodes =>
            nodes.filter(node => {
                const {left, right} = node.getBoundingClientRect();
                return node.scrollWidth > node.clientWidth + 1 || left < -1 || right > innerWidth + 1;
            }).map(node => node.className || node.tagName)
        );
        assert.deepEqual(issues, []);
    };
    await first.getByText('test111', {exact: true}).waitFor();
    assert.match(await first.innerText(), /林工/);
    await page.waitForFunction(() => document.querySelector('[data-log-id="a"] .log-operator img')?.naturalWidth > 0);
    assert.match(await other.innerText(), /陈明/);
    assert.equal(await other.locator('.log-portrait').innerText(), '陈');
    await checkLayout();
    await capture(page, '日志-默认');
    await operator.locator('img').hover();
    await profile.getByText('staff-a', {exact: true}).waitFor();
    assert.deepEqual(await profile.locator('dt').allTextContents(), ['帐号', '部门', '角色']);
    for (const value of ['工艺部', '审核员', '值班长']) assert.ok((await profile.innerText()).includes(value));
    await checkLayout();
    await capture(page, '日志-操作人');
    await page.mouse.move(1, 1);
    await profile.waitFor({state: 'hidden'});
    await operator.getByText('林工', {exact: true}).hover();
    await profile.getByText('staff-a', {exact: true}).waitFor();
    await page.mouse.move(1, 1);
    await profile.waitFor({state: 'hidden'});
    await other.focus();
    await profile.getByText('staff-b', {exact: true}).waitFor();
    assert.doesNotMatch(await profile.innerText(), /staff-a|工艺部|值班长/);
    await page.keyboard.press('Escape');
    await profile.waitFor({state: 'hidden'});
    await page.keyboard.press('Enter');
    await profile.getByText('staff-b', {exact: true}).waitFor();
    await diff.focus();
    await profile.waitFor({state: 'hidden'});
    await diff.evaluate(node => node.blur());
    assert.deepEqual(await diff.evaluate(node => {
        const style = getComputedStyle(node);
        return [style.backgroundImage, style.boxShadow, style.backgroundColor];
    }), ['none', 'none', 'rgba(0, 0, 0, 0)']);
    await diff.click();
    const dialog = page.locator('.log-diff-dialog');
    await dialog.waitFor();
    assert.deepEqual(await dialog.locator('.log-diff-pane-title').allTextContents(), ['修改前', '修改后']);
    assert.deepEqual(await dialog.locator('pre').allTextContents(), ['test', 'test111']);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state: 'hidden'});
    await page.setViewportSize({width: 280, height: 440});
    await page.evaluate(() => {
        document.activeElement.blur();
        document.documentElement.classList.add('dark');
        document.documentElement.dataset.theme = 'dark';
    });
    await other.getByText('陈明', {exact: true}).hover();
    await profile.getByText('staff-b', {exact: true}).waitFor();
    await checkLayout();
    await capture(page, '日志-窄栏深色');
    // 超长姓名在日志标题中只占用剩余位置，完整姓名须能在浮层读取。
    const longName = 'Nguyễn Thị Minh Anh Nguyễn Thị Minh Anh';
    await page.evaluate(name => window.lengthenName(name), longName);
    await profile.getByText(longName, {exact: true}).waitFor();
    assert.ok(await other.getByText(longName, {exact: true}).evaluate(node =>
        node.scrollWidth > node.clientWidth && node.clientWidth > 0 && getComputedStyle(node).textOverflow === 'ellipsis'));
    await checkLayout();
    await page.setViewportSize({width: 330, height: 440});
    await checkLayout();
    await page.evaluate(() => window.switchRecord());
    await page.locator('[data-log-id="c"]').waitFor();
    await profile.waitFor({state: 'hidden'});
    assert.equal(await page.locator('[data-log-id="c"] .log-operator').isDisabled(), true);
    assert.doesNotMatch(await page.locator('body').innerText(), /staff-a|staff-b|质量部|工艺部|test111/);
    await page.locator('[data-log-id="c"] .log-diff-link').click();
    await dialog.waitFor();
    await page.evaluate(() => window.showSummary());
    await page.locator('[data-log-id="d"]').waitFor();
    await dialog.waitFor({state: 'hidden'});
    assert.equal(await page.locator('.log-operator, .log-diff-link, .log-operator-card').count(), 0);
    assert.doesNotMatch(await page.locator('body').innerText(), /何工|未记录操作人/);
});

test('PDA home fits a 320px viewport and keeps composer tools aligned when resized', async t => {
    const page = await fixture(t, 'src/views/ai-engine/index.vue', 320, {
        messages: { Msg: { ...zh.Msg, ...platformUiMessages['zh-CN'].Msg } }, checkConsole: true
    });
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
                sendDisabled: true, inputText: '', composerSettingSummary: '默认设置', canSearchWeb: true
            })
        });
    }, tools);
    await page.locator('.full-assistant-btn').waitFor({timeout: 3000});
    await page.getByRole('button', { name: '技能与 MCP' }).waitFor({timeout: 3000});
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
