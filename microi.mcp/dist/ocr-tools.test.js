import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { MicroiClient } from './microi-client.js';
import { createMcpServer, prepareMcpOcrInput } from './server.js';
import { buildMcpOcrResult } from './document-inputs.js';
const ONE_PIXEL_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
function toolText(result) {
    return result.content
        .filter(item => item.type === 'text')
        .map(item => item.type === 'text' ? item.text : '')
        .join('\n');
}
test('microi_ocr_recognize requires consent and forwards only the safe tenant-bound contract', async () => {
    let recognizeInput;
    const audits = [];
    const fakeClient = {
        writeAuditLog: async (action, target, content) => {
            audits.push({ action, target, content });
            return { Code: 1, Data: null, Msg: '' };
        },
        recognizeOcr: async (input) => {
            recognizeInput = input;
            return {
                Code: 1,
                Msg: '识别成功。',
                Data: {
                    Provider: 'PaddleX',
                    TraceId: 'trace-1',
                    FileName: 'receipt.png',
                    FileType: 'PNG',
                    Text: '吾码 OCR',
                    AverageConfidence: 0.98,
                    PageCount: 1,
                    ElapsedMilliseconds: 42,
                    Pages: [{
                            PageIndex: 0,
                            Text: '吾码 OCR',
                            AverageConfidence: 0.98,
                            Regions: [{ Text: '吾码 OCR', Confidence: 0.98, Polygon: [[0, 0], [1, 0], [1, 1], [0, 1]] }],
                        }],
                },
            };
        },
    };
    const server = createMcpServer(fakeClient, {
        osClient: 'tenant-a',
        apiBaseUrl: 'https://microi.test',
        label: '测试租户',
        codexMode: true,
    });
    const client = new Client({ name: 'microi-ocr-test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
        const catalog = await client.callTool({
            name: 'microi_codex',
            arguments: { action: 'list_tools', params: { keyword: 'ocr' } },
        });
        assert.match(toolText(catalog), /microi_ocr_recognize/u);
        const blocked = await client.callTool({
            name: 'microi_codex',
            arguments: {
                action: 'microi_ocr_recognize',
                params: { fileByteBase64: ONE_PIXEL_PNG_BASE64, fileName: 'receipt.png' },
            },
        });
        assert.equal(blocked.isError, true);
        assert.match(toolText(blocked), /confirmExecution="OCR"/u);
        assert.equal(recognizeInput, undefined);
        assert.equal(audits.length, 0);
        const response = await client.callTool({
            name: 'microi_codex',
            arguments: {
                action: 'microi_ocr_recognize',
                params: {
                    fileByteBase64: ONE_PIXEL_PNG_BASE64,
                    fileName: 'receipt.png',
                    useDocOrientationClassify: true,
                    includePages: true,
                    includeRegions: false,
                    confirmExecution: 'OCR',
                    OsClient: 'forged-tenant',
                    Endpoint: 'https://evil.example/ocr',
                    ApiKey: 'forged-secret',
                    HeadersJson: '{"Authorization":"forged"}',
                },
            },
        });
        assert.equal(response.isError, false);
        const forwarded = recognizeInput;
        assert.ok(forwarded);
        assert.deepEqual(Object.keys(forwarded).sort(), [
            'FileByteBase64',
            'FileName',
            'ReturnWordBox',
            'TextRecScoreThresh',
            'UseDocOrientationClassify',
            'UseDocUnwarping',
            'UseTextlineOrientation',
        ].sort());
        assert.equal(forwarded.FileName, 'receipt.png');
        assert.equal(forwarded.UseDocOrientationClassify, true);
        assert.equal(forwarded.OsClient, undefined);
        assert.equal(forwarded.Endpoint, undefined);
        assert.equal(forwarded.ApiKey, undefined);
        assert.equal(audits.length, 1);
        assert.equal(audits[0].action, 'microi_ocr_recognize');
        assert.equal(audits[0].target, 'receipt.png');
        assert.doesNotMatch(audits[0].content, /evil|forged|iVBOR|吾码 OCR|tenant-a/u);
        assert.match(audits[0].content, /"byteLength":/u);
        assert.match(audits[0].content, /"sha256":"[a-f0-9]{64}"/u);
        const payload = JSON.parse(toolText(response));
        assert.equal(payload.Code, 1);
        assert.equal(payload.Data.Text, '吾码 OCR');
        assert.equal(payload.Data.Pages.length, 1);
        assert.equal(payload.Data.Pages[0].Regions, undefined);
    }
    finally {
        await client.close();
        await server.close();
    }
});
test('prepareMcpOcrInput rejects ambiguous, relative and unsupported inputs before HTTP', () => {
    assert.throws(() => prepareMcpOcrInput({}), /必须且只能提供一个/u);
    assert.throws(() => prepareMcpOcrInput({
        filePath: 'relative.png',
        fileByteBase64: ONE_PIXEL_PNG_BASE64,
    }), /必须且只能提供一个/u);
    assert.throws(() => prepareMcpOcrInput({ filePath: 'relative.png' }), /绝对路径/u);
    assert.throws(() => prepareMcpOcrInput({
        fileByteBase64: ONE_PIXEL_PNG_BASE64,
        fileName: 'payload.exe',
    }), /仅支持 PDF/u);
});
const pdf = Buffer.from('%PDF-1.7\n%%EOF\n').toString('base64');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const text = (r) => r.content.filter(x => x.type === 'text').map(x => x.type === 'text' ? x.text : '').join('\n');
async function fixture(run) {
    const requests = [];
    const audits = [];
    const fake = { writeAuditLog: async (...a) => { audits.push(a); return { Code: 1 }; }, recognizeOcr: async (p) => { requests.push(p); return { Code: 1, Data: { Provider: 'PaddleX', FileName: 'scan.pdf', FileType: 'PDF', Text: 'fixture', Pages: [], PageCount: 1 }, Msg: '' }; } };
    const server = createMcpServer(fake, { osClient: 'tenant-a', apiBaseUrl: 'https://fixture.invalid', label: 'fixture', codexMode: true });
    const client = new Client({ name: 'ocr-raster-test', version: '1' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
        await run(client, requests, audits);
    }
    finally {
        await client.close();
        await server.close();
    }
}
const call = (c, params) => c.callTool({ name: 'microi_codex', arguments: { action: 'microi_ocr_recognize', params } });
test('actual describe_tool advertises only the bounded opt-in raster and four rotations', async () => fixture(async (c) => {
    const result = await c.callTool({ name: 'microi_codex', arguments: { action: 'describe_tool', params: { name: 'microi_ocr_recognize' } } });
    const d = JSON.parse(text(result));
    assert.equal(d.params.rasterizePdf.type, 'boolean');
    assert.equal(d.params.rasterizePdf.required, false);
    assert.ok(d.params.pdfRotation);
    assert.match(JSON.stringify(d.params.pdfRotation), /270/);
    assert.match(d.params.rasterizePdf.description, /opt-in/);
    assert.equal(d.params.Endpoint, undefined);
    assert.equal(d.params.OsClient, undefined);
}));
test('actual MCP registration forwards every legal rotation through the real preparation function', async () => fixture(async (c, requests, audits) => {
    for (const rotation of [0, 90, 180, 270]) {
        const r = await call(c, { fileByteBase64: pdf, fileName: 'scan.pdf', rasterizePdf: true, pdfRotation: rotation, useDocOrientationClassify: false, useDocUnwarping: false, confirmExecution: 'OCR', Endpoint: 'https://forged.invalid', OsClient: 'forged' });
        assert.notEqual(r.isError, true);
        const p = requests.at(-1);
        assert.equal(p.RasterizePdf, true);
        assert.equal(p.PdfRotation, rotation);
        assert.equal(p.UseDocOrientationClassify, false);
        assert.equal(p.UseDocUnwarping, false);
        assert.equal(p.Endpoint, undefined);
        assert.equal(p.OsClient, undefined);
    }
    assert.equal(requests.length, 4);
    assert.equal(audits.length, 4);
    for (const a of audits) {
        const safe = JSON.parse(a[2]);
        assert.equal(safe.rasterizePdf, true);
        assert.ok([0, 90, 180, 270].includes(safe.pdfRotation));
        assert.doesNotMatch(a[2], /%PDF|JVBER|forged|fixture/u);
    }
}));
test('omission keeps old request keys and explicit false stays false without adding a rotation', async () => fixture(async (c, requests) => {
    for (const options of [{}, { rasterizePdf: false }])
        assert.notEqual((await call(c, { fileByteBase64: png, fileName: 'scan.png', confirmExecution: 'OCR', ...options })).isError, true);
    assert.equal(Object.hasOwn(requests[0], 'RasterizePdf'), false);
    assert.equal(Object.hasOwn(requests[0], 'PdfRotation'), false);
    assert.equal(requests[1].RasterizePdf, false);
    assert.equal(Object.hasOwn(requests[1], 'PdfRotation'), false);
}));
test('actual Zod tool rejects non-enum and non-boolean values without audit or dispatch', async () => fixture(async (c, requests, audits) => {
    for (const bad of [45, -90, 360, '90', null])
        assert.equal((await call(c, { fileByteBase64: pdf, fileName: 'scan.pdf', rasterizePdf: true, pdfRotation: bad, confirmExecution: 'OCR' })).isError, true);
    for (const bad of ['true', 1, null])
        assert.equal((await call(c, { fileByteBase64: pdf, fileName: 'scan.pdf', rasterizePdf: bad, confirmExecution: 'OCR' })).isError, true);
    assert.equal(requests.length, 0);
    assert.equal(audits.length, 0);
}));
test('mutually exclusive modes and disguised non-PDF fail before audit and provider dispatch', async () => fixture(async (c, requests, audits) => {
    for (const bad of [{ pdfRotation: 90 }, { rasterizePdf: false, pdfRotation: 0 }, { rasterizePdf: true, useDocOrientationClassify: true }, { rasterizePdf: true, useDocUnwarping: true }, { rasterizePdf: true, fileByteBase64: png }]) {
        const r = await call(c, { fileByteBase64: pdf, fileName: 'scan.pdf', confirmExecution: 'OCR', ...bad });
        assert.equal(r.isError, true);
    }
    assert.equal(requests.length, 0);
    assert.equal(audits.length, 0);
}));
test('new options never bypass explicit document-transmission consent', async () => fixture(async (c, requests, audits) => {
    const r = await call(c, { fileByteBase64: pdf, fileName: 'scan.pdf', rasterizePdf: true, pdfRotation: 270 });
    assert.equal(r.isError, true);
    assert.match(text(r), /confirmExecution="OCR"/);
    assert.equal(requests.length, 0);
    assert.equal(audits.length, 0);
}));
test('direct preparation also rejects invalid options while retaining false and zero', () => {
    const base = { fileByteBase64: pdf, fileName: 'scan.pdf' };
    for (const bad of [{ pdfRotation: 90 }, { rasterizePdf: true, pdfRotation: 45 }, { rasterizePdf: 'true' }, { rasterizePdf: true, useDocUnwarping: true }])
        assert.throws(() => prepareMcpOcrInput({ ...base, ...bad }));
    assert.equal(prepareMcpOcrInput({ ...base, rasterizePdf: true, pdfRotation: 0 }).request.PdfRotation, 0);
    assert.equal(prepareMcpOcrInput({ ...base, rasterizePdf: false }).request.RasterizePdf, false);
});
test('video options use the same consented OCR tool and preserve exact frame indices', async () => fixture(async (client, requests, audits) => {
    const videoBytes = Buffer.from([0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109]).toString('base64');
    const result = await call(client, { fileByteBase64: videoBytes, fileName: 'clip.mp4',
        video: { FrameIndices: [0, 29], MaxFrames: 2 }, confirmExecution: 'OCR' });
    assert.notEqual(result.isError, true);
    assert.deepEqual(requests[0].Video, { FrameIndices: [0, 29], MaxFrames: 2 });
    assert.equal(audits.length, 1);
    assert.doesNotMatch(audits[0][2], /AAAA|ftyp|clip\.mp4/u);
}));
test('video schema refuses arbitrary URLs and unsafe budgets before audit or dispatch', async () => fixture(async (client, requests, audits) => {
    for (const video of [
        { SourceKey: 'camera', Url: 'http://private.invalid' },
        { SourceKey: 'camera', MaxFrames: 13 },
        { SourceKey: 'camera', FrameIndices: [1] },
        { SourceKey: 'camera', IntervalSeconds: 0.01 },
        { SourceKey: 'camera', EndSeconds: 61 },
        { SourceKey: 'camera', File: { FilePathName: '/tenant/private.mp4', _CurrentUser: { Level: 99999 } } },
    ]) {
        assert.equal((await call(client, { video, confirmExecution: 'OCR' })).isError, true);
    }
    assert.equal(requests.length, 0);
    assert.equal(audits.length, 0);
}));
test('large private attachment and configured stream use references without reading local bytes', () => {
    const stored = prepareMcpOcrInput({ video: { File: { FilePathName: '/tenant/video.mp4', ResourceKind: 'FormField',
                FormEngineKey: 'Attachment', FormDataId: 'row', FieldId: 'field', SysMenuId: 'menu' }, TimesSeconds: [5, 10] } });
    assert.equal(stored.byteLength, 0);
    assert.equal(stored.request.FileByteBase64, undefined);
    assert.equal(stored.request.Video?.File?.FormDataId, 'row');
    const stream = prepareMcpOcrInput({ video: { SourceKey: 'camera', MaxFrames: 3, IntervalSeconds: 2 } });
    assert.equal(stream.request.Video?.SourceKey, 'camera');
    assert.equal(stream.request.FileByteBase64, undefined);
    assert.throws(() => prepareMcpOcrInput({ fileByteBase64: png, video: { SourceKey: 'camera' } }));
    assert.throws(() => prepareMcpOcrInput({ fileByteBase64: png, fileName: 'clip.mp4' }));
});
test('old APIs cannot silently treat video options as image options', async () => {
    let posts = 0;
    const input = { Video: { SourceKey: 'camera' } };
    await assert.rejects(() => MicroiClient.prototype.recognizeOcr.call({
        getStatus: async () => ({ Code: 1, Data: {} }),
        post: async () => { posts++; return { Code: 1 }; },
    }, input), /视频未发送/u);
    assert.equal(posts, 0);
    await MicroiClient.prototype.recognizeOcr.call({
        getStatus: async () => ({ Code: 1, Data: { OcrVideoProtocolVersion: 1 } }),
        post: async (_url, body) => { assert.deepEqual(body, input); posts++; return { Code: 1 }; },
    }, input);
    assert.equal(posts, 1);
});
test('video result projection retains time and dimensions while applying the text and region budget', () => {
    const output = buildMcpOcrResult({ Text: 'video', SampledFrameCount: 2, RecognizedFrameCount: 1,
        Frames: [{ SampleIndex: 0, RequestedTimeSeconds: 0.5, TimestampKind: 'RequestedAccurateSeek',
                Width: 640, Height: 480, Text: 'a'.repeat(2000), Regions: [{ Text: 'private region' }] },
            { SampleIndex: 1, SkippedDuplicate: true, DuplicateOfSampleIndex: 0 }] }, { maxTextChars: 1000 });
    assert.equal(output?.Frames?.[0].Text?.length, 1000);
    assert.equal(output?.Frames?.[0].Width, 640);
    assert.equal(output?.Frames?.[0].RequestedTimeSeconds, 0.5);
    assert.equal(output?.Frames?.[0].Regions, undefined);
    assert.equal(output?.Frames?.[1].DuplicateOfSampleIndex, 0);
    assert.equal(output?.TextTruncated, true);
});
test('persistent OCR submission probes the protocol before transmitting bytes and keeps the same requestId', async () => {
    const calls = [];
    const fakeClient = {
        post: async (_url, body, options) => {
            calls.push({ body, options });
            if (body.Action === 'Describe')
                return { Code: 1, Data: { Protocol: 'Microi.OCR/2', SupportsBackgroundTasks: true } };
            return { Code: 2, Data: { TaskId: 'task', Status: 'Pending', Persisted: true } };
        },
    };
    await MicroiClient.prototype.startOcrTask.call(Object.assign(Object.create(MicroiClient.prototype), fakeClient), { FileName: 'sample.png', FileByteBase64: png }, 'stable-request');
    assert.deepEqual(calls[0].body, { Action: 'Describe' });
    assert.equal(calls[1].body.Action, 'Submit');
    assert.equal(calls[1].body.RequestId, 'stable-request');
    assert.equal(calls[1].options.allowNativeFallback, false);
    assert.equal(calls[1].options.timeoutMs, 15000);
    assert.equal(calls.length, 2);
    let submitted = false;
    await assert.rejects(() => MicroiClient.prototype.startOcrTask.call(Object.assign(Object.create(MicroiClient.prototype), {
        post: async (_url, body) => {
            if (body.Action !== 'Describe')
                submitted = true;
            return { Code: 0, Msg: 'old API' };
        },
    }), { FileByteBase64: png }, 'stable-request'), /文件未提交/u);
    assert.equal(submitted, false);
});
test('image preprocessing is discovered, consented, audited and forwarded by the existing OCR tool', async () => fixture(async (client, requests, audits) => {
    const description = await client.callTool({ name: 'microi_codex',
        arguments: { action: 'describe_tool', params: { name: 'microi_ocr_recognize' } } });
    assert.match(toolText(description), /imagePreprocess/u);
    const imagePreprocess = { Rotation: 0, Crop: { X: 10, Y: 20, Width: 60, Height: 50 }, UpscaleSmallText: true };
    const result = await call(client, { fileByteBase64: png, fileName: 'image.png', imagePreprocess, confirmExecution: 'OCR' });
    assert.notEqual(result.isError, true);
    assert.deepEqual(requests[0].ImagePreprocess, imagePreprocess);
    assert.deepEqual(JSON.parse(audits[0][2]).imagePreprocess, imagePreprocess);
    assert.doesNotMatch(audits[0][2], /iVBORw0KGgo/u);
}));
test('image preprocessing rejects unsupported input and mismatched options before OCR dispatch', async () => fixture(async (client, requests, audits) => {
    const request = { fileByteBase64: png, fileName: 'image.png', confirmExecution: 'OCR' };
    for (const options of [
        { imagePreprocess: { Rotation: 3 } },
        { imagePreprocess: { Rotation: 0, Endpoint: 'forged' } },
        { imagePreprocess: { Rotation: 0 }, useDocUnwarping: true },
        { imagePreprocess: { Rotation: 0 }, fileByteBase64: pdf, fileName: 'scan.pdf' },
        { imagePreprocess: { UpscaleSmallText: false } },
        { imagePreprocess: { Rotation: 0 }, taskId: 'owned-job' },
    ])
        assert.equal((await call(client, { ...request, ...options })).isError, true);
    assert.equal(requests.length, 0);
    assert.equal(audits.length, 0);
}));
test('image preprocessing probes the server before sending bytes for sync and durable OCR', async () => {
    const input = { FileByteBase64: png, ImagePreprocess: { Rotation: 0 } };
    for (const version of [0, 1]) {
        const calls = [];
        const client = Object.assign(Object.create(MicroiClient.prototype), {
            post: async (_url, body, options) => {
                calls.push({ body, options });
                if (body.Action === 'Describe')
                    return { Code: 1, Data: { Protocol: 'Microi.OCR/2',
                            SupportsBackgroundTasks: true, ImagePreprocessProtocolVersion: version } };
                return { Code: 1 };
            },
        });
        for (const operation of [() => client.recognizeOcr(input), () => client.startOcrTask(input, 'owned-ocr-request')]) {
            calls.length = 0;
            if (version === 0)
                await assert.rejects(operation, /文件未发|文件未提交/u);
            else
                await operation();
            assert.equal(calls.length, version === 0 ? 1 : 2);
            assert.deepEqual(calls[0].body, { Action: 'Describe' });
            if (version === 1) {
                assert.deepEqual(calls[1].body.ImagePreprocess, input.ImagePreprocess);
                assert.equal(calls[1].options.allowNativeFallback, false);
            }
        }
    }
});
test('task result reads do not send an OCR input or enqueue another task', async () => {
    let request;
    await MicroiClient.prototype.getOcrTask.call({
        post: async (_url, body) => { request = body; return { Code: 2, Data: { TaskId: 'task', Status: 'Running' } }; },
    }, 'task');
    assert.deepEqual(request, { Action: 'Result', TaskId: 'task' });
    assert.deepEqual(buildMcpOcrResult({ TaskId: 'task', Status: 'Running' }), { TaskId: 'task', Status: 'Running', RequestId: undefined, Persisted: undefined, Completed: undefined });
});
test('actual MicroiClient method preserves the typed body and original authenticated OCR endpoint/timeout', async () => {
    let captured;
    const body = { FileByteBase64: pdf, FileName: 'scan.pdf', RasterizePdf: true, PdfRotation: 270 };
    const result = await MicroiClient.prototype.recognizeOcr.call({ post: async (...args) => { captured = args; return { Code: 1 }; } }, body);
    assert.equal(result.Code, 1);
    assert.match(captured[0], /platform-ocr-recognize$/);
    assert.strictEqual(captured[1], body);
    assert.ok(captured[2].timeoutMs > 0);
    assert.equal(captured[2].operationName, 'OCR recognize scan.pdf');
});
//# sourceMappingURL=ocr-tools.test.js.map