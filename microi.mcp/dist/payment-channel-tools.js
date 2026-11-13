import { z } from 'zod';
const metadata = z.object({
    Provider: z.enum(['WechatPay', 'Alipay']), MerchantId: z.string().max(64), AppId: z.string().max(64),
    BusinessEngineKey: z.string().regex(/^[a-z][a-z0-9-]{0,99}$/), MerchantCertificateSerial: z.string().max(100).optional(),
    Products: z.array(z.enum(['NATIVE', 'MWEB', 'FAST_INSTANT_TRADE_PAY', 'QUICK_WAP_WAY'])).min(1).max(2),
    NotifyBase: z.string().url().startsWith('https://'), PublicSiteBase: z.string().url().startsWith('https://'),
    NewOrdersEnabled: z.boolean(),
}).strict();
export function registerPaymentChannelTools(server, client) {
    server.tool('microi_manage_payment_channel', 'Requires backend 9.0.2 and system-settings app v8.6.16 (single Managed owner app.microi.sys-config, platform-payment-channel-metadata v1.0.0). Inspect or version-update current-tenant payment channel METADATA only. Requires a freshly verified active platform administrator; no access-key sessions. Merchant private key/APIv3 key/public verification-key material is NOT accepted by this tool; enter those only in the dedicated HTTPS backend configuration form. Empty unconfigured channels can be saved disabled. New orders cannot be enabled until all merchant material is ready. Existing paid-order queries/notifications continue after disabling new orders. No real payments/refunds/orders are created here. Unknown write result: Inspect, never blindly retry.', { action: z.enum(['Inspect', 'SaveMetadata']), channelKey: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
        expectedVersion: z.number().int().nonnegative().optional(), metadata: metadata.optional(), confirmExecution: z.string().optional() }, async (input) => {
        const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });
        if (input.action === 'Inspect' && (input.metadata || input.expectedVersion !== undefined || input.confirmExecution))
            return fail('Inspect 仅接受 channelKey。');
        if (input.action === 'SaveMetadata' && (!input.metadata || input.expectedVersion === undefined || input.confirmExecution !== `SAVE_PAYMENT_METADATA:${input.channelKey}:${input.expectedVersion}`))
            return fail('先 Inspect，保存需要原始 expectedVersion、metadata 和对应 SAVE_PAYMENT_METADATA 确认串。');
        try {
            const body = input.action === 'Inspect' ? { ChannelKey: input.channelKey } : { ...input.metadata, ChannelKey: input.channelKey, ExpectedVersion: input.expectedVersion };
            const response = await client.executeEngine('platform-payment-channel-metadata', { Action: input.action, Metadata: body });
            const data = response.Data && typeof response.Data === 'object' ? response.Data : {};
            const safe = {};
            for (const key of ['ChannelKey', 'Configured', 'Ready', 'Provider', 'MerchantId', 'AppId', 'BusinessEngineKey', 'Version', 'Revision', 'Fingerprint', 'NewOrdersEnabled', 'Products', 'NotifyBase', 'PublicSiteBase', 'MerchantCertificateSerial', 'HasMerchantPrivateKey', 'HasApiV3Key', 'Reason'])
                if (Object.hasOwn(data, key))
                    safe[key] = data[key];
            return { content: [{ type: 'text', text: JSON.stringify({ Code: response.Code, Data: safe, SecretValuesReturned: false }, null, 2) }], ...(response.Code !== 1 ? { isError: true } : {}) };
        }
        catch {
            return fail('支付配置结果未确认；请通过 Inspect 回读。未输出商户秘密，也未发起支付。');
        }
    });
}
//# sourceMappingURL=payment-channel-tools.js.map