import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { sanitizeAuditContent, summarizeAuditParameters } from './audit-sanitizer.js';
import { MicroiClient } from './microi-client.js';
import { createMcpServer } from './server.js';
const marker = 'synthetic-sensitive-marker with spaces,comma\nnext-line';
const noMarker = (value) => assert.ok(!value.includes('synthetic-sensitive-marker'), 'Sensitive marker remained; content omitted.');
const redactedSentinels = ['[敏感凭据内容已隐藏]', '[含敏感赋值的日志片段已隐藏]', '[敏感凭据或临时访问地址已隐藏]'];
for (const sentinel of redactedSentinels)
    test(`固定脱敏哨兵多次/数组/编码重入保持精确幂等 ${sentinel}`, () => {
        let current = sentinel;
        for (let pass = 0; pass < 5; pass++)
            assert.equal(current = sanitizeAuditContent(current), sentinel);
        for (let layers = 0; layers <= 3; layers++) {
            let encoded = sentinel;
            for (let layer = 0; layer < layers; layer++)
                encoded = JSON.stringify(encoded);
            const source = { Action: 'Inspect', BusinessId: 'business-01', Count: 3, Payload: [encoded, { Value: sentinel }] }, raw = JSON.stringify(source);
            const safe = sanitizeAuditContent(raw);
            assert.deepEqual(JSON.parse(safe), source);
            assert.equal(sanitizeAuditContent(sanitizeAuditContent(safe)), safe);
            assert.equal(JSON.stringify(source), raw);
        }
    });
test('固定哨兵后追加任意秘密不获得前缀豁免', () => {
    for (const sentinel of redactedSentinels) {
        const raw = sentinel + ' Pwd=' + marker, safe = sanitizeAuditContent(raw);
        noMarker(safe);
        assert.equal(JSON.parse(safe).LogContentSuppressed, true);
    }
});
test('跨层业务失败安全结构与原原因保持，凭据仍消失', () => {
    const source = { Code: 0, Data: { Failures: [{ Resource: 'menu-original', Reason: 'route-conflict' }], OutputUrl: 'https://files.example.invalid/movie.mp4?X-Amz-Signature=' + marker, AuthorizationText: 'Bearer ' + marker, Error: 'password=' + marker, Nested: JSON.stringify({ Password: marker }) } }, before = JSON.stringify(source);
    let safe = sanitizeAuditContent(before);
    for (let pass = 0; pass < 4; pass++) {
        safe = sanitizeAuditContent(safe);
        noMarker(safe);
        const parsed = JSON.parse(safe);
        assert.equal(parsed.Code, 0);
        assert.equal(parsed.Data.Failures[0].Reason, 'route-conflict');
        assert.equal(parsed.Data.Failures[0].Resource, 'menu-original');
    }
    ;
    assert.equal(JSON.stringify(source), before);
});
for (const key of ['Pwd', 'PASSWORD', 'Token', 'ApiKey', 'api_key', 'Secret', 'MerchantPrivateKeyPem', 'merchant-private-key-pem', 'ApiV3Key', 'API_V3_KEY', '_UploadProof', 'upload_proof'])
    test(`审计脱敏 ${key} 保留非敏感业务键而不保留值`, () => {
        const object = { Action: 'Save', BusinessId: 'business-01', Count: 3, Nested: [{ [key]: marker }] }, before = JSON.stringify(object), safe = sanitizeAuditContent(before);
        noMarker(safe);
        const result = JSON.parse(safe);
        assert.equal(result.Action, 'Save');
        assert.equal(result.BusinessId, 'business-01');
        assert.equal(result.Count, 3);
        assert.ok(JSON.stringify(object) === before, 'Original object changed; values omitted.');
    });
