import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { DOC_VISUAL_PROFILES } from '../docs/.vitepress/theme/doc-visual-profiles.js';

const mapping = JSON.parse(
  (await readFile(new URL('../docs/mapping_zh.json', import.meta.url), 'utf8')).replace(/^\uFEFF/u, ''),
);
const page = await readFile(
  new URL('../docs/doc/system-engine/ocr-engine.md', import.meta.url),
  'utf8',
);
const v8Server = await readFile(
  new URL('../docs/doc/v8-engine/v8-server.md', import.meta.url),
  'utf8',
);
const sourceArchitecture = await readFile(
  new URL('../docs/doc/getting-started/source-code-architecture.md', import.meta.url),
  'utf8',
);
const homepage = await readFile(
  new URL('../docs/doc/index.md', import.meta.url),
  'utf8',
);

test('OCR engine has a dedicated system-engine documentation route', () => {
  assert.equal(mapping['ocr-engine.md'], 'OCR识别引擎');
  assert.equal(DOC_VISUAL_PROFILES['system-engine/ocr-engine'], 'guide');
  assert.match(sourceArchitecture, /\[OCR 识别引擎\]\(\/doc\/system-engine\/ocr-engine\)/u);
  assert.match(homepage, /href="\/doc\/system-engine\/ocr-engine"/u);
  assert.match(v8Server, /\[OCR 识别引擎\]\(\.\.\/system-engine\/ocr-engine\.md\)/u);
});

test('官网可复制的 OCR 脚本及编排与固定镜像部署源一致', async () => {
  const deployment = new URL('../../Microi.Server/Microi.OCR/deploy/paddlex/', import.meta.url);
  const read = async file => (await readFile(new URL(file, deployment), 'utf8')).replaceAll('\r\n', '\n').trim();
  const doc = page.replaceAll('\r\n', '\n');
  // 在面板复制时直接使用预构建镜像，省去本地 Dockerfile 与 build 段。
  const yaml = (await read('compose.cpu.yml')).replace(/    build:[\s\S]*?    image:/, '    image:');
  assert.ok(doc.includes('~~~yaml\n' + yaml + '\n~~~'));
  assert.ok(doc.includes('~~~bash\n' + await read('ocr-compose.sh') + '\n~~~'));
  for (const token of ['#cpu-compose', '75%', '8192 MiB', '4K、8K', 'HostConfig.NanoCpus']) {
    assert.ok(doc.includes(token), token);
  }
});

test('OCR guide documents every supported entry point and tenant setting', () => {
  for (const token of [
    'V8.OCR.Recognize',
    'platform-ocr-recognize',
    'microi_ocr_recognize',
    'IMicroiOcr',
    'PaddleXHighStability',
    'confirmExecution="OCR"',
    'Microi.Captcha',
  ]) {
    assert.ok(page.includes(token), 'missing OCR contract: ' + token);
  }

  for (const setting of [
    'OcrEnabled',
    'OcrProvider',
    'OcrEndpoint',
    'OcrApiKey',
    'OcrHeadersJson',
    'OcrTimeoutSeconds',
    'OcrMaxFileMB',
    'OcrMaxPages',
    'OcrMinConfidence',
  ]) {
    assert.ok(page.includes(setting), 'missing OCR tenant setting: ' + setting);
  }
});

test('OCR guide covers deployment, use, security, troubleshooting, and acceptance', () => {
  for (const heading of [
    '## 工作原理',
    '## 快速启用',
    '## V8 接口引擎调用',
    '## HTTP 调用',
    '## MCP 调用',
    '## 安全边界',
    '## 故障排查',
    '## 上线验收清单',
  ]) {
    assert.ok(page.includes(heading), 'missing OCR guide section: ' + heading);
  }
});

test('image OCR preprocessing documents the supported entry points and coordinate contract', () => {
  for (const option of ['ImagePreprocess', 'imagePreprocess', 'ImagePreprocessProtocolVersion', 'UpscaleSmallText',
    'Polygon', 'ImageTransform']) assert.ok(page.includes(option), 'missing OCR preprocessing option: ' + option);
  assert.match(v8Server, /图片识别提速与小字放大/u);
});
