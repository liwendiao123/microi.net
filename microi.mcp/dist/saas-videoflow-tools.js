import { z } from 'zod';
// 与可信后端 VideoFlowDirectorModelPolicy 保持同一合同；目录不接受 Endpoint/Key 等传输材料。
const isDirectorModelText = (value) => !/[\u0000-\u001f\u007f-\u009f]/.test(value)
    && !/^\p{White_Space}|\p{White_Space}$/u.test(value);
const directorModelSchema = z.object({
    Alias: z.string().max(64).regex(/^director:[a-z0-9][a-z0-9_-]{0,47}$/).refine(isDirectorModelText),
    ModelId: z.string().regex(/^[A-Za-z0-9_-]{1,50}$/).refine(isDirectorModelText),
    Label: z.string().min(1).max(80).refine(isDirectorModelText),
    ContextWindow: z.number().int().min(2048).max(262144),
    MaxOutputTokens: z.number().int().min(128).max(32768),
}).strict().refine(value => value.MaxOutputTokens < value.ContextWindow, { message: 'MaxOutputTokens must be smaller than ContextWindow', path: ['MaxOutputTokens'] });
const directorModelsSchema = z.array(directorModelSchema).max(16).superRefine((models, context) => {
    const aliases = new Set();
    const ids = new Set();
    for (const [index, model] of models.entries()) {
        for (const [key, values] of [['Alias', aliases], ['ModelId', ids]]) {
            const value = model[key].toLowerCase();
            if (values.has(value))
                context.addIssue({ code: z.ZodIssueCode.custom,
                    message: 'Director aliases and model IDs must be unique ignoring case', path: [index, key] });
            values.add(value);
        }
    }
});
/** 影视桥的地址和密钥只经过主租户管理员的固定控制面，不进入通用表工具或可编辑 V8。 */
export function registerSaasVideoFlowTools(server, client, tenant) {
    server.tool('microi_manage_saas_videoflow', 'Inspect or save the CURRENT main tenant VideoFlow bridge configuration in sys_osclients. Interactive platform administrator only; child tenants and access keys are rejected. Fixed bridge fields plus models: at most 16 strict {Alias,ModelId,Label,ContextWindow,MaxOutputTokens} rows. Alias must match director:[a-z0-9][a-z0-9_-]{0,47}; aliases and model IDs must be unique ignoring case. ContextWindow is 2048..262144, MaxOutputTokens is 128..32768 and smaller than context. models:[] clears the catalog; omission preserves it and legacy modelId. ModelId selects a saved tenant model; Endpoint/ApiKey are never accepted or returned. cpuConcurrency is an integer 1..4 for the coordinator CPU director endpoint, omission preserves it; old missing/null configuration remains 1. Inspect CpuConcurrencySupported first: updating requires its SaaS field and compatible runtime. The actual CPU-only Ollama provider must support the chosen parallelism; this API cannot reconfigure or prove provider concurrency. Shrinking does not cancel admitted/unknown requests. sharedSecret is write-only and omission preserves it. Inspect first. Save requires expectedRevision and SAVE_VIDEOFLOW:<tenant>:<revision>. Backend validates the candidate, performs a transactional CAS, refreshes shared/runtime configuration and returns safe metadata/HasSharedSecret and validated Models only. No arbitrary URL request is made. On timeout Inspect; never blindly replay Save. Runtime 9.0.8+ required for bridge configuration; models requires director-catalog-capable runtime.', { action: z.enum(['Inspect', 'Save']), expectedRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
        confirmExecution: z.string().optional(), configuration: z.object({
            enabled: z.boolean().optional(), serviceUrl: z.string().min(1).max(500).optional(),
            sharedSecret: z.string().min(32).max(256).optional(), timeoutSeconds: z.number().int().min(5).max(600).optional(),
            allowedOrigins: z.array(z.string().min(1).max(500)).max(32).optional(), modelId: z.string().max(50).optional(),
            models: directorModelsSchema.optional(),
            cpuConcurrency: z.number().int().min(1).max(4).optional(),
        }).strict().optional() }, async (input) => {
        const failure = (message) => ({ content: [{ type: 'text', text: message }], isError: true });
        if (input.action === 'Save' && (!input.configuration || !Object.keys(input.configuration).length || !input.expectedRevision
            || input.confirmExecution?.toLowerCase() !== `SAVE_VIDEOFLOW:${tenant}:${input.expectedRevision}`.toLowerCase()))
            return failure('先 Inspect；Save 必须提供 configuration、expectedRevision 和 SAVE_VIDEOFLOW:<tenant>:<revision>。');
        if (input.action === 'Inspect' && (input.configuration || input.expectedRevision || input.confirmExecution))
            return failure('Inspect 只读取已保存配置，不接受配置或写入参数。');
        try {
            const result = await client.manageSaasVideoFlow(input);
            // 即使异常/旧服务端回显密钥，也只转发已审核的字段，异常正文永不返回。
            const data = result.Data && typeof result.Data === 'object' ? result.Data : {};
            const safe = {};
            for (const key of ['Protocol', 'Tenant', 'OsClientType', 'OsClientNetwork', 'Revision', 'Enabled', 'ServiceUrl',
                'TimeoutSeconds', 'ModelId', 'CpuConcurrency', 'CpuConcurrencySupported', 'HasSharedSecret', 'SecretValuesReturned', 'Persisted', 'Idempotent',
                'RuntimeReloaded', 'RuntimeVerified', 'RuntimeCurrentNodeOnly', 'ReasonCode']) {
                const value = data[key];
                if (value === null || ['string', 'boolean', 'number'].includes(typeof value))
                    safe[key] = value;
            }
            if (Array.isArray(data.AllowedOrigins) && data.AllowedOrigins.every(value => typeof value === 'string'))
                safe.AllowedOrigins = data.AllowedOrigins;
            // 管理员目录可回显模型记录 Id；先按行取固定字段再验证，不透传旧服务端的嵌套凭据。
            if (Array.isArray(data.Models) && data.Models.length <= 16) {
                const models = directorModelsSchema.safeParse(data.Models.map(value => {
                    if (!value || typeof value !== 'object' || Array.isArray(value))
                        return null;
                    const row = value;
                    return { Alias: row.Alias, ModelId: row.ModelId, Label: row.Label,
                        ContextWindow: row.ContextWindow, MaxOutputTokens: row.MaxOutputTokens };
                }));
                if (models.success)
                    safe.Models = models.data;
            }
            return { content: [{ type: 'text', text: JSON.stringify({ Code: result.Code, Data: safe }, null, 2) }],
                ...(result.Code !== 1 ? { isError: true } : {}) };
        }
        catch {
            return failure('SaaS VideoFlow 操作未确认完成。请 Inspect 回读；不会重复保存或输出密钥、服务端异常。');
        }
    });
}
//# sourceMappingURL=saas-videoflow-tools.js.map