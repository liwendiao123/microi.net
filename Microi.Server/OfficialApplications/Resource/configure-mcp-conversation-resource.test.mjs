import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { configureConversationPackage, archiveKey } from './configure-mcp-conversation-resource.mjs';
const source = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const archive = source('platform-mcp-conversation.js'), runtime = source('fixtures/ai-runtime-v1.1.8.js');
function baseline() {
  // 构造器只接受固定历史包；从当前母版删未知资源会伪造基线并掩盖并发升级。
  // 原件来自5e7a5d3c1，运行测试不依赖Git历史或网络，整包字节始终以独立SHA锁定。
  const bytes = readFileSync(new URL('fixtures/ai-conversation-input-9.0.5.json', import.meta.url));
  assert.equal(bytes.length, 567918, 'reviewed AI conversation input byte size');
  assert.equal(createHash('sha256').update(bytes).digest('hex'),
    'c725157622aae2633ffd860febdf3462604a82d8ce9b7fbcfe6e79cd3a8b57a8',
    'reviewed AI conversation input full SHA-256');
  const model = JSON.parse(bytes);
  assert.equal(model.PackageInfo.Version, 'v9.0.5');
  assert.equal(model.SysApiEngines.length, 4);
  assert.equal(model.SysApiEngines.find(row => row.ApiEngineKey === 'platform-ai-runtime').Version, 'v1.1.6');
  assert.equal(model.SysApiEngines.some(row => row.ApiEngineKey === archiveKey), false);
  return model;
}
test('归档包只追加单一受管接口和摘要投影，不改表、模型、种子与已有历史', () => {
  const before = baseline();
  const after = configureConversationPackage(before, archive, runtime, '2026-11-16 16:00:00');
  assert.equal(after.PackageInfo.Version, 'v9.0.6');
  for (const key of ['DiyTables', 'DiyFields', 'PhysicalColumns', 'DDLStatements', 'DataSets', 'SysMenus']) assert.deepEqual(after[key], before[key]);
  const record = after.SysApiEngines.find(row => row.ApiEngineKey === archiveKey);
  assert.equal(record.EnableLog, 0);
  assert.equal(record.AllowAnonymous, 0);
  assert.equal(record.ApiRole, '[{"Id":"$authenticated","Name":"已登录用户"}]');
  assert.equal(record.ApiV8Code, archive);
  assert.equal(after.ResourcePolicies.ApiEngines[archiveKey].UpgradePolicy, 'Managed');
  assert.ok(after.PackageInfo.ChangeHistory.endsWith(before.PackageInfo.ChangeHistory));
  assert.deepEqual(configureConversationPackage(after, archive, runtime, '2026-11-16 17:00:00'), after);
});
test('基线或版本变化停止，不覆盖其它任务的新包', () => {
  const changed = baseline();
  changed.PackageInfo.Version = 'v9.0.7';
  const original = structuredClone(changed);
  assert.throws(() => configureConversationPackage(changed, archive, runtime, '2026-11-16 16:00:00'), /BASELINE_CHANGED/);
  assert.deepEqual(changed, original, 'rejection cannot mutate the caller package');
});
test('历史运行接口基线漂移停止且不改写原包', () => {
  const changed = baseline();
  changed.SysApiEngines.find(row => row.ApiEngineKey === 'platform-ai-runtime').Version = 'v1.1.7';
  const original = structuredClone(changed);
  assert.throws(() => configureConversationPackage(changed, archive, runtime, '2026-11-16 16:00:00'), /RUNTIME_BASELINE_CHANGED/);
  assert.deepEqual(changed, original);
});
test('当前母版的相同源码只幂等返回，漂移后拒绝历史构造器覆盖', () => {
  const runtime = source('platform-ai-runtime.js');
  const current = JSON.parse(source('app.microi.ai-engine.json'));
  const original = structuredClone(current);
  assert.notEqual(current.PackageInfo.Version, 'v9.0.5', 'exercise the real post-archive official mother');
  assert.deepEqual(configureConversationPackage(current, archive, runtime, '2026-11-16 16:00:00'), original);
  assert.deepEqual(current, original, 'no-op preserves all current resources and release history');
  for (const key of [archiveKey, 'platform-ai-runtime']) {
    const changed = structuredClone(current);
    changed.SysApiEngines.find(row => row.ApiEngineKey === key).ApiV8Code += '\n// concurrent change';
    const before = structuredClone(changed);
    assert.throws(() => configureConversationPackage(changed, archive, runtime, '2026-11-16 16:00:00'), /BASELINE_CHANGED/);
    assert.deepEqual(changed, before, 'a different current mother must not be downgraded');
  }
});
