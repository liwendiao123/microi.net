import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { nextPlatformVersion, prepareReleaseMetadata } from '../../tools/release-metadata.mjs';

test('吾码版本按十进位递增，兼容过去使用两位修订号的版本', () => {
  for (const [from, to] of [
    ['9.3.3', '9.3.4'], ['9.3.8', '9.3.9'], ['9.3.9', '9.4.0'],
    ['9.9.9', '10.0.0'], ['8.5.13', '8.6.0'],
  ]) assert.equal(nextPlatformVersion(from), to);
  for (const invalid of ['1.09.0', '9.3', '-1.0.0', '9.3.4.1']) {
    assert.throws(() => nextPlatformVersion(invalid));
  }
});

test('正式版在冻结前核对相邻版本、说明和安装器，续发保留北京时间及历史字节', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-release-metadata-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const log = path.join(root, 'microi.doc/docs/doc/about/update-log.md');
  const installer = path.join(root, '数据库、案例、文档、资料/install-microi.sh');
  for (const file of [log, installer]) fs.mkdirSync(path.dirname(file), { recursive: true });
  const marker = 'v2026-12-01 18:00:01';
  fs.writeFileSync(installer, `# 版本：${marker}\nSCRIPT_VERSION="${marker}"\n`);
  const history = '## v9.3.9 - (2026-11-30 18:45)\r\n旧记录\r\n';
  const original = `\uFEFF# 更新日志\r\n## v9.4.0 - (2026-12-01)\r\n修复连接借用。\r\n${history}`;
  const started = Date.parse('2026-12-01T16:05:09Z') / 1000;
  fs.writeFileSync(log, original);
  assert.throws(() => prepareReleaseMetadata(root, '9.3.10', started), /上一正式版/);
  const expected = original.replace('(2026-12-01)', '(2026-12-02 00:05:09)');
  prepareReleaseMetadata(root, '9.4.0', started);
  prepareReleaseMetadata(root, '9.4.0', started);
  assert.equal(fs.readFileSync(log, 'utf8'), expected);
  fs.writeFileSync(log, original.replace('修复连接借用。', ''));
  assert.throws(() => prepareReleaseMetadata(root, '9.4.0', started), /实际更新内容/);
  fs.writeFileSync(log, original);
  fs.writeFileSync(installer, `# 版本：${marker}\nSCRIPT_VERSION="v2026-11-20 17:50:50"\n`);
  assert.throws(() => prepareReleaseMetadata(root, '9.4.0', started), /SCRIPT_VERSION/);
  assert.equal(fs.readFileSync(log, 'utf8'), original);
});
