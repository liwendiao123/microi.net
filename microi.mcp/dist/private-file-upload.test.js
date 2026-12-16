import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';
import { MicroiClient } from './microi-client.js';
import { planPrivateFileUpload, validatePrivateUploadReceipt, validatePublicUploadReadback, PRIVATE_UPLOAD_CHUNK_BYTES, privateUploadCheckpointPath, writePrivateUploadCheckpoint, readPrivateUploadCheckpoint, beginPrivateFileOperation, savePrivateFileOperation, pollPrivateFileOperation, privateFileOperationCheckpoint, validatePrivateFileOperationResponse } from './private-file-upload.js';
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
        uploadPrivateFileStream: async (input) => {
            calls.push(input);
            if (input.requestId === 'legacy-quota')
                return { Code: 0, Msg: 'PrivateUploadDailyQuotaUnavailableOrExceeded' };
            return { Code: 1, Data: { fixture: true } };
        },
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
        assert.match(String(tool.inputSchema.properties.maxBytes.description), /DailyQuotaApplies/);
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
        const legacy = await call(tool.name, { localFilePath: base.localFilePath, requestId: 'legacy-quota', confirmExecution: 'legacy-quota' });
        assert.equal(legacy.Code, 0);
        assert.equal(legacy.Msg, 'PrivateUploadDailyQuotaUnavailableOrExceeded');
        assert.match(legacy.hint, /Redis/);
        assert.match(legacy.hint, /microi_admin_table_data/);
        assert.equal(calls.length, 5);
    }
    finally {
        await client.close();
        await server.close();
    }
});
const asyncScope = { ApiBase: 'https://not-contacted.example.test', OsClient: 'itdos',
    OwnerId: 'actual-token-owner', Operation: 'Verify', Target: 'BackupPrivate',
    SessionId: 'fup1-' + 'd'.repeat(40), StorageBindingHash: 'e'.repeat(64) };
