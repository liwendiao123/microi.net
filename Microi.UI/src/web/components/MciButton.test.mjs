import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(new URL('../../../../Microi.Client/package.json', import.meta.url));
const { parse, compileScript, compileStyle } = require('@vue/compiler-sfc');
const { createSSRApp, h } = require('vue');
const { renderToString } = require('@vue/server-renderer');
const esbuild = require('esbuild');
const postcss = require('postcss');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const filename = path.join(root, 'src/web/components/MciButton.vue');
const source = fs.readFileSync(filename, 'utf8');
const { descriptor, errors } = parse(source, { filename }); assert.deepEqual(errors, []);
const script = compileScript(descriptor, { id: 'mci-button-905', inlineTemplate: true });
const compiled = esbuild.transformSync(script.content, { format: 'cjs', loader: 'js' });
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.code)(require, module, module.exports);
const component = module.exports.default;
async function render(props = {}, icon = false) {
    return renderToString(createSSRApp({ render: () => h(component, props, {
        default: () => [h('span', { class: 'retained-label' }, '申请使用')],
        ...(icon ? { icon: () => h('svg', { viewBox: '0 0 16 16' }, [h('path', { d: 'M2 8h12', stroke: 'currentColor' })]) } : {})
    }) }));
}
for (const state of ['default', 'loading', 'disabled', 'icon']) test(`真实SFC SSR ${state}：文案、原生button和可访问性保持`, async () => {
    const html = await render({ type: 'submit', loading: state === 'loading', disabled: state === 'disabled' }, state === 'icon');
    assert.match(html, /<button/); assert.match(html, /type="submit"/); assert.match(html, /class="retained-label">申请使用/);
    if (state === 'loading') {
        assert.match(html, /aria-busy="true"/); assert.match(html, /disabled/);
        assert.match(html, /class="mci-button__spinner" aria-hidden="true"/);
    } else assert.doesNotMatch(html, /aria-busy=/);
    if (state === 'disabled') assert.match(html, /disabled/);
    if (state === 'icon') assert.match(html, /class="mci-button__icon" aria-hidden="true">(?:<!--\[-->)?<svg/);
    else assert.doesNotMatch(html, /class="mci-button__icon"/);
});
test('真实scoped CSS有内容中心线、8px间距和收缩边界，不引入新图标包', () => {
    const css = compileStyle({ source: descriptor.styles[0].content, filename, id: 'data-v-mci-button-905', scoped: true });
    assert.deepEqual(css.errors, []);
    const stylesheet = postcss.parse(descriptor.styles[0].content);
    const rule = stylesheet.nodes.find(node => node.selector === '.mci-button__content');
    const properties = Object.fromEntries(rule.nodes.map(decl => [decl.prop, decl.value]));
    assert.deepEqual(properties, { display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center', gap: '8px', 'min-width': '0' });
    assert.doesNotMatch(script.content, /from ["'][^"']*(?:icon|lucide|fortawesome)/i);
});

// 只读源CSS的有限级联/token审计。不是浏览器computed style，也不代替截图和手机触控验收。
const tokenFilename = path.join(root, 'src/theme/tokens.css');
const tokenBytes = fs.readFileSync(tokenFilename);
const tokenCss = postcss.parse(tokenBytes.toString('utf8'));
function selectorMatches(selector, theme, palette) {
    if (/\s/.test(selector.trim().replace(/\[[^\]]+\]/g, ''))) return false;
    let residue = selector.trim().replace(/^:root/, '');
    if (residue === 'page' || residue.startsWith('page[')) return false;
    residue = residue.replace(/\[([^=]+)="([^"]+)"\]/g, (_, key, value) => {
        if ((key === 'data-theme' && value === theme) || (key === 'data-mci-palette' && value === palette)) return '';
        return 'unmatched';
    });
    return residue === '';
}
function tokens(theme, palette) {
    const result = {}, priority = {};
    tokenCss.walkRules(rule => {
        const matched = rule.selectors.filter(selector => selectorMatches(selector, theme, palette));
        if (!matched.length) return;
        const specificity = Math.max(...matched.map(selector => (selector.match(/\[/g)?.length ?? 0) + (selector.includes(':root') ? 1 : 0)));
        rule.walkDecls(/^--mci-/, decl => {
            if ((priority[decl.prop] ?? -1) <= specificity) { result[decl.prop] = decl.value; priority[decl.prop] = specificity; }
        });
    });
    return result;
}
function expand(value, vars) {
    for (let i = 0; i < 12 && value.includes('var('); i++) value = value.replace(/var\((--[\w-]+)(?:,\s*([^()]+))?\)/g, (_, name, fallback) => vars[name] ?? fallback ?? 'UNRESOLVED');
    assert.doesNotMatch(value, /var\(|UNRESOLVED/); return value;
}
function color(value) {
    if (value.startsWith('#')) { const hex = value.slice(1); assert.equal(hex.length, 6); return [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16)); }
    const match = value.match(/^rgba?\(([^)]+)\)$/); assert.ok(match, `unsupported ${value}`); return match[1].split(',').map(Number);
}
function composite(foreground, background) { const alpha = foreground[3] ?? 1; return foreground.slice(0, 3).map((v, index) => v * alpha + background[index] * (1 - alpha)); }
function luminance(rgb) { return rgb.map(channel => channel / 255).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4).reduce((sum, channel, index) => sum + channel * [.2126, .7152, .0722][index], 0); }
function contrast(a, b) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); }
const buttonCss = postcss.parse(descriptor.styles[0].content);
function buttonColors(variant, state) {
    const result = {};
    buttonCss.walkRules(rule => {
        if (!rule.selectors.some(selector => selector === '.mci-button' || selector === `.mci-button--${variant}` || selector === `.mci-button:${state}`)) return;
        rule.walkDecls(decl => { if (['background', 'color'].includes(decl.prop)) result[decl.prop] = decl.value; });
    });
    assert.ok(result.background); assert.ok(result.color); return result;
}
const audit = [];
const disabledAudit = [];
for (const theme of ['light', 'dark']) for (const palette of ['default', 'black', 'white', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple']) {
    const vars = tokens(theme, palette);
    for (const variant of ['primary', 'gold', 'cool', 'plain', 'ghost']) for (const state of ['default', 'hover', 'focus-visible', 'active']) {
        const properties = buttonColors(variant, state);
        const foreground = color(expand(properties.color, vars));
        const background = expand(properties.background, vars);
        const surface = color(vars['--mci-bg-surface']);
        const stops = background.startsWith('linear-gradient') ? [...background.matchAll(/#[0-9a-f]{6}/ig)].map(match => color(match[0])) : [composite(color(background), surface)];
        assert.ok(stops.length >= 1);
        // 渐变端点之外采样101个sRGB位置，检查中间段；这仍不等于浏览器/图片底实际采样。
        const samples = stops.length === 1 ? stops : Array.from({ length: 101 }, (_, index) => stops[0].map((channel, c) => channel + (stops[1][c] - channel) * index / 100));
        const minimum = Math.min(...samples.map(stop => contrast(foreground, stop)));
        // 读取真实变体/状态规则；浏览器及宿主覆盖的最终级联仍待实页验收。
        audit.push({ Theme: theme, Palette: palette, Variant: variant, State: state,
            Contrast: Number(minimum.toFixed(4)), Passed: minimum >= 4.5, Coverage: 'CSS token calculation; not rendered acceptance' });
        if (state === 'default') disabledAudit.push({ Theme: theme, Palette: palette, Variant: variant, State: 'disabled', Opacity: .58,
            Contrast: Number(Math.min(...samples.map(stop => contrast(composite([...foreground, .58], surface), composite([...stop, .58], surface)))).toFixed(4)),
            InactiveContrastExemption: true, Coverage: 'Actual .58 opacity composition over the declared semantic surface; native disabled semantics separately SSR-tested' });
    }
}
for (const theme of ['light', 'dark']) test(`明暗对比度 ${theme}：默认加九色五变体四状态及disabled语义`, () => {
    const cases = audit.filter(item => item.Theme === theme);
    assert.equal(cases.length, 200); assert.deepEqual(cases.filter(item => !item.Passed), []);
    const inactive = disabledAudit.filter(item => item.Theme === theme);
    assert.equal(inactive.length, 50); assert.ok(inactive.every(item => item.InactiveContrastExemption === true));
});
after(() => {
    const receipt = { Protocol: 'MciButton905CandidateAudit/1', ComponentSha256: crypto.createHash('sha256').update(source).digest('hex'),
        TokenSourceSha256: crypto.createHash('sha256').update(tokenBytes).digest('hex'), SourceWrites: 0, BrowserAcceptance: false,
        CoveredInteractionStates: ['default', 'hover', 'focus-visible', 'active'],
        AllVariantsPassed: audit.every(item => item.Passed), KnownContrastFailures: audit.filter(item => !item.Passed), Cases: audit, DisabledCases: disabledAudit,
        Disabled: 'Native disabled and .58 opacity retained; inactive UI exempt from text-contrast minimum, no claim of disabled screenshot acceptance' };
    fs.writeFileSync(path.join(process.env.MICROI_TEST_OUTPUT_DIR || os.tmpdir(), 'mci-button-color-audit-'+process.pid+'.json'), JSON.stringify(receipt, null, 2) + '\n');
});
