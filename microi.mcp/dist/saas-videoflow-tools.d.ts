import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { MicroiClient } from './microi-client.js';
/** 影视桥的地址和密钥只经过主租户管理员的固定控制面，不进入通用表工具或可编辑 V8。 */
export declare function registerSaasVideoFlowTools(server: McpServer, client: MicroiClient, tenant: string): void;
//# sourceMappingURL=saas-videoflow-tools.d.ts.map