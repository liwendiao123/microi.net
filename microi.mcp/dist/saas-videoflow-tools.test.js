import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { MicroiClient as HttpMicroiClient } from './microi-client.js';
import { createMcpServer } from './server.js';
import http from 'node:http';
test('CPU director concurrency uses the existing audited SaaS CAS and accepts only the bounded integer field', async () => {
    const calls = [];
    const backend = { manageSaasVideoFlow: async (input) => {
            calls.push(input);
            return { Code: 1, Data: { CpuConcurrency: input.configuration?.cpuConcurrency ?? 1 } };
        } };
    const server = createMcpServer(backend, { label: 'test', osClient: 'itdos',
        apiBaseUrl: 'https://test.invalid', codexMode: true });
    const client = new Client({ name: 'cpu-director-concurrency', version: '1' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    const save = (configuration) => client.callTool({ name: 'microi_codex', arguments: {
            action: 'microi_manage_saas_videoflow', params: { action: 'Save', expectedRevision: 'a'.repeat(64),
                confirmExecution: 'SAVE_VIDEOFLOW:itdos:' + 'a'.repeat(64), configuration },
        } });
    try {
        for (const cpuConcurrency of [1, 2, 4]) {
            const result = await save({ cpuConcurrency });
            assert.notEqual(result.isError, true);
            assert.deepEqual(calls.at(-1).configuration, { cpuConcurrency });
            const content = result.content;
            assert.equal(JSON.parse(content.find(row => row.type === 'text').text).Data.CpuConcurrency, cpuConcurrency);
        }
        const accepted = calls.length;
        for (const cpuConcurrency of [0, -1, 5, 1000, 1.5, '2', true, null]) {
            assert.equal((await save({ cpuConcurrency })).isError, true);
            assert.equal(calls.length, accepted);
        }
        assert.equal((await save({ cpuConcurrency: 2, cpuEndpoint: 'http://caller/v1' })).isError, true);
        assert.equal(calls.length, accepted);
        assert.notEqual((await save({ timeoutSeconds: 180 })).isError, true);
        assert.equal(Object.hasOwn(calls.at(-1).configuration, 'cpuConcurrency'), false);
    }
    finally {
        await client.close();
        await server.close();
    }
});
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
test('VideoFlow director catalog accepts configured rows and preserves legacy partial configuration', async () => {
    const calls = [];
    const backend = { manageSaasVideoFlow: async (input) => {
            calls.push(input);
            return { Code: 1, Data: {} };
        } };
    const server = createMcpServer(backend, { label: 'test', osClient: 'itdos',
        apiBaseUrl: 'https://test.invalid', codexMode: true });
    const client = new Client({ name: 'saas-videoflow-catalog-test', version: '1' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    const save = (configuration) => client.callTool({ name: 'microi_codex',
        arguments: { action: 'microi_manage_saas_videoflow', params: { action: 'Save', expectedRevision: 'a'.repeat(64),
                confirmExecution: 'SAVE_VIDEOFLOW:itdos:' + 'a'.repeat(64), configuration } } });
    const row = { Alias: 'director:local-qwen', ModelId: 'local-model', Label: '本地千问',
        ContextWindow: 16384, MaxOutputTokens: 2048 };
    try {
        assert.notEqual((await save({ models: [row] })).isError, true);
        assert.deepEqual(calls[0].configuration, { models: [row] });
        const models = Array.from({ length: 16 }, (_, index) => ({ ...row, Alias: `director:model-${index}`,
            ModelId: `model-${index}` }));
        assert.notEqual((await save({ models })).isError, true);
        assert.deepEqual(calls[1].configuration.models, models);
        for (const configuration of [{ modelId: 'legacy-model' }, { timeoutSeconds: 180 }, { enabled: false }]) {
            assert.notEqual((await save(configuration)).isError, true);
            assert.deepEqual(calls.at(-1).configuration, configuration);
            assert.equal(Object.hasOwn(calls.at(-1).configuration, 'models'), false);
        }
        assert.equal(calls.length, 5);
        assert.notEqual((await save({ models: [] })).isError, true);
        assert.deepEqual(calls.at(-1).configuration, { models: [] });
        const boundaries = [
            { ...row, Alias: 'director:0_model', ContextWindow: 2048, MaxOutputTokens: 128 },
            { ...row, Alias: 'director:' + 'a'.repeat(48), ModelId: 'M'.repeat(50), Label: '文'.repeat(80),
                ContextWindow: 262144, MaxOutputTokens: 32768 },
        ];
        assert.notEqual((await save({ models: boundaries })).isError, true);
        assert.deepEqual(calls.at(-1).configuration.models, boundaries);
        const accepted = calls.length;
        const { Label: _label, ...missingLabel } = row;
        const invalidModels = [
            null, {}, '[]', [null], [missingLabel],
            [...models, { ...row, Alias: 'director:model-16', ModelId: 'model-16' }],
            [row, { ...row, ModelId: 'other-model' }],
            [row, { ...row, Alias: 'director:other' }],
            [row, { ...row, Alias: 'director:other', ModelId: 'LOCAL-MODEL' }],
            ...['director', 'director:', 'director:Qwen', 'director:-qwen', 'director:a.b', 'director:qwen\n',
                'director:' + 'a'.repeat(49), 'arbitrary-model'].map(Alias => [{ ...row, Alias }]),
            ...['', ' ', ' bad-id', 'bad-id ', 'bad.id', 'bad/id', 'bad-id\n', 'a'.repeat(51)]
                .map(ModelId => [{ ...row, ModelId }]),
            ...['', ' ', ' padded', 'padded ', '\u3000label', 'label\u202f', 'bad\nlabel', 'bad\u0085label', 'a'.repeat(81)]
                .map(Label => [{ ...row, Label }]),
            ...[2047, 262145, 16384.5, '16384', null].map(ContextWindow => [{ ...row, ContextWindow }]),
            ...[127, 32769, 2048.5, '2048', null, 16384].map(MaxOutputTokens => [{ ...row, MaxOutputTokens }]),
            [{ ...row, ContextWindow: 2048, MaxOutputTokens: 2049 }],
            [{ ...row, Endpoint: 'https://arbitrary.invalid' }],
            [{ ...row, ApiKey: 'untrusted-key' }],
            [{ alias: row.Alias, ModelId: row.ModelId, Label: row.Label,
                    ContextWindow: row.ContextWindow, MaxOutputTokens: row.MaxOutputTokens }],
        ];
        for (const invalid of invalidModels) {
            assert.equal((await save({ models: invalid })).isError, true, JSON.stringify(invalid));
            assert.equal(calls.length, accepted, 'invalid catalog must fail before backend invocation');
        }
    }
    finally {
        await client.close();
        await server.close();
    }
});
test('VideoFlow catalog response projects only audited row fields and drops nested credentials', async () => {
    const row = { Alias: 'director:local-qwen', ModelId: 'local-model', Label: '本地千问',
        ContextWindow: 16384, MaxOutputTokens: 2048 };
    const secret = 'catalog-private-credential-must-not-return';
    let responseModels = [{ ...row, ApiKey: secret, Endpoint: 'https://private.invalid/' + secret,
            Configuration: { sharedSecret: secret } }];
    const backend = { manageSaasVideoFlow: async () => ({ Code: 1, Msg: secret,
            Data: { Models: responseModels, SharedSecret: secret, SecretValuesReturned: false } }) };
    const server = createMcpServer(backend, { label: 'test', osClient: 'itdos',
        apiBaseUrl: 'https://test.invalid', codexMode: true });
    const client = new Client({ name: 'saas-videoflow-projection-test', version: '1' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    const inspect = () => client.callTool({ name: 'microi_codex',
        arguments: { action: 'microi_manage_saas_videoflow', params: { action: 'Inspect' } } });
    const data = (result) => {
        const content = result.content;
        return JSON.parse(content.find(item => item.type === 'text').text).Data;
    };
    try {
        const result = await inspect();
        assert.notEqual(result.isError, true);
        assert.deepEqual(data(result).Models, [row]);
        assert.doesNotMatch(JSON.stringify(result), /catalog-private|ApiKey|Endpoint|Configuration|SharedSecret/);
        responseModels = [];
        assert.deepEqual(data(await inspect()).Models, []);
        for (const invalid of [{ secret }, [null], [{ ...row, ModelId: { secret } }],
            [{ ...row, Label: { secret } }], [{ ...row, MaxOutputTokens: row.ContextWindow }],
            [row, row], Array.from({ length: 17 }, () => row)]) {
            responseModels = invalid;
            const rejected = await inspect();
            assert.equal(data(rejected).Models, undefined);
            assert.doesNotMatch(JSON.stringify(rejected), /catalog-private|ApiKey|Endpoint|Configuration|SharedSecret/);
        }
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