test('数组、多层转义JSON、多行PEM和自由文本凭据失败关闭', () => {
    let encoded = JSON.stringify({ Pwd: marker, Payload: '-----BEGIN RSA PRIVATE KEY-----\n' + marker });
    for (let i = 0; i < 7; i++) {
        noMarker(sanitizeAuditContent(encoded));
        encoded = JSON.stringify(encoded);
    }
    for (const value of ['-----BEGIN PRIVATE KEY-----\n' + marker, 'Authorization Bearer synthetic-sensitive-marker', 'session=eyJhbGciOiJIUzI1NiJ9.synthetic-sensitive-marker.synthetic-sensitive-marker', 'Pwd=' + marker, '{"_UploadProof":"' + marker])
        noMarker(sanitizeAuditContent(value));
    const scalar = JSON.parse(sanitizeAuditContent(JSON.stringify({ Action: 'Save', Payload: '-----BEGIN PRIVATE KEY-----\n' + marker })));
    assert.equal(scalar.Action, 'Save');
});
test('长串边界前后、畸形/过深/尾随JSON只留长度统计', () => {
    for (const length of [16350, 16384, 16420]) {
        const raw = '{"Padding":"' + 'x'.repeat(length) + '","Pwd":"' + marker + '"}', safe = sanitizeAuditContent(raw), result = JSON.parse(safe);
        noMarker(safe);
        assert.equal(result.LogContentSuppressed, true);
        assert.equal(result.InputLength, raw.length);
        assert.ok(safe.length < 256);
    }
    for (const raw of ['['.repeat(40) + JSON.stringify({ Pwd: marker }) + ']'.repeat(40), '{"Action":"Save"} trailing ' + marker]) {
        const safe = sanitizeAuditContent(raw);
        noMarker(safe);
        assert.equal(JSON.parse(safe).LogContentSuppressed, true);
    }
});
test('只计键名：不读取getter/循环或任何参数值，不污染原对象', () => {
    const source = { Action: 'Save', Pwd: marker };
    Object.defineProperty(source, 'Opaque', { enumerable: true, get() { throw Error('must not access'); } });
    source.Self = source;
    const result = JSON.parse(summarizeAuditParameters(source));
    assert.equal(result.ParameterValuesOmitted, true);
    assert.equal(result.FieldCount, 4);
    assert.deepEqual(result.Fields, ['Action', 'Opaque', 'Pwd', 'Self']);
    noMarker(JSON.stringify(result));
    assert.equal(source.Self, source);
});
test('参数键名有数量/字符边界，普通文本诊断保持', () => {
    const values = {};
    for (let i = 0; i < 100; i++)
        values['Field' + i] = marker;
    values['bad\nkey'] = marker;
    values['x'.repeat(100)] = marker;
    const result = JSON.parse(summarizeAuditParameters(values));
    assert.equal(result.FieldCount, 102);
    assert.equal(result.Fields.length, 64);
    assert.equal(result.OmittedFieldCount, 38);
    assert.equal(sanitizeAuditContent('Order count expected 3 actual 2'), 'Order count expected 3 actual 2');
});
test('普通三段域名和带点业务编号不是JWT', () => { const source = { Action: 'Get', BusinessId: 'customer.application.business', Host: 'customer.platform.exampledomain', Count: 3 }; assert.deepEqual(JSON.parse(sanitizeAuditContent(JSON.stringify(source))), source); });
test('私有签名媒体与固定OpenPrivateFile的t只在日志副本遮蔽，普通HTTPS和其它t查询保留', () => {
    for (const prefix of ['https://files.example.invalid/movie.mp4?X-Amz-Credential=', 'https://files.example.invalid/movie.mp4?x-amz-signature=', 'https://files.example.invalid/audio.flac?X-Oss-Credential=', 'https://files.example.invalid/movie.mp4?OSSAccessKeyId=', 'https://files.example.invalid/movie.mp4?Expires=123&Signature=', 'https://api.example.invalid/api/HDFS/OpenPrivateFile?t=', 'https://api.example.invalid/api/HDFS/OpenPrivateFile?OsClient=fixture&Id=own&t=']) {
        const source = { Action: 'Preview', BusinessId: 'business-01', FileUrl: prefix + marker }, before = JSON.stringify(source), safe = sanitizeAuditContent(before);
        noMarker(safe);
        assert.equal(JSON.parse(safe).Action, 'Preview');
        assert.ok(JSON.stringify(source) === before, 'Business FileUrl changed.');
    }
    for (const url of ['https://customer.platform.exampledomain/report?t=123', 'https://api.example.invalid/api/HDFS/OpenPrivateFile?Id=own', 'https://api.example.invalid/api/HDFS/OpenPrivateFileOther?t=123'])
        assert.equal(sanitizeAuditContent(url), url);
});
test('真实 MicroiClient 在发审计前脱敏；不依赖旧服务端，不触碰业务参数', async () => {
    const previous = globalThis.fetch, calls = [];
    globalThis.fetch = async (input, options) => { calls.push({ url: String(input), body: JSON.parse(String(options?.body)) }); return new Response(JSON.stringify({ Code: 1, Data: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } }); };
    try {
        const client = new MicroiClient({ apiBaseUrl: 'https://fixture.invalid', osClient: 'fixture', username: '', password: '', token: 'fixture-session-only' });
        const raw = JSON.stringify({ Action: 'Save', BusinessId: 'business-01', Count: 3, MerchantPrivateKeyPem: marker });
        await client.writeAuditLog('Save', 'Authorization Bearer synthetic-sensitive-marker', raw);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, 'https://fixture.invalid/api/V8Engine/WriteMcpAuditLog');
        noMarker(JSON.stringify(calls[0].body));
        assert.equal(JSON.parse(String(calls[0].body.Content)).BusinessId, 'business-01');
        assert.ok(raw.includes('synthetic-sensitive-marker'), 'Original source changed.');
    }
    finally {
        globalThis.fetch = previous;
    }
});
test('真实MCP run_engine只审计键名；业务收到原有完整参数，确认和回执不变', async () => {
    const audits = [], executed = [], params = { Action: 'Create', Pwd: marker, Form: { _UploadProof: marker } }, backend = { writeAuditLog: async (...args) => { audits.push(args); return { Code: 1 }; }, executeEngine: async (_key, p) => { executed.push(p); return { Code: 1, Data: { BusinessId: 'business-01', Count: 1 } }; } };
    const server = createMcpServer(backend, { osClient: 'fixture', apiBaseUrl: 'https://fixture.invalid', label: 'audit-fixture', codexMode: true }), client = new Client({ name: 'audit-test', version: '1' }), [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
        const blocked = await client.callTool({ name: 'microi_codex', arguments: { action: 'microi_run_engine', params: { apiEngineKey: 'fixture-save', params } } });
        assert.equal(blocked.isError, true);
        assert.equal(audits.length, 0);
        const result = await client.callTool({ name: 'microi_codex', arguments: { action: 'microi_run_engine', params: { apiEngineKey: 'fixture-save', params, confirmExecution: 'fixture-save' } } });
        assert.notEqual(result.isError, true);
        assert.equal(audits.length, 1);
        noMarker(JSON.stringify(audits));
        assert.deepEqual(executed, [params]);
        assert.match(JSON.stringify(result), /business-01/);
    }
    finally {
        await client.close();
        await server.close();
    }
});
//# sourceMappingURL=audit-sanitizer.test.js.map