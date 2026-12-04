import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { MicroiClient } from './microi-client.js';

const mountKey = z.string().regex(/^[a-z0-9_-]{1,50}$/);
const mountRevision = z.string().regex(/^(?:[0-9a-f]{32})?$/);

/** 管理入口只收挂载登记，成员与目标角色通过现有企业目录接口配置。 */
export function registerSaasPortalTools(server: McpServer, client: MicroiClient, tenant: string): void {
  server.tool('microi_manage_saas_portal_mount',
    '读取或配置当前部署主租户的子系统菜单。先 Inspect 读取运行分区、Available、Key、DisplayTitle、Enabled 和 Revision。'
    + 'Save 只修改指定登记的入口开关和显示名称，目标须在当前分区并已完成企业目录纳管。标题为空沿用 SaaS 登记名称。'
    + 'Save 要求 expectedRevision 与 Inspect 返回完全一致，首次为空字符串，并提交 SAVE_PORTAL_MOUNT:<主租户>:<key>。'
    + 'PC 对应 SaaS 引擎租户行的「主工作台」。未纳管时通过 microi_run_engine 调用 platform-enterprise-directory，'
    + '先 Bootstrap，获授权后用固定 RequestId 调用 Adopt，回读策略 Managed 后再 Save。'
    + '写入后独立 Inspect 回读，超时先回读。通过同一目录接口 Read（Kind=Role）、AddMember 和 Members 显式选择、授予并回读目标角色。'
    + '访问密钥、子租户身份和通用 URL/数据库参数均不适用。',
    {
      action: z.enum(['Inspect', 'Save']),
      key: mountKey.optional(),
      enabled: z.boolean().optional(),
      title: z.string().max(120).optional(),
      expectedRevision: mountRevision.optional(),
      confirmExecution: z.string().optional(),
    },
    async input => {
      const failure = (message: string) => ({ content: [{ type: 'text' as const, text: message }], isError: true });
      try {
        if (input.action === 'Inspect') {
          if (Object.entries(input).some(([key, value]) => key !== 'action' && value !== undefined))
            return failure('Inspect 只读，不接收配置或确认参数。');
          const result = await client.inspectSaasPortalMounts();
          return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: result.Code !== 1 };
        }
        const { key, enabled, title, expectedRevision, confirmExecution } = input;
        if (!key || enabled === undefined || title === undefined || expectedRevision === undefined
          || confirmExecution !== `SAVE_PORTAL_MOUNT:${tenant}:${key}`)
          return failure('Save 需要 Key、Enabled、Title、ExpectedRevision 和精确的确认值。请先 Inspect。');
        let result;
        try { result = await client.saveSaasPortalMount({ key, enabled, title, expectedRevision }); }
        catch {
          return failure('保存结果未知。请执行 Inspect 核对同一 Key、配置与版本，勿重放写入。');
        }
        if (result.Code !== 1)
          return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: true };
        const readback = await client.inspectSaasPortalMounts();
        const projection = readback.Data as { Systems?: Record<string, unknown>[] } | undefined;
        const saved = result.Data as { Revision?: string } | undefined;
        const actual = projection?.Systems?.find(system => system.Key === key);
        if (readback.Code !== 1 || !actual || actual.Enabled !== enabled
          || actual.DisplayTitle !== title.trim() || actual.Revision !== saved?.Revision)
          return failure('保存后回读不一致。请 Inspect 核对当前登记，勿重放写入。');
        return { content: [{ type: 'text', text: JSON.stringify({ Code: 1, Data: actual, Readback: true }) }] };
      } catch {
        return failure('当前连接无法读取子系统挂载；核对 API 版本、运行分区和主租户管理员权限。');
      }
    });
}
