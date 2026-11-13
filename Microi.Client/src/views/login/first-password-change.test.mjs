import test from 'node:test';
import assert from 'node:assert/strict';
import { createFirstPasswordChangeFlow, readFirstPasswordChallenge, passwordPolicyHint } from './first-password-change.mjs';

const challenge = 'A'.repeat(43), rid = '905-first-password-req-01', now = 1800000000000;
function result(append = {}) { return { Code: 1008, Data: null, DataAppend: {
    ReasonCode: 'FirstPasswordChangeRequired', Challenge: challenge, ExpiresAt: new Date(now + 300000).toISOString(),
    CompleteApiEngineKey: 'platform-first-password-change', PasswordPolicy: { MinimumLength: 8, MaximumLength: 32,
        RequireNumber: true, RequireUpperAndLower: true }, ...append } }; }
function flow(post) { return createFirstPasswordChangeFlow({ result: result(), post, newRequestId: () => rid, now: () => now }); }

test('legacy normal login never opens a first-password challenge', () => assert.equal(readFirstPasswordChallenge({ Code: 1, Data: { Token: 'irrelevant' } }), null));
test('challenge rejects unapproved endpoint and expired/malformed proof', () => {
    for (const append of [{ CompleteApiEngineKey: 'customer-password-reset' }, { Challenge: 'bad' },
        { ExpiresAt: new Date(now - 1).toISOString() }, { ReasonCode: 'other' }])
        assert.throws(() => readFirstPasswordChallenge(result(append), now));
});
test('policy shows uppercase and lowercase as a joint requirement', () => {
    assert.equal(passwordPolicyHint(readFirstPasswordChallenge(result(), now).policy), '至少8位，最多32位，包含数字，同时包含大写和小写英文字母');
});
test('Complete uses exact fixed route and preserves intentional whitespace without retaining password', async () => {
    const calls = []; const instance = flow(async (...args) => { calls.push(args); return { Code: 1, Data: { ReauthenticationRequired: true } }; });
    assert.equal(await instance.complete(' Upper123! ', ' Upper123! '), true);
    assert.deepEqual(calls, [['/apiengine/platform-first-password-change', { Action: 'Complete', Challenge: challenge,
        RequestId: rid, NewPassword: ' Upper123! ', ConfirmPassword: ' Upper123! ' }]]);
    assert.equal(instance.snapshot().phase, 'Succeeded');
    assert.equal(JSON.stringify(instance.snapshot()).includes('Upper123'), false);
    await assert.rejects(instance.complete('Other123', 'Other123'));
});
test('invalid confirmation/oversize never submits and remains editable', async () => {
    let count = 0; const instance = flow(async () => { count++; });
    await assert.rejects(instance.complete('Upper123', 'upper123'));
    await assert.rejects(instance.complete('A'.repeat(201), 'A'.repeat(201)));
    assert.equal(instance.snapshot().phase, 'Ready'); assert.equal(count, 0);
});
test('timeout is Unknown; inspect uses the same frozen request and no password', async () => {
    const calls = []; const instance = flow(async (url, body) => {
        calls.push({ url, body }); if (body.Action === 'Complete') throw new Error('timeout');
        return { Code: 1, Data: { ReauthenticationRequired: true } };
    });
    assert.equal(await instance.complete('Upper123', 'Upper123'), false);
    assert.equal(instance.snapshot().phase, 'Unknown');
    await assert.rejects(instance.complete('Other123', 'Other123'));
    assert.equal(await instance.inspect(), true);
    assert.deepEqual(calls[1].body, { Action: 'Inspect', Challenge: challenge, RequestId: rid });
});
test('Code2 and malformed success never grant login or start another Complete', async () => {
    for (const reply of [{ Code: 2 }, { Code: 1, Data: {} }, { Code: 1, Data: { Token: 'not-a-password-receipt' } }]) {
        const instance = flow(async () => reply); assert.equal(await instance.complete('Upper123', 'Upper123'), false);
        assert.equal(instance.snapshot().phase, 'Unknown'); await assert.rejects(instance.complete('Upper123', 'Upper123'));
    }
});
test('explicit rejection does not silently reuse the challenge or request ID', async () => {
    const instance = flow(async () => ({ Code: 0, Msg: '策略已更新，请重新登录。' }));
    assert.equal(await instance.complete('Upper123', 'Upper123'), false);
    assert.equal(instance.snapshot().phase, 'Rejected'); await assert.rejects(instance.inspect());
});
test('dispose cannot trigger later callback or new mutation', async () => {
    let resolve, changes = 0;
    const instance = createFirstPasswordChangeFlow({ result: result(), post: () => new Promise(r => resolve = r),
        newRequestId: () => rid, now: () => now, changed: () => changes++ });
    const pending = instance.complete('Upper123', 'Upper123'); instance.dispose();
    resolve({ Code: 1, Data: { ReauthenticationRequired: true } }); assert.equal(await pending, false);
    assert.equal(changes, 1); assert.equal(instance.snapshot().phase, 'Disposed'); await assert.rejects(instance.inspect());
});
test('request ID generator failure sends no network request', async () => {
    let count = 0; const instance = createFirstPasswordChangeFlow({ result: result(), post: async () => count++,
        newRequestId: () => 'bad', now: () => now });
    await assert.rejects(instance.complete('Upper123', 'Upper123')); assert.equal(count, 0);
});
