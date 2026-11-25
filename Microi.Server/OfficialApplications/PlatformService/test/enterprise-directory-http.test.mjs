import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as directory from '../src/enterprise-directory.js';

const snapshot = { Name: '研发部 🔧', Empty: '', State: 0, Items: [{ Visible: false, Name: '访客' }] };
const expectedHash = createHash('sha256')
    .update('{"Empty":"","Items":[{"Name":"访客","Visible":false}],"Name":"研发部 🔧","State":0}')
    .digest('hex');

test('HTTP directories hash the same UTF-8 snapshot without SubtleCrypto', async t => {
    assert.equal(await directory.directoryHash(snapshot), expectedHash);
    t.mock.getter(globalThis, 'crypto', () => ({ getRandomValues: webcrypto.getRandomValues.bind(webcrypto) }));
    assert.equal(await directory.directoryHash(snapshot), expectedHash);
});

test('HTTP directory request IDs remain random UUIDs without randomUUID', () => {
    const httpCrypto = { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) };
    const first = directory.directoryRequestId(httpCrypto);
    assert.match(first, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.notEqual(first, directory.directoryRequestId(httpCrypto));
    assert.throws(() => directory.directoryRequestId({}), /安全随机数/);
});

test('directory API, batch and form use the HTTP-compatible generator', () => {
    const source = readFileSync(new URL('../src/EnterpriseDirectory.vue', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /crypto\.randomUUID/);
    assert.match(source, /params\.RequestId \|\| directoryRequestId\(\)/);
    assert.match(source, /assignmentRequestIds\.set\(key, directoryRequestId\(\)\)/);
    assert.match(source, /formRequestId \|\|= directoryRequestId\(\)/);
});
