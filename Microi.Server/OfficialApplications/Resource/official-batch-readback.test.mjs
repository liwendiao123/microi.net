import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { verifyAmbiguousBatch } from './mcp-resource-publisher.mjs';

test('官方资源批量发布超时只接受同名、全量、同字节的独立回读', async () => {
  const changes = [{ name: 'a.js', content: '甲\n' }, { name: 'b.js', content: '乙\n' }];
  const error = new Error('HTTP 524 Origin Time-out');
  const resources = new Map(changes.map(({ name, content }) => [name, {
    ResourceName: name, Content: content, Sha256: createHash('sha256').update(content).digest('hex')
  }]));
  const read = async names => {
    assert.deepEqual(names, ['a.js', 'b.js']);
    return { resources };
  };
  assert.equal((await verifyAmbiguousBatch(changes, error, read)).recoveredByReadback, true);
  await assert.rejects(verifyAmbiguousBatch(changes, new Error('403'), () => assert.fail()), /403/);
  await assert.rejects(verifyAmbiguousBatch(changes, error, async () => { throw Error('offline'); }), AggregateError);
  const row = resources.get('b.js');
  for (const drift of [{ Content: '乙\r\n' }, { ResourceName: 'a.js' }, { Sha256: 'wrong' }]) {
    resources.set('b.js', { ...row, ...drift });
    await assert.rejects(verifyAmbiguousBatch(changes, error, read), /524/);
  }
  resources.delete('b.js');
  await assert.rejects(verifyAmbiguousBatch(changes, error, read), /524/);
});
