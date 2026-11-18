import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('./platform-cache-manager.js', import.meta.url), 'utf8');

function execute(parameters) {
  const calls = [];
  const result = vm.runInNewContext('(function(){' + source + '\n})()', { V8: {
    Param: parameters,
    ApiEngine: { Run: (_key, request) => { calls.push(['hook', request]); return { Code: 1 }; } },
    Method: { ManageCache: request => { calls.push(['runtime', request]); return { Code: 1, Data: request.Action }; } },
  } });
  return { result, calls };
}

test('atomic action passes the unchanged expected value only to the trusted cache runtime', () => {
  const parameters = { Action: 'CompareDeleteString', Keys: ['Microi:child:key'], ExpectedValue: '' };
  const { result, calls } = execute(parameters);
  assert.equal(result.Code, 1);
  assert.equal(result.Data, 'CompareDeleteString');
  assert.equal(calls.length, 2);
  assert.equal(calls[1][1], parameters);
});

test('old deletion remains compatible but protected input cannot downgrade through a legacy route', () => {
  const normal = execute({ Action: 'DeleteKeys', Keys: ['Microi:child:key'] });
  assert.equal(normal.result.Code, 1);
  assert.equal(normal.result.Data, 'DeleteKeys');
  for (const parameters of [
    { Action: 'DeleteKeys', ExpectedValue: 'old' },
    { Action: 'SetTtl', expectedvalue: 'old' },
    { Action: 'CompareDeleteString', ExpectedValue: 'old', _RequestPath: '/api/cache/redis/keys/delete' },
    { Action: 'CompareDeleteString', ExpectedValue: 'old', _RequestPath: '/api/cache/redis/key' },
  ]) {
    const { result, calls } = execute(parameters);
    assert.equal(result.Code, 0);
    assert.match(result.Msg, /CompareDeleteString/);
    assert.equal(calls.length, 0);
  }
});

test('unknown management actions cannot invoke the runtime', () => {
  const { result, calls } = execute({ Action: 'Eval', Script: "return redis.call('flushall')" });
  assert.equal(result.Code, 0);
  assert.equal(calls.length, 0);
});
