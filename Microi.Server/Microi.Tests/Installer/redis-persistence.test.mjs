import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

test('managed Redis disables scheduled snapshots and keeps every-second AOF on the data volume', () => {
  const installer = readFileSync(
    new URL('../../../数据库、案例、文档、资料/install-microi.sh', import.meta.url), 'utf8'
  ).replaceAll('\r\n', '\n');
  const redis = installer.match(/^\s{2}microi-install-redis:\n([\s\S]*?)^EOF$/m)?.[1];
  assert.ok(redis);
  assert.deepEqual([...redis.matchAll(/- "--save"\n\s+- "(.*)"/g)].map(match => match[1]), ['']);
  assert.match(redis, /- "--appendonly"\n\s+- "yes"/);
  assert.match(redis, /- "--appendfsync"\n\s+- "everysec"/);
  assert.match(redis, /- "--aof-use-rdb-preamble"\n\s+- "yes"/);
  assert.match(redis, /\$\{REDIS_DATA_DIR\}:\/data/);

  const headerVersion = installer.match(/^# 版本：(v[\d-]+ [\d:]+)$/m)?.[1];
  assert.match(headerVersion, /^v\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  assert.equal(installer.match(/^SCRIPT_VERSION="([^"]+)"/m)?.[1], headerVersion);
});
