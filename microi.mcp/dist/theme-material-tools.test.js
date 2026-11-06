import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';
test('既有MCP可发现材质枚举并原样调用当前用户偏好引擎，继续要求执行确认', async () => {
    const calls = [];
    const fields = [{ Id: 'material-field', Name: 'ThemeMaterial', Component: 'Radio', Data: JSON.stringify(['System', 'Solid', 'Glass', 'Frosted', 'Liquid'].map(Key => ({ Key, Value: Key }))) }];
    const fake = {
        executeEngine: async (key, params) => { calls.push({ key, params }); return { Code: 1 }; },
        writeAuditLog: async () => ({ Code: 1 }),
        getFieldList: async () => ({ Code: 1, Data: fields }),
    };
    const server = createMcpServer(fake, { osClient: 'iTdos', apiBaseUrl: 'https://api.microi.net', label: 'material fixture', codexMode: true });
    const client = new Client({ name: 'material-tools-test', version: '1.0.0' });
    const [left, right] = InMemoryTransport.createLinkedPair();
    try {
        await Promise.all([server.connect(right), client.connect(left)]);
        const call = (action, params) => client.callTool({ name: 'microi_codex', arguments: { action, params } });
        const schema = await call('describe_tool', { name: 'microi_run_engine' });
        assert.match(JSON.stringify(schema), /ThemeMaterial/);
        assert.match(JSON.stringify(schema), /System.*Solid.*Glass.*Frosted.*Liquid/);
        const metadata = await call('microi_get_field_list', { tableName: 'sys_user' });
        assert.match(JSON.stringify(metadata), /ThemeMaterial/);
        assert.match(JSON.stringify(metadata), /Frosted/);
        const params = { ThemeMaterial: 'Frosted' };
        const blocked = await call('microi_run_engine', { apiEngineKey: 'platform-user-update-preferences', params });
        assert.equal(blocked.isError, true);
        assert.deepEqual(calls, []);
        const response = await call('microi_run_engine', { apiEngineKey: 'platform-user-update-preferences', params, confirmExecution: 'platform-user-update-preferences' });
        assert.notEqual(response.isError, true);
        assert.deepEqual(calls, [{ key: 'platform-user-update-preferences', params }]);
    }
    finally {
        await client.close();
        await server.close();
    }
});
//# sourceMappingURL=theme-material-tools.test.js.map