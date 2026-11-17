import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { MicroiClient } from './microi-client.js';
import { createMcpServer } from './server.js';
const message = { ClientType: 'codex', ClientId: 'installation', SessionId: 'thread', MessageId: 'first',
    Sequence: 1, Kind: 'user', Content: '用户原文\n```js\nconst text = "你好";\n```' };
async function fixture(execute) {
    const server = createMcpServer({ runConversationRuntime: (input) => execute('platform-mcp-conversation', input) }, { apiBaseUrl: 'https://tenant.test', osClient: 'tenant', label: 'tenant', codexMode: true });
    const client = new Client({ name: 'archive-tests', version: '1' });
    const [left, right] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(right), client.connect(left)]);
    const call = (params) => client.callTool({ name: 'microi_codex', arguments: { action: 'microi_conversation', params } });
    return { client, server, call, async close() { await client.close(); await server.close(); } };
}
test('归档固定引擎与当前身份通道，不调用模型/通用正文审计，不返回状态文字', async () => {
    const calls = [];
    const f = await fixture(async (key, input) => { calls.push({ key, input }); return { Code: 1, Data: { Exists: true } }; });
    try {
        const result = await f.call({ action: 'Append', message });
        assert.deepEqual(calls, [{ key: 'platform-mcp-conversation', input: { Action: 'Append', ...message } }]);
        assert.deepEqual(result.content, []);
        assert.equal(result.isError, undefined);
        assert.equal(result.structuredContent.Code, 1);
    }
    finally {
        await f.close();
    }
});
test('推理、工作过程、身份注入与超限在网络写入前拒绝', async () => {
    let count = 0;
    const f = await fixture(async () => { count++; return { Code: 1 }; });
    try {
        for (const value of [{ ...message, Kind: 'analysis' }, { ...message, Kind: 'commentary' },
            { ...message, UserId: 'forged' }, { ...message, OsClient: 'forged' },
            { ...message, Thinking: 'private' }, { ...message, Content: 'x'.repeat(1_048_577) }]) {
            const result = await f.call({ action: 'Append', message: value });
            assert.equal(result.isError, true);
        }
        assert.equal(count, 0);
    }
    finally {
        await f.close();
    }
});
test('网络未知不自动重发，结构化错误仍可诊断且不含原异常正文', async () => {
    let count = 0;
    const f = await fixture(async () => { count++; throw new Error('secret original user text'); });
    try {
        const result = await f.call({ action: 'Append', message });
        assert.equal(count, 1);
        assert.deepEqual(result.content, []);
        assert.equal(result.isError, true);
        assert.match(JSON.stringify(result.structuredContent), /TRANSPORT_UNCERTAIN/u);
        assert.doesNotMatch(JSON.stringify(result), /secret original/u);
    }
    finally {
        await f.close();
    }
});
test('恢复按有界游标查询，团队授权留给服务端且不接受租户覆盖', async () => {
    const calls = [];
    const f = await fixture(async (key, input) => { calls.push({ key, input }); return { Code: 1, Data: { Records: [] } }; });
    try {
        await f.call({ action: 'Get', query: { ConversationId: `mcp-${'a'.repeat(64)}`, OwnerUserId: 'owner', Scope: 'team', PageSize: 20 } });
        assert.equal(calls.length, 1);
        const result = await f.call({ action: 'List', query: { OsClient: 'other' } });
        assert.equal(result.isError, true);
        assert.equal(calls.length, 1);
    }
    finally {
        await f.close();
    }
});
test('真实客户端使用固定Managed HTTP路由，直接消费业务回执而非远程调试包装', async () => {
    const previous = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (url, init) => {
        requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return new Response(JSON.stringify({ Code: 1, Data: { Exists: true, RowId: 'receipt' } }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
        const client = new MicroiClient({ apiBaseUrl: 'https://tenant.test', osClient: 'tenant', token: 'existing-session', username: '', password: '' });
        const result = await client.runConversationRuntime({ Action: 'Append', ...message });
        assert.equal(result.Data.Exists, true);
        assert.deepEqual(requests, [{ url: 'https://tenant.test/apiengine/platform-mcp-conversation', body: { Action: 'Append', ...message } }]);
    }
    finally {
        globalThis.fetch = previous;
    }
});
//# sourceMappingURL=conversation-tools.test.js.map