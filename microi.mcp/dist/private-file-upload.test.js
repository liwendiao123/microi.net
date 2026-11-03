import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';
import { MicroiClient } from './microi-client.js';
import { planPrivateFileUpload, validatePrivateUploadReceipt, PRIVATE_UPLOAD_CHUNK_BYTES, privateUploadCheckpointPath, writePrivateUploadCheckpoint } from './private-file-upload.js';
function owned() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-private-file-test-'));
    return { dir, file: path.join(dir, 'original.mp4'), close: () => fs.rmSync(dir, { recursive: true }) };
}
test('checkpoint fsync failure preserves previous acknowledgement and deletes only its temporary file', t => {
    const f = owned();
    const file = path.join(f.dir, 'receipt.json');
    try {
        fs.writeFileSync(file, '{"previous":true}');
        t.mock.method(fs, 'fsyncSync', () => { throw Object.assign(Error('fixture disk failure'), { code: 'EIO' }); });
        assert.throws(() => writePrivateUploadCheckpoint(file, { replacement: true }), /fixture disk failure/);
        assert.equal(fs.readFileSync(file, 'utf8'), '{"previous":true}');
        assert.deepEqual(fs.readdirSync(f.dir), ['receipt.json']);
    }
    finally {
        t.mock.restoreAll();
        f.close();
    }
});
test('stream planning hashes raw original bytes and exact 16MiB boundaries with bounded buffers', async () => {
    const f = owned();
    try {
        const bytes = Buffer.alloc(PRIVATE_UPLOAD_CHUNK_BYTES + 17, 67);
        fs.writeFileSync(f.file, bytes);
        const result = await planPrivateFileUpload(f.file);
        assert.equal(result.Sha256, crypto.createHash('sha256').update(bytes).digest('hex'));
        assert.deepEqual(result.PartSha256, [bytes.subarray(0, PRIVATE_UPLOAD_CHUNK_BYTES), bytes.subarray(PRIVATE_UPLOAD_CHUNK_BYTES)]
            .map(b => crypto.createHash('sha256').update(b).digest('hex')));
        await assert.rejects(planPrivateFileUpload(f.file, 100), /SizeInvalid/);
        await assert.rejects(planPrivateFileUpload(f.dir), /FileOrSizeInvalid/);
    }
    finally {
        f.close();
    }
});
for (const target of ['BackupPrivate', 'BackupPublic'])
    test(`${target}: client sends LOCAL raw bytes, resumes and pins storage; public URL requires probe`, async () => {
        const f = owned();
        const raw = Buffer.from('customer-private-recording\x00raw\xff');
        fs.writeFileSync(f.file, raw);
        const plan = await planPrivateFileUpload(f.file);
        let bytesReceived = Buffer.alloc(0);
        let complete = false;
        let uploads = 0;
        let controls = 0;
        let initiates = 0;
        let probeAllowed = false;
        const session = 'fup1-' + 'a'.repeat(40);
        const binding = 'b'.repeat(64);
        const requestId = 'private-unit-' + crypto.randomUUID();
        const intent = target === 'BackupPublic' ? { publishPublic: true } : {};
        const receipt = () => ({ Protocol: 'PrivateFileUpload/1', SessionId: session, StorageBindingHash: binding,
            Target: target, Private: target !== 'BackupPublic', StagingPrivate: true, PublishPublic: target === 'BackupPublic',
            FileName: plan.FileName, TotalSize: plan.TotalSize, Sha256: plan.Sha256,
            ChunkSize: PRIVATE_UPLOAD_CHUNK_BYTES, TotalParts: 1, Status: complete ? 'Completed' : 'Uploading',
            Parts: uploads ? [{ Number: 1, Size: raw.length, Sha256: plan.Sha256 }] : [],
            ...(complete ? { VerifiedSize: raw.length, VerifiedSha256: plan.Sha256 } : {}) });
        const server = http.createServer(async (req, res) => {
            try {
                const chunks = [];
                for await (const b of req)
                    chunks.push(Buffer.from(b));
                const body = Buffer.concat(chunks);
                assert.equal(req.headers.osclient, 'iTdos');
                const url = new URL(req.url || '/', 'http://localhost');
                let result;
                let code = 1;
                if (url.pathname.endsWith('/UploadPrivateFilePart')) {
                    uploads++;
                    assert.equal(req.headers['content-type'], 'application/octet-stream');
                    assert.equal(req.headers['content-length'], String(raw.length));
                    assert.deepEqual(body, raw);
                    bytesReceived = body;
                    assert.equal(url.searchParams.get('target'), target);
                    assert.equal(url.searchParams.get('storageBindingHash'), binding);
                    result = { SessionId: session, Number: 1, Size: raw.length, Sha256: plan.Sha256 };
                }
                else {
                    controls++;
                    const input = JSON.parse(body.toString());
                    assert.equal('localFilePath' in input, false);
                    assert.equal('SourcePath' in input, false);
                    assert.equal(body.includes(Buffer.from(f.file)), false);
                    if (input.Action === 'Initiate' && ++initiates > 1)
                        assert.equal(input.ExpectedStorageBindingHash, binding);
                    if (input.Action === 'Initiate' && target === 'BackupPublic')
                        assert.equal(input.PublishPublic, true);
                    if (input.Action === 'Complete')
                        complete = true;
                    result = receipt();
                    if (input.Action === 'Capabilities')
                        result = { PublicObjectPublicationProtocol: 'ExplicitPublicObjectRead/1' };
                    if (input.Action === 'Verify')
                        result = { ...receipt(), ReadbackVerifiedNow: true };
                    if (input.Action === 'PublishPublic') {
                        assert.equal(input.PublishPublic, true);
                        code = probeAllowed ? 1 : 0;
                        result = { ...receipt(), ReadbackVerifiedNow: true, PublicReadbackVerified: probeAllowed,
                            ...(probeAllowed ? { PublicUrl: 'https://backup.example.test/bucket/final.mp4', PublicReadbackBytes: raw.length,
                                PublicReadbackSha256: plan.PartSha256[0], PublicReadbackScope: 'AnonymousHeadAndFirstPartRange' } : { PublicReadbackError: 'fixture not public' }) };
                    }
                }
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ Code: code, Data: result, Msg: '' }));
            }
            catch (e) {
                res.writeHead(500);
                res.end(String(e));
            }
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const address = server.address();
        assert.ok(address && typeof address !== 'string');
        const base = `http://127.0.0.1:${address.port}`;
        const identity = crypto.createHash('sha256').update(`${base}\niTdos\nunit\n${target}\n${requestId}`).digest('hex');
        const checkpoint = privateUploadCheckpointPath(identity);
        try {
            const make = () => new MicroiClient({ apiBaseUrl: base, username: 'unit', password: '', osClient: 'iTdos', token: 'unit-private-token' });
            if (target === 'BackupPublic')
                await assert.rejects(make().uploadPrivateFileStream({ localFilePath: f.file, target, requestId }), /PublicIntentRequired/);
            assert.equal(controls, 0);
            const first = await make().uploadPrivateFileStream({ localFilePath: f.file, target, requestId, ...intent });
            assert.equal(first.Code, target === 'BackupPublic' ? 0 : 1);
            assert.equal(uploads, 1);
            assert.deepEqual(bytesReceived, raw);
            if (target === 'BackupPublic') {
                const completed = first.Data;
                assert.equal(completed.Status, 'Completed');
                assert.equal(completed.PublicUrl, undefined);
            }
            probeAllowed = true;
            const second = await make().uploadPrivateFileStream({ localFilePath: f.file, target, requestId, ...intent });
            assert.equal(second.Code, 1);
            assert.equal(uploads, 1);
            await assert.rejects(make().uploadPrivateFileStream({ localFilePath: f.file, target, requestId, ...intent, expectedStorageBindingHash: 'c'.repeat(64) }), /BindingChanged/);
            fs.writeFileSync(f.file, 'changed original');
            await assert.rejects(make().uploadPrivateFileStream({ localFilePath: f.file, target, requestId, ...intent }), /RequestConflict/);
        }
        finally {
            server.closeAllConnections();
            await new Promise(resolve => server.close(() => resolve()));
            if (fs.existsSync(checkpoint))
                fs.unlinkSync(checkpoint);
            f.close();
        }
    });
