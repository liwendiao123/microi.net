import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { MicroiClient } from './microi-client.js';

/** 影视桥的地址和密钥只经过主租户管理员的固定控制面，不进入通用表工具或可编辑 V8。 */
export function registerSaasVideoFlowTools(server: McpServer, client: MicroiClient, tenant: string): void {
  server.tool('microi_manage_saas_videoflow',
    'Inspect or save the CURRENT main tenant VideoFlow bridge configuration in sys_osclients. Interactive platform administrator only; child tenants and access keys are rejected. Six fixed fields only; sharedSecret is write-only and omission preserves it. Inspect first. Save requires expectedRevision and SAVE_VIDEOFLOW:<tenant>:<revision>. Backend validates the candidate, performs a transactional CAS, refreshes shared/runtime configuration and returns safe metadata/HasSharedSecret only. No arbitrary URL request is made. On timeout Inspect; never blindly replay Save. Runtime 9.0.8+ required.',
    { action: z.enum(['Inspect', 'Save']), expectedRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      confirmExecution: z.string().optional(), configuration: z.object({
        enabled: z.boolean().optional(), serviceUrl: z.string().min(1).max(500).optional(),
        sharedSecret: z.string().min(32).max(256).optional(), timeoutSeconds: z.number().int().min(5).max(600).optional(),
        allowedOrigins: z.array(z.string().min(1).max(500)).max(32).optional(), modelId: z.string().max(50).optional(),
      }).strict().optional() },
    async input => {
      const failure = (message: string) => ({ content: [{ type: 'text' as const, text: message }], isError: true });
      if (input.action === 'Save' && (!input.configuration || !Object.keys(input.configuration).length || !input.expectedRevision
        || input.confirmExecution?.toLowerCase() !== `SAVE_VIDEOFLOW:${tenant}:${input.expectedRevision}`.toLowerCase()))
        return failure('先 Inspect；Save 必须提供 configuration、expectedRevision 和 SAVE_VIDEOFLOW:<tenant>:<revision>。');
      if (input.action === 'Inspect' && (input.configuration || input.expectedRevision || input.confirmExecution))
        return failure('Inspect 只读取已保存配置，不接受配置或写入参数。');
      try {
        const result = await client.manageSaasVideoFlow(input);
        // 即使异常/旧服务端回显密钥，也只转发已审核的字段，异常正文永不返回。
        const data = result.Data && typeof result.Data === 'object' ? result.Data as Record<string, unknown> : {};
        const safe: Record<string, unknown> = {};
        for (const key of ['Protocol', 'Tenant', 'OsClientType', 'OsClientNetwork', 'Revision', 'Enabled', 'ServiceUrl',
          'TimeoutSeconds', 'ModelId', 'HasSharedSecret', 'SecretValuesReturned', 'Persisted', 'Idempotent',
          'RuntimeReloaded', 'RuntimeVerified', 'RuntimeCurrentNodeOnly', 'ReasonCode']) {
          const value = data[key];
          if (value === null || ['string', 'boolean', 'number'].includes(typeof value)) safe[key] = value;
        }
        if (Array.isArray(data.AllowedOrigins) && data.AllowedOrigins.every(value => typeof value === 'string'))
          safe.AllowedOrigins = data.AllowedOrigins;
        return { content: [{ type: 'text' as const, text: JSON.stringify({ Code: result.Code, Data: safe }, null, 2) }],
          ...(result.Code !== 1 ? { isError: true } : {}) };
      } catch {
        return failure('SaaS VideoFlow 操作未确认完成。请 Inspect 回读；不会重复保存或输出密钥、服务端异常。');
      }
    });
}
