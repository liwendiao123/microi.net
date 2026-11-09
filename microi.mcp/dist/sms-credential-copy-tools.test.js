import assert from 'node:assert/strict';
import test from 'node:test';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerSmsCredentialCopyTool } from './sms-credential-copy-tools.js';
test('secure SMS copy requires exact revision confirmation and suppresses all secret echoes', async () => {
    const calls = [];
    const server = new McpServer({ name: 'sms-copy-test', version: '1' });
    registerSmsCredentialCopyTool(server, { copyMainTenantSmsCredentials: async (input) => { calls.push(input); return { Code: 1, Data: { Protocol: 'MainTenantSmsCopy/1', TargetTenant: 'child', Revision: 'a'.repeat(64), SourceHasCredentialPair: true, SecretValuesReturned: false, AccessKeyId: 'fixture-id', SecretCipher: 'fixture-cipher', Nested: { Secret: 'fixture-secret' } } }; } });
    const client = new Client({ name: 'sms-copy-test', version: '1' }), [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
        const invoke = (args) => client.callTool({ name: 'microi_copy_main_sms_credentials', arguments: args });
        const inspect = await invoke({ action: 'Inspect', targetOsClient: 'child' });
        assert.doesNotMatch(JSON.stringify(inspect), /fixture/);
        assert.equal(calls.length, 1);
        const denied = await invoke({ action: 'Copy', targetOsClient: 'child', expectedRevision: 'a'.repeat(64), confirmExecution: 'COPY_SMS:other:' + 'a'.repeat(64) });
        assert.equal(denied.isError, true);
        assert.equal(calls.length, 1);
        const copied = await invoke({ action: 'Copy', targetOsClient: 'child', expectedRevision: 'a'.repeat(64), confirmExecution: 'COPY_SMS:child:' + 'a'.repeat(64) });
        assert.equal(copied.isError, undefined);
        assert.doesNotMatch(JSON.stringify(copied), /fixture/);
        assert.equal(calls.length, 2);
    }
    finally {
        await client.close();
        await server.close();
    }
});
//# sourceMappingURL=sms-credential-copy-tools.test.js.map