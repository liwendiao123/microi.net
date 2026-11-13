import assert from 'node:assert/strict';
import test from 'node:test';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerPaymentChannelTools } from './payment-channel-tools.js';
import { createMcpServer } from './server.js';
test('payment metadata tool rejects secret input and returns a safe explicit projection', async () => {
    const calls = [];
    const backend = { executeEngine: async (key, data) => { calls.push({ key, data }); return { Code: 1, Data: { ChannelKey: 'wechat', Version: 1, Fingerprint: 'a'.repeat(64), HasMerchantPrivateKey: true, MerchantPrivateKeyPem: 'fixture-secret', SecretCipher: 'fixture-secret', WechatApiV3Key: 'fixture-secret' } }; } };
    const server = new McpServer({ name: 'payment-fixture', version: '1' });
    registerPaymentChannelTools(server, backend);
    const client = new Client({ name: 'payment-fixture-client', version: '1' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(st), client.connect(ct)]);
    const call = async (args) => await client.callTool({ name: 'microi_manage_payment_channel', arguments: args });
    try {
        const inspected = await call({ action: 'Inspect', channelKey: 'wechat' });
        assert.notEqual(inspected.isError, true);
        assert.equal(calls[0].key, 'platform-payment-channel-metadata');
        assert.deepEqual(calls[0].data, { Action: 'Inspect', Metadata: { ChannelKey: 'wechat' } });
        assert.doesNotMatch(JSON.stringify(inspected), /fixture-secret|SecretCipher|WechatApiV3Key|MerchantPrivateKeyPem/);
        const before = calls.length;
        const blocked = await call({ action: 'SaveMetadata', channelKey: 'wechat', expectedVersion: 0, metadata: { Provider: 'WechatPay', MerchantId: '', AppId: '', BusinessEngineKey: 'nz-recharge-payment-dispatch', Products: ['NATIVE'], NotifyBase: 'https://pay.example', PublicSiteBase: 'https://portal.example', NewOrdersEnabled: false, MerchantPrivateKeyPem: 'fixture-secret' }, confirmExecution: 'SAVE_PAYMENT_METADATA:wechat:0' });
        assert.equal(blocked.isError, true);
        assert.equal(calls.length, before);
        const noConfirmation = await call({ action: 'SaveMetadata', channelKey: 'wechat', expectedVersion: 0 });
        assert.equal(noConfirmation.isError, true);
        assert.equal(calls.length, before);
        const saved = await call({ action: 'SaveMetadata', channelKey: 'wechat', expectedVersion: 0, metadata: { Provider: 'WechatPay', MerchantId: '', AppId: '', BusinessEngineKey: 'nz-recharge-payment-dispatch', Products: ['NATIVE'], NotifyBase: 'https://pay.example', PublicSiteBase: 'https://portal.example', NewOrdersEnabled: false }, confirmExecution: 'SAVE_PAYMENT_METADATA:wechat:0' });
        assert.notEqual(saved.isError, true);
        assert.equal(calls.length, before + 1);
        assert.doesNotMatch(JSON.stringify(calls.at(-1)), /PrivateKey|ApiV3|Token/);
    }
    finally {
        await client.close();
        await server.close();
    }
});
for (const codexMode of [false, true]) {
    test(`支付工具通过实际创建入口完成注册与安全调用（codexMode=${codexMode}）`, async () => {
        const calls = [];
        let failTransport = false;
        const backend = {
            executeEngine: async (key, data) => {
                calls.push({ key, data });
                if (failTransport)
                    throw new Error('fixture-sensitive-transport');
                return { Code: 1, Data: { ChannelKey: 'wechat', Configured: false, Version: 0,
                        NewOrdersEnabled: false, MerchantPrivateKeyPem: 'fixture-sensitive-material' } };
            },
        };
        // 使用真实 createMcpServer → 私密设置注册模块 → 支付工具链，避免只测孤立注册函数。
        const server = createMcpServer(backend, {
            osClient: 'nz', apiBaseUrl: 'https://payment.example.test', label: '支付注册集成夹具', codexMode,
        });
        const client = new Client({ name: 'payment-registration-fixture', version: '1' });
        const [ct, st] = InMemoryTransport.createLinkedPair();
        await Promise.all([server.connect(st), client.connect(ct)]);
        const call = (args) => client.callTool(codexMode
            ? { name: 'microi_codex', arguments: { action: 'microi_manage_payment_channel', params: args } }
            : { name: 'microi_manage_payment_channel', arguments: args });
        try {
            const tools = (await client.listTools()).tools;
            if (codexMode) {
                assert.deepEqual(tools.map(tool => tool.name), ['microi_codex']);
                const catalog = await client.callTool({ name: 'microi_codex', arguments: {
                        action: 'list_tools', params: { keyword: 'payment' },
                    } });
                const text = catalog.content.find(item => item.type === 'text');
                assert.ok(text && text.type === 'text');
                const listed = JSON.parse(text.text);
                assert.equal(listed.tools.filter((tool) => tool.name === 'microi_manage_payment_channel').length, 1);
            }
            else {
                assert.equal(tools.filter(tool => tool.name === 'microi_manage_payment_channel').length, 1);
                assert.ok(tools.some(tool => tool.name === 'microi_manage_server_private_secret'));
            }
            const inspected = await call({ action: 'Inspect', channelKey: 'wechat' });
            assert.notEqual(inspected.isError, true);
            assert.deepEqual(calls, [{ key: 'platform-payment-channel-metadata',
                    data: { Action: 'Inspect', Metadata: { ChannelKey: 'wechat' } } }]);
            assert.doesNotMatch(JSON.stringify(inspected), /fixture-sensitive|MerchantPrivateKeyPem/);
            const blocked = await call({ action: 'Inspect', channelKey: 'wechat', expectedVersion: 0 });
            assert.equal(blocked.isError, true);
            assert.equal(calls.length, 1);
            failTransport = true;
            const unavailable = await call({ action: 'Inspect', channelKey: 'wechat' });
            assert.equal(unavailable.isError, true);
            assert.doesNotMatch(JSON.stringify(unavailable), /fixture-sensitive/);
            assert.equal(calls.length, 2);
        }
        finally {
            await client.close();
            await server.close();
        }
    });
}
//# sourceMappingURL=payment-channel-tools.test.js.map