import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';
import { MicroiClient } from './microi-client.js';
test('formal restore tool is discoverable and requires original hash plus explicit permission closure', async () => {
    const calls = [];
    const backend = { restoreModule: async (input) => {
            calls.push(input);
            return { Code: 1, Data: { Protocol: 'ModuleRestore/1', Tenant: 'fixture', ExpectedHash: 'a'.repeat(64), RetirePermissionIds: ['admin-link'], CanRestore: true,
                    Module: { Id: 'old', Url: '/notifications', IsDeleted: 1, Pwd: 'fixture-secret', ApiV8Code: 'private-script' }, VirtualReferenceMappings: [{ VirtualTable: 'rpt_user_setting', PhysicalSource: 'sys_user', Definition: 'private-script' }], Secret: 'fixture-secret' } };
        } };
    const server = createMcpServer(backend, { label: 'test', osClient: 'fixture', apiBaseUrl: 'https://test.invalid', codexMode: true });
    const client = new Client({ name: 'module-restore-test', version: '1' }), [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    const call = (params) => client.callTool({ name: 'microi_codex', arguments: { action: 'microi_restore_module', params } });
    try {
        const discovery = await client.callTool({ name: 'microi_codex', arguments: { action: 'list_tools', params: { keyword: 'restore' } } });
        assert.match(JSON.stringify(discovery), /microi_restore_module/);
        const description = await client.callTool({ name: 'microi_codex', arguments: { action: 'describe_tool', params: { name: 'microi_restore_module' } } });
        assert.match(JSON.stringify(description), /retirePermissionIds/);
        const inspected = await call({ action: 'Inspect', moduleId: 'old', duplicateModuleId: 'duplicate' });
        assert.notEqual(inspected.isError, true);
        assert.equal(calls.length, 1);
        assert.doesNotMatch(JSON.stringify(inspected), /fixture-secret|private-script|ApiV8Code/);
        assert.match(JSON.stringify(inspected), /VirtualReferenceMappings.*rpt_user_setting/s);
        for (const input of [{ action: 'Restore', moduleId: 'old' }, { action: 'Inspect', moduleId: 'old', expectedHash: 'a'.repeat(64) }, { action: 'Inspect', moduleId: 'old', duplicateModuleId: 'old' }, { action: 'Restore', moduleId: 'old', expectedHash: 'a'.repeat(64), retirePermissionIds: ['x', 'x'], confirmExecution: 'RESTORE_MODULE:old:' + 'a'.repeat(64) }])
            assert.equal((await call(input)).isError, true);
        assert.equal(calls.length, 1);
        const restored = await call({ action: 'Restore', moduleId: 'old', duplicateModuleId: 'duplicate', expectedHash: 'a'.repeat(64), retirePermissionIds: ['admin-link'], confirmExecution: 'RESTORE_MODULE:old:' + 'a'.repeat(64) });
        assert.notEqual(restored.isError, true);
        assert.equal(calls.length, 2);
        assert.deepEqual(calls[1].retirePermissionIds, ['admin-link']);
        backend.restoreModule = async () => ({ Code: 0, Data: { DiagnosticId: 'a'.repeat(32), ReasonCode: 'ModuleRestoreFailed', Persisted: false, Message: 'fixture-secret', Exceptions: ['private-script'] } });
        const diagnosed = await call({ action: 'Inspect', moduleId: 'old' });
        assert.equal(diagnosed.isError, true);
        assert.match(JSON.stringify(diagnosed), new RegExp('a'.repeat(32)));
        assert.doesNotMatch(JSON.stringify(diagnosed), /fixture-secret|private-script|Exceptions/);
        backend.restoreModule = async () => ({ Code: 1, Data: { OtherProtocol: true } });
        const old = await call({ action: 'Inspect', moduleId: 'old' });
        assert.equal(old.isError, true);
        assert.match(JSON.stringify(old), /9\.0\.1/);
        backend.restoreModule = async () => { throw Error('fixture-secret'); };
        const failed = await call({ action: 'Inspect', moduleId: 'old' });
        assert.equal(failed.isError, true);
        assert.doesNotMatch(JSON.stringify(failed), /fixture-secret/);
    }
    finally {
        await client.close();
        await server.close();
    }
});
test('restore transport binds tenant headers, does not follow redirects or replay unknown writes', async () => {
    let requests = 0, observed;
    const server = http.createServer(async (req, res) => { requests++; const chunks = []; for await (const c of req)
        chunks.push(Buffer.from(c)); observed = { url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString()) }; res.writeHead(307, { Location: '/not-allowed' }); res.end(); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const client = new MicroiClient({ apiBaseUrl: 'http://127.0.0.1:' + address.port, username: '', password: '', osClient: 'fixture', osClientType: 'Product', osClientNetwork: 'Internal', token: 'fixture-session' });
    try {
        await assert.rejects(client.restoreModule({ action: 'Restore', moduleId: 'old', expectedHash: 'a'.repeat(64), retirePermissionIds: [], confirmExecution: 'RESTORE_MODULE:old:' + 'a'.repeat(64) }));
        assert.equal(requests, 1);
        assert.equal(observed.url, '/api/V8Engine/RestoreModule');
        assert.equal(observed.headers.osclient, 'fixture');
        assert.equal(observed.headers.osclienttype, 'Product');
        assert.equal(observed.headers.osclientnetwork, 'Internal');
        assert.deepEqual(observed.body, { Action: 'Restore', ModuleId: 'old', ExpectedHash: 'a'.repeat(64), RetirePermissionIds: [], ConfirmExecution: 'RESTORE_MODULE:old:' + 'a'.repeat(64) });
    }
    finally {
        client.destroy();
        server.closeAllConnections();
        await new Promise(resolve => server.close(() => resolve()));
    }
});
//# sourceMappingURL=module-restore-tools.test.js.map