import { z } from 'zod';
export const aiRuntimeActions = ['ListModels', 'GetMediaModels', 'GetLocalMediaModels', 'QueueLocalMedia', 'GetLocalMediaTask', 'RecognizeIntent', 'Chat', 'NL2SQL', 'NL2V8EngineSync',
    'GenerateMiniMaxImage', 'GetMiniMaxImageTask', 'RecoverMiniMaxImageTask', 'ProcessImage',
    'GenerateMiniMaxMusic', 'GetMiniMaxMusicTask', 'RecoverMiniMaxMusicTask', 'CreateMiniMaxVideo',
    'GetMiniMaxVideoTask', 'GetMiniMaxVideoFile', 'PersistMiniMaxVideoFile', 'GenerateMiniMaxSpeech',
    'ListConversationSummaries', 'GetConversationRecords', 'UpdateConversationTitle'];
const reads = new Set(['ListModels', 'GetMediaModels', 'GetLocalMediaModels', 'GetLocalMediaTask', 'GetMiniMaxImageTask', 'GetMiniMaxMusicTask',
    'GetMiniMaxVideoTask', 'GetMiniMaxVideoFile', 'ListConversationSummaries', 'GetConversationRecords']);
export const imageOperations = ['text-to-image', 'sketch-to-image', 'poster', 'logo', 'image-to-image', 'redraw', 'upscale',
    'erase', 'outpaint', 'remove-watermark', 'background-replace', 'style-transfer', 'colorize', 'restore', 'remove-background',
    'id-photo', 'portrait-retouch', 'avatar', 'product-scene', 'multi-composite', 'relight'];
/** MCP 只暴露固定动作；身份和密钥不接受覆盖，推理/变更先确认，未知结果不重放。 */
export function registerAiRuntimeTools(server, client) {
    server.tool('microi_ai', 'Discover or call the complete current-tenant AI runtime. Capabilities is free and local; GetMediaModels reads actual available models. Chat/NL2SQL/NL2V8, image editing, exact processing and media task results use existing authenticated server services. Returns final results/task receipts, not token streaming. Never retry uncertain generation; retain original RequestId/TaskId. No provider credentials or identity overrides.', {
        action: z.enum(['Capabilities', ...aiRuntimeActions]),
        payload: z.record(z.string(), z.unknown()).optional(),
        confirmExecution: z.string().optional().describe('For inference or mutations: exact RequestId for creation, exact BusinessId for QueueLocalMedia, otherwise exact action. Omit to preview without execution.')
    }, async ({ action, payload = {}, confirmExecution }) => {
        if (action === 'Capabilities')
            return { content: [{ type: 'text', text: JSON.stringify({ actions: aiRuntimeActions, imageOperations,
                            exactOperations: ['resize', 'grayscale', 'remove-solid-background', 'crop', 'rotate', 'flip', 'convert', 'merge'],
                            frontendStreams: ['V8.AI.ChatStream', 'V8.AI.ChatSignalR', 'V8.AI.NL2V8Stream'], backendEvents: 'V8.AI.ChatEvents',
                            localMedia: { minimumServerVersion: '9.0.1', catalog: 'GetLocalMediaModels', queue: 'QueueLocalMedia', query: 'GetLocalMediaTask', queueConcurrency: 1 },
                            note: 'Capabilities describe the contract. Use live model catalog and server/app versions to verify availability; editing operations require a supporting protocol.' }) }] };
        // 本机队列只接受已落库业务编号；服务端才读取工作流、模型档位、身份和网络目标。
        const safe = action === 'QueueLocalMedia' ? { BusinessId: payload.BusinessId }
            : action === 'GetLocalMediaTask' ? { TaskId: payload.TaskId } : action === 'GetLocalMediaModels' ? {} : { ...payload };
        for (const key of Object.keys(safe))
            if (/^(?:action|osclient|currentuser(?:id|name)?|apikey|endpoint|headers?|token|authorization|source|server.*|allowedtables)$/i.test(key))
                delete safe[key];
        const create = /^(?:Generate|Create)/.test(action);
        const expected = action === 'QueueLocalMedia' ? String(safe.BusinessId || '').trim() : create ? String(safe.RequestId || '') : action;
        if (!reads.has(action) && (!expected || confirmExecution !== expected))
            return { content: [{ type: 'text', text: JSON.stringify({ dryRun: true, action, requiresConfirmation: action === 'QueueLocalMedia' ? 'original nonempty BusinessId' : create ? 'original nonempty RequestId' : action }) }] };
        try {
            const result = await client.runAiRuntime(action, safe);
            return { content: [{ type: 'text', text: JSON.stringify(result) }], ...(![1, 2].includes(result.Code) ? { isError: true } : {}) };
        }
        catch {
            return { content: [{ type: 'text', text: 'AI transport failed; result is unknown. Read the original task receipt before any retry.' }], isError: true };
        }
    });
}
//# sourceMappingURL=ai-runtime-tools.js.map