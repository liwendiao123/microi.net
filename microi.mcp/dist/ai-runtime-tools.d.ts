import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { MicroiClient } from './microi-client.js';
export declare const aiRuntimeActions: readonly ["ListModels", "GetMediaModels", "GetLocalMediaModels", "QueueLocalMedia", "GetLocalMediaTask", "GetTimelineExportCapabilities", "InspectTimelineSource", "InspectPrivateAudioAsset", "QueueTimelineExport", "GetTimelineExportTask", "RecognizeIntent", "Chat", "NL2SQL", "NL2V8EngineSync", "GenerateMiniMaxImage", "GetMiniMaxImageTask", "RecoverMiniMaxImageTask", "ProcessImage", "GenerateMiniMaxMusic", "GetMiniMaxMusicTask", "RecoverMiniMaxMusicTask", "CreateMiniMaxVideo", "GetMiniMaxVideoTask", "GetMiniMaxVideoFile", "PersistMiniMaxVideoFile", "GenerateMiniMaxSpeech", "ListConversationSummaries", "GetConversationRecords", "UpdateConversationTitle"];
export declare const imageOperations: string[];
/** MCP 只暴露固定动作；身份和密钥不接受覆盖，推理/变更先确认，未知结果不重放。 */
export declare function registerAiRuntimeTools(server: McpServer, client: MicroiClient): void;
//# sourceMappingURL=ai-runtime-tools.d.ts.map