import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createMarkdownRenderer } from 'vitepress';
import * as sass from 'sass';

const root = path.resolve(import.meta.dirname, '..');
const documentSource = fs.readFileSync(path.join(root, 'docs/doc/more/identity-verification.md'), 'utf8');
const styleSource = fs.readFileSync(path.join(root, 'docs/.vitepress/theme/styles/identity-login-guide.scss'), 'utf8');
const renderer = await createMarkdownRenderer(root);
const html = renderer.render(documentSource);

test('登录指南真实 Markdown 渲染保留唯一主标题、快速导航和可复制请求', () => {
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
  for (const anchor of ['ai-login-setup', 'wecom-login', 'login-methods', 'login-flows']) {
    assert.ok(html.includes(`id="${anchor}"`), anchor);
    assert.ok(html.includes(`href="#${anchor}"`), anchor);
  }
  assert.match(html, /class="mci-login-hero"/);
  assert.match(html, /class="mci-login-steps"/);
  assert.match(html, /CorpId/);
  assert.match(html, /AgentId/);
  assert.match(html, /应用 Secret/);
  assert.match(html, /已登记回调/);
});

test('指南覆盖全部登录类别，并保留固定回调、本人登记与配置和验收的区别', () => {
  for (const term of ['账号密码', '短信', 'Passkey', 'Authenticator', 'Microi', 'Gitee', 'WeChat', 'WeCom', 'GitHub', 'OIDC', 'SAML2', 'CAS', '严格人脸', '访问密钥']) {
    assert.ok(documentSource.includes(term), term);
  }
  assert.match(documentSource, /microi_get_login_configuration/);
  assert.match(documentSource, /Configured=true.*配置齐备/);
  assert.match(documentSource, /不能.*改写全局 ApiBase/);
  assert.ok(documentSource.includes('本人绑定') && documentSource.includes('本人设备验证'));
  assert.doesNotMatch(documentSource, /自动升级已成功导入最新版/);
  assert.match(documentSource, /启动恢复不等于完整安装可选身份应用/);
});

test('长技术示例保留在可展开内容，页面样式只影响该指南并支持手机', () => {
  assert.equal((html.match(/<details\b/g) || []).length, (html.match(/<\/details>/g) || []).length);
  assert.ok((html.match(/<summary\b/g) || []).length >= 2);
  assert.match(html, /ConsumeIdentityVerificationTicket/);
  const css = sass.compileString(styleSource).css;
  assert.ok(css.includes('body:has(.mci-login-guide-marker)'));
  assert.ok(css.includes('max-width: 720px'));
  assert.ok(css.includes('grid-template-columns: 1fr'));
  assert.ok(css.includes('var(--mci-doc-text)'));
  assert.ok(css.includes('var(--mci-doc-surface-raised)'));
  assert.ok(css.includes('prefers-reduced-motion: reduce'));
  assert.doesNotMatch(styleSource, /animation:\s*[^;]*infinite/);
});
