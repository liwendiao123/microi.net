import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const execute = new Function('V8', 'System',
  readFileSync(new URL('./platform-ai-trial-apply.js', import.meta.url), 'utf8'));
const hash = value => createHash('sha256').update(value).digest('hex');

function fixture() {
  const rows = [];
  let day = '2026-11-17', ip = '203.0.113.1';
  const state = {
    setDay: value => { day = value; }, setIp: value => { ip = value; }, rows,
    invoke(input, options = {}) {
      const method = {
        GetTrustedClientIP: () => ({ Code: 1, Data: ip }),
        NewGuid: randomUUID,
        ProtectApiEngineSecret: value => `protected:${value}`,
        UnprotectApiEngineSecret: value => value.slice('protected:'.length),
      };
      if (options.oldRuntime) delete method.GetTrustedClientIP;
      const V8 = {
        Param: input, OsClient: options.tenant || 'iTdos', Method: method,
        EncryptHelper: { Sha256Hex: hash },
        Db: { FromSql(sql) {
          const values = {};
          const command = {
            AddInParameter(name, value) { values[name] = value; return command; },
            First() { return rows.find(row => row.RequestHash === values.request) || null; },
            ExecuteNonQuery() {
              assert.match(sql, /^INSERT IGNORE/);
              if (rows.some(row => row.RequestHash === values.request || row.IpDayKey === values.daily)) return 0;
              rows.push({ Id: values.id, RequestHash: values.request, IpHash: values.ip,
                IpDayKey: values.daily, Source: values.source, TargetOsClient: values.target,
                ApiKeyHash: values.keyHash, ApiKeyCipher: values.cipher, Status: values.status });
              return 1;
            },
          };
          return command;
        } },
      };
      const System = { DateTime: { UtcNow: { AddHours(hours) {
        assert.equal(hours, 8); return { ToString: () => day };
      }, ToString: () => `${day} 01:00:00` } } };
      return execute(V8, System);
    },
  };
  return state;
}
const request = (id = 'a') => ({ RequestId: id.repeat(64), Source: 'installer', TargetOsClient: 'example' });

test('first grant is 100000 tokens and retries recover the exact key without another row', () => {
  const state = fixture();
  const first = state.invoke(request());
  assert.equal(first.Code, 1);
  assert.equal(first.Data.GiftTokens, 100000);
  assert.match(first.Data.ApiKey, /^sk-microi-trial-[a-f0-9]{64}$/);
  const second = state.invoke(request());
  assert.equal(second.Data.ApiKey, first.Data.ApiKey);
  assert.equal(second.Data.Replayed, true);
  assert.equal(state.rows.length, 1);
  assert.equal(state.rows[0].ApiKeyHash, hash(first.Data.ApiKey));
  assert.notEqual(state.rows[0].ApiKeyCipher, first.Data.ApiKey);
});

test('IP daily quota is permanent in the database and resets only at the Shanghai day boundary', () => {
  const state = fixture();
  assert.equal(state.invoke(request()).Code, 1);
  assert.equal(state.invoke(request('b')).Data.ReasonCode, 'IP_DAILY_LIMIT');
  state.setDay('2026-11-18');
  assert.equal(state.invoke(request('b')).Code, 1);
  assert.equal(state.rows.length, 2);
  state.setIp('203.0.113.2');
  assert.equal(state.invoke(request('c')).Code, 1);
});

test('request binding, forged network identity and quota overrides fail closed', () => {
  const state = fixture();
  const granted = state.invoke(request());
  assert.equal(granted.Code, 1);
  assert.equal(state.invoke({ ...request(), TargetOsClient: 'other' }).Data.ReasonCode, 'REQUEST_CONFLICT');
  for (const field of ['IP', 'ClientIP', 'GiftTokens', 'ApiKeyHash']) {
    assert.equal(state.invoke({ ...request('b'), [field]: 'forged' }).Data.ReasonCode, 'INVALID_REQUEST');
  }
  state.setIp('203.0.113.3');
  assert.equal(state.invoke(request()).Data.ReasonCode, 'REQUEST_CONFLICT');
  assert.equal(state.rows.length, 1);
});

test('old runtime and child tenants never fall back to untrusted forwarding headers', () => {
  const state = fixture();
  assert.equal(state.invoke(request(), { oldRuntime: true }).Data.ReasonCode, 'RUNTIME_UNAVAILABLE');
  assert.equal(state.invoke(request(), { tenant: 'child' }).Data.ReasonCode, 'OFFICIAL_ONLY');
  assert.equal(state.rows.length, 0);
});

test('credential responses are never cached and GET cannot issue credentials', () => {
  const state = fixture();
  const rejected = state.invoke({ ...request(), _HttpMethod: 'GET' });
  assert.equal(rejected.DataAppend.HttpResponse.StatusCode, 405);
  assert.equal(state.rows.length, 0);
  const success = state.invoke({ ...request(), _HttpMethod: 'POST' });
  assert.equal(success.DataAppend.HttpResponse.Headers['Cache-Control'], 'no-store');
  assert.equal(JSON.parse(success.DataAppend.HttpResponse.Body).Data.ApiKey, success.Data.ApiKey);
});
