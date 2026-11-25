import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { localMediaPoolSchema, localMediaProfilePatchSchema, registerSaasLocalMediaTools } from './saas-local-media-tools.js';
function profile() {
    return { Key: 'image-new', Name: '批准图像档位', Kind: 'image', Version: '1', Enabled: false,
        GraphFile: 'approved-v1.api.json', GraphSha256: 'a'.repeat(64), Width: 1024, Height: 1024, Frames: 1,
        ReferenceCount: 0, MinimumFreeVramMiB: 16384, OutputNode: '7', OutputKey: 'images',
        Bindings: [{ Node: '2', Input: 'text', Value: 'Prompt' }] };
}
test('profile patch supports strict new profiles and narrow existing enable toggles', () => {
    assert.equal(localMediaProfilePatchSchema.safeParse(profile()).success, true);
    assert.equal(localMediaProfilePatchSchema.safeParse({ Key: 'existing', Enabled: true }).success, true);
    for (const change of [
        (p) => p.Endpoint = 'http://caller', (p) => p.ApiKey = 'secret',
        (p) => p.GraphFile = '../graph.json', (p) => p.GraphFile = 'a\\graph.json',
        (p) => p.GraphSha256 = 'bad', (p) => p.Width = '1024',
        (p) => p.Key += '\n', (p) => p.GraphFile += '\n',
        (p) => p.GraphSha256 += '\n', (p) => p.Version += '\n',
        (p) => p.Key += '\u2028', (p) => p.GraphFile += '\u2029',
        (p) => p.OutputNode += '\n', (p) => p.Bindings[0].Input += '\n',
        (p) => p.Bindings[0].Value = 'Endpoint', (p) => p.Bindings[0].Input = '../text',
        (p) => p.Bindings.push({ ...p.Bindings[0] }), (p) => p.ReferenceCount = 1,
        (p) => p.Frames = 2, (p) => p.Enabled = 'false', (p) => p.OutputKey = 'audio',
    ]) {
        const candidate = profile();
        change(candidate);
        assert.equal(localMediaProfilePatchSchema.safeParse(candidate).success, false, String(change));
    }
});
test('ComfyUI SaveVideo may return MP4 in the images output array', () => {
    const video = { ...profile(), Key: 'h3-i2v-portrait', Kind: 'video', Width: 720, Height: 1280,
        Frames: 124, ReferenceCount: 1, OutputNode: '14', OutputKey: 'images',
        Bindings: [{ Node: '5', Input: 'prompt', Value: 'Prompt' }, { Node: '15', Input: 'image', Value: 'Reference0' }] };
    assert.equal(localMediaProfilePatchSchema.safeParse(video).success, true);
    assert.equal(localMediaProfilePatchSchema.safeParse({ ...video, OutputKey: 'audio' }).success, false);
    assert.equal(localMediaProfilePatchSchema.safeParse({ ...video, Kind: 'image', Frames: 1, OutputKey: 'videos' }).success, false);
});
function referenceVideoProfile(count) {
    return {
        ...profile(), Key: `ref2va-${count}`, Name: '视频多图参考', Kind: 'video', Frames: 124,
        OutputNode: '14', ReferenceCount: count,
        Bindings: [
            { Node: '5', Input: 'prompt', Value: 'Prompt' },
            ...Array.from({ length: count }, (_, index) => ({ Node: String(20 + index), Input: 'image', Value: `Reference${index}` })),
        ],
    };
}
test('Ref2VA manifest accepts three through nine independently bound image conditions', () => {
    for (let count = 3; count <= 9; count++)
        assert.equal(localMediaProfilePatchSchema.safeParse(referenceVideoProfile(count)).success, true, `count ${count}`);
    assert.equal(localMediaProfilePatchSchema.safeParse(referenceVideoProfile(10)).success, false);
    const stillImage = { ...referenceVideoProfile(3), Kind: 'image', Frames: 1 };
    assert.equal(localMediaProfilePatchSchema.safeParse(stillImage).success, false);
    assert.equal(localMediaProfilePatchSchema.safeParse({
        ...profile(), ReferenceCount: 2,
        Bindings: [...profile().Bindings, ...referenceVideoProfile(2).Bindings.slice(1)],
    }).success, true);
    for (const change of [
        (p) => p.Bindings.pop(),
        (p) => p.Bindings[3].Value = 'Reference1',
        (p) => p.Bindings[3].Value = 'Reference3',
        (p) => p.Bindings[3].Input = 'text',
        (p) => p.Bindings.push({ Node: '40', Input: 'image', Value: 'Reference2' }),
        (p) => p.Bindings[3].Node = p.Bindings[2].Node,
    ]) {
        const candidate = referenceVideoProfile(3);
        change(candidate);
        assert.equal(localMediaProfilePatchSchema.safeParse(candidate).success, false, String(change));
    }
    assert.equal(localMediaProfilePatchSchema.safeParse({
        ...referenceVideoProfile(3), AudioReferenceCount: 1, AudioDurationLimitMs: 5000,
        Bindings: [...referenceVideoProfile(3).Bindings, { Node: '40', Input: 'audio', Value: 'AudioReference' }],
    }).success, false);
});
test('real MCP transport forwards a nine-image Plan and blocks an invalid Plan before calling upstream', async () => {
    const calls = [];
    await withLocalMediaTool(async (input) => {
        calls.push(input);
        return { Code: 1, Data: { Protocol: 'SaasLocalMediaConfiguration/2', ProfilesContract: 'SaasLocalMediaProfiles/1',
                PlanOnly: true, ProviderRequestsMade: false } };
    }, async (call) => {
        const args = (profile) => ({
            action: 'Plan', expectedRevision: 'a'.repeat(64), configuration: { profiles: [profile] },
        });
        const candidate = referenceVideoProfile(9);
        assert.notEqual((await call(args(candidate))).isError, true);
        assert.equal(calls.length, 1);
        assert.deepEqual(calls[0].configuration.profiles[0], candidate);
        assert.equal((await call(args(referenceVideoProfile(10)))).isError, true);
        assert.equal(calls.length, 1);
    });
});
function pool() {
    return { Protocol: 'AiLocalMediaPool/2', ResourceFingerprint: 'a'.repeat(64),
        ImageConcurrency: 2, VideoConcurrency: 2, MaximumReservedVramMiB: 64000, MaximumReservedRamBytes: 112 * 2 ** 30,
        MinimumUnreservedVramMiB: 8000, MinimumUnreservedRamBytes: 8 * 2 ** 30,
        HostGrowthReserveBytes: 32 * 2 ** 30, HostGrowthMeasurementSha256: 'e'.repeat(64), MaximumObservationAgeMs: 1000,
        Workers: ['image-1', 'image-2', 'video-1', 'video-2'].map((Id, index) => ({ Id, Kind: Id.split('-')[0], Enabled: true,
            InstanceId: String(index).repeat(64), Endpoint: `http://microi-${Id}:8188/`, RuntimeFingerprint: 'b'.repeat(64) })),
        Approvals: ['image', 'video'].map(Kind => ({ Kind, ProfileKey: `${Kind}-fixture`, ProfileVersion: '1',
            GraphSha256: 'c'.repeat(64), RuntimeFingerprint: 'b'.repeat(64), MeasurementSha256: 'd'.repeat(64),
            ReservedVramMiB: 6000, ReservedRamBytes: 16 * 2 ** 30, MeasuredImageConcurrency: 2, MeasuredVideoConcurrency: 2 })) };
}
test('media pool schema fixes categories and validates measured resources, endpoints and host growth', () => {
    assert.equal(localMediaPoolSchema.safeParse(pool()).success, true);
    assert.equal(localMediaPoolSchema.safeParse(stagedPool()).success, false, 'production pool schema must keep requiring measured approval');
    const changes = [
        p => p.ImageConcurrency = 3, p => p.VideoConcurrency = '2',
        p => p.Workers[0].Endpoint = 'http://user:secret@worker/',
        p => p.Workers[0].Endpoint = 'http://worker/?token=secret',
        p => p.Workers[1].Id = 'image-1', p => p.Workers[0].Kind = 'video',
        p => p.Workers[1].Endpoint = p.Workers[0].Endpoint, p => p.Workers[1].Enabled = false,
        p => p.Workers[0].ApiKey = 'secret', p => p.Approvals[0].MeasuredImageConcurrency = 0,
        p => p.Approvals[0].ReservedRamBytes = p.MaximumReservedRamBytes + 1,
        p => delete p.HostGrowthReserveBytes, p => p.HostGrowthReserveBytes = -1,
        p => delete p.HostGrowthMeasurementSha256, p => p.Endpoint = 'http://caller/',
        p => p.ResourceFingerprint += '\n', p => p.Approvals[0].ProfileKey += '\n',
        p => p.Approvals[0].ProfileVersion += '\n',
    ];
    for (const change of changes) {
        const candidate = pool();
        change(candidate);
        assert.equal(localMediaPoolSchema.safeParse(candidate).success, false, String(change));
    }
});
function stagedPool() {
    return { ...pool(), Approvals: [] };
}
function expandedPool() {
    const candidate = pool();
    candidate.ImageConcurrency = 10;
    candidate.Workers = [...Array.from({ length: 10 }, (_, i) => `image-${i + 1}`), 'video-1', 'video-2']
        .map((Id, index) => ({ Id, Kind: Id.split('-')[0], Enabled: true,
        InstanceId: index.toString(16).repeat(64), Endpoint: `http://microi-${Id}:8188/`, RuntimeFingerprint: 'b'.repeat(64) }));
    candidate.Approvals.forEach(a => a.MeasuredImageConcurrency = 10);
    return candidate;
}
test('expanded image 10 video 2 schema preserves measured limits and exact worker identities', () => {
    assert.equal(localMediaPoolSchema.safeParse(expandedPool()).success, true);
    for (const change of [
        (p) => p.ImageConcurrency = 11, (p) => p.VideoConcurrency = 3,
        (p) => p.Workers[9].Id = 'image-11', (p) => p.Workers[9].Id = 'image-01',
        (p) => p.Workers[9].Id = 'image-0', (p) => p.Workers[9].Enabled = false,
        (p) => p.Approvals[0].MeasuredImageConcurrency = 11,
        (p) => p.Approvals[0].MeasuredVideoConcurrency = 3,
        (p) => p.ImageConcurrency = '10', (p) => p.ImageConcurrency = 10.5,
    ]) {
        const candidate = expandedPool();
        change(candidate);
        assert.equal(localMediaPoolSchema.safeParse(candidate).success, false, String(change));
    }
    const oldApproval = expandedPool();
    oldApproval.Approvals.forEach(a => a.MeasuredImageConcurrency = 2);
    assert.equal(localMediaPoolSchema.safeParse(oldApproval).success, true, 'configuration ceiling does not rewrite the original measured approval');
});
test('expanded pool crosses actual MCP transport and returns all twelve identities without automatic retries', async () => {
    const candidate = expandedPool(), revision = 'a'.repeat(64);
    let calls = 0;
    await withLocalMediaTool(async () => {
        calls++;
        return { Code: 1, Data: { Protocol: 'SaasLocalMediaConfiguration/2', Revision: revision,
                Enabled: false, SchemaVersion: 2, Pool: candidate } };
    }, async (call) => {
        const result = await call({ action: 'Plan', expectedRevision: revision,
            configuration: { enabled: false, schemaVersion: 2, pool: candidate } });
        assert.notEqual(result.isError, true);
        assert.equal(calls, 1);
        const data = JSON.parse(result.content[0].text).Data;
        assert.equal(data.Pool.Workers.length, 12);
        assert.equal(data.Pool.ImageConcurrency, 10);
        assert.equal(data.Pool.VideoConcurrency, 2);
    });
});
// 经过真实 MCP 传输和输入 Schema，避免直接调用 handler 而漏掉首次登记的协议门禁。
async function withLocalMediaTool(backend, run) {
    const server = new McpServer({ name: 'local-media-stage-fixture', version: '1' });
    registerSaasLocalMediaTools(server, { manageSaasLocalMedia: backend }, 'fixture');
    const client = new Client({ name: 'local-media-stage-fixture-client', version: '1' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
        await run(args => client.callTool({ name: 'microi_manage_saas_local_media', arguments: args }));
    }
    finally {
        await client.close();
        await server.close();
    }
}
test('production media pool still rejects empty approvals independently of staged configuration', () => {
    assert.equal(localMediaPoolSchema.safeParse(stagedPool()).success, false);
});
for (const action of ['Plan', 'Save']) {
    test(`explicit disabled V2 ${action} accepts first topology without inventing approvals and returns it safely`, async () => {
        const calls = [];
        const candidate = stagedPool(), revision = 'a'.repeat(64);
        await withLocalMediaTool(async (input) => {
            calls.push(input);
            return { Code: 1, Data: { Protocol: 'SaasLocalMediaConfiguration/2', Revision: revision,
                    Enabled: false, SchemaVersion: 2, Pool: candidate, SecretValuesReturned: false,
                    SharedSecret: 'secret-do-not-return' } };
        }, async (call) => {
            const result = await call({ action, configuration: { enabled: false, schemaVersion: 2, pool: candidate },
                ...(action === 'Save' ? { expectedRevision: revision, confirmExecution: `SAVE_LOCAL_MEDIA:fixture:${revision}` } : {}) });
            assert.notEqual(result.isError, true, `MCP must accept closed V2 ${action}, not reject empty approvals`);
            assert.equal(calls.length, 1);
            assert.deepEqual(calls[0].configuration, { enabled: false, schemaVersion: 2, pool: candidate });
            const response = JSON.parse(result.content[0].text);
            assert.deepEqual(response.Data.Pool, candidate, 'closed V2 pool must remain visible on safe readback');
            assert.equal(response.Data.Enabled, false);
            assert.equal(response.Data.SchemaVersion, 2);
            assert.doesNotMatch(JSON.stringify(result), /secret-do-not-return/);
        });
    });
}
test('empty approvals require explicit disabled V2 and retain all worker budget strictness and CAS boundaries', async () => {
    const calls = [], revision = 'a'.repeat(64);
    await withLocalMediaTool(async (input) => {
        calls.push(input);
        return { Code: 1, Data: { Protocol: 'SaasLocalMediaConfiguration/2' } };
    }, async (call) => {
        const variants = [
            { enabled: true, schemaVersion: 2, pool: stagedPool() },
            { schemaVersion: 2, pool: stagedPool() },
            { enabled: false, schemaVersion: 1, pool: stagedPool() },
            { enabled: false, pool: stagedPool() },
            { enabled: 'false', schemaVersion: 2, pool: stagedPool() },
            { enabled: false, schemaVersion: '2', pool: stagedPool() },
            { enabled: false, schemaVersion: 2, pool: stagedPool(), ApiKey: 'secret' },
        ];
        for (const change of [
            (p) => p.Workers[0].Kind = 'video',
            (p) => p.Workers[0].Endpoint = 'http://user:secret@worker/',
            (p) => p.Workers[0].Endpoint = 'http://worker/?token=secret',
            (p) => p.Workers[1].Id = p.Workers[0].Id,
            (p) => p.Workers[1].Endpoint = p.Workers[0].Endpoint,
            (p) => p.Workers[1].Enabled = false,
            (p) => p.Workers[0].InstanceId += '\n',
            (p) => p.MaximumReservedRamBytes = 0,
            (p) => p.MaximumReservedVramMiB = 0,
            (p) => p.ImageConcurrency = 3,
            (p) => delete p.HostGrowthMeasurementSha256,
            (p) => p.Approvals = [{ ...pool().Approvals[0], ReservedRamBytes: 2 ** 50 }],
        ]) {
            const candidate = stagedPool();
            change(candidate);
            variants.push({ enabled: false, schemaVersion: 2, pool: candidate });
        }
        for (const configuration of variants) {
            for (const action of ['Plan', 'Save']) {
                const result = await call({ action, configuration,
                    ...(action === 'Save' ? { expectedRevision: revision, confirmExecution: `SAVE_LOCAL_MEDIA:fixture:${revision}` } : {}) });
                assert.equal(result.isError, true, JSON.stringify(configuration));
            }
        }
        for (const args of [
            { action: 'Save', configuration: { enabled: false, schemaVersion: 2, pool: stagedPool() } },
            { action: 'Save', expectedRevision: revision, confirmExecution: `SAVE_LOCAL_MEDIA:other:${revision}`,
                configuration: { enabled: false, schemaVersion: 2, pool: stagedPool() } },
        ])
            assert.equal((await call(args)).isError, true);
        assert.equal(calls.length, 0, 'invalid staged configuration must never reach backend');
    });
});
test('readback exposes empty approval topology only for explicit backend disabled V2 and never leaks malformed pool', async () => {
    const responses = [
        { Enabled: false, SchemaVersion: 2, Pool: stagedPool() },
        { Enabled: true, SchemaVersion: 2, Pool: stagedPool() },
        { SchemaVersion: 2, Pool: stagedPool() },
        { Enabled: false, SchemaVersion: 1, Pool: stagedPool() },
        { Enabled: false, Pool: stagedPool() },
        { Enabled: false, SchemaVersion: 2, Pool: { ...stagedPool(), ApiKey: 'secret-pool' } },
    ];
    let index = 0;
    await withLocalMediaTool(async () => ({
        Code: 1, Data: { Protocol: 'SaasLocalMediaConfiguration/2', ...responses[index++] },
    }), async (call) => {
        for (let i = 0; i < responses.length; i++) {
            const result = await call({ action: 'Inspect' });
            assert.notEqual(result.isError, true);
            const data = JSON.parse(result.content[0].text).Data;
            if (i === 0)
                assert.deepEqual(data.Pool, stagedPool());
            else
                assert.equal(Object.hasOwn(data, 'Pool'), false);
            assert.doesNotMatch(JSON.stringify(result), /secret-pool/);
        }
    });
});
test('Inspect Plan Save enforce CAS, sanitize response and never retry uncertain writes', async () => {
    const calls = [];
    let fail = false;
    const backend = { manageSaasLocalMedia: async (input) => {
            calls.push(input);
            if (fail)
                throw Error('secret-upstream-error');
            return { Code: 1, Msg: 'secret-message', Data: { Protocol: 'SaasLocalMediaConfiguration/2', Revision: 'a'.repeat(64),
                    Tenant: 'fixture', Pool: pool(), ProfilesContract: 'SaasLocalMediaProfiles/1', ProfileCount: 2, MaximumProfileCount: 64,
                    Profiles: [profile(), { ...profile(), ApiKey: 'secret-profile' }],
                    SharedSecret: 'secret-do-not-return', Activity: { ActiveClaims: 1,
                        ClaimSchemaReady: true, Secret: 'secret-do-not-return', LegacyPendingOrRunning: 0, PoolPendingOrRunning: 2 } } };
        } };
    const server = new McpServer({ name: 'local-media-fixture', version: '1' });
    registerSaasLocalMediaTools(server, backend, 'fixture');
    const client = new Client({ name: 'local-media-fixture-client', version: '1' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    const call = (args) => client.callTool({ name: 'microi_manage_saas_local_media', arguments: args });
    try {
        const inspected = await call({ action: 'Inspect' });
        assert.notEqual(inspected.isError, true);
        assert.doesNotMatch(JSON.stringify(inspected), /secret-/);
        assert.match(JSON.stringify(inspected), /ClaimSchemaReady/);
        const inspectedData = JSON.parse(inspected.content[0].text);
        assert.equal(inspectedData.Data.Profiles.length, 1);
        assert.equal(inspectedData.Data.ProfileCount, 2);
        assert.equal(inspectedData.Data.MaximumProfileCount, 64);
        for (const args of [
            { action: 'Inspect', configuration: { enabled: false } },
            { action: 'Plan', configuration: { enabled: false }, confirmExecution: 'anything' },
            { action: 'Save', configuration: { enabled: true } },
            { action: 'Save', expectedRevision: 'a'.repeat(64), confirmExecution: 'SAVE_LOCAL_MEDIA:other:' + 'a'.repeat(64),
                configuration: { enabled: true } },
            { action: 'Plan', configuration: { profiles: [profile(), profile()] } },
        ])
            assert.equal((await call(args)).isError, true);
        assert.equal(calls.length, 1);
        assert.notEqual((await call({ action: 'Plan', configuration: { enabled: false, pool: pool() } })).isError, true);
        assert.equal(calls[1].action, 'Plan');
        assert.notEqual((await call({ action: 'Plan', configuration: { profiles: [profile()] } })).isError, true);
        assert.deepEqual(calls[2].configuration.profiles, [profile()]);
        fail = true;
        const result = await call({ action: 'Save', expectedRevision: 'a'.repeat(64),
            confirmExecution: 'SAVE_LOCAL_MEDIA:fixture:' + 'a'.repeat(64), configuration: { enabled: false } });
        assert.equal(result.isError, true);
        assert.equal(calls.length, 4);
        assert.equal(calls.filter(c => c.action === 'Save').length, 1);
        assert.doesNotMatch(JSON.stringify(result), /secret-upstream/);
    }
    finally {
        await client.close();
        await server.close();
    }
});
test('profile validation diagnostic failure preserves only the two bounded fields over actual MCP transport', async () => {
    const revision = 'a'.repeat(64);
    let calls = 0;
    await withLocalMediaTool(async () => {
        calls++;
        return { Code: 0, Msg: 'secret-message', Data: {
                ReasonCode: 'LocalMediaProfileModelProbeUnsupported', Persisted: false, ProfileKey: 'speech-custom',
                UnsupportedLoaderTypes: ['MicroiQwenTTS', 'UnknownModelLoader'],
                Endpoint: 'http://private.invalid/', ApiKey: 'secret-key', RawBody: { private: 'secret-body' },
            } };
    }, async (call) => {
        const result = await call({ action: 'Save', expectedRevision: revision,
            confirmExecution: `SAVE_LOCAL_MEDIA:fixture:${revision}`,
            configuration: { profiles: [{ Key: 'speech-custom', Enabled: true }] } });
        assert.equal(calls, 1, 'a validation failure must never repeat Save');
        assert.equal(result.isError, true);
        assert.deepEqual(JSON.parse(result.content[0].text), { Code: 0, Data: {
                ReasonCode: 'LocalMediaProfileModelProbeUnsupported', Persisted: false, ProfileKey: 'speech-custom',
                UnsupportedLoaderTypes: ['MicroiQwenTTS', 'UnknownModelLoader'],
            } });
        assert.doesNotMatch(JSON.stringify(result), /secret-|private\.invalid/);
    });
});
test('idle VRAM threshold can be planned alone and requires an exact backend receipt', async () => {
    const requests = [];
    let reportedFloor = 69632;
    await withLocalMediaTool(async (input) => {
        requests.push(input);
        return { Code: 1, Data: {
                Protocol: 'SaasLocalMediaConfiguration/2', MinimumIdleFreeVramMiB: reportedFloor,
            } };
    }, async (call) => {
        const valid = { action: 'Plan', configuration: { minimumIdleFreeVramMiB: 69632 } };
        const result = await call(valid);
        assert.equal(JSON.parse(result.content[0].text).Data.MinimumIdleFreeVramMiB, 69632);
        assert.equal((await call({ ...valid, configuration: { ...valid.configuration, enabled: false } })).isError, true);
        assert.equal((await call({ ...valid, configuration: { minimumIdleFreeVramMiB: 8191 } })).isError, true);
        assert.equal(requests.length, 1);
        reportedFloor = 71680;
        assert.equal((await call(valid)).isError, true);
        assert.equal(requests.length, 2);
    });
});
test('profile validation diagnostic rejects unsafe values and caps unique loader types over actual MCP transport', async () => {
    const invalidKeys = ['speech-custom\n', 'speech-custom\u2028', 'http://private.invalid/',
        'p'.repeat(97), 7, null, { private: 'secret-key' }];
    const badTypes = ['Loader0', 'Loader0', 'BadLoader\n', 'BadLoader\u2029', 'http://private.invalid/',
        'Invalid-Type', '1Invalid', 'A'.repeat(97), 7, null, true, { private: 'secret-key' }, ['NestedLoader']];
    const validTypes = Array.from({ length: 20 }, (_, index) => `Loader${index + 1}`);
    const responses = invalidKeys.map(ProfileKey => ({ Code: 0, Data: {
            ReasonCode: 'LocalMediaProfileModelProbeUnsupported', Persisted: false, ProfileKey,
            UnsupportedLoaderTypes: [...badTypes, ...validTypes], Endpoint: 'http://private.invalid/',
            ApiKey: 'secret-key', RawBody: 'secret-body',
        } }));
    let index = 0;
    await withLocalMediaTool(async () => responses[index++], async (call) => {
        for (const ignored of invalidKeys) {
            const result = await call({ action: 'Inspect' });
            assert.equal(result.isError, true);
            assert.deepEqual(JSON.parse(result.content[0].text).Data, {
                ReasonCode: 'LocalMediaProfileModelProbeUnsupported', Persisted: false,
                UnsupportedLoaderTypes: Array.from({ length: 16 }, (_, typeIndex) => `Loader${typeIndex}`),
            });
            assert.doesNotMatch(JSON.stringify(result), /secret-|private\.invalid/);
        }
        assert.equal(index, invalidKeys.length);
    });
    await withLocalMediaTool(async () => ({ Code: 0, Data: {
            ReasonCode: 'LocalMediaProfileValidationFailed', Persisted: false,
            ProfileKey: ['NestedProfile'], UnsupportedLoaderTypes: 'MicroiQwenTTS',
        } }), async (call) => {
        assert.deepEqual(JSON.parse((await call({ action: 'Inspect' })).content[0].text).Data, { ReasonCode: 'LocalMediaProfileValidationFailed', Persisted: false });
    });
});
test('explicit hybrid routing crosses the existing MCP tool and preserves only its fixed policy literal', async () => {
    const revision = 'a'.repeat(64);
    const received = [];
    await withLocalMediaTool(async (input) => {
        received.push(input);
        return { Code: 1, Data: { Protocol: 'SaasLocalMediaConfiguration/2',
                RoutingPolicy: 'MeasuredPoolWithLegacyExclusive/1', SecretValuesReturned: false,
                Activity: { ExclusiveIntent: 1, ActiveClaims: 0, Secret: 'secret-intent' } } };
    }, async (call) => {
        const result = await call({ action: 'Plan', expectedRevision: revision,
            configuration: { routingPolicy: 'MeasuredPoolWithLegacyExclusive/1' } });
        assert.notEqual(result.isError, true);
        assert.equal(received.length, 1);
        const parsed = JSON.parse(result.content[0].text).Data;
        assert.equal(parsed.RoutingPolicy, 'MeasuredPoolWithLegacyExclusive/1');
        assert.deepEqual(parsed.Activity, { ActiveClaims: 0, ExclusiveIntent: 1 });
        assert.equal(parsed.SecretValuesReturned, false);
        assert.doesNotMatch(JSON.stringify(result), /secret-intent/);
    });
});
test('hybrid policy rejects alternate modes endpoints and control characters without invoking the backend', async () => {
    let calls = 0;
    await withLocalMediaTool(async () => { calls++; return { Code: 1 }; }, async (call) => {
        for (const configuration of [
            { routingPolicy: 'MeasuredPoolWithLegacyExclusive/1\n' },
            { routingPolicy: 'MeasuredPoolWithLegacyExclusive/2' },
            { routingPolicy: 'LegacyExclusive' },
            { routingPolicy: 'MeasuredPoolWithLegacyExclusive/1', ExecutionMode: 'LegacyExclusive' },
            { routingPolicy: 'MeasuredPoolWithLegacyExclusive/1', Endpoint: 'http://caller.invalid/' },
            { routingPolicy: 'MeasuredPoolWithLegacyExclusive/1', ResourceId: 'other-gpu' },
        ])
            assert.equal((await call({ action: 'Plan', configuration })).isError, true);
        assert.equal(calls, 0);
    });
});
//# sourceMappingURL=saas-local-media-tools.test.js.map