import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { MicroiClient } from './microi-client.js';
import { createMcpServer } from './server.js';
test('Redis tools preserve configured database omission and explicit zero through their client payloads', async () => {
    const backend = new MicroiClient({ apiBaseUrl: 'https://redis-fixture.invalid', osClient: 'child', username: '', password: '', token: 'fixture' });
    const calls = [];
    // 捕获真实工具到客户端的最终请求体，避免仅测试一份重复的序列化实现。
    backend.post = async (_url, body) => {
        calls.push(body);
        return { Code: 1, Data: {} };
    };
    const server = createMcpServer(backend, { osClient: 'child', apiBaseUrl: 'https://redis-fixture.invalid', label: 'Redis isolation fixture', codexMode: true });
    const client = new Client({ name: 'redis-tenant-scope-test', version: '1.0.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
    const cases = [
        ['microi_redis_statistics', {}],
        ['microi_redis_list_keys', { pattern: '*' }],
        ['microi_redis_get_key', { key: 'Microi:child:test' }],
        ['microi_redis_delete_keys', { keys: ['Microi:child:test'], confirmExecution: 'DELETE' }],
        ['microi_redis_replace_value', { key: 'Microi:child:test', dataType: 'string', value: 'test', confirmExecution: 'EXECUTE' }],
        ['microi_redis_rename_key', { key: 'Microi:child:test', newKey: 'Microi:child:renamed', confirmExecution: 'EXECUTE' }],
        ['microi_redis_set_ttl', { key: 'Microi:child:test', ttlSeconds: 60, confirmExecution: 'EXECUTE' }],
    ];
    try {
        for (const [name, params] of cases) {
            for (const database of [undefined, 0, 4]) {
                calls.length = 0;
                const result = await client.callTool({ name: 'microi_codex', arguments: { action: name, params: { ...params, ...(database === undefined ? {} : { database }) } } });
                assert.notEqual(result.isError, true, name);
                assert.equal(calls.length, 1, name);
                assert.equal(Object.hasOwn(calls[0], 'Database'), database !== undefined, name);
                assert.equal(calls[0].Database, database, name);
            }
        }
    }
    finally {
        await client.close();
        await server.close();
        backend.destroy();
    }
});
async function withRedisDeleteTool(run, response = { Code: 1, Data: { Protocol: 'RedisCompareDeleteString/1', Deleted: 0, Outcome: 'ValueMismatch' } }) {
    const backend = new MicroiClient({ apiBaseUrl: 'https://redis-fixture.invalid', osClient: 'child', username: '', password: '', token: 'fixture' });
    const calls = [];
    backend.post = async (url, body, options) => {
        calls.push({ url, body, options });
        return response;
    };
    const server = createMcpServer(backend, { osClient: 'child', apiBaseUrl: 'https://redis-fixture.invalid', label: 'Redis compare-delete fixture', codexMode: true });
    const client = new Client({ name: 'redis-compare-delete-test', version: '1.0.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), server.connect(b)]);
    try {
        await run(client, calls);
    }
    finally {
        await client.close();
        await server.close();
        backend.destroy();
    }
}
test('expectedValue selects a distinct atomic action and forbids old-route fallback', async () => {
    await withRedisDeleteTool(async (client, calls) => {
        const result = await client.callTool({ name: 'microi_codex', arguments: { action: 'microi_redis_delete_keys', params: {
                    keys: ['Microi:child:lease'], expectedValue: 'owner-old', database: 4, connectionId: 'saved-owned', confirmExecution: 'DELETE',
                } } });
        assert.notEqual(result.isError, true);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, '/apiengine/platform-cache-manager');
        assert.equal(calls[0].body.Action, 'CompareDeleteString');
        assert.equal(calls[0].body.ExpectedValue, 'owner-old');
        assert.deepEqual(calls[0].body.Keys, ['Microi:child:lease']);
        assert.equal(calls[0].body.Mode, 'saved');
        assert.equal(calls[0].body.Database, 4);
        assert.equal(calls[0].options?.allowNativeFallback, false);
    });
});
test('compare-delete rejects multiple keys and nonstring expectedValue before any backend call', async () => {
    await withRedisDeleteTool(async (client, calls) => {
        for (const params of [
            { keys: ['Microi:child:a', 'Microi:child:b'], expectedValue: 'owner' },
            { keys: ['Microi:child:a', 'Microi:child:a'], expectedValue: 'owner' },
            { keys: ['Microi:child:a'], expectedValue: null },
            { keys: ['Microi:child:a'], expectedValue: 123 },
        ]) {
            const result = await client.callTool({ name: 'microi_codex', arguments: { action: 'microi_redis_delete_keys', params: { ...params, confirmExecution: 'DELETE' } } });
            assert.equal(result.isError, true);
            assert.equal(calls.length, 0);
        }
    });
});
test('compare-delete dry run identifies protection without echoing the expected owner', async () => {
    await withRedisDeleteTool(async (client, calls) => {
        const result = await client.callTool({ name: 'microi_codex', arguments: { action: 'microi_redis_delete_keys', params: {
                    keys: ['Microi:child:lease'], expectedValue: 'private-owner-do-not-print',
                } } });
        assert.equal(calls.length, 0);
        const text = JSON.stringify(result.content);
        assert.match(text, /compareDeleteString/);
        assert.doesNotMatch(text, /private-owner-do-not-print/);
    });
});
test('old backend rejection is final and cannot downgrade a protected delete', async () => {
    await withRedisDeleteTool(async (client, calls) => {
        const result = await client.callTool({ name: 'microi_codex', arguments: { action: 'microi_redis_delete_keys', params: {
                    keys: ['Microi:child:lease'], expectedValue: '', confirmExecution: 'DELETE',
                } } });
        assert.equal(result.isError, true);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].body.Action, 'CompareDeleteString');
        assert.equal(calls[0].body.ExpectedValue, '');
    }, { Code: 0, Data: { Protocol: '', Deleted: 0, Outcome: 'Unsupported' } });
});
test('protected delete rejects an unconfirmed success contract without a second request', async () => {
    await withRedisDeleteTool(async (client, calls) => {
        const result = await client.callTool({ name: 'microi_codex', arguments: { action: 'microi_redis_delete_keys', params: {
                    keys: ['Microi:child:lease'], expectedValue: 'owner', confirmExecution: 'DELETE',
                } } });
        assert.equal(result.isError, true);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].body.Action, 'CompareDeleteString');
    }, { Code: 1, Data: { Protocol: '', Deleted: 0, Outcome: 'LegacyUnconfirmed' } });
});
//# sourceMappingURL=redis-tenant-scope.test.js.map