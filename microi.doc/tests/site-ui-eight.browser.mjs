import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { compileString } from 'sass';
import { parse, compileStyle } from '@vue/compiler-sfc';

const require = createRequire(new URL('../../Microi.Client/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const root = new URL('../', import.meta.url);
const before = process.env.MICROI_WEBSITE_BEFORE_DIR;
const original = before ? JSON.parse(readFileSync(`${before}/source-before.json`, 'utf8')) : [];
const source = name => {
  const relative = `microi.doc/docs/.vitepress/theme/components/${name}.vue`;
  const old = original.find(item => item.path === relative);
  return readFileSync(old ? `${before}/${old.copy}` : new URL(`docs/.vitepress/theme/components/${name}.vue`, root), 'utf8');
};
const styles = ['UserBar', 'AppDetail', 'ProfilePage', 'ProfileAiChat', 'AiDeliveryFactoryStage'].flatMap(name => parse(source(name)).descriptor.styles.map(style => {
  const result = compileStyle({ source: style.content, filename: `${name}.vue`, id: 'data-v-site-check', scoped: style.scoped });
  assert.deepEqual(result.errors, []); return result.code;
})).join('\n');
const globalCss = ['mci-site.scss', 'mainstream.scss', 'ai-studio-home.scss', 'nuget-downloads.scss'].map(name => compileString(readFileSync(new URL(`docs/.vitepress/theme/styles/${name}`, root), 'utf8'), { loadPaths: [fileURLToPath(new URL('docs/.vitepress/theme/styles/', root))], logger: { warn() {}, debug() {} } }).css).join('\n');
const ui = {
  home: '<div class="VPHome"></div><nav class="VPNavBar"><div class="user-bar home-user-bar"><a href="/login.html" class="login-link"><span>登录</span></a></div><div class="user-bar home-user-bar"><div class="user-info"><span class="user-name">本地验收账户</span><svg class="arrow-icon" width="12" height="12"></svg></div></div></nav>',
  detail: '<main class="VPDoc"><div class="vp-doc"><section class="app-detail-page"><div class="app-detail-actions"><a class="primary" href="https://api.microi.net/micro-app/itdos/microi-vision/index.html" target="_blank" rel="noopener noreferrer">立即体验</a><a class="secondary" href="/apps.html">浏览更多应用</a></div></section></div></main>',
  chat: '<main class="VPDoc"><div class="vp-doc"><section class="profile-page"><div style="min-width:0;width:100%"><section class="profile-ai-chat"><header class="ai-chat-head"><div><h2>AI 对话工作台</h2><p>共用账号，按需查看使用记录</p></div><button class="new-chat">新建对话</button></header><div class="ai-chat-layout"><aside class="ai-chat-history"><div class="history-title"><span>最近对话</span><small>1</small></div><button class="active"><strong>已有对话：架构问题</strong><span>2026-11-07</span></button></aside><div class="ai-chat-main"><div class="ai-chat-toolbar"><label><span>模型</span><select><option>本地验收模型</option></select></label><span class="api-status">共用后台账号接口</span></div><div class="ai-chat-messages"><article class="ai-chat-message assistant"><span class="message-avatar">AI</span><div><strong>Microi AI</strong><p>这是既有对话的只读回复。</p></div></article><article class="ai-chat-message user"><span class="message-avatar">你</span><div><strong>你</strong><p>我想了解平台架构。</p></div></article></div><div class="ai-chat-composer"><textarea placeholder="输入消息">未发送的本地草稿</textarea><div class="composer-bottom"><span>系统修改仍以工作台权限为准</span><button class="send-button">发送</button></div></div></div></div></section></div></section></div></main>'
};
function contrast(foreground, background) {
  const luminance = rgba => rgba.slice(0,3).map(n => n / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum,v,i) => sum + v * [.2126,.7152,.0722][i], 0);
  const a=luminance(foreground),b=luminance(background);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
}

test('官网账号、立即体验和AI正文在真实主题CSS下保持浅暗及窄屏对比', async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const rows=[];
  try {
    await page.route('**/*', route => route.abort('blockedbyclient'));
    for(const width of [1366,390]) for(const mode of ['light','dark']) for(const kind of ['home','detail','chat']) {
      await page.setViewportSize({width,height:900});
      await page.setContent(`<html lang="zh" data-mci-site-style="mainstream" class="${mode==='dark'?'dark':''}"><head><style>${globalCss}${styles}*{box-sizing:border-box}body{margin:0}.VPNavBar{display:flex;gap:20px;padding:14px}.VPDoc{padding:16px}.profile-page{padding:0!important}.user-bar{position:relative}button,a{font:inherit}</style></head><body><div class="Layout">${ui[kind]}</div></body></html>`);
      await page.evaluate(()=>document.querySelectorAll('*').forEach(el=>el.setAttribute('data-v-site-check','')));
      await page.waitForTimeout(220); // Scoped attributes are injected by this fixture; allow the real transition to settle.
      const selectors=kind==='home'?['.login-link','.user-name']:kind==='detail'?['.app-detail-actions .primary','.app-detail-actions .secondary']:['.ai-chat-head h2','.ai-chat-head p','.history-title span','.ai-chat-history strong','.ai-chat-history button>span','.ai-chat-message.assistant p','.ai-chat-message.user p','.ai-chat-composer textarea','.composer-bottom>span'];
      const pairs=await page.evaluate(selectors=>{
        const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const context=canvas.getContext('2d');
        const color=value=>{context.clearRect(0,0,1,1);context.fillStyle=value;context.fillRect(0,0,1,1);return [...context.getImageData(0,0,1,1).data];};
        const blend=(top,bottom)=>{const alpha=top[3]/255;return top.slice(0,3).map((v,i)=>v*alpha+bottom[i]*(1-alpha)).concat(255);};
        return selectors.map(selector=>{const el=document.querySelector(selector);const style=getComputedStyle(el);if(!el.getClientRects().length)return {selector,hidden:true};let bg=[255,255,255,255];const chain=[];for(let node=el;node;node=node.parentElement)chain.unshift(node);for(const node of chain)bg=blend(color(getComputedStyle(node).backgroundColor),bg);return {selector,foreground:blend(color(style.color),bg),background:bg};});
      },selectors);
      for(const pair of pairs){if(pair.hidden)continue;const ratio=contrast(pair.foreground,pair.background);assert.ok(ratio>=4.5,`${width}/${mode}/${kind}/${pair.selector} contrast ${ratio.toFixed(2)} ${JSON.stringify(pair)}`);rows.push({width,mode,kind,selector:pair.selector,contrast:ratio});}
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${width}/${mode}/${kind}: no document overflow`);
      if(kind==='detail')assert.equal(await page.locator('.primary').getAttribute('href'),'https://api.microi.net/micro-app/itdos/microi-vision/index.html');
    }
    if(process.env.MICROI_WEBSITE_RECEIPT)writeFileSync(process.env.MICROI_WEBSITE_RECEIPT,JSON.stringify({rows,network:'blocked',paidAiCalls:0},null,2));
  } finally {await page.close();await browser.close();}
});
