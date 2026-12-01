import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import test from 'node:test';
import { createEnterpriseSwitchProof, enterpriseSwitchInput, enterpriseSwitchUrl } from '../src/utils/enterprise-switch.js';

test('target-origin continuation preserves HTTP ports and HTTPS base paths and keeps authorization in the fragment', () => {
    const code = 'A'.repeat(43);
    const state = 'B'.repeat(43);
    for (const address of ['http://192.0.2.10:61651/', 'https://oa.example:8443/office/']) {
        const url = new URL(enterpriseSwitchUrl({ Stage: 'redeem', Url: address, Code: code, State: state }, 'redeem'));
        assert.equal(url.origin + url.pathname, address);
        assert.equal(url.search, '');
        assert.deepEqual(enterpriseSwitchInput(Object.fromEntries(new URLSearchParams(url.hash.split('?')[1]))), { stage: 'redeem', code, state });
    }
});

test('continuation rejects invalid or untrusted URL forms and malformed grants', () => {
    const code = 'A'.repeat(43);
    for (const address of [
        '//host.example', 'ftp://host.example/', 'https://user@host.example/',
        'http://host.example/?OsClient=another', 'http://host.example/#', 'http:\\\\host.example',
        'http://host.example:0/'
    ]) {
        assert.throws(() => enterpriseSwitchUrl({ Stage: 'begin', Url: address, Code: code }, 'begin'));
    }
    assert.throws(() => enterpriseSwitchUrl({ Stage: 'begin', Url: 'http://host.example/', Code: [code] }, 'begin'));
    assert.throws(() => enterpriseSwitchInput({ stage: 'redeem', code, state: '' }));
});

test('target browser issues independent state and a PKCE S256 verifier', async () => {
    const proof = await createEnterpriseSwitchProof();
    assert.match(proof.state, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(proof.state, proof.verifier);
    assert.notEqual(proof.state, (await createEnterpriseSwitchProof()).state);
    assert.equal(proof.challenge, createHash('sha256').update(proof.verifier).digest('base64url'));
});

test('plain HTTP without SubtleCrypto still uses secure randomness and the same PKCE S256 challenge', async (context) => {
    const getRandomValues = context.mock.fn(webcrypto.getRandomValues.bind(webcrypto));
    context.mock.getter(globalThis, 'crypto', () => ({ getRandomValues }));

    const proof = await createEnterpriseSwitchProof();
    assert.equal(getRandomValues.mock.callCount(), 2);
    assert.match(proof.verifier, /^[A-Za-z0-9_-]{43}$/);
    assert.match(proof.state, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(proof.verifier, proof.state);
    assert.equal(proof.challenge, createHash('sha256').update(proof.verifier).digest('base64url'));
});

test('switch proof fails closed without a secure random source', async (context) => {
    context.mock.getter(globalThis, 'crypto', () => undefined);
    await assert.rejects(createEnterpriseSwitchProof(), /安全随机数/);
});
