import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createEnterpriseSwitchProof, enterpriseSwitchInput, enterpriseSwitchUrl } from '../src/utils/enterprise-switch.js';

test('target-origin continuation places only short-lived authorization codes in a fragment', () => {
    const code = 'A'.repeat(43);
    const state = 'B'.repeat(43);
    const address = enterpriseSwitchUrl({ Stage: 'redeem', Url: 'https://xinghai-biz.microi.net/', Code: code, State: state }, 'redeem');
    const url = new URL(address);
    assert.equal(url.origin, 'https://xinghai-biz.microi.net');
    assert.equal(url.search, '');
    assert.deepEqual(enterpriseSwitchInput(Object.fromEntries(new URLSearchParams(url.hash.split('?')[1]))), { stage: 'redeem', code, state });
    assert.throws(() => enterpriseSwitchUrl({ Stage: 'begin', Url: 'http://host.example', Code: code }, 'begin'));
    assert.throws(() => enterpriseSwitchUrl({ Stage: 'begin', Url: 'https://user@host.example/', Code: code }, 'begin'));
    assert.throws(() => enterpriseSwitchUrl({ Stage: 'begin', Url: 'https://host.example/?OsClient=another', Code: code }, 'begin'));
});

test('target browser issues independent state and a PKCE S256 verifier', async () => {
    const proof = await createEnterpriseSwitchProof();
    assert.match(proof.state, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(proof.state, proof.verifier);
    assert.notEqual(proof.state, (await createEnterpriseSwitchProof()).state);
    assert.equal(proof.challenge, createHash('sha256').update(proof.verifier).digest('base64url'));
});
