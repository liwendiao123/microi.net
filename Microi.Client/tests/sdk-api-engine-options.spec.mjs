import assert from 'node:assert/strict';
import test from 'node:test';
import { createMicroiV8 as createTemplate } from '../../microi.skills/microi.v8.js';
import { createMicroiV8 as createUniApp } from '../../microi.uniapp/src/utils/microi.v8.js';

for (const [name, createClient] of [['SDK template', createTemplate], ['UniApp SDK', createUniApp]]) {
  function recorder(responseCode = 1) {
    const calls = [];
    const client = createClient({
      apiBase: 'https://ocr-fixture.invalid',
      osClient: 'ocr-fixture',
      did: 'ocr-fixture',
      storage: { get: () => '', set() {}, remove() {} },
      requestAdapter: async options => {
        calls.push(options);
        return { statusCode: 200, data: { Code: responseCode, Data: { Text: 'fixture' } }, header: {} };
      }
    });
    return { client, calls };
  }

  test(`${name}: ApiEngine.Run forwards the explicit OCR timeout and transport headers`, async () => {
    const { client, calls } = recorder();
    await client.ApiEngine.Run('ocr-image-recognize', { FileName: 'sample.png' },
      { timeout: 600000, headers: { 'X-Fixture': 'explicit' } });
    assert.equal(calls[0].timeout, 600000);
    assert.equal(calls[0].headers['X-Fixture'], 'explicit');
    assert.equal(calls[0].data.FileName, 'sample.png');
    assert.equal(calls[0].data.timeout, undefined);
  });

  test(`${name}: legacy callback and options plus callback remain compatible`, async () => {
    const { client, calls } = recorder();
    let callbacks = 0;
    const callback = result => { assert.equal(result.Code, 1); callbacks++; };
    await client.ApiEngine.Run('ocr', {}, callback);
    await client.ApiEngine.Run('ocr', {}, { timeout: 180000 }, callback);
    await client.ApiEngine.Run('ocr', {}, callback, { timeout: 240000 });
    assert.equal(callbacks, 3);
    assert.deepEqual(calls.map(call => call.timeout), [30000, 180000, 240000]);
  });

  test(`${name}: object overload preserves body and forwards separate options`, async () => {
    const { client, calls } = recorder();
    let callbackCode;
    await client.ApiEngine.Run({ ApiEngineKey: 'ocr', FileName: 'sample.png' },
      { timeout: 180000 }, result => { callbackCode = result.Code; });
    assert.equal(calls[0].timeout, 180000);
    assert.equal(calls[0].data.FileName, 'sample.png');
    assert.equal(callbackCode, 1);
  });

  test(`${name}: checkCode options are honored while omitted options preserve DosResult`, async () => {
    const { client } = recorder(0);
    assert.equal((await client.ApiEngine.Run('ocr', {})).Code, 0);
    await assert.rejects(() => client.ApiEngine.Run('ocr', {}, { checkCode: true, silentError: true }),
      error => error.Code === 0);
  });

  test(`${name}: fetch timeout returns a typed error and does not retry the unknown server result`, async context => {
    let calls = 0;
    context.mock.method(globalThis, 'fetch', async (_url, options) => {
      calls++;
      return await new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new DOMException('signal is aborted without reason', 'AbortError')), { once: true });
      });
    });
    const client = createClient({
      apiBase: 'https://ocr-fixture.invalid', osClient: 'ocr-fixture', did: 'ocr-fixture',
      storage: { get: () => '', set() {}, remove() {} }
    });
    await assert.rejects(() => client.ApiEngine.Run('ocr', {}, { timeout: 15 }),
      error => error.code === 'MICROI_HTTP_TIMEOUT' && error.name === 'TimeoutError' && /超时/.test(error.message));
    assert.equal(calls, 1);
  });
}
