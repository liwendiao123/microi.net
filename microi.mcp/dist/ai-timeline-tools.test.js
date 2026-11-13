import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';
test('CPU timeline actions require original RequestId and whitelist nested native references', async () => {
    const calls = [];
    const server = createMcpServer({ runAiRuntime: async (action, payload) => { calls.push({ action, payload }); return { Code: 2, Data: { TaskId: 'original' } }; } }, { osClient: 'tenant', apiBaseUrl: 'https://microi.test', label: 'CPU test', codexMode: true });
    const client = new Client({ name: 'timeline', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const call = (params) => client.callTool({ name: 'microi_codex', arguments: { action: 'microi_ai', params } });
    try {
        assert.match(JSON.stringify(await call({ action: 'Capabilities' })), /cpuTimeline/);
        await call({ action: 'QueueTimelineExport', payload: { RequestId: 'stable', Clips: [{}] }, confirmExecution: 'QueueTimelineExport' });
        await call({ action: 'InspectTimelineSource', payload: { RequestId: 'stable' }, confirmExecution: 'InspectTimelineSource' });
        assert.equal(calls.length, 0);
        const source = { NativeTaskId: 'a'.repeat(32), OutputIndex: 0, ExpectedSha256: 'b'.repeat(64) };
        await call({ action: 'InspectTimelineSource', payload: { RequestId: 'stable', Source: { ...source, FilePath: '/etc/passwd', OwnerId: 'other', Url: 'http://evil' }, OwnerId: 'forged' }, confirmExecution: 'stable' });
        await call({ action: 'QueueTimelineExport', payload: { RequestId: 'export', Preset: 'landscape720', Clips: [{ ...source, InMs: 0, OutMs: 5000, Endpoint: 'http://evil', OwnerId: 'other' }], AudioReferences: [{ ...source, ClipIndex: 0, InMs: 0, OutMs: 4000, GainDb: -3, Mode: 'mix', Url: 'http://evil', OwnerId: 'other', Filter: 'unsafe' }], Workflow: {} }, confirmExecution: 'export' });
        await call({ action: 'GetTimelineExportCapabilities', payload: { Endpoint: 'evil' } });
        await call({ action: 'GetTimelineExportTask', payload: { TaskId: 'original', OwnerId: 'other' } });
        assert.deepEqual(calls, [{ action: 'InspectTimelineSource', payload: { RequestId: 'stable', Source: source } },
            { action: 'QueueTimelineExport', payload: { RequestId: 'export', Preset: 'landscape720', Clips: [{ ...source, InMs: 0, OutMs: 5000 }], AudioReferences: [{ ...source, ClipIndex: 0, InMs: 0, OutMs: 4000, GainDb: -3, Mode: 'mix' }] } },
            { action: 'GetTimelineExportCapabilities', payload: {} }, { action: 'GetTimelineExportTask', payload: { TaskId: 'original' } }]);
    }
    finally {
        await client.close();
        await server.close();
    }
});
test('uncertain CPU queue submission returns unknown without a transport retry', async () => {
    let count = 0;
    const server = createMcpServer({ runAiRuntime: async () => { count++; throw Error('lost'); } }, { osClient: 'tenant', apiBaseUrl: 'https://microi.test', label: 'CPU test', codexMode: true });
    const client = new Client({ name: 'timeline-unknown', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
        const result = await client.callTool({ name: 'microi_codex', arguments: { action: 'microi_ai', params: { action: 'QueueTimelineExport', payload: { RequestId: 'same', Clips: [{}] }, confirmExecution: 'same' } } });
        assert.equal(count, 1);
        assert.equal(result.isError, true);
        assert.match(JSON.stringify(result), /unknown/);
    }
    finally {
        await client.close();
        await server.close();
    }
});
test('private audio inspection and music tracks preserve only authoritative identities and original confirmation', async () => {
    const calls = [];
    const server = createMcpServer({ runAiRuntime: async (action, payload) => { calls.push({ action, payload }); return { Code: 2 }; } }, { osClient: 'tenant', apiBaseUrl: 'https://microi.test', label: 'private-audio', codexMode: true });
    const client = new Client({ name: 'private-audio', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const call = (params) => client.callTool({ name: 'microi_codex', arguments: { action: 'microi_ai', params } });
    const source = { FormEngineKey: 'asset', FormDataId: 'row', FieldId: 'field', SysMenuId: 'menu', AttachmentId: 'attachment', UploadProof: 'transient-proof' };
    const track = { AssetReceiptTaskId: 'a'.repeat(32), ExpectedSha256: 'b'.repeat(64), StartMs: 0, InMs: 0, OutMs: 15000, GainDb: -18 };
    try {
        await call({ action: 'InspectPrivateAudioAsset', payload: { RequestId: 'inspect', Source: source }, confirmExecution: 'InspectPrivateAudioAsset' });
        assert.equal(calls.length, 0);
        await call({ action: 'InspectPrivateAudioAsset', payload: { RequestId: 'inspect', ExpectedSha256: 'b'.repeat(64), Source: { ...source, Path: '/etc/passwd', Url: 'http://evil', OwnerId: 'other' } }, confirmExecution: 'inspect' });
        const clip = { NativeTaskId: 'c'.repeat(32), OutputIndex: 0, ExpectedSha256: 'd'.repeat(64), InMs: 0, OutMs: 5000 };
        await call({ action: 'QueueTimelineExport', payload: { RequestId: 'mix', Preset: 'landscape720', Clips: [clip], AudioReferences: [], AssetAudioTracks: [{ ...track, Filter: 'unsafe', Path: 'bad' }] }, confirmExecution: 'mix' });
        assert.deepEqual(calls, [{ action: 'InspectPrivateAudioAsset', payload: { RequestId: 'inspect', ExpectedSha256: 'b'.repeat(64), Source: source } },
            { action: 'QueueTimelineExport', payload: { RequestId: 'mix', Preset: 'landscape720', Clips: [clip], AudioReferences: [], AssetAudioTracks: [track] } }]);
    }
    finally {
        await client.close();
        await server.close();
    }
});
//# sourceMappingURL=ai-timeline-tools.test.js.map