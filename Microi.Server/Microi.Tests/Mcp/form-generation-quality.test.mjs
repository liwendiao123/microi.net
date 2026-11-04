import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// 平台测试运行责任工程的真实处理器用例，且校验配置目录仍对应当前前端源码。
test('表单生成质量与全控件源码目录回归', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const cwd = path.join(root, 'microi.mcp');
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const check = spawnSync(process.execPath, ['scripts/generate-form-component-catalog.mjs', '--check'], { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(check.error); assert.equal(check.status, 0, check.stdout + check.stderr);
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-reporter=tap', 'src/form-generation-quality.test.ts'], { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  assert.ifError(run.error); assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.ok(Number(run.stdout.match(/^# tests (\d+)$/m)?.[1]) >= 12);
  assert.match(run.stdout, /^# fail 0$/m); assert.match(run.stdout, /^# skipped 0$/m);
});
