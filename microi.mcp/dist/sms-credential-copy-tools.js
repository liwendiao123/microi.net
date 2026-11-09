import { z } from 'zod';
export function registerSmsCredentialCopyTool(server, client) {
    server.tool('microi_copy_main_sms_credentials', 'Inspect/copy only the main tenant Aliyun SMS credential pair into a registered child tenant on this API partition. Requires a freshly verified interactive MAIN tenant platform administrator. Secrets stay inside the trusted server and are re-encrypted for the target; no plaintext/ciphertext is returned. Inspect first, then Copy with the returned revision and COPY_SMS:<target>:<revision>. Existing target credentials are never overwritten. On unknown result Inspect; never blindly replay. Does not send SMS or enable registration.', { action: z.enum(['Inspect', 'Copy']), targetOsClient: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/), expectedRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(), confirmExecution: z.string().optional() }, async (input) => {
        const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });
        if (input.action === 'Copy' && (!input.expectedRevision || input.confirmExecution !== `COPY_SMS:${input.targetOsClient}:${input.expectedRevision}`))
            return fail('先 Inspect；Copy 需要原始 revision 与 COPY_SMS:<target>:<revision>。');
        if (input.action === 'Inspect' && (input.expectedRevision || input.confirmExecution))
            return fail('Inspect 不接受写入字段。');
        try {
            const result = await client.copyMainTenantSmsCredentials(input);
            const data = (result.Data && typeof result.Data === 'object' ? result.Data : {});
            const safe = {};
            for (const key of ['Protocol', 'TargetTenant', 'Revision', 'SourceHasCredentialPair', 'TargetHasSecret', 'SecretValuesReturned', 'Persisted', 'HasCredentialPair', 'ReasonCode'])
                if (Object.hasOwn(data, key))
                    safe[key] = data[key];
            return { content: [{ type: 'text', text: JSON.stringify({ Code: result.Code, Data: safe }, null, 2) }], ...(result.Code !== 1 ? { isError: true } : {}) };
        }
        catch {
            return fail('短信凭据迁移结果未确认；通过 Inspect 核对。服务端未支持时需先升级可信控制面，不通过普通表工具读取秘密。');
        }
    });
}
//# sourceMappingURL=sms-credential-copy-tools.js.map