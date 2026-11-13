import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = fs.readFileSync(new URL('./platform-framework-status-live.js', import.meta.url), 'utf8');
const runner = fs.readFileSync(new URL('../../Microi.net/ApiEngine/ApiEngine.cs', import.meta.url), 'utf8');

// 锁定真实传输生产者的信封，防止夹具再次把业务消息伪造到 Socket 里面。
test('real socket runner keeps Message alongside Socket metadata', () => {
  const method = runner.slice(runner.indexOf('IApiEngineSocketRunner.RunSocketAsync'), runner.indexOf('private static string GetTrustedExecutionOsClient'));
  assert.match(method, /\["Socket"\]\s*=\s*new JObject\s*\{\s*\["ConnectionId"\]\s*=\s*connectionId,\s*\["Event"\]\s*=\s*eventName,\s*\["ClientKey"\]\s*=\s*clientKey\s*\}/);
  assert.match(method, /\["RequestId"\]\s*=\s*requestId,\s*\["Message"\]\s*=\s*message/);
});

function run(event = 'Message', message = { Action: 'Snapshot' }, options = {}) {
  const calls = [];
  const sandbox = {
    V8: {
      Param: {
        OsClient: 'tenant', ApiEngineKey: 'platform-framework-status-live',
        _InvokeType: 'Client',
        Socket: { ConnectionId: 'connection', Event: event, ClientKey: 'browser', ...options.socket },
        RequestId: 'request', Message: message,
      },
      CurrentUser: options.user ?? { Id: 'owner' },
      Method: { RequireApiEngineSocketContext: () => ({ Code: options.proof ?? 1 }) },
      ApiEngine: { Run: (key, param) => {
        calls.push({ key, action: param.Action });
        return { Code: 1, Data: { Snapshot: { transport: 'http' } } };
      } },
    },
  };
  const result = vm.runInNewContext(`(function(){${source}\n})()`, sandbox);
  return { result, calls };
}

test('Snapshot reads the genuine sibling Message and invokes one read engine', () => {
  const { result, calls } = run();
  assert.equal(result.Code, 1);
  assert.equal(result.Data.Snapshot.transport, 'ws');
  assert.deepEqual(calls, [{ key: 'platform-framework-status', action: 'Snapshot' }]);
});

test('transport lifecycle bootstraps and disconnects without turning into writes', () => {
  assert.deepEqual(run('Connected', null).calls, [{ key: 'platform-framework-status', action: 'Bootstrap' }]);
  assert.equal(run('Disconnected', null).result.Code, 1);
  assert.deepEqual(run('Disconnected', null).calls, []);
});

test('socket proof and current identity remain prerequisites', () => {
  for (const options of [{ proof: 0 }, { user: {} }]) {
    const { result, calls } = run('Message', { Action: 'Snapshot' }, options);
    assert.notEqual(result.Code, 1);
    assert.deepEqual(calls, []);
  }
});

test('only exact Snapshot messages can reach the provider', () => {
  for (const message of [null, {}, { Action: 'SaveConfig' }, { Action: 'Snapshot', OwnerId: 'other' }, { Action: 'Snapshot', Sql: 'select' }]) {
    const { result, calls } = run('Message', message);
    assert.equal(result.Code, 0);
    assert.deepEqual(calls, []);
  }
});

test('a forged nested Socket.Message never replaces the host message', () => {
  const { result, calls } = run('Message', null, { socket: { Message: { Action: 'Snapshot' } } });
  assert.equal(result.Code, 0);
  assert.deepEqual(calls, []);
});
