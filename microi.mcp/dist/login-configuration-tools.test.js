import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';
import { loginMethodKeys } from './login-configuration-tools.js';
async function session(backend, work) {
    const server = createMcpServer(backend, {
        label: '租户', osClient: 'tenant-one', apiBaseUrl: 'https://connection.example', codexMode: true,
    });
    const client = new Client({ name: 'login-configuration-test', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
        await work(async (action, params = {}) => {
            const result = await client.callTool({ name: 'microi_codex', arguments: { action, params } });
            const text = result.content.filter(item => item.type === 'text').map(item => item.text).join('\n');
            return { result, text, payload: JSON.parse(text) };
        });
    }
    finally {
        await client.close();
        await server.close();
    }
}
function stateBackend() {
    const secretValue = 'fixture-secret-must-not-appear';
    const state = { Id: 'active-config', ApiBase: 'https://api.example.test/gateway', IsEnable: 1,
        WeComCorpId: '', WeComAgentId: '', WeComLoginEnabled: 0, ExternalLoginEnabled: 1 };
    let hasSecret = false;
    const writes = [];
    const backend = {
        writeAuditLog: async (operation, target, detail) => {
            assert.ok(!JSON.stringify({ operation, target, detail }).includes(secretValue));
            return { Code: 1 };
        },
        readLoginCapabilities: async () => ({ Code: 1, Data: {
                ExternalProviders: [{ Key: 'WeCom', Enabled: state.WeComLoginEnabled === 1,
                        Configured: !!state.WeComLoginEnabled && !!state.WeComCorpId && !!state.WeComAgentId && hasSecret,
                        Available: !!state.WeComLoginEnabled && !!state.WeComCorpId && !!state.WeComAgentId && hasSecret,
                        ClientSecret: secretValue }],
                Token: secretValue,
            } }),
        getDbSchema: async () => ({ Code: 1, Msg: '', Data: { Tables: [{ Id: 'config-table', Name: 'Sys_Config',
                        _Fields: ['IdentityVerificationEnabled', 'ExternalLoginEnabled', 'DingTalkAppKey', 'DingTalkLoginEnabled',
                            'DisableLoginDingTalk', 'FeishuAppId', 'FeishuLoginEnabled', 'DisableLoginFeishu'].map(Name => ({ Name })),
                    }] } }),
        administerTableData: async (input) => {
            if (input.tableName === 'sys_apiengine') {
                assert.equal(input.operation, 'query');
                return { Code: 1, Data: { Total: 1, Data: [{ ApiEngineKey: 'platform-external-login-binding',
                                Version: 'v1.2.1', IsEnable: 1, AllowAnonymous: 0, StopHttp: 1, Lock: 1 }] } };
            }
            if (input.operation === 'update') {
                writes.push(input);
                Object.assign(state, input.row);
            }
            return { Code: 1, Data: input.operation === 'query'
                    ? { Total: 1, Data: [{ ...state, SecretCipher: secretValue }] }
                    : { Data: { ...state }, Operation: 'update' } };
        },
        listServerPrivateSettings: async () => ({ Code: 1, Data: hasSecret ? [{
                    ConfigKey: 'Login.WeCom.ClientSecret', IsSecret: true, HasSecret: true, IsEnabled: true,
                    ConfigValue: secretValue, SecretCipher: secretValue,
                }] : [] }),
        saveServerPrivateSecret: async (input) => {
            assert.equal(input.configKey, 'Login.WeCom.ClientSecret');
            assert.equal(input.value, secretValue);
            hasSecret = true;
            writes.push({ secretKey: input.configKey });
            return { Code: 1 };
        },
    };
    return { backend, state, writes, secretValue };
}
test('统一查询覆盖全部登录方式，纯指南模式不访问网络也不登记用户身份', async () => {
    await session({}, async (call) => {
        const { payload, result } = await call('microi_get_login_configuration', { includeCurrent: false });
        assert.notEqual(result.isError, true);
        assert.equal(payload.ReadOnly, true);
        assert.equal(payload.Tenant, 'tenant-one');
        assert.deepEqual(payload.Methods.map((item) => item.Method), loginMethodKeys);
        assert.deepEqual(payload.Methods.find((item) => item.Method === 'Microi').SecretKeys, []);
        assert.match(payload.Methods.find((item) => item.Method === 'Passkey').UserAction, /本人/);
        assert.match(payload.Methods.find((item) => item.Method === 'Totp').UserAction, /本人/);
        assert.match(payload.Methods.find((item) => item.Method === 'Sso').ProviderConsole, /OIDC|协议/);
    });
});
test('企业微信只读盘点按租户权威 ApiBase 生成回调，并过滤所有秘密材料', async () => {
    const fixture = stateBackend();
    await session(fixture.backend, async (call) => {
        const { payload, text } = await call('microi_get_login_configuration', {
            method: 'WeCom', expectedCallbackUrl: 'https://api.example.test/gateway/api/ExternalLogin/Callback?Provider=WeCom&OsClient=tenant-one',
        });
        assert.equal(payload.CurrentReadComplete, true);
        assert.equal(payload.ConfigRecordId, 'active-config');
        assert.equal(payload.Methods[0].Current.ExpectedCallbackMatches, true);
        assert.equal(payload.Methods[0].Current.Configured, false);
        assert.equal(payload.Methods[0].Current.Secrets[0].Exists, false);
        assert.doesNotMatch(text, /fixture-secret-must-not-appear|SecretCipher|ConfigValue/);
        assert.equal(fixture.writes.length, 0);
    });
});
test('钉钉和飞书盘点使用独立的公开应用字段、固定回调与私密 Secret', async () => {
    const fixture = stateBackend();
    fixture.backend.readLoginCapabilities = async () => ({
        Code: 1, Msg: '', Data: { ExternalLoginEnabled: false,
            ExternalProviders: [{ Key: 'DingTalk', Enabled: false, Configured: false, Available: false }] },
    });
    await session(fixture.backend, async (call) => {
        for (const [method, appField, advertised] of [
            ['DingTalk', 'DingTalkAppKey', true],
            ['Feishu', 'FeishuAppId', false],
        ]) {
            const url = `https://api.example.test/gateway/api/ExternalLogin/Callback?OsClient=tenant-one&Provider=${method}`;
            const { payload, text } = await call('microi_get_login_configuration', { method, expectedCallbackUrl: url });
            const guide = payload.Methods[0];
            assert.ok(guide.Settings.includes(appField));
            assert.ok(guide.Settings.includes(`DisableLogin${method}`));
            assert.deepEqual(guide.PrivateSettings, []);
            assert.deepEqual(guide.SecretKeys, [`Login.${method}.ClientSecret`]);
            assert.equal(guide.Current.CallbackUrl, url);
            assert.equal(guide.Current.ExpectedCallbackMatches, true);
            assert.equal(guide.Current.RuntimeAdvertised, advertised);
            assert.equal(guide.Current.CanProceedWithConfiguration, advertised);
            assert.equal(guide.Current.ExternalLoginEnabled, false);
            assert.deepEqual(guide.Current.MissingSettingsFields, []);
            assert.equal(guide.Current.BindingEngineReady, true);
            assert.doesNotMatch(text, /fixture-secret-must-not-appear|SecretCipher|ConfigValue/);
        }
        assert.equal(fixture.writes.length, 0);
    });
});
test('运行时支持的租户缺少飞书配置字段时，MCP 指向商城升级并禁止建议写入', async () => {
    const fixture = stateBackend();
    fixture.backend.readLoginCapabilities = async () => ({
        Code: 1, Msg: '', Data: { ExternalLoginEnabled: true,
            ExternalProviders: [{ Key: 'Feishu', Enabled: false, Configured: false, Available: false }] },
    });
    const getSchema = fixture.backend.getDbSchema;
    fixture.backend.getDbSchema = async (options) => {
        const result = await getSchema(options);
        result.Data.Tables[0]._Fields = result.Data.Tables[0]._Fields?.filter(field => field.Name !== 'FeishuAppId');
        return result;
    };
    await session(fixture.backend, async (call) => {
        const { payload } = await call('microi_get_login_configuration', { method: 'Feishu' });
        const current = payload.Methods[0].Current;
        assert.equal(current.RuntimeAdvertised, true);
        assert.deepEqual(current.MissingSettingsFields, ['FeishuAppId']);
        assert.equal(current.CanProceedWithConfiguration, false);
        assert.match(current.ConfigurationBlockers.join(' '), /系统设置/);
    });
    assert.equal(fixture.writes.length, 0);
});
test('旧版或安全元数据不完整的钉钉绑定接口阻止配置', async () => {
    const fixture = stateBackend();
    fixture.backend.readLoginCapabilities = async () => ({
        Code: 1, Msg: '', Data: { ExternalProviders: [{ Key: 'DingTalk', Enabled: false }] },
    });
    const admin = fixture.backend.administerTableData;
    await session(fixture.backend, async (call) => {
        for (const [version, stopHttp] of [['v1.2.0', 1], ['v1.2.1', 0]]) {
            fixture.backend.administerTableData = async (input) => {
                const result = await admin(input);
                if (input.tableName === 'sys_apiengine')
                    Object.assign(result.Data.Data[0], { Version: version, StopHttp: stopHttp });
                return result;
            };
            const { payload } = await call('microi_get_login_configuration', { method: 'DingTalk' });
            const current = payload.Methods[0].Current;
            assert.equal(current.RuntimeAdvertised, true);
            assert.equal(current.BindingEngineVersion, version);
            assert.equal(current.BindingEngineReady, false);
            assert.equal(current.CanProceedWithConfiguration, false);
            assert.match(current.ConfigurationBlockers.join(' '), /SaaS/);
        }
    });
});
test('租户管理员可用已有 MCP 工具配置钉钉和飞书并验证互不覆盖', async () => {
    const fixture = stateBackend();
    const secrets = new Set();
    fixture.backend.saveServerPrivateSecret = async ({ configKey, value }) => {
        assert.equal(value, fixture.secretValue);
        secrets.add(configKey);
        return { Code: 1, Msg: '', Data: {} };
    };
    fixture.backend.listServerPrivateSettings = async () => ({
        Code: 1, Msg: '', Data: [...secrets].map(ConfigKey => ({ ConfigKey, IsSecret: true, HasSecret: true, IsEnabled: true })),
    });
    const providers = [['DingTalk', 'DingTalkAppKey'], ['Feishu', 'FeishuAppId']];
    fixture.backend.readLoginCapabilities = async () => ({
        Code: 1, Msg: '', Data: { ExternalLoginEnabled: fixture.state.ExternalLoginEnabled === 1,
            ExternalProviders: providers.map(([Key, field]) => {
                const enabled = fixture.state[`${Key}LoginEnabled`] === 1;
                const configured = enabled && !!fixture.state[field] && secrets.has(`Login.${Key}.ClientSecret`);
                return { Key, Enabled: enabled, Configured: configured, Available: configured };
            }),
        },
    });
    await session(fixture.backend, async (call) => {
        for (const [method, appField] of providers) {
            const before = await call('microi_get_login_configuration', { method });
            assert.equal(before.payload.Methods[0].Current.CanProceedWithConfiguration, true);
            const update = async (row) => call('microi_admin_table_data', {
                operation: 'update', tableName: 'sys_config', row: { Id: 'active-config', ...row },
                readbackFields: Object.keys(row), confirmExecution: 'UPDATE:sys_config:active-config',
            });
            const appId = `app_${method}`;
            assert.notEqual((await update({ [appField]: appId })).result.isError, true);
            const configKey = `Login.${method}.ClientSecret`;
            const secret = await call('microi_manage_server_private_secret', {
                action: 'Save', configKey, value: fixture.secretValue, confirmExecution: `SAVE:${configKey}`,
            });
            assert.notEqual(secret.result.isError, true);
            assert.doesNotMatch(secret.text, /fixture-secret-must-not-appear/);
            assert.notEqual((await update({ [`${method}LoginEnabled`]: 1, [`DisableLogin${method}`]: 0 })).result.isError, true);
            const { payload, text } = await call('microi_get_login_configuration', { method });
            assert.equal(payload.Methods[0].Current.Available, true);
            assert.equal(payload.Methods[0].Current.Secrets[0].HasSecret, true);
            assert.doesNotMatch(text, /fixture-secret-must-not-appear/);
        }
    });
    assert.equal(fixture.state.DingTalkAppKey, 'app_DingTalk');
    assert.equal(fixture.state.FeishuAppId, 'app_Feishu');
    assert.equal(fixture.state.WeComLoginEnabled, 0);
});
test('错误域名、路径、重复租户、额外票据和片段都不能匹配固定回调', async () => {
    const fixture = stateBackend();
    await session(fixture.backend, async (call) => {
        const canonical = 'https://api.example.test/gateway/api/ExternalLogin/Callback?OsClient=tenant-one&Provider=WeCom';
        for (const candidate of [
            canonical.replace('api.example.test', 'attacker.example'),
            canonical.replace('/gateway', '/wrong'),
            canonical + '&OsClient=another',
            canonical + '&ticket=private',
            canonical + '#fragment',
            canonical.replace('https://', 'https://name:password@'),
        ]) {
            const { payload, text } = await call('microi_get_login_configuration', { method: 'WeCom', expectedCallbackUrl: candidate });
            assert.equal(payload.Methods[0].Current.ExpectedCallbackMatches, false);
            assert.doesNotMatch(text, /name:password|ticket=private/);
        }
        assert.equal(fixture.writes.length, 0);
    });
});
test('供应商目录缺失和读取失败保持未知，不伪装成已配置或授权成功', async () => {
    const fixture = stateBackend();
    fixture.backend.readLoginCapabilities = async () => ({ Code: 1, Msg: '', Data: { ExternalProviders: [] } });
    fixture.backend.listServerPrivateSettings = async () => { throw new Error(fixture.secretValue); };
    await session(fixture.backend, async (call) => {
        const { payload, text } = await call('microi_get_login_configuration', { method: 'WeCom' });
        assert.equal(payload.CurrentReadComplete, false);
        assert.equal(payload.Methods[0].Current.RuntimeAdvertised, false);
        assert.equal(payload.Methods[0].Current.Configured, null);
        assert.ok(payload.Issues.length > 0);
        assert.doesNotMatch(text, /fixture-secret-must-not-appear/);
    });
});
test('同租户四参数配置复用原管理员与Secret工具，最后回读而不冒充真实扫码', async () => {
    const fixture = stateBackend();
    await session(fixture.backend, async (call) => {
        const before = await call('microi_get_login_configuration', { method: 'WeCom' });
        assert.equal(before.payload.Methods[0].Current.Configured, false);
        const publicWrite = await call('microi_admin_table_data', {
            operation: 'update', tableName: 'sys_config',
            row: { Id: 'active-config', WeComCorpId: 'ww-enterprise', WeComAgentId: '1000002' },
            readbackFields: ['WeComCorpId', 'WeComAgentId'], confirmExecution: 'UPDATE:sys_config:active-config',
        });
        assert.notEqual(publicWrite.result.isError, true);
        const secretWrite = await call('microi_manage_server_private_secret', {
            action: 'Save', configKey: 'Login.WeCom.ClientSecret', value: fixture.secretValue,
            confirmExecution: 'SAVE:Login.WeCom.ClientSecret',
        });
        assert.notEqual(secretWrite.result.isError, true);
        assert.doesNotMatch(secretWrite.text, /fixture-secret-must-not-appear/);
        await call('microi_admin_table_data', {
            operation: 'update', tableName: 'sys_config',
            row: { Id: 'active-config', WeComLoginEnabled: 1, DisableLoginWeCom: 0 },
            readbackFields: ['WeComLoginEnabled', 'DisableLoginWeCom'], confirmExecution: 'UPDATE:sys_config:active-config',
        });
        const after = await call('microi_get_login_configuration', {
            method: 'WeCom', expectedCallbackUrl: 'https://api.example.test/gateway/api/ExternalLogin/Callback?OsClient=tenant-one&Provider=WeCom',
        });
        assert.equal(after.payload.Methods[0].Current.Configured, true);
        assert.equal(after.payload.Methods[0].Current.Secrets[0].HasSecret, true);
        assert.equal(after.payload.Methods[0].Current.ExpectedCallbackMatches, true);
        assert.match(after.payload.ConfigurationWorkflow.join('\n'), /Configured.*不代表/);
        assert.equal(fixture.writes.length, 3);
        assert.ok(fixture.writes.filter(item => item.row).every(item => !JSON.stringify(item.row).includes(fixture.secretValue)));
    });
});
//# sourceMappingURL=login-configuration-tools.test.js.map