import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./platform-ocr-recognize.js', import.meta.url), 'utf8');
const evaluate = new (Object.getPrototypeOf(async function () {}).constructor)('V8', source);

function fixture() {
  const jobs = new Map();
  const calls = [];
  let recognizes = 0;
  let detail;
  const v8 = {
    Param: {},
    CurrentUser: { Id: 'owner' },
    EncryptHelper: { Sha256Hex: value => createHash('sha256').update(value).digest('hex') },
    Method: {
      ManageBackgroundTask(request) {
        calls.push(request);
        if (request.Action === 'Detail') return detail;
        const key = request.Options.IdempotencyKey;
        if (!jobs.has(key)) jobs.set(key, { Id: '01234567890123456789012345678901', Status: 'Pending',
          ApiEngineKey: request.TargetApiEngineKey, BusinessId: request.Options.BusinessId });
        return { Code: 1, Data: jobs.get(key) };
      }
    },
    OCR: { VideoProtocolVersion: 1,
      async Recognize() { recognizes++; return { Code: 1, Data: { Text: 'recognized' } }; } },
    ApiEngine: { Run() { return { Code: 1 }; } }
  };
  return {
    run: request => { v8.Param = request; return evaluate(v8); },
    setDetail: value => { detail = value; },
    jobs, calls,
    recognizes: () => recognizes
  };
}

test('OCR describe and submit do not run inference; queued payload has fixed owner-scoped identity and no retries', async () => {
  const current = fixture();
  const capability = await current.run({ Action: 'Describe' });
  assert.equal(capability.Data.Protocol, 'Microi.OCR/2');
  const result = await current.run({ Action: 'Submit', RequestId: 'stable-request', FileByteBase64: 'AQID',
    FileName: 'image.png', Endpoint: 'forged', OsClient: 'forged', _CurrentUser: { Id: 'forged' } });
  assert.equal(result.Code, 2);
  assert.equal(result.Data.Persisted, true);
  assert.equal(current.recognizes(), 0);
  const queued = current.calls[0];
  assert.equal(queued.TargetApiEngineKey, 'platform-ocr-recognize');
  assert.equal(queued.Param.Action, 'Recognize');
  assert.equal(queued.Param.Endpoint, undefined);
  assert.equal(queued.Param.OsClient, undefined);
  assert.equal(queued.Param._CurrentUser, undefined);
  assert.equal(queued.Options.IdempotencyKey, 'OCR:owner:stable-request');
  assert.equal(queued.Options.MaxAttempts, 1);
  assert.equal(queued.Options.RetryOnFailure, false);
});

test('same request returns the existing task and changed input is rejected without creating another job', async () => {
  const current = fixture();
  const request = { Action: 'Submit', RequestId: 'stable-request', FileByteBase64: 'AQID' };
  const first = await current.run(request);
  const second = await current.run(request);
  assert.equal(first.Data.TaskId, second.Data.TaskId);
  assert.equal((await current.run({ ...request, FileByteBase64: 'BAUG' })).Code, 0);
  assert.equal(current.jobs.size, 1);
});

test('large inline files, arbitrary stream URLs and unknown nested identity fields never enter task storage', async () => {
  const current = fixture();
  for (const input of [
    { FileByteBase64: 'a'.repeat(2796205) },
    { Video: { SourceKey: 'camera', Url: 'https://forged.invalid' } },
    { Video: { File: { FilePathName: '/tenant/file.mp4', _CurrentUser: { Level: 99999 } } } },
    {}
  ]) assert.equal((await current.run({ Action: 'Submit', RequestId: 'stable-request', ...input })).Code, 0);
  assert.equal(current.calls.length, 0);
});

test('result queries are owner-authorized and restricted to OCR jobs, with pending and original result kept distinct', async () => {
  const current = fixture();
  current.setDetail({ Code: 0 });
  assert.equal((await current.run({ Action: 'Result', TaskId: 'task' })).Code, 0);
  current.setDetail({ Code: 1, Data: { ApiEngineKey: 'other', Status: 'Succeeded', Result: { Code: 1 } } });
  assert.equal((await current.run({ Action: 'Result', TaskId: 'task' })).Code, 0);
  current.setDetail({ Code: 1, Data: { ApiEngineKey: 'platform-ocr-recognize', Status: 'Running' } });
  assert.equal((await current.run({ Action: 'Result', TaskId: 'task' })).Code, 2);
  const original = { Code: 1, Data: { Text: 'recognized' } };
  current.setDetail({ Code: 1, Data: { ApiEngineKey: 'platform-ocr-recognize', Status: 'Succeeded', Result: original } });
  assert.deepEqual(await current.run({ Action: 'Result', TaskId: 'task' }), original);
  assert.equal(current.recognizes(), 0);
});

test('synchronous legacy route still recognizes once and waits for the typed OCR result', async () => {
  const current = fixture();
  const result = await current.run({ Action: 'Submit', _RequestPath: '/api/ocr/recognize', FileByteBase64: 'AQID' });
  assert.equal(result.Code, 1);
  assert.equal(result.Data.Text, 'recognized');
  assert.equal(current.recognizes(), 1);
  assert.equal(current.jobs.size, 0);
});
