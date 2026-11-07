import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from '@vue/compiler-sfc';

const source = name => readFileSync(new URL(`../docs/.vitepress/theme/components/${name}.vue`, import.meta.url), 'utf8');
function elements(node, predicate) {
  if (!node) return [];
  return [...(node.type === 1 && predicate(node) ? [node] : []), ...(node.children || []).flatMap(child => elements(child, predicate))];
}

test('homepage text companion remains source-commented and NuGet stays in the 3D stage', () => {
  const home = source('AiStudioHome');
  const parsed = parse(home);
  assert.deepEqual(parsed.errors, []);
  const legacy = elements(parsed.descriptor.template.ast, node => node.tag === 'details' && node.props.some(prop => prop.value?.content === 'ai-studio-text-companion'));
  assert.equal(legacy.length, 0, 'the legacy expandable text block must not render');
  assert.ok(home.includes('文字版：吾码平台能力与技术架构'), 'the full original source must remain available');
  assert.match(home, /<!--[^]*<details class="ai-studio-text-companion">[^]*<\/details>[^]*-->/);
  const stage = parse(source('AiDeliveryFactoryStage'));
  assert.deepEqual(stage.errors, []);
  const evidence = elements(stage.descriptor.template.ast, node => node.tag === 'details' && node.props.some(prop => prop.value?.content === 'delivery-factory-evidence'));
  assert.equal(evidence.length, 1);
  assert.equal(elements(evidence[0], node => node.tag === 'MciNugetStats').length, 1, 'reuse the real snapshot component inside the stage');
  assert.match(source('AiDeliveryFactoryStage'), /NuGet 官方包下载统计/);
});

test('account and chat appearance use paired semantic text rather than forced homepage white', () => {
  assert.doesNotMatch(source('UserBar'), /首页强制暗色导航/);
  const chat = source('ProfileAiChat');
  assert.match(chat, /--profile-chat-text:/);
  assert.match(chat, /--profile-chat-muted:/);
  assert.match(chat, /\.ai-chat-message\.user p[^}]*color:\s*#fff\s*!important/);
  assert.match(source('AppDetail'), /\.app-detail-actions \.primary\s*\{[^}]*color:\s*#fff\s*!important/);
});
