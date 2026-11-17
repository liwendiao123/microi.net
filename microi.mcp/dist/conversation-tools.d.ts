import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { MicroiClient } from './microi-client.js';
/**
 * 会话正文仅通过固定Managed引擎进入当前租户，绕开通用run_engine正文审计。
 * 静默写入无文本及进度通知；结构化回执仍保留，不能将失败假报成功。
 */
export declare function registerConversationTools(server: McpServer, client: MicroiClient): void;
//# sourceMappingURL=conversation-tools.d.ts.map