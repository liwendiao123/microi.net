import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerSaasPortalTools } from './saas-portal-tools.js';
test('SaaS portal MCP requires exact confirmation and verifies the saved registration', async () => {
    const server = new McpServer({ name: 'portal-fixture', version: '1' });
    const client = new Client({ name: 'portal-test', version: '1' });
    const calls = [];
    let state = { Key: 'mes', Enabled: false, Revision: '', DisplayTitle: '' };
    let unknown = false;
    const api = {
        inspectSaasPortalMounts: async () => {
            calls.push('inspect');
            return { Code: 1, Data: { Systems: [state] } };
        },
        saveSaasPortalMount: async (input) => {
            calls.push('save');
            assert.equal(input.expectedRevision, state.Revision);
            state = { Key: input.key, Enabled: input.enabled, Revision: 'a'.repeat(32), DisplayTitle: input.title };
            if (unknown)
                throw new Error('模拟已提交但客户端超时');
            return { Code: 1, Data: state };
        },
    };
    registerSaasPortalTools(server, api, 'master');
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
        const call = (args) => client.callTool({
            name: 'microi_manage_saas_portal_mount', arguments: args,
        });
        assert.ok((await client.listTools()).tools.some(tool => tool.name === 'microi_manage_saas_portal_mount'));
        const save = { action: 'Save', key: 'mes', title: '制造', enabled: true, expectedRevision: '' };
        assert.equal((await call(save)).isError, true);
        assert.deepEqual(calls, []);
        assert.equal((await call({ action: 'Inspect' })).isError, false);
        assert.equal((await call({ ...save, confirmExecution: 'SAVE_PORTAL_MOUNT:master:mes' })).isError, undefined);
        assert.deepEqual(calls, ['inspect', 'save', 'inspect']);
        unknown = true;
        assert.equal((await call({ ...save, enabled: false, expectedRevision: state.Revision,
            confirmExecution: 'SAVE_PORTAL_MOUNT:master:mes' })).isError, true);
        assert.deepEqual(calls, ['inspect', 'save', 'inspect', 'save']);
    }
    finally {
        await client.close();
        await server.close();
    }
});
//# sourceMappingURL=saas-portal-tools.test.js.map