function operationMeta(journal, status = 'Running') {
    return { OperationProtocol: 'PrivateFileOperation/1', TaskId: journal.TaskId || 'f'.repeat(32), TaskStatus: status,
        OwnerId: journal.OwnerId, RequestId: journal.RequestId, Operation: journal.Operation, Target: journal.Target,
        SessionId: journal.SessionId, StorageBindingHash: journal.StorageBindingHash, PollAfterMs: 1500 };
}
function operationDone(journal, value = { verified: true }) {
    return { Code: 1, Data: value, Msg: '', DataAppend: { Operation: operationMeta(journal, 'Succeeded') } };
}
function clock() { let value = 0; return { now: () => value, wait: async (ms) => { value += ms; } }; }
function removeOwnOperationFiles(file) {
    for (const entry of fs.readdirSync(path.dirname(file)))
        if (entry === path.basename(file) || entry.startsWith(path.basename(file) + '.'))
            fs.unlinkSync(path.join(path.dirname(file), entry));
}
test('async lost Queue response reuses durable RequestId, then only Get; a new Verify never reuses an old proof', async () => {
    const f = owned();
    const file = path.join(f.dir, 'operation.json');
    const calls = [];
    try {
        const journal = beginPrivateFileOperation(file, asyncScope);
        const timer = clock();
        let validated = 0;
        const result = await pollPrivateFileOperation({ journal, ...timer, persist: value => savePrivateFileOperation(file, value),
            validate: () => { validated++; }, send: async (request, timeout) => {
                assert.ok(timeout <= 20000);
                calls.push(request);
                assert.equal(readPrivateUploadCheckpoint(file)?.RequestId, journal.RequestId);
                if (calls.length === 1)
                    throw Error('fixture response lost AFTER queue');
                if (calls.length === 2)
                    return { Code: 2, Data: operationMeta(journal), Msg: '' };
                assert.equal(readPrivateUploadCheckpoint(file)?.TaskId, 'f'.repeat(32));
                return operationDone(journal);
            } });
        assert.equal(result.Code, 1);
        assert.equal(validated, 1);
        assert.deepEqual(calls.map(x => x.Action), ['QueueOperation', 'QueueOperation', 'GetOperation']);
        assert.equal(calls[0].RequestId, calls[1].RequestId);
        assert.equal(calls[2].RequestId, undefined);
        const next = beginPrivateFileOperation(file, asyncScope);
        assert.notEqual(next.RequestId, journal.RequestId);
        assert.equal(fs.existsSync(file + '.' + journal.RequestId + '.completed'), true);
        assert.equal(Object.hasOwn(readPrivateUploadCheckpoint(file), 'Authorization'), false);
    }
    finally {
        f.close();
    }
});
test('async fresh process resumes persisted task without Queue or automatic cancellation', async () => {
    const f = owned();
    const file = path.join(f.dir, 'restart.json');
    try {
        // 实际独立进程先保存任务号并退出；新调用只能 GET 原任务，不能新建发布意图。
        const moduleUrl = new URL('./private-file-upload.ts', import.meta.url).href;
        const child = spawnSync(process.execPath, ['--max-old-space-size=128', '--import', 'tsx', '--input-type=module', '-e',
            `import {beginPrivateFileOperation,savePrivateFileOperation} from ${JSON.stringify(moduleUrl)};
       const j=beginPrivateFileOperation(${JSON.stringify(file)},${JSON.stringify(asyncScope)});
       j.TaskId='${'f'.repeat(32)}'; savePrivateFileOperation(${JSON.stringify(file)},j);`], { cwd: process.cwd(), encoding: 'utf8', timeout: 20000 });
        assert.equal(child.status, 0, child.stderr);
        const journal = beginPrivateFileOperation(file, asyncScope);
        const requests = [];
        const result = await pollPrivateFileOperation({ journal, ...clock(), persist: value => savePrivateFileOperation(file, value),
            validate: () => { }, send: async (input) => { requests.push(String(input.Action)); return operationDone(journal); } });
        assert.equal(result.Code, 1);
        assert.deepEqual(requests, ['GetOperation']);
    }
    finally {
        f.close();
    }
});
test('async budget and repeated network failure preserve pending checkpoint and never report success', async () => {
    const f = owned();
    try {
        for (const network of [false, true]) {
            const file = path.join(f.dir, String(network));
            const journal = beginPrivateFileOperation(file, asyncScope);
            let count = 0;
            let validated = 0;
            const result = await pollPrivateFileOperation({ journal, ...clock(), timeoutMs: network ? 10000 : 1000,
                persist: value => savePrivateFileOperation(file, value), validate: () => { validated++; },
                send: async () => { count++; if (network)
                    throw Error('fixture offline'); return { Code: 2, Data: operationMeta(journal), Msg: '' }; } });
            assert.equal(result.Code, 2);
            assert.equal(result.Data.ResumeRequired, true);
            assert.equal(validated, 0);
            assert.equal(count, network ? 3 : 1);
            assert.equal(beginPrivateFileOperation(file, asyncScope).RequestId, journal.RequestId);
        }
    }
    finally {
        f.close();
    }
});
test('async receipts reject changed owner, request, operation, binding, task and fake terminal status', () => {
    const journal = { ...asyncScope, OperationProtocol: 'PrivateFileOperation/1', RequestId: 'fixture-request', State: 'Pending', TaskId: 'f'.repeat(32) };
    for (const key of ['OwnerId', 'RequestId', 'Operation', 'Target', 'SessionId', 'StorageBindingHash', 'TaskId', 'OperationProtocol']) {
        const meta = { ...operationMeta(journal), [key]: 'wrong' };
        assert.throws(() => validatePrivateFileOperationResponse({ Code: 2, Data: meta, Msg: '' }, journal), /ReceiptMismatch/, key);
    }
    assert.throws(() => validatePrivateFileOperationResponse({ Code: 1, Data: {}, Msg: '' }, journal), /ReceiptMismatch/);
    assert.throws(() => validatePrivateFileOperationResponse({ Code: 2, Data: operationMeta(journal, 'Succeeded'), Msg: '' }, journal), /ReceiptMismatch/);
    assert.throws(() => validatePrivateFileOperationResponse({ ...operationDone(journal), Code: 0 }, journal), /ReceiptMismatch/);
    assert.equal(validatePrivateFileOperationResponse({ Code: 1002, Data: null, Msg: 'PrivateUploadNotAuthorized' }, journal), undefined);
});
test('unverified public terminal result cannot succeed and retains known task for read-only recovery', async () => {
    const f = owned();
    const file = path.join(f.dir, 'public.json');
    try {
        const journal = beginPrivateFileOperation(file, { ...asyncScope, Operation: 'PublishPublic', Target: 'BackupPublic', PublishPublic: true });
        await assert.rejects(pollPrivateFileOperation({ journal, ...clock(), persist: value => savePrivateFileOperation(file, value),
            validate: value => validatePublicUploadReadback(value, { FileName: 'x', TotalSize: 1, Sha256: 'a'.repeat(64), PartSha256: ['a'.repeat(64)] }),
            send: async () => operationDone(journal, { PublicUrl: 'https://public.example.test/file' }) }), /ReadbackMissing/);
        const saved = readPrivateUploadCheckpoint(file);
        assert.equal(saved.TaskId, 'f'.repeat(32));
        assert.equal(saved.State, 'Pending');
    }
    finally {
        f.close();
    }
});
test('operation journal rejects owner drift and unknown secret fields, and fsync failure cleans its own short lock', t => {
    const f = owned();
    const file = path.join(f.dir, 'journal.json');
    try {
        const journal = beginPrivateFileOperation(file, asyncScope);
        assert.throws(() => beginPrivateFileOperation(file, { ...asyncScope, OwnerId: 'another-user' }), /CheckpointMismatch/);
        writePrivateUploadCheckpoint(file, { ...journal, token: 'fixture-must-not-be-retained' });
        assert.throws(() => beginPrivateFileOperation(file, asyncScope), /CheckpointMismatch/);
        fs.unlinkSync(file);
        t.mock.method(fs, 'fsyncSync', () => { throw Error('fixture fsync error'); });
        assert.throws(() => beginPrivateFileOperation(file, asyncScope), /fixture fsync error/);
        assert.deepEqual(fs.readdirSync(f.dir), []);
    }
    finally {
        t.mock.restoreAll();
        f.close();
    }
});
test('client negotiates async capability and validates full bytes for all four transparent actions', async () => {
    for (const action of ['Complete', 'Verify', 'PublishPublic', 'ProbePublic']) {
        const target = action.includes('Public') ? 'BackupPublic' : 'BackupPrivate';
        const base = 'https://no-network-' + crypto.randomUUID() + '.example.test';
        const client = new MicroiClient({ apiBaseUrl: base, username: 'configured-different-user', password: '', osClient: 'itdos', token: 'fixture-secret' });
        const scope = { ...asyncScope, ApiBase: base, Operation: action, Target: target, ...(action === 'PublishPublic' ? { PublishPublic: true } : {}) };
        const file = privateFileOperationCheckpoint(scope);
        const calls = [];
        const baseline = { Protocol: 'PrivateFileUpload/1', Target: target, SessionId: scope.SessionId, StorageBindingHash: scope.StorageBindingHash,
            Private: target !== 'BackupPublic', StagingPrivate: true, PublishPublic: target === 'BackupPublic', FileName: 'customer.mp4',
            TotalSize: 10, Sha256: 'a'.repeat(64), FirstPartSha256: 'a'.repeat(64), FirstPartSize: 10, ChunkSize: PRIVATE_UPLOAD_CHUNK_BYTES,
            TotalParts: 1, Status: 'Completed', VerifiedSize: 10, VerifiedSha256: 'a'.repeat(64) };
        client.post = async (_url, input, options) => {
            calls.push({ input, timeout: options.timeoutMs });
            if (input.Action === 'Capabilities')
                return { Code: 1, Data: { AsyncOperationsProtocol: 'PrivateFileOperation/1',
                        AsyncOperations: ['Complete', 'Verify', 'PublishPublic', 'ProbePublic'], OwnerId: scope.OwnerId }, Msg: '' };
            if (input.Action === 'Status')
                return { Code: 1, Data: baseline, Msg: '' };
            assert.equal(input.Action, 'QueueOperation');
            assert.equal(input.Operation, action);
            const saved = readPrivateUploadCheckpoint(file);
            assert.equal(saved.RequestId, input.RequestId);
            assert.equal(JSON.stringify(saved).includes('fixture-secret'), false);
            return operationDone(saved, { ...baseline, ReadbackVerifiedNow: true,
                PublicReadbackVerified: true, PublicReadbackBytes: 10, PublicReadbackSha256: 'a'.repeat(64),
                PublicReadbackScope: 'AnonymousHeadAndFirstPartRange', PublicUrl: 'https://backup.example.test/final.mp4' });
        };
        try {
            const result = await client.privateFileUploadControl({ Action: action, Target: target, SessionId: scope.SessionId,
                StorageBindingHash: scope.StorageBindingHash, ...(scope.PublishPublic ? { PublishPublic: true } : {}) });
            assert.equal(result.Code, 1);
            assert.deepEqual(calls.map(x => x.input.Action), ['Capabilities', 'Status', 'QueueOperation']);
            assert.ok(calls.every(x => x.timeout <= 20000));
            assert.equal(readPrivateUploadCheckpoint(file)?.OwnerId, scope.OwnerId);
        }
        finally {
            removeOwnOperationFiles(file);
        }
    }
});
test('declared malformed async capability fails closed, and downgrade cannot restart a pending operation synchronously', async () => {
    const base = 'https://no-network-' + crypto.randomUUID() + '.example.test';
    const client = new MicroiClient({ apiBaseUrl: base, username: 'unit', password: '', osClient: 'itdos', token: 'fixture' });
    const scope = { ...asyncScope, ApiBase: base };
    const file = privateFileOperationCheckpoint(scope);
    const actions = [];
    let capability = { AsyncOperationsProtocol: 'PrivateFileOperation/1', AsyncOperations: ['Verify'], OwnerId: scope.OwnerId };
    client.post = async (_, input) => {
        actions.push(String(input.Action));
        return { Code: 1, Data: capability, Msg: '' };
    };
    const input = { Action: 'Verify', Target: scope.Target, SessionId: scope.SessionId, StorageBindingHash: scope.StorageBindingHash };
    try {
        await assert.rejects(client.privateFileUploadControl(input), /CapabilityInvalid/);
        beginPrivateFileOperation(file, scope);
        capability = {};
        await assert.rejects(client.privateFileUploadControl(input), /CapabilityLost/);
        assert.deepEqual(actions, ['Capabilities', 'Capabilities']);
    }
    finally {
        removeOwnOperationFiles(file);
    }
});
test('MCP async management enforces Queue/Cancel confirmation and proof progress is read-only metadata lookup', async () => {
    const calls = [];
    const backend = { privateFileUploadControl: async (input) => {
            calls.push(input);
            return { Code: 2, Data: { TaskStatus: 'Running' }, Msg: 'Pending' };
        } };
    const server = createMcpServer(backend, { osClient: 'itdos', apiBaseUrl: 'https://no-network.example.test', label: 'async test' });
    const client = new Client({ name: 'async-file-contract', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const scope = { target: 'BackupPublic', sessionId: asyncScope.SessionId, storageBindingHash: asyncScope.StorageBindingHash };
    const call = (args) => client.callTool({ name: 'microi_manage_file_stream_upload', arguments: { ...scope, ...args } });
    try {
        const tool = (await client.listTools()).tools.find(item => item.name === 'microi_manage_file_stream_upload');
        assert.ok(tool.inputSchema.properties?.taskId);
        assert.ok(tool.inputSchema.properties?.operation);
        assert.ok(tool.inputSchema.properties?.timeoutMs);
        await call({ action: 'QueueOperation', operation: 'PublishPublic', requestId: 'fixture-queue' });
        await call({ action: 'QueueOperation', operation: 'CompletedPublicProof', requestId: 'fixture-queue', confirmExecution: scope.sessionId });
        await call({ action: 'CancelOperation', taskId: 'f'.repeat(32) });
        await call({ action: 'GetOperation', operation: 'Verify', taskId: 'f'.repeat(32) });
        await call({ action: 'GetOperation', operation: 'CompletedPublicProof', taskId: 'f'.repeat(32) });
        assert.equal(calls.length, 0);
        const pending = await call({ action: 'QueueOperation', operation: 'PublishPublic', requestId: 'fixture-queue',
            publishPublic: true, confirmExecution: 'PUBLIC:' + scope.sessionId });
        assert.equal(pending.isError, true);
        assert.equal(calls.length, 1);
        await call({ action: 'GetOperation', operation: 'CompletedPublicProof' });
        assert.equal(calls.at(-1)?.Operation, 'CompletedPublicProof');
        assert.equal(calls.at(-1)?.TaskId, undefined);
        await call({ action: 'GetOperation', taskId: 'f'.repeat(32) });
        assert.equal(calls.at(-1)?.Operation, undefined);
        await call({ action: 'CancelOperation', taskId: 'f'.repeat(32), confirmExecution: 'f'.repeat(32) });
        assert.equal(calls.length, 4);
    }
    finally {
        await client.close();
        await server.close();
    }
});
test('late pending result from another caller cannot downgrade the persisted terminal or replace a newer request', () => {
    const f = owned();
    const file = path.join(f.dir, 'late.json');
    try {
        const pending = beginPrivateFileOperation(file, asyncScope);
        pending.TaskId = 'f'.repeat(32);
        savePrivateFileOperation(file, pending);
        savePrivateFileOperation(file, { ...pending, State: 'Terminal', TaskStatus: 'Succeeded' });
        savePrivateFileOperation(file, { ...pending, TaskStatus: 'Running' });
        assert.equal(readPrivateUploadCheckpoint(file)?.State, 'Terminal');
        const next = beginPrivateFileOperation(file, asyncScope);
        assert.notEqual(next.RequestId, pending.RequestId);
        assert.throws(() => savePrivateFileOperation(file, pending), /CheckpointChanged/);
        assert.equal(readPrivateUploadCheckpoint(file)?.RequestId, next.RequestId);
    }
    finally {
        f.close();
    }
});
test('real HTTP Queue response loss recovers the same backend task and finishes through Get with original SHA', async () => {
    const sessionId = 'fup1-' + 'c'.repeat(40);
    const binding = 'd'.repeat(64);
    const owner = 'http-fixture-owner';
    const baseline = { Protocol: 'PrivateFileUpload/1', SessionId: sessionId, StorageBindingHash: binding,
        Target: 'BackupPrivate', Private: true, FileName: 'original.mp4', TotalSize: 10, Sha256: 'a'.repeat(64),
        FirstPartSha256: 'a'.repeat(64), ChunkSize: PRIVATE_UPLOAD_CHUNK_BYTES, TotalParts: 1,
        Status: 'Completed', VerifiedSize: 10, VerifiedSha256: 'a'.repeat(64) };
    const calls = [];
    let requestId = '';
    let queued = 0;
    const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const value of req)
            chunks.push(Buffer.from(value));
        const input = JSON.parse(Buffer.concat(chunks).toString());
        calls.push(input);
        let result;
        const meta = (status) => ({ OperationProtocol: 'PrivateFileOperation/1', TaskId: 'a'.repeat(32), TaskStatus: status,
            Operation: 'Verify', Target: 'BackupPrivate', SessionId: sessionId, StorageBindingHash: binding,
            OwnerId: owner, RequestId: requestId, PollAfterMs: 1000 });
        if (input.Action === 'Capabilities')
            result = { Code: 1, Data: { AsyncOperationsProtocol: 'PrivateFileOperation/1',
                    AsyncOperations: ['Complete', 'Verify', 'PublishPublic', 'ProbePublic'], OwnerId: owner }, Msg: '' };
        else if (input.Action === 'Status')
            result = { Code: 1, Data: baseline, Msg: '' };
        else if (input.Action === 'QueueOperation') {
            queued++;
            if (!requestId) {
                requestId = input.RequestId;
                res.destroy();
                return;
            }
            if (input.RequestId !== requestId) {
                res.writeHead(409);
                res.end();
                return;
            }
            result = { Code: 2, Data: meta('Running'), Msg: 'PrivateUploadOperationPending' };
        }
        else if (input.Action === 'GetOperation')
            result = { Code: 1, Data: { ...baseline, ReadbackVerifiedNow: true },
                DataAppend: { Operation: meta('Succeeded') }, Msg: '' };
        else {
            res.writeHead(400);
            res.end();
            return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    const scope = { ...asyncScope, ApiBase: base, OwnerId: owner, SessionId: sessionId, StorageBindingHash: binding };
    const file = privateFileOperationCheckpoint(scope);
    try {
        const client = new MicroiClient({ apiBaseUrl: base, osClient: 'itdos', username: 'unit', password: '', token: 'local-fixture-only' });
        const result = await client.privateFileUploadControl({ Action: 'Verify', Target: 'BackupPrivate', SessionId: sessionId, StorageBindingHash: binding }, { timeoutMs: 10000 });
        assert.equal(result.Code, 1);
        assert.equal(result.Data.VerifiedSha256, baseline.Sha256);
        assert.equal(queued, 2);
        assert.deepEqual(calls.map(x => x.Action), ['Capabilities', 'Status', 'QueueOperation', 'QueueOperation', 'GetOperation']);
        assert.equal(readPrivateUploadCheckpoint(file)?.State, 'Terminal');
    }
    finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(() => resolve()));
        removeOwnOperationFiles(file);
    }
});
test('journal recovers an exited writer short lock but never steals a live writer lock', () => {
    const f = owned();
    const file = path.join(f.dir, 'lock.json');
    try {
        const child = spawnSync(process.execPath, ['--input-type=module', '-e',
            `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(file + '.lock')},JSON.stringify({pid:process.pid,nonce:'${'1'.repeat(32)}'}),{flag:'wx',mode:384});`], { encoding: 'utf8', timeout: 20000 });
        assert.equal(child.status, 0, child.stderr);
        const journal = beginPrivateFileOperation(file, asyncScope);
        assert.ok(journal.RequestId);
        assert.equal(fs.existsSync(file + '.lock'), false);
        assert.equal(fs.existsSync(file + '.lock.recovery'), false);
        const live = { pid: process.pid, nonce: '2'.repeat(32) };
        fs.writeFileSync(file + '.lock', JSON.stringify(live), { flag: 'wx', mode: 0o600 });
        assert.throws(() => beginPrivateFileOperation(file, asyncScope), /JournalLocked/);
        assert.deepEqual(JSON.parse(fs.readFileSync(file + '.lock', 'utf8')), live);
        assert.equal(fs.existsSync(file + '.lock.recovery'), false);
    }
    finally {
        f.close();
    }
});
test('same client concurrent Verify waits one durable operation rather than executing twice', async () => {
    const base = 'https://no-network-' + crypto.randomUUID() + '.example.test';
    const scope = { ...asyncScope, ApiBase: base };
    const file = privateFileOperationCheckpoint(scope);
    const client = new MicroiClient({ apiBaseUrl: base, username: 'unit', password: '', osClient: 'itdos', token: 'fixture' });
    const baseline = { Protocol: 'PrivateFileUpload/1', Target: scope.Target, SessionId: scope.SessionId,
        StorageBindingHash: scope.StorageBindingHash, Private: true, FileName: 'original.mp4', TotalSize: 1,
        Sha256: 'a'.repeat(64), FirstPartSha256: 'a'.repeat(64), ChunkSize: PRIVATE_UPLOAD_CHUNK_BYTES,
        TotalParts: 1, Status: 'Completed', VerifiedSize: 1, VerifiedSha256: 'a'.repeat(64) };
    let queued = 0;
    let release;
    let entered;
    const gate = new Promise(resolve => { release = resolve; });
    const queuedOnce = new Promise(resolve => { entered = resolve; });
    client.post = async (_, input) => {
        if (input.Action === 'Capabilities')
            return { Code: 1, Data: { AsyncOperationsProtocol: 'PrivateFileOperation/1',
                    AsyncOperations: ['Complete', 'Verify', 'PublishPublic', 'ProbePublic'], OwnerId: scope.OwnerId }, Msg: '' };
        if (input.Action === 'Status')
            return { Code: 1, Data: baseline, Msg: '' };
        assert.equal(input.Action, 'QueueOperation');
        queued++;
        entered();
        await gate;
        return operationDone(readPrivateUploadCheckpoint(file), { ...baseline, ReadbackVerifiedNow: true });
    };
    try {
        const input = { Action: 'Verify', Target: scope.Target, SessionId: scope.SessionId, StorageBindingHash: scope.StorageBindingHash };
        const first = client.privateFileUploadControl(input);
        await queuedOnce;
        const second = client.privateFileUploadControl(input);
        await new Promise(resolve => setImmediate(resolve));
        release();
        const results = await Promise.all([first, second]);
        assert.equal(queued, 1);
        assert.ok(results.every(x => x.Code === 1));
    }
    finally {
        release();
        removeOwnOperationFiles(file);
    }
});
test('Verify and PublishPublic for the same session keep independent request and task identities', async () => {
    const base = 'https://no-network-' + crypto.randomUUID() + '.example.test';
    const client = new MicroiClient({ apiBaseUrl: base, username: 'unit', password: '', osClient: 'itdos', token: 'fixture' });
    const scopes = ['Verify', 'PublishPublic'].map(Operation => ({ ...asyncScope, ApiBase: base, Target: 'BackupPublic', Operation,
        ...(Operation === 'PublishPublic' ? { PublishPublic: true } : {}) }));
    const files = scopes.map(privateFileOperationCheckpoint);
    const requests = [];
    const baseline = { Protocol: 'PrivateFileUpload/1', Target: 'BackupPublic', SessionId: asyncScope.SessionId,
        StorageBindingHash: asyncScope.StorageBindingHash, Private: false, StagingPrivate: true, PublishPublic: true,
        FileName: 'original.mp4', TotalSize: 1, Sha256: 'a'.repeat(64), FirstPartSha256: 'a'.repeat(64),
        ChunkSize: PRIVATE_UPLOAD_CHUNK_BYTES, TotalParts: 1, Status: 'Completed', VerifiedSize: 1, VerifiedSha256: 'a'.repeat(64) };
    client.post = async (_, input) => {
        if (input.Action === 'Capabilities')
            return { Code: 1, Data: { AsyncOperationsProtocol: 'PrivateFileOperation/1',
                    AsyncOperations: ['Complete', 'Verify', 'PublishPublic', 'ProbePublic'], OwnerId: asyncScope.OwnerId }, Msg: '' };
        if (input.Action === 'Status')
            return { Code: 1, Data: baseline, Msg: '' };
        requests.push(input);
        const index = input.Operation === 'Verify' ? 0 : 1;
        const journal = readPrivateUploadCheckpoint(files[index]);
        return operationDone({ ...journal, TaskId: String(index).repeat(32) }, { ...baseline, ReadbackVerifiedNow: true,
            PublicReadbackVerified: true, PublicReadbackBytes: 1, PublicReadbackSha256: 'a'.repeat(64),
            PublicReadbackScope: 'AnonymousHeadAndFirstPartRange', PublicUrl: 'https://backup.example.test/final.mp4' });
    };
    try {
        const results = await Promise.all(scopes.map(scope => client.privateFileUploadControl({ Action: scope.Operation, Target: scope.Target,
            SessionId: scope.SessionId, StorageBindingHash: scope.StorageBindingHash, ...(scope.PublishPublic ? { PublishPublic: true } : {}) })));
        assert.ok(results.every(x => x.Code === 1));
        assert.equal(requests.length, 2);
        assert.notEqual(requests[0].RequestId, requests[1].RequestId);
        assert.notEqual(readPrivateUploadCheckpoint(files[0])?.TaskId, readPrivateUploadCheckpoint(files[1])?.TaskId);
    }
    finally {
        files.forEach(removeOwnOperationFiles);
    }
});
//# sourceMappingURL=private-file-upload.test.js.map