import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { MicroiClient as HttpMicroiClient } from './microi-client.js';
import { createMcpServer } from './server.js';
import http from 'node:http';
test('VideoFlow control plane requires CAS, rejects arbitrary columns and strips all secret echoes', async () => {
    const secret = 'fixture-secret-must-never-return-123456789';
    const calls = [];
    const backend = { manageSaasVideoFlow: async (input) => {
            calls.push(input);
            return { Code: 1, Msg: secret, Data: { Protocol: 'SaasVideoFlowConfiguration/1', Tenant: 'itdos',
                    Revision: 'a'.repeat(64), HasSharedSecret: true, SharedSecret: secret, Configuration: { sharedSecret: secret },
                    AllowedOrigins: ['https://portal.example.test:61698'], Persisted: input.action === 'Save' } };
        } };
    const server = createMcpServer(backend, { label: 'test', osClient: 'itdos', apiBaseUrl: 'https://test.invalid', codexMode: true });
    const client = new Client({ name: 'saas-videoflow-test', version: '1' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    const call = (params) => client.callTool({ name: 'microi_codex', arguments: { action: 'microi_manage_saas_videoflow', params } });
    try {
        const discovered = await client.callTool({ name: 'microi_codex', arguments: { action: 'describe_tool', params: { name: 'microi_manage_saas_videoflow' } } });
        assert.notEqual(discovered.isError, true);
        assert.match(JSON.stringify(discovered), /expectedRevision/);
        const inspected = await call({ action: 'Inspect' });
        assert.notEqual(inspected.isError, true);
        assert.doesNotMatch(JSON.stringify(inspected), /fixture-secret|"SharedSecret"|"Configuration"/);
        assert.match(JSON.stringify(inspected), /HasSharedSecret/);
        assert.equal((await call({ action: 'Inspect', configuration: { sharedSecret: secret } })).isError, true);
        assert.equal((await call({ action: 'Save', configuration: { sharedSecret: secret } })).isError, true);
        assert.equal(calls.length, 1);
        const saved = await call({ action: 'Save', expectedRevision: 'a'.repeat(64),
            confirmExecution: 'SAVE_VIDEOFLOW:iTdos:' + 'a'.repeat(64), configuration: { sharedSecret: secret } });
        assert.notEqual(saved.isError, true);
        assert.equal(calls.length, 2);
        assert.equal(calls[1].configuration.sharedSecret, secret);
        assert.doesNotMatch(JSON.stringify(saved), /fixture-secret/);
        const savedBoundary = await call({ action: 'Save', expectedRevision: 'a'.repeat(64),
            confirmExecution: 'SAVE_VIDEOFLOW:itdos:' + 'a'.repeat(64), configuration: { sharedSecret: 's'.repeat(256) } });
        assert.notEqual(savedBoundary.isError, true);
        assert.equal(calls.length, 3);
        const deniedBoundary = await call({ action: 'Save', expectedRevision: 'a'.repeat(64),
            confirmExecution: 'SAVE_VIDEOFLOW:itdos:' + 'a'.repeat(64), configuration: { sharedSecret: 's'.repeat(257) } });
        assert.equal(deniedBoundary.isError, true);
        assert.equal(calls.length, 3);
        assert.equal((await call({ action: 'Save', expectedRevision: 'a'.repeat(64),
            confirmExecution: 'SAVE_VIDEOFLOW:itdos:' + 'a'.repeat(64), configuration: { OsClient: 'other' } })).isError, true);
        backend.manageSaasVideoFlow = async () => { throw Error(secret); };
        const failed = await call({ action: 'Inspect' });
        assert.equal(failed.isError, true);
        assert.doesNotMatch(JSON.stringify(failed), /fixture-secret/);
    }
    finally {
        await client.close();
        await server.close();
    }
});
test('credential request stays on the fixed endpoint and never redirects or replays an uncertain save', async () => {
    let requests = 0;
    let observed;
    const server = http.createServer(async (request, response) => {
        requests++;
        const chunks = [];
        for await (const chunk of request)
            chunks.push(Buffer.from(chunk));
        observed = { url: request.url, headers: request.headers, body: JSON.parse(Buffer.concat(chunks).toString()) };
        response.writeHead(307, { Location: '/must-not-receive-secret' });
        response.end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const client = new HttpMicroiClient({ apiBaseUrl: 'http://127.0.0.1:' + address.port, username: '', password: '',
        osClient: 'fixture', osClientType: 'Product', osClientNetwork: 'Internal', token: 'fixture-session' });
    try {
        await assert.rejects(client.manageSaasVideoFlow({ action: 'Save', expectedRevision: 'a'.repeat(64),
            confirmExecution: 'SAVE_VIDEOFLOW:fixture:' + 'a'.repeat(64), configuration: { sharedSecret: 'fixture-secret-12345678901234567890' } }));
        assert.equal(requests, 1);
        assert.equal(observed.url, '/api/V8Engine/ManageSaasVideoFlow');
        assert.equal(observed.headers.osclient, 'fixture');
        assert.equal(observed.headers.osclienttype, 'Product');
        assert.equal(observed.headers.osclientnetwork, 'Internal');
        assert.equal(observed.body.OsClient, undefined);
    }
    finally {
        client.destroy();
        server.closeAllConnections();
        await new Promise(resolve => server.close(() => resolve()));
    }
});
//# sourceMappingURL=saas-videoflow-tools.test.js.map