test('public streaming refuses an old backend before any upload or session mutation', async () => {
    const f = owned();
    fs.writeFileSync(f.file, 'explicit-public-original');
    const actions = [];
    const client = new MicroiClient({ apiBaseUrl: 'https://not-contacted.example.test', username: 'unit', password: '', osClient: 'itdos', token: 'fixture-token' });
    client.privateFileUploadControl = async (input) => { actions.push(String(input.Action)); return { Code: 1, Msg: '', Data: { Protocol: 'PrivateFileUpload/1' } }; };
    try {
        await assert.rejects(client.uploadPrivateFileStream({ localFilePath: f.file, target: 'BackupPublic', publishPublic: true,
            requestId: 'old-backend-' + crypto.randomUUID() }), /PublicPublicationBackendUpgradeRequired/);
        assert.deepEqual(actions, ['Capabilities']);
    }
    finally {
        f.close();
    }
});
test('server receipt never substitutes a public bucket, wrong target or wrong byte hash', () => {
    const plan = { FileName: 'x.mp4', TotalSize: 1, Sha256: 'a'.repeat(64), PartSha256: ['a'.repeat(64)] };
    assert.throws(() => validatePrivateUploadReceipt({ Private: false }, plan, 'BackupPrivate'), /ReceiptMismatch/);
    assert.throws(() => validatePrivateUploadReceipt({ Private: true, Target: 'Primary' }, plan, 'BackupPrivate'), /ReceiptMismatch/);
});
test('MCP tool discovery keeps private default and public upload/complete requires explicit public intent', async () => {
    const calls = [];
    const backend = {
        uploadPrivateFileStream: async (input) => { calls.push(input); return { Code: 1, Data: { fixture: true } }; },
        privateFileUploadControl: async (input) => { calls.push(input); return { Code: 1, Data: { fixture: true } }; },
    };
    const server = createMcpServer(backend, { osClient: 'itdos', apiBaseUrl: 'https://api.example.test', label: 'public import test' });
    const client = new Client({ name: 'file-stream-contract', version: '1.0.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const call = async (name, args) => {
        const result = await client.callTool({ name, arguments: args });
        const text = result.content.find(item => item.type === 'text');
        assert.ok(text && text.type === 'text');
        return JSON.parse(text.text);
    };
    try {
        const tool = (await client.listTools()).tools.find(item => item.name === 'microi_upload_file_stream');
        assert.ok(tool);
        assert.equal(tool.inputSchema.properties.target.default, 'Primary');
        const base = { localFilePath: '/does/not/exist.mp4', target: 'BackupPublic', requestId: 'public-intent-fixture' };
        assert.equal((await call(tool.name, { ...base, confirmExecution: base.requestId })).dryRun, true);
        assert.equal((await call(tool.name, { ...base, confirmExecution: 'PUBLIC:' + base.requestId })).dryRun, true);
        assert.equal((await call(tool.name, { ...base, publishPublic: true, confirmExecution: base.requestId })).dryRun, true);
        assert.equal(calls.length, 0);
        assert.equal((await call(tool.name, { ...base, publishPublic: true, confirmExecution: 'PUBLIC:' + base.requestId })).Code, 1);
        assert.equal(calls.length, 1);
        const sessionId = 'fup1-' + 'a'.repeat(40);
        const management = {
            target: 'BackupPublic', sessionId, storageBindingHash: 'b'.repeat(64), action: 'Complete',
        };
        assert.equal((await call('microi_manage_file_stream_upload', { ...management, confirmExecution: sessionId })).dryRun, true);
        assert.equal(calls.length, 1);
        assert.equal((await call('microi_manage_file_stream_upload', { ...management, confirmExecution: 'PUBLIC:' + sessionId })).Code, 1);
        assert.equal((await call('microi_manage_file_stream_upload', { ...management, action: 'ProbePublic' })).Code, 1);
        assert.equal(calls.length, 3);
        const publication = { ...management, action: 'PublishPublic' };
        assert.equal((await call('microi_manage_file_stream_upload', { ...publication, confirmExecution: 'PUBLIC:' + sessionId })).dryRun, true);
        assert.equal((await call('microi_manage_file_stream_upload', { ...publication, publishPublic: true, confirmExecution: sessionId })).dryRun, true);
        assert.equal((await call('microi_manage_file_stream_upload', { ...publication, target: 'BackupPrivate', publishPublic: true, confirmExecution: 'PUBLIC:' + sessionId })).dryRun, true);
        assert.equal(calls.length, 3);
        assert.equal((await call('microi_manage_file_stream_upload', { ...publication, publishPublic: true, confirmExecution: 'PUBLIC:' + sessionId })).Code, 1);
        assert.deepEqual(calls.at(-1), { Action: 'PublishPublic', Target: 'BackupPublic', SessionId: sessionId, StorageBindingHash: 'b'.repeat(64), PublishPublic: true });
    }
    finally {
        await client.close();
        await server.close();
    }
});
//# sourceMappingURL=private-file-upload.test.js.map