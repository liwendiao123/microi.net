import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { compileString } from 'sass';
import { chromium } from '@playwright/test';
import { buildThemeMaterialPalette } from '../src/utils/theme-material-palette.js';

const stylesRoot = new URL('../src/styles/', import.meta.url);
const compile = source => compileString(source, { loadPaths: [fileURLToPath(stylesRoot)], logger: { warn() {}, debug() {} } }).css;
const components = readFileSync(process.env.MICROI_TEST_COMPONENTS_SCSS || new URL('../src/styles/theme-material-components.scss', import.meta.url), 'utf8');
const root = readFileSync(new URL('../src/styles/theme-material.scss', import.meta.url), 'utf8').replace(/^@use\s+['"]\.\/theme-material-components\.scss['"];\s*/u, '');
const css = readFileSync(new URL('../node_modules/element-plus/dist/index.css', import.meta.url), 'utf8')
  + compile('@use "mci-design"; @use "mci-admin-theme";') + compile(root) + compile(components);

test('真实字段Monaco固定暗色域，明暗材质品牌切换保留代码、撤销和AI输入', async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1380, height: 900 } });
  const origin = process.env.MICROI_TEST_VITE_URL || 'http://localhost:61500';
  const url = new URL('/__mci_code_editor_isolation__', origin).href;
  const errors = [], writes = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.route('**/*', async route => {
      const request = route.request();
      if (!['GET', 'HEAD'].includes(request.method()) || /\/api(?:engine)?\//i.test(request.url())) {
        writes.push({ method: request.method(), path: new URL(request.url()).pathname });
        return route.abort('blockedbyclient');
      }
      return route.fallback();
    });
    await page.route(url, route => route.fulfill({ contentType: 'text/html', body: `<html data-theme="light" data-mci-material="glass"><head><style>${css}body{margin:0;background:linear-gradient(120deg,#fff8c8,#5660c1);padding:20px}#editor-fixture{height:600px}#unrelated-editor{background:#2a2139;color:#f8f8f2}</style></head><body><button id="focus-start">焦点起点</button><div id="unrelated-editor" class="monaco-editor-background">其它编辑器</div><div id="editor-fixture"></div><canvas id="business-pixel" width="1" height="1"></canvas></body></html>` }));
    await page.goto(url);
    await page.evaluate(async () => {
      const [{ createApp, h, ref }, { default: ElementPlus }, { default: CodeEditor }] = await Promise.all([
        import('/node_modules/.vite/deps/vue.js'), import('/node_modules/.vite/deps/element-plus.js'),
        import('/src/views/form-engine/diy-field-component/diy-code-editor.vue')
      ]);
      const code = ref("// 固定暗色编辑器\nconst message = 'code-only fixture';\nreturn { Code: 1, Data: message };\n");
      const changes = [];
      const app = createApp({ setup: () => () => h(CodeEditor, { modelValue: code.value, height: '560px', field: { Id: 'fixed-editor-fixture', Name: 'ApiV8Code', Label: '接口代码', Config: { CodeEditor: {} } }, FormData: { DataSourceType: 'V8' }, 'onUpdate:modelValue': value => { code.value = value; changes.push(value); } }) });
      app.config.globalProperties.DiyCommon = {
        FormEngine: { GetTableData: async () => ({ Code: 1, Data: [{ Id: 'local-model', Name: '本地验收模型', AiModel: 'fixture-only' }] }), AddFormData: () => { throw new Error('fixture must never save'); } },
        Tips() {}, GetApiBase: () => location.origin, GetOsClient: () => 'fixture-only'
      };
      app.config.globalProperties.$t = value => value;
      app.use(ElementPlus); app.mount('#editor-fixture');
      window.editorFixture = { app, code, changes, editor: () => window.__monacoEditorInstance?.editor.getEditors().find(editor => document.querySelector('#editor-fixture').contains(editor.getDomNode())) };
      const context = document.querySelector('#business-pixel').getContext('2d'); context.fillStyle = '#b53049'; context.fillRect(0, 0, 1, 1);
    });
    await page.locator('#editor-fixture .monaco-editor.vs-dark .view-lines').waitFor({ state: 'visible', timeout: 60000 });
    await page.waitForFunction(() => Boolean(window.editorFixture.editor()?.getModel()));
    await page.locator('.toolbar-btn.ai-btn').click();
    await page.locator('.ai-chat-panel').waitFor({ state: 'visible' });
    await page.locator('.ai-chat-input textarea').fill('只保留本地草稿，不发送AI');
    await page.evaluate(() => window.editorFixture.editor().updateOptions({ minimap: { enabled: true } }));
    await page.locator('.minimap canvas').first().waitFor({ state: 'visible' });

    const inspect = () => page.evaluate(() => {
      const style = selector => { const s = getComputedStyle(document.querySelector(selector)); return { bg: s.backgroundColor, color: s.color, blur: s.backdropFilter }; };
      const minimap = document.querySelector('.minimap canvas');
      return {
        toolbar: style('.monaco-toolbar'), button: style('.toolbar-btn'), canvas: style('#editor-fixture .monaco-editor-background'), margin: style('#editor-fixture .margin'),
        ai: style('.ai-chat-panel'), input: style('.ai-chat-input textarea'), select: style('.ai-model-select .el-select__wrapper'), unrelated: style('#unrelated-editor'),
        tokenColors: [...document.querySelectorAll('#editor-fixture .view-lines span[class^="mtk"]')].map(node => getComputedStyle(node).color),
        minimapPixel: [...minimap.getContext('2d').getImageData(minimap.width - 2, minimap.height - 2, 1, 1).data],
        draft: document.querySelector('.ai-chat-input textarea').value,
        code: window.editorFixture.editor().getValue()
      };
    });
    const cases = [];
    let baseline;
    for (const mode of ['light', 'dark']) for (const material of ['Solid', 'Glass', 'Frosted', 'Liquid']) for (const brand of ['#1677ff', '#e11d48']) {
      const palette = buildThemeMaterialPalette({ mode, material });
      await page.evaluate(({ mode, material, brand, palette }) => { const html = document.documentElement; html.dataset.theme = mode; html.dataset.mciMaterial = material.toLowerCase(); html.style.setProperty('--el-color-primary', brand); html.style.setProperty('--mci-primary', brand); for (const [key, value] of Object.entries(palette)) html.style.setProperty(key, value); }, { mode, material, brand, palette });
      await page.mouse.move(1370, 890);
      await page.waitForFunction(() => document.getAnimations().every(animation => animation.effect?.getTiming().iterations === Infinity || animation.playState === 'finished'));
      const actual = await inspect();
      assert.equal(actual.canvas.bg, 'rgb(30, 30, 30)', `${material}/${mode}: native vs-dark canvas must stay opaque`);
      assert.equal(actual.margin.bg, 'rgb(30, 30, 30)', `${material}/${mode}: gutter must retain native vs-dark`);
      assert.equal(actual.toolbar.bg, 'rgb(30, 30, 30)');
      assert.equal(actual.button.color, 'rgb(204, 204, 204)');
      assert.equal(actual.unrelated.bg, 'rgb(42, 33, 57)', 'other Monaco instances are not globally restyled');
      baseline ??= actual;
      assert.deepEqual(actual, baseline, `${material}/${mode}/${brand}: editor chrome, native syntax and minimap are independent of platform appearance`);
      cases.push({ mode, material, brand, canvas: actual.canvas.bg, toolbar: actual.toolbar.bg });
    }
    await page.locator('.ai-model-select').click();
    const popper = page.locator('.el-popper.mci-code-editor-popper');
    await popper.waitFor({ state: 'visible' });
    const popperStyle = await popper.evaluate(el => { const s = getComputedStyle(el); return { bg: s.backgroundColor, color: s.color, blur: s.backdropFilter }; });
    assert.equal(popperStyle.bg, 'rgb(37, 37, 38)'); assert.equal(popperStyle.blur, 'none');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { const editor = window.editorFixture.editor(); editor.setPosition({ lineNumber: 2, column: 1 }); editor.pushUndoStop(); editor.focus(); });
    await page.keyboard.insertText('x');
    await page.evaluate(() => window.editorFixture.editor().pushUndoStop());
    assert.notEqual(await page.evaluate(() => window.editorFixture.editor().getValue()), baseline.code);
    await page.locator('.toolbar-btn[title^="撤销"]').click();
    assert.equal(await page.evaluate(() => window.editorFixture.editor().getValue()), baseline.code, 'real Monaco undo preserves the existing toolbar action');
    await page.locator('#focus-start').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.locator('.toolbar-btn[title^="撤销"]').evaluate(el => el === document.activeElement), true);
    assert.equal(await page.locator('.toolbar-btn[title^="撤销"]').evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
    assert.deepEqual(await page.locator('#business-pixel').evaluate(canvas => [...canvas.getContext('2d').getImageData(0, 0, 1, 1).data]), [181, 48, 73, 255]);
    assert.equal(await page.locator('.ai-chat-input textarea').inputValue(), baseline.draft);
    assert.deepEqual(errors, []); assert.deepEqual(writes, []);
    if (process.env.MICROI_EDITOR_RECEIPT) writeFileSync(process.env.MICROI_EDITOR_RECEIPT, JSON.stringify({ cases, popperStyle, errors, writes, inputUndoPassed: true, nativeTokenColorsPreserved: true, minimapPixelsPreserved: true, aiDraftPreserved: true }, null, 2));
  } finally { await page.close(); await browser.close(); }
});
