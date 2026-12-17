import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createMarkdownRenderer } from 'vitepress';

const zh = await readFile(new URL('../docs/doc/v8-engine/v8-server.md', import.meta.url), 'utf8');
const en = await readFile(new URL('../docs/en/doc/v8-engine/v8-server.md', import.meta.url), 'utf8');

test('FormEngine 大纲以方法名定位，原有中文链接仍直达同一节', async () => {
  const renderer = await createMarkdownRenderer(fileURLToPath(new URL('../docs', import.meta.url)), { html: true });
  const source = await readFile(new URL('../docs/doc/v8-engine/form-engine.md', import.meta.url), 'utf8');
  const html = renderer.render(source);
  const headings = [...html.matchAll(/<h[234] id="([^"]+)"[^>]*>([^<]*)</gu)];
  assert.ok(headings.length > 0);
  for (const [, , title] of headings) assert.match(title, /^_?[A-Za-z]/u);
  for (const method of [
    'GetFormData', 'GetTableData', 'GetTableDataAnonymous', 'GetTableDataCount', 'GetTableDataTree',
    'AddFormData', 'AddTableData', 'UptFormData', 'UptTableData', 'UptFormDataByWhere',
    'DelFormData', 'DelTableData', 'DelFormDataByWhere', 'AddField', 'AddTable', 'GetFieldData',
    'UptDiyFieldList', 'GetFormRelatedData'
  ]) {
    const matches = headings.filter(([, id]) => id === method.toLowerCase());
    assert.deepEqual(matches.map(([, , label]) => label.trim()), [method]);
  }
  for (const [label, method] of [
    ['修改一条数据', 'uptformdata'], ['批量修改数据', 'upttabledata'], ['删除一条数据', 'delformdata']
  ]) {
    const previous = `id="${label}-${method}"`;
    assert.equal(html.split(previous).length, 2);
    const target = html.indexOf(`<h2 id="${method}"`);
    assert.equal(html.indexOf('<h2 ', html.indexOf(previous)), target);
    const firstParagraph = html.slice(target, html.indexOf('</p>', target));
    assert.ok(firstParagraph.includes(label), `${method} 缺少中文用途说明`);
  }
  for (const previous of ['多表联合查询', '在事务中执行增删改查、调用其它接口引擎']) {
    assert.equal(html.split(`id="${previous}"`).length, 2);
  }
});

test('V8 server docs do not teach the legacy current-user Controller route', () => {
  const directLegacyExample = /Url\s*:\s*['"][^'"]*\/api\/SysUser\/getCurrentUser/i;
  assert.doesNotMatch(zh, directLegacyExample);
  assert.doesNotMatch(en, directLegacyExample);
  assert.match(zh, /platform-current-user/);
  assert.match(en, /platform-current-user/);
});
