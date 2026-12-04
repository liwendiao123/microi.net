import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { protectSessionToken, unprotectSessionToken } from './workspace-protected-credentials.js';
import { buildMicroAppEntryUrl, buildTokenFileLookupKeys, isAuthenticationFailureResponse, isTenantConfigurationFailureResponse, MicroiClient, } from './microi-client.js';
/** 当前测试的内存 Secret Service；只模拟 OS 边界，不访问开发机或 CI 用户钥匙环。 */
function isolateLinuxSessionStore(t) {
    if (process.platform !== 'linux')
        return;
    const values = new Map();
    t.mock.method(childProcess, 'spawnSync', ((command, args, options) => {
        assert.equal(command, '/usr/bin/secret-tool');
        const store = args[0] === 'store';
        assert.ok(store || args[0] === 'lookup');
        const attributes = args.slice(store ? 2 : 1);
        assert.deepEqual(attributes.slice(0, 3), ['service', 'net.microi.cli.session.v1', 'account']);
        assert.equal(attributes.length, 4);
        const account = attributes[3];
        assert.match(account, /^[a-f0-9]{64}$/);
        if (store) {
            assert.equal(args[1], '--label=Microi CLI credentials');
            assert.equal(typeof options.input, 'string');
            const encoded = options.input;
            const token = Buffer.from(encoded, 'base64').toString('utf8');
            assert.equal(crypto.createHash('sha256').update(token).digest('hex'), account);
            assert.ok(!args.join(' ').includes(token), 'session secret stays out of argv');
            values.set(account, encoded);
        }
        const stdout = store ? '' : values.get(account) || '';
        return { pid: 0, output: [null, stdout, ''], stdout, stderr: '', status: store || values.has(account) ? 0 : 1, signal: null };
    }));
}
test('token rotation preserves unrelated connections and required platform protection', t => {
    isolateLinuxSessionStore(t);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-mixed-session-'));
    const file = path.join(dir, 'tokens.json');
    const [own] = buildTokenFileLookupKeys('http://127.0.0.1:8888', 'fixture', '', '');
    const unrelated = 'http://127.0.0.1:9999|other';
    try {
        const otherCipher = protectSessionToken('other-session');
        fs.writeFileSync(file, JSON.stringify({ [own]: 'legacy-session', [unrelated]: otherCipher }));
        const client = new MicroiClient({ apiBaseUrl: 'http://127.0.0.1:8888', osClient: 'fixture', username: '', password: '', token: 'rotated-session', tokenFilePath: file });
        client.writeTokenToFile();
        let result = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.equal(unprotectSessionToken(result[own]), 'rotated-session');
        if (process.platform === 'linux') {
            assert.match(result[own], /^secretservice-session-v1:[a-f0-9]{64}$/);
            assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /rotated-session|other-session/);
        }
        else
            assert.equal(result[own], 'rotated-session');
        assert.equal(result[unrelated], otherCipher);
        result[own] = protectSessionToken('previous-session');
        fs.writeFileSync(file, JSON.stringify(result));
        client.writeTokenToFile();
        result = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.equal(unprotectSessionToken(result[own]), 'rotated-session');
        assert.equal(result[unrelated], otherCipher);
        client.destroy();
    }
    finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
test('running MCP adopts an explicit replacement and ignores a late rotation from the old session', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-running-session-'));
    const file = path.join(dir, 'tokens.json');
    const apiBaseUrl = 'http://127.0.0.1:8888';
    const [own] = buildTokenFileLookupKeys(apiBaseUrl, 'fixture', 'Product', 'Internal');
    const [other] = buildTokenFileLookupKeys(apiBaseUrl, 'fixture', 'Product', 'External');
    const makeToken = (Did) => `header.${Buffer.from(JSON.stringify({ Did, OsClient: 'fixture' })).toString('base64url')}.signature`;
    const original = makeToken('CLI:old');
    const imported = makeToken('CLI:admin');
    const denied = makeToken('CLI:denied');
    const requests = [];
    let completeOldRequest;
    const oldResponse = new Promise(resolve => { completeOldRequest = resolve; });
    t.mock.method(globalThis, 'fetch', async (_input, options) => {
        const headers = new Headers(options.headers);
        const authorization = headers.get('Authorization');
        requests.push([authorization, headers.get('did')]);
        if (requests.length === 1)
            return oldResponse;
        return authorization === `Bearer ${imported}`
            ? Response.json({ Code: 1, Data: { OsClient: 'fixture' } })
            : Response.json({ Code: 0, Msg: 'No MCP permission' }, { status: 403 });
    });
    const config = { apiBaseUrl, osClient: 'fixture', osClientType: 'Product', osClientNetwork: 'Internal',
        username: '', password: '', token: original, tokenFilePath: file, followSharedSession: true };
    fs.writeFileSync(file, JSON.stringify({ [own]: original, [other]: 'other-environment-token' }));
    const client = new MicroiClient(config);
    try {
        const inFlight = client.getStatus();
        fs.writeFileSync(file, JSON.stringify({ [own]: imported, [other]: 'other-environment-token' }));
        assert.equal((await client.getStatus()).Code, 1);
        completeOldRequest(Response.json({ Code: 1 }, { headers: { authorization: makeToken('CLI:old-rotation') } }));
        await inFlight;
        assert.equal((await client.getStatus()).Code, 1);
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))[own], imported);
        fs.writeFileSync(file, JSON.stringify({ [own]: denied, [other]: 'other-environment-token' }));
        await assert.rejects(client.getStatus(), /HTTP 403/);
        assert.deepEqual(requests, [
            [`Bearer ${original}`, 'CLI:old'],
            [`Bearer ${imported}`, 'CLI:admin'],
            [`Bearer ${imported}`, 'CLI:admin'],
            [`Bearer ${denied}`, 'CLI:denied'],
        ]);
    }
    finally {
        completeOldRequest(Response.json({ Code: 0 }));
        client.destroy();
        const resolved = fs.realpathSync(dir);
        assert.equal(path.dirname(resolved), fs.realpathSync(os.tmpdir()));
        fs.rmSync(resolved, { recursive: true });
    }
});
test('micro-app entry URL preserves tenant binding and escapes path segments', () => {
    assert.equal(buildMicroAppEntryUrl('https://microi.test/', 'junchi tenant', 'mcp/vue-test'), 'https://microi.test/micro-app/junchi%20tenant/mcp%2Fvue-test/index.html');
});
test('micro-app runtime probe distinguishes readable HTML from gateway failure', async () => {
    const originalFetch = globalThis.fetch;
    try {
        const completeHtml = '<!doctype html><html><head></head><body><div id="app"></div></body></html>';
        globalThis.fetch = async () => new Response(completeHtml, {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
        const success = await createClient().probeMicroAppEntry('mcp-ai-vue-test');
        assert.equal(success.ok, true);
        assert.equal(success.status, 200);
        assert.equal(success.bodyBytes, Buffer.byteLength(completeHtml));
        assert.equal(success.hasHead, true);
        assert.equal(success.hasBody, true);
        globalThis.fetch = async () => new Response('<div id="app"></div>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
        const fragment = await createClient().probeMicroAppEntry('mcp-ai-vue-test');
        assert.equal(fragment.ok, false);
        assert.match(fragment.error || '', /complete HTML/u);
        globalThis.fetch = async () => new Response('upstream storage unavailable', { status: 502 });
        const failure = await createClient().probeMicroAppEntry('mcp-ai-vue-test');
        assert.equal(failure.ok, false);
        assert.equal(failure.status, 502);
        assert.match(failure.error || '', /HTTP 502/u);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
function jsonResponse(body) {
    return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
    });
}
function createClient() {
    return new MicroiClient({
        apiBaseUrl: 'https://microi.test',
        username: '',
        password: '',
        osClient: 'demo',
        token: 'test-token',
        requestTimeoutMs: 1_000,
        writeRequestTimeoutMs: 1_000,
    });
}
test('authentication failure detection covers signature/version errors but not invalid tenant configuration', () => {
    assert.equal(isAuthenticationFailureResponse({
        Code: 1001,
        Msg: 'Token签名验证失败，请重新登录',
        DataAppend: { ReasonCode: 'AuthVersionChanged' },
    }), true);
    assert.equal(isAuthenticationFailureResponse({
        Code: 1002,
        Msg: '身份验证失败',
    }), true);
    assert.equal(isAuthenticationFailureResponse({
        Code: 0,
        Msg: 'Token签名验证失败，请重新登录',
    }), true);
    assert.equal(isTenantConfigurationFailureResponse({
        Code: 1001,
        Msg: '无效的租户标识：demo',
    }), true);
    assert.equal(isAuthenticationFailureResponse({
        Code: 1001,
        Msg: '无效的租户标识：demo',
    }), false);
});
test('token-file lookup prefers exact tenant identity and retains legacy fallbacks', () => {
    assert.deepEqual(buildTokenFileLookupKeys('https://microi.test/', 'demo', 'Product', 'Internal'), [
        'https://microi.test|demo|Product|Internal',
        'https://microi.test|demo||',
        'https://microi.test|demo|Product',
        'https://microi.test|demo',
        'https://microi.test',
    ]);
    assert.deepEqual(buildTokenFileLookupKeys('https://microi.test/', 'demo'), ['https://microi.test|demo||', 'https://microi.test|demo', 'https://microi.test']);
    assert.deepEqual(buildTokenFileLookupKeys('https://microi.test/', 'demo', 'Product'), [
        'https://microi.test|demo|Product|',
        'https://microi.test|demo||',
        'https://microi.test|demo|Product',
        'https://microi.test|demo',
        'https://microi.test',
    ]);
    assert.deepEqual(buildTokenFileLookupKeys('https://microi.test/', 'demo', '', 'Internal'), [
        'https://microi.test|demo||Internal',
        'https://microi.test|demo||',
        'https://microi.test|demo|Internal',
        'https://microi.test|demo',
        'https://microi.test',
    ]);
});
test('empty type/network still selects the canonical broker token before a stale legacy alias', () => {
    const tokens = {
        'https://microi.test|demo||': 'broker-refreshed-token',
        'https://microi.test|demo': 'stale-legacy-token',
    };
    const selected = buildTokenFileLookupKeys('https://microi.test', 'demo')
        .map(key => tokens[key])
        .find(Boolean);
    assert.equal(selected, 'broker-refreshed-token');
});
test('typed MCP reload chooses a newer untyped tenant token over a stale exact alias', () => {
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const jwt = (issuedAt, suffix) => `${encode({ alg: 'none' })}.${encode({ MicroiTokenIssuedAt: issuedAt, suffix })}.signature`;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-mcp-token-selection-'));
    const tokenFilePath = path.join(tempDir, 'tokens.json');
    const staleExact = jwt(100, 'typed-exact');
    const refreshedUntyped = jwt(200, 'untyped');
    try {
        fs.writeFileSync(tokenFilePath, JSON.stringify({
            'https://microi.test|demo|Product|Internal': staleExact,
            'https://microi.test|demo||': refreshedUntyped,
        }));
        const client = new MicroiClient({
            apiBaseUrl: 'https://microi.test',
            username: '',
            password: '',
            osClient: 'demo',
            osClientType: 'Product',
            osClientNetwork: 'Internal',
            token: staleExact,
            tokenFilePath,
        });
        assert.equal(client.reloadTokenFromFile(), true);
        assert.equal(client.token, refreshedUntyped);
        client.destroy();
    }
    finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});
test('MCP requests credential-free VS Code recovery and reloads the rotated token file', async () => {
    const originalFetch = globalThis.fetch;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-mcp-auth-recovery-'));
    const tokenFilePath = path.join(tempDir, 'tokens.json');
    const recoveryDir = path.join(tempDir, 'recovery');
    const apiBaseUrl = 'https://microi.test';
    const osClient = 'demo';
    const osClientType = 'Product';
    const osClientNetwork = 'Internal';
    const tokenKey = `${apiBaseUrl}|${osClient}|${osClientType}|${osClientNetwork}`;
    fs.writeFileSync(tokenFilePath, JSON.stringify({ [tokenKey]: 'old-token' }));
    let statusCalls = 0;
    let refreshCalls = 0;
    const recoveryPayloads = [];
    let brokerTimer;
    try {
        globalThis.fetch = async (input, init) => {
            const url = String(input);
            if (url.endsWith('/api/SysUser/RefreshToken')) {
                refreshCalls += 1;
                return jsonResponse({
                    Code: 1001,
                    Data: null,
                    Msg: 'Token签名验证失败，请重新登录',
                    DataAppend: { ReasonCode: 'AuthVersionChanged' },
                });
            }
            if (url.endsWith('/api/V8Engine/GetStatus')) {
                statusCalls += 1;
                const headers = new Headers(init?.headers);
                if (headers.get('Authorization') === 'Bearer new-token') {
                    return jsonResponse({ Code: 1, Data: { ok: true }, Msg: '' });
                }
                return jsonResponse({
                    Code: 1001,
                    Data: null,
                    Msg: 'Token签名验证失败，请重新登录',
                    DataAppend: { ReasonCode: 'AuthVersionChanged' },
                });
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        brokerTimer = setInterval(() => {
            if (!fs.existsSync(recoveryDir)) {
                return;
            }
            const requests = fs.readdirSync(recoveryDir).filter(name => name.endsWith('.json'));
            if (requests.length === 0) {
                return;
            }
            for (const request of requests) {
                recoveryPayloads.push(JSON.parse(fs.readFileSync(path.join(recoveryDir, request), 'utf8')));
            }
            fs.writeFileSync(tokenFilePath, JSON.stringify({ [tokenKey]: 'new-token' }));
            for (const request of requests)
                fs.rmSync(path.join(recoveryDir, request), { force: true });
        }, 25);
        const client = new MicroiClient({
            apiBaseUrl,
            username: '',
            password: '',
            osClient,
            osClientType,
            osClientNetwork,
            token: 'old-token',
            tokenFilePath,
            authRecoveryRequestDir: recoveryDir,
            requestTimeoutMs: 1_000,
        });
        const result = await client.getStatus();
        assert.equal(result.Code, 1);
        assert.equal(statusCalls, 2);
        assert.equal(refreshCalls, 1);
        assert.equal(recoveryPayloads.length, 1);
        assert.equal(recoveryPayloads[0]?.apiBaseUrl, apiBaseUrl);
        assert.equal(recoveryPayloads[0]?.osClient, osClient);
        assert.equal(recoveryPayloads[0]?.osClientType, osClientType);
        assert.equal(recoveryPayloads[0]?.osClientNetwork, osClientNetwork);
        assert.equal(recoveryPayloads[0]?.failedTokenHash, crypto.createHash('sha256').update('old-token').digest('hex'));
    }
    finally {
        if (brokerTimer)
            clearInterval(brokerTimer);
        globalThis.fetch = originalFetch;
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});
test('MCP escalates to VS Code recovery when a refresh-issued token is immediately rejected', async (t) => {
    isolateLinuxSessionStore(t);
    const originalFetch = globalThis.fetch;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'microi-mcp-rejected-refresh-'));
    const tokenFilePath = path.join(tempDir, 'tokens.json');
    const recoveryDir = path.join(tempDir, 'recovery');
    const apiBaseUrl = 'https://microi.test';
    const osClient = 'demo';
    const osClientType = 'Product';
    const osClientNetwork = 'Internal';
    const tokenKey = `${apiBaseUrl}|${osClient}|${osClientType}|${osClientNetwork}`;
    const refreshIssuedToken = 'refresh-issued-but-rejected-token';
    const extensionHeldToken = 'different-extension-held-token';
    const recoveredToken = 'secret-storage-relogin-token';
    fs.writeFileSync(tokenFilePath, JSON.stringify({ [tokenKey]: 'old-token' }));
    let statusCalls = 0;
    let refreshCalls = 0;
    const recoveryPayloads = [];
    let brokerTimer;
    try {
        globalThis.fetch = async (input, init) => {
            const url = String(input);
            if (url.endsWith('/api/SysUser/RefreshToken')) {
                refreshCalls += 1;
                return new Response(JSON.stringify({ Code: 1, Data: {}, Msg: '' }), {
                    status: 200,
                    headers: {
                        'Content-Type': 'application/json',
                        authorization: `Bearer ${refreshIssuedToken}`,
                    },
                });
            }
            if (url.endsWith('/api/V8Engine/GetStatus')) {
                statusCalls += 1;
                const headers = new Headers(init?.headers);
                if (headers.get('Authorization') === `Bearer ${recoveredToken}`) {
                    return jsonResponse({ Code: 1, Data: { ok: true }, Msg: '' });
                }
                return jsonResponse({
                    Code: 1001,
                    Data: null,
                    Msg: 'Token签名验证失败，请重新登录',
                    DataAppend: { ReasonCode: 'AuthVersionChanged' },
                });
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        brokerTimer = setInterval(() => {
            if (!fs.existsSync(recoveryDir)) {
                return;
            }
            const requests = fs.readdirSync(recoveryDir).filter(name => name.endsWith('.json'));
            if (requests.length === 0) {
                return;
            }
            for (const request of requests) {
                recoveryPayloads.push(JSON.parse(fs.readFileSync(path.join(recoveryDir, request), 'utf8')));
            }
            // 真实 VS Code broker 会先同步扩展宿主已持有的不同 Token；
            // 若该 Token 也被后端拒绝，第二个请求的哈希与宿主当前 Token 一致，才会触发重登。
            const brokerToken = recoveryPayloads.length === 1 ? extensionHeldToken : recoveredToken;
            fs.writeFileSync(tokenFilePath, JSON.stringify({ [tokenKey]: process.platform === 'linux' ? protectSessionToken(brokerToken) : brokerToken }));
            for (const request of requests)
                fs.rmSync(path.join(recoveryDir, request), { force: true });
        }, 25);
        const client = new MicroiClient({
            apiBaseUrl,
            username: '',
            password: '',
            osClient,
            osClientType,
            osClientNetwork,
            token: 'old-token',
            tokenFilePath,
            authRecoveryRequestDir: recoveryDir,
            requestTimeoutMs: 1_000,
        });
        const result = await client.getStatus();
        assert.equal(result.Code, 1);
        assert.equal(statusCalls, 4);
        assert.equal(refreshCalls, 1, 'rejected replacement token must not enter another refresh loop');
        assert.equal(recoveryPayloads.length, 2);
        assert.equal(recoveryPayloads[0]?.failedTokenHash, crypto.createHash('sha256').update(refreshIssuedToken).digest('hex'), 'VS Code broker must receive the hash of the replacement token that was actually rejected');
        assert.equal(recoveryPayloads[1]?.failedTokenHash, crypto.createHash('sha256').update(extensionHeldToken).digest('hex'), 'a rejected extension-held token must trigger the broker relogin branch in the same bounded request');
        const storedTokens = JSON.parse(fs.readFileSync(tokenFilePath, 'utf8'));
        assert.equal(unprotectSessionToken(storedTokens[tokenKey]), recoveredToken);
        if (process.platform === 'linux') {
            assert.match(storedTokens[tokenKey], /^secretservice-session-v1:[a-f0-9]{64}$/);
            assert.ok(!fs.readFileSync(tokenFilePath, 'utf8').includes(recoveredToken));
        }
    }
    finally {
        if (brokerTimer)
            clearInterval(brokerTimer);
        globalThis.fetch = originalFetch;
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
});
test('saveEngineCode confirms an uncertain write by readback', async () => {
    const originalFetch = globalThis.fetch;
    const initialCode = 'return { Code: 1 };';
    let storedCode = '';
    let storedResponseType = 'JSON';
    let updatePayload;
    try {
        globalThis.fetch = async (input, init) => {
            const url = String(input);
            if (url.endsWith('/api/V8Engine/GetApiEngineCode')) {
                return jsonResponse({
                    Code: 1,
                    Data: {
                        ApiEngineKey: 'transport-probe',
                        ApiV8Code: storedCode || initialCode,
                        SourceSha256: crypto.createHash('sha256').update(storedCode || initialCode).digest('hex'),
                        Version: 'v1.0.0',
                        ResponseType: storedResponseType,
                    },
                    Msg: '',
                });
            }
            if (url.endsWith('/api/V8Engine/UpdateApiEngineCode')) {
                const payload = JSON.parse(String(init?.body || '{}'));
                updatePayload = payload;
                storedCode = Buffer.from(String(payload.ApiV8CodeBase64 || ''), 'base64').toString('utf8');
                storedResponseType = String(payload.ResponseType || storedResponseType);
                throw new TypeError('socket closed after request body was sent');
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        const result = await createClient().saveEngineCode('transport-probe', 'return { Code: 1, Data: "ok" };', { baseCode: initialCode, functionDescription: '传输恢复测试', responseType: 'Stream' });
        assert.equal(result.Code, 1);
        assert.equal(result.Data.RecoveredAfterTransportError, true);
        assert.match(storedCode, /return \{ Code: 1, Data: "ok" \};/);
        assert.match(String(updatePayload?.ChangeSummary || ''), /^v\d+\.\d+\.\d+ /);
        assert.equal(updatePayload?.ResponseType, 'Stream');
        assert.equal(storedResponseType, 'Stream');
        assert.equal(updatePayload?.ChangeHistory, undefined);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
test('saveEngineCode blocks suspicious large source reduction unless explicitly confirmed', async () => {
    const originalFetch = globalThis.fetch;
    const initialCode = `// full source\n${'var value = 1;\n'.repeat(700)}`;
    let updateCalls = 0;
    try {
        globalThis.fetch = async (input) => {
            const url = String(input);
            if (url.endsWith('/api/V8Engine/GetApiEngineCode')) {
                return jsonResponse({
                    Code: 1,
                    Data: {
                        ApiEngineKey: 'large-engine',
                        ApiV8Code: initialCode,
                        SourceSha256: crypto.createHash('sha256').update(initialCode).digest('hex'),
                        Version: 'v1.0.0',
                    },
                    Msg: '',
                });
            }
            if (url.endsWith('/api/V8Engine/UpdateApiEngineCode')) {
                updateCalls += 1;
                return jsonResponse({ Code: 1, Data: {}, Msg: '' });
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        await assert.rejects(createClient().saveEngineCode('large-engine', 'return { Code: 1 };', { baseCode: initialCode }), /减少超过 15%/);
        assert.equal(updateCalls, 0);
        const confirmed = await createClient().saveEngineCode('large-engine', 'return { Code: 1 };', { baseCode: initialCode, confirmLargeReduction: true });
        assert.equal(confirmed.Code, 1);
        assert.equal(updateCalls, 1);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
test('saveEngineCode merges a change that wins the final write race and rejects a later overlapping change', async (t) => {
    const originalFetch = globalThis.fetch;
    const base = 'var left = 1;\n// a\n// b\n// c\n// d\nvar right = 1;\n';
    const local = base.replace('left = 1', 'left = 2');
    let remote = base;
    let attempts = 0;
    const hash = (source) => crypto.createHash('sha256').update(source).digest('hex');
    t.after(() => { globalThis.fetch = originalFetch; });
    globalThis.fetch = async (input, init) => {
        const url = String(input);
        if (url.endsWith('/GetApiEngineCode')) {
            return jsonResponse({ Code: 1, Data: { ApiV8Code: remote, SourceSha256: hash(remote), Version: 'v1.0.0' } });
        }
        const payload = JSON.parse(String(init?.body || '{}'));
        assert.equal(payload.ExpectedSourceSha256, hash(remote));
        attempts += 1;
        if (attempts === 1) {
            remote = base.replace('right = 1', 'right = 4');
            return jsonResponse({ Code: 409, Msg: 'SOURCE_BASELINE_CHANGED' });
        }
        remote = Buffer.from(payload.ApiV8CodeBase64, 'base64').toString('utf8');
        return jsonResponse({ Code: 1, Data: { SourceSha256: hash(remote) } });
    };
    const client = createClient();
    assert.equal((await client.saveEngineCode('shared', local, { baseCode: base })).Code, 1);
    assert.match(remote, /left = 2[\s\S]+right = 4/u);
    const conflict = await client.saveEngineCode('shared', base.replace('left = 1', 'left = 3'), { baseCode: base });
    assert.equal(conflict.Code, 409);
    assert.equal(attempts, 2);
    assert.match(remote, /left = 2[\s\S]+right = 4/u);
});
test('saveEventCode confirms an uncertain write by readback', async () => {
    const originalFetch = globalThis.fetch;
    let storedCode = '';
    try {
        globalThis.fetch = async (input, init) => {
            const url = String(input);
            if (url.endsWith('/api/V8Engine/GetV8EventCode')) {
                return jsonResponse({
                    Code: 1,
                    Data: {
                        FormEngineKey: 'diy_test',
                        EventType: 'SubmitAfterServerV8',
                        V8Code: storedCode || '// old',
                        SourceSha256: crypto.createHash('sha256').update(storedCode || '// old').digest('hex'),
                    },
                    Msg: '',
                });
            }
            if (url.endsWith('/api/V8Engine/UpdateV8EventCode')) {
                const payload = JSON.parse(String(init?.body || '{}'));
                storedCode = payload.V8Code || '';
                throw new TypeError('connection reset after write');
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        const result = await createClient().saveEventCode('diy_test', 'SubmitAfterServerV8', 'return { Code: 1 };', { baseCode: '// old', functionDescription: '事件传输恢复测试' });
        assert.equal(result.Code, 1);
        assert.equal(result.Data.RecoveredAfterTransportError, true);
        assert.match(storedCode, /return \{ Code: 1 \};/);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
test('createEngine confirms an uncertain write by readback', async () => {
    const originalFetch = globalThis.fetch;
    let storedEngine;
    let createPayload;
    try {
        globalThis.fetch = async (input, init) => {
            const url = String(input);
            if (url.endsWith('/api/V8Engine/CreateApiEngine')) {
                const payload = JSON.parse(String(init?.body || '{}'));
                createPayload = payload;
                storedEngine = {
                    ApiEngineKey: payload.ApiEngineKey,
                    ApiName: payload.ApiName,
                    ApiAddress: payload.ApiAddress,
                    V8Limit: payload.V8Limit,
                    ResponseType: payload.ResponseType,
                    ApiV8Code: Buffer.from(String(payload.ApiV8CodeBase64 || ''), 'base64').toString('utf8'),
                    Version: payload.Version,
                };
                throw new TypeError('connection reset after engine creation');
            }
            if (url.endsWith('/api/V8Engine/GetApiEngineCode')) {
                return jsonResponse(storedEngine
                    ? { Code: 1, Data: storedEngine, Msg: '' }
                    : { Code: 0, Data: null, Msg: 'not found' });
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        const result = await createClient().createEngine({
            ApiEngineKey: 'create-transport-probe',
            ApiName: 'Create transport probe',
            Code: 'return { Code: 1, Data: "ok" };',
            V8Limit: 0,
            ResponseType: 'Stream',
            functionDescription: '创建接口引擎传输恢复测试',
        });
        assert.equal(result.Code, 1);
        assert.equal(result.Data.RecoveredAfterTransportError, true);
        assert.equal(result.Data.Verified, true);
        assert.equal(storedEngine?.V8Limit, 0);
        assert.equal(storedEngine?.ResponseType, 'Stream');
        assert.match(String(storedEngine?.ApiV8Code || ''), /return \{ Code: 1, Data: "ok" \};/);
        assert.match(String(createPayload?.ChangeSummary || ''), /^v\d+\.\d+\.\d+ /);
        assert.equal(createPayload?.ChangeHistory, undefined);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
test('updateEngineRuntimeLimit updates only V8Limit and verifies explicit true', async () => {
    const originalFetch = globalThis.fetch;
    const storedEngine = {
        ApiEngineKey: 'runtime-policy-probe',
        ApiV8Code: 'return { Code: 1 };',
        V8Limit: 0,
    };
    try {
        globalThis.fetch = async (input, init) => {
            const url = String(input);
            if (url.endsWith('/api/V8Engine/UpdateApiEngineCode')) {
                const payload = JSON.parse(String(init?.body || '{}'));
                assert.equal(payload.ApiEngineKey, 'runtime-policy-probe');
                assert.equal(payload.V8Limit, 1);
                assert.equal(payload.ApiV8CodeBase64, undefined);
                assert.equal(payload.ApiV8Code, undefined);
                storedEngine.V8Limit = payload.V8Limit;
                return jsonResponse({ Code: 1, Data: { V8Limit: 1 }, Msg: '' });
            }
            if (url.endsWith('/api/V8Engine/GetApiEngineCode')) {
                return jsonResponse({ Code: 1, Data: storedEngine, Msg: '' });
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        const result = await createClient().updateEngineRuntimeLimit('runtime-policy-probe', true);
        assert.equal(result.Code, 1);
        assert.equal(result.Data.Verified, true);
        assert.equal(result.Data.V8Limit, 1);
        assert.equal(storedEngine.ApiV8Code, 'return { Code: 1 };');
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
test('createEngine bounds each recovery readback with the short timeout', async () => {
    const originalFetch = globalThis.fetch;
    let readbackCount = 0;
    let storedEngine;
    try {
        globalThis.fetch = async (input, init) => {
            const url = String(input);
            if (url.endsWith('/api/V8Engine/CreateApiEngine')) {
                const payload = JSON.parse(String(init?.body || '{}'));
                storedEngine = {
                    ApiEngineKey: payload.ApiEngineKey,
                    ApiV8Code: Buffer.from(String(payload.ApiV8CodeBase64 || ''), 'base64').toString('utf8'),
                };
                throw new TypeError('write response lost');
            }
            if (url.endsWith('/api/V8Engine/GetApiEngineCode')) {
                readbackCount++;
                if (readbackCount === 1) {
                    return await new Promise((_resolve, reject) => {
                        const signal = init?.signal;
                        const abort = () => reject(new DOMException('Aborted', 'AbortError'));
                        if (signal?.aborted) {
                            abort();
                            return;
                        }
                        signal?.addEventListener('abort', abort, { once: true });
                    });
                }
                return jsonResponse({ Code: 1, Data: storedEngine, Msg: '' });
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        const client = new MicroiClient({
            apiBaseUrl: 'https://microi.test',
            username: '',
            password: '',
            osClient: 'demo',
            token: 'test-token',
            requestTimeoutMs: 120_000,
            writeRequestTimeoutMs: 1_000,
            readbackRequestTimeoutMs: 1_000,
        });
        const startedAt = Date.now();
        const result = await client.createEngine({
            ApiEngineKey: 'bounded-readback-probe',
            ApiName: 'Bounded readback probe',
            Code: 'return { Code: 1 };',
        });
        const elapsedMs = Date.now() - startedAt;
        assert.equal(result.Code, 1);
        assert.equal(readbackCount, 2);
        assert.ok(elapsedMs >= 900, `expected first readback to time out, elapsed=${elapsedMs}ms`);
        assert.ok(elapsedMs < 4_000, `recovery readback was not bounded, elapsed=${elapsedMs}ms`);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
test('updateModule verifies menu JSON after an uncertain write', async () => {
    const originalFetch = globalThis.fetch;
    let storedModule = {
        Id: 'menu-1',
        MoreBtns: '[]',
    };
    try {
        globalThis.fetch = async (input, init) => {
            const url = String(input);
            if (url.endsWith('/api/V8Engine/UpdateModule')) {
                const payload = JSON.parse(String(init?.body || '{}'));
                storedModule = {
                    ...storedModule,
                    ...payload,
                    Id: String(payload.ModuleId || payload.Id || storedModule.Id),
                };
                throw new TypeError('response stream closed');
            }
            if (url.endsWith('/api/V8Engine/GetModule')) {
                return jsonResponse({ Code: 1, Data: storedModule, Msg: '' });
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        const result = await createClient().updateModule({
            ModuleId: 'menu-1',
            MenuBadgeEnabled: 1,
            MenuBadgeApiEngineKey: 'purchase_contract_menu_badge',
            EnableViewSchema: 1,
            ViewSchema: JSON.stringify({
                Views: [
                    {
                        Scene: 'List',
                        Device: 'PC',
                        Layout: {
                            List: {
                                Columns: [{
                                        Field: 'ContractName',
                                        Lines: ['ContractName', 'SignerName'],
                                        TrailingFields: [{ Name: 'Status', DisplayStyle: 'Tag' }],
                                    }],
                            },
                        },
                    },
                    {
                        Scene: 'Card',
                        Device: 'Mobile',
                        Layout: {
                            Card: {
                                TitleField: 'ContractName',
                                TopFields: ['Status'],
                                RightFields: [{ Name: 'Amount', Format: 'currency' }],
                                BottomFields: ['ContractNo'],
                            },
                        },
                    },
                ],
            }),
            MoreBtns: JSON.stringify([{
                    Id: 'button-1',
                    Name: '测试',
                    V8Code: 'V8.Result = true;',
                    _RawName: '测试',
                }]),
        });
        assert.equal(result.Code, 1);
        assert.equal(result.Data.RecoveredAfterTransportError, true);
        assert.equal(result.Data.Verified, true);
        assert.equal(storedModule.MenuBadgeEnabled, 1);
        assert.equal(storedModule.MenuBadgeApiEngineKey, 'purchase_contract_menu_badge');
        const savedSchema = JSON.parse(String(storedModule.ViewSchema));
        assert.ok(savedSchema.Views[0].Layout.List);
        assert.ok(savedSchema.Views[1].Layout.Card);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
test('updateModule rejects a false success when EditCodeShowV8 is not persisted', async () => {
    const originalFetch = globalThis.fetch;
    let receivedEditCodeShowV8 = '';
    try {
        globalThis.fetch = async (input, init) => {
            const url = String(input);
            if (url.endsWith('/api/V8Engine/UpdateModule')) {
                const payload = JSON.parse(String(init?.body || '{}'));
                receivedEditCodeShowV8 = String(payload.EditCodeShowV8 || '');
                return jsonResponse({ Code: 1, Data: { Id: 'menu-visibility' }, Msg: '' });
            }
            if (url.endsWith('/api/V8Engine/GetModule')) {
                return jsonResponse({
                    Code: 1,
                    Data: {
                        Id: 'menu-visibility',
                        EditCodeShowV8: '',
                    },
                    Msg: '',
                });
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        const result = await createClient().updateModule({
            ModuleId: 'menu-visibility',
            EditCodeShowV8: 'return V8.Form.Status === "Draft";',
        });
        assert.equal(receivedEditCodeShowV8, 'return V8.Form.Status === "Draft";');
        assert.equal(result.Code, 0);
        assert.match(result.Msg || '', /EditCodeShowV8/);
        assert.deepEqual(result.Data.Mismatches, ['EditCodeShowV8']);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
test('createModule completes and verifies MicroService menu linkage after the idempotent create call', async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    try {
        globalThis.fetch = async (input, init) => {
            const url = String(input);
            const body = JSON.parse(String(init?.body || '{}'));
            requests.push({ url, body });
            if (url.endsWith('/api/V8Engine/CreateModule')) {
                return jsonResponse({ Code: 1, Data: { ModuleId: 'menu-1', Url: '/micro-app/mcp-ai-vue-test/context-test', IconClass: 'Calendar' }, Msg: '' });
            }
            if (url.endsWith('/api/V8Engine/UpdateModule')) {
                return jsonResponse({ Code: 1, Data: { ModuleId: 'menu-1' }, Msg: '' });
            }
            if (url.endsWith('/api/V8Engine/GetModule')) {
                return jsonResponse({
                    Code: 1,
                    Data: {
                        Id: 'menu-1',
                        IconClass: 'Calendar',
                        IsMicroiService: 1,
                        OpenType: 'MicroService',
                        ComponentName: 'MicroService',
                        ComponentPath: '/micro-app/host',
                        Url: '/micro-app/mcp-ai-vue-test/context-test',
                        MicroServiceId: 'service-1',
                        MicroServicePageId: 'page-1',
                        MicroServiceRoutePath: '/context-test',
                    },
                    Msg: '',
                });
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        const result = await createClient().createModule({
            Name: '上下文测试',
            IconClass: 'Calendar',
            ParentId: 'test-parent',
            OpenType: 'MicroService',
            ComponentName: 'MicroService',
            ComponentPath: '/micro-app/host',
            Url: '/micro-app/mcp-ai-vue-test/context-test',
            IsMicroiService: 1,
            MicroServiceId: 'service-1',
            MicroServicePageId: 'page-1',
            MicroServiceRoutePath: '/context-test',
            MicroServiceKey: 'mcp-ai-vue-test',
        });
        assert.equal(result.Code, 1);
        assert.equal(result.Data.MicroServiceBindingVerified, true);
        assert.equal(requests.filter(request => request.url.endsWith('/api/V8Engine/CreateModule')).length, 1);
        assert.equal(requests.filter(request => request.url.endsWith('/api/V8Engine/UpdateModule')).length, 1);
        assert.equal(requests.filter(request => request.url.endsWith('/api/V8Engine/GetModule')).length, 2);
        const update = requests.find(request => request.url.endsWith('/api/V8Engine/UpdateModule'))?.body;
        assert.equal(update?.MicroServicePageId, 'page-1');
        assert.equal(update?.MicroServiceRoutePath, '/context-test');
        assert.equal(update?.MicroServiceKey, undefined);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
test('createTableIndex confirms an uncertain DDL write by normalized index readback', async () => {
    const originalFetch = globalThis.fetch;
    let indexes = [];
    try {
        globalThis.fetch = async (input, init) => {
            const url = String(input);
            if (url.endsWith('/api/V8Engine/CreateTableIndex')) {
                const payload = JSON.parse(String(init?.body || '{}'));
                indexes = [{
                        Key_name: payload.IndexName,
                        Column_name: (payload.Columns || []).join(', '),
                        Columns: payload.Columns,
                        Non_unique: payload.Unique ? 0 : 1,
                        IsUnique: Boolean(payload.Unique),
                        Is_primary: 0,
                        IsPrimary: false,
                    }];
                throw new TypeError('connection reset after CREATE INDEX');
            }
            if (url.endsWith('/api/V8Engine/GetTableIndexes')) {
                return jsonResponse({ Code: 1, Data: indexes, Msg: '' });
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        const result = await createClient().createTableIndex({
            TableName: 'biz_order',
            IndexName: 'uk_biz_order_osclient_orderno',
            Columns: ['OsClient', 'OrderNo'],
            Unique: true,
        });
        assert.equal(result.Code, 1);
        assert.equal(result.Data.RecoveredAfterTransportError, true);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
test('dropTableIndex confirms an uncertain DDL write by absence readback', async () => {
    const originalFetch = globalThis.fetch;
    let indexes = [{
            Key_name: 'idx_biz_order_status',
            Column_name: 'Status',
            Columns: ['Status'],
            Non_unique: 1,
        }];
    try {
        globalThis.fetch = async (input) => {
            const url = String(input);
            if (url.endsWith('/api/V8Engine/DropTableIndex')) {
                indexes = [];
                throw new TypeError('connection reset after DROP INDEX');
            }
            if (url.endsWith('/api/V8Engine/GetTableIndexes')) {
                return jsonResponse({ Code: 1, Data: indexes, Msg: '' });
            }
            throw new Error(`Unexpected URL: ${url}`);
        };
        const result = await createClient().dropTableIndex('biz_order', 'idx_biz_order_status');
        assert.equal(result.Code, 1);
        assert.equal(result.Data.RecoveredAfterTransportError, true);
    }
    finally {
        globalThis.fetch = originalFetch;
    }
});
//# sourceMappingURL=microi-client-recovery.test.js.map