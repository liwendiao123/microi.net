import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';
test('enterprise directory discovery reuses confirmed engine calls and preserves backend authorization failures', async () => {
    const calls = [];
    const fake = {
        executeEngine: async (key, params) => {
            calls.push({ key, params });
            return { Code: 0, Msg: '请由主租户已授权管理员办理。' };
        },
        writeAuditLog: async () => ({ Code: 1 }),
    };
    const server = createMcpServer(fake, { osClient: 'fixture', apiBaseUrl: 'https://example.test', label: 'directory fixture', codexMode: true });
    const client = new Client({ name: 'directory-tools-test', version: '1.0.0' });
    const [left, right] = InMemoryTransport.createLinkedPair();
    try {
        await Promise.all([server.connect(right), client.connect(left)]);
        const call = (action, params) => client.callTool({ name: 'microi_codex', arguments: { action, params } });
        const schema = await call('describe_tool', { name: 'microi_run_engine' });
        assert.match(JSON.stringify(schema), /企业统一目录/);
        assert.match(JSON.stringify(schema), /platform-enterprise-directory/);
        assert.match(JSON.stringify(schema), /platform-enterprise-session/);
        const params = { Action: 'Members', Target: 'verified-child' };
        const blocked = await call('microi_run_engine', { apiEngineKey: 'platform-enterprise-directory', params });
        assert.equal(blocked.isError, true);
        assert.deepEqual(calls, []);
        const response = await call('microi_run_engine', { apiEngineKey: 'platform-enterprise-directory', params, confirmExecution: 'platform-enterprise-directory' });
        assert.deepEqual(calls, [{ key: 'platform-enterprise-directory', params }]);
        assert.match(JSON.stringify(response), /请由主租户已授权管理员办理/);
    }
    finally {
        await client.close();
        await server.close();
    }
});
//# sourceMappingURL=enterprise-directory-tools.test.js.map