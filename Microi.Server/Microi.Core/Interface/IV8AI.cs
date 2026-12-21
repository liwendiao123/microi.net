using System;
using System.Threading.Tasks;
using System.Threading;
using Dos.Common;

namespace Microi.net
{
    /// <summary>
    /// V8.AI 的租户与用户绑定能力面。
    /// 实现必须使用当前 V8 执行上下文中的 OsClient、CurrentUser 和本机 License，
    /// 不得信任脚本传入的租户、用户、Endpoint 或 ApiKey。
    /// </summary>
    public interface IV8AI
    {
        /// <summary>按当前会话回读获授权的技能、发现工具或执行用户确认的单次工具调用。</summary>
        Task<DosResult> AssistantExtensions(string action, string id, string tool, string argumentsJson, string revision);

        /// <summary>固定受管工作台接口的有界JSON/流式传输，不接受调用方身份、服务地址或凭据。</summary>
        Task<DosResult> VideoFlow(AiVideoFlowDispatchParam request);
        Task<DosResult> VideoFlowStream(AiVideoFlowDispatchParam request);
        Task<DosResult> ValidateVideoFlowUpload(AiVideoFlowUploadParam request);
        Task<DosResult> VideoFlowModel(object request);
        Task<DosResult> VideoFlowMirror(AiVideoFlowMirrorParam request);
        Task<DosResult> GetLocalMediaModels();
        Task<DosResult> QueueLocalMedia(string businessTaskId);
        Task<DosResult> GetLocalMediaTask(string taskId);
        Task<DosResult> GetTimelineExportCapabilities();
        Task<DosResult> InspectTimelineSource(AiTimelineSourceInspectParam request);
        Task<DosResult> InspectPrivateAudioAsset(AiPrivateAudioAssetInspectParam request);
        Task<DosResult> InspectPrivateVideoAsset(AiPrivateVideoAssetInspectParam request);
        Task<DosResult> QueueTimelineExport(AiTimelineExportParam request);
        Task<DosResult> GetTimelineExportTask(string taskId);
        OnlineAiLicenseState GetLicenseState();

        /// <summary>
        /// 修改当前 V8 租户、当前登录用户自己的对话标题。
        /// 用户与租户只能来自 V8 执行上下文。
        /// </summary>
        Task<DosResult> UpdateConversationTitle(
            string conversationId,
            string title,
            string source);

        Task<DosResult> Chat(AiParam param);

        /// <summary>返回模型真实文本及已授权的 agent/receipt 事件，取消不撤销已经提交的写操作。</summary>
        Task<DosResult> ChatEvents(AiParam param, Func<string, string, Task> onEvent, CancellationToken cancellationToken = default);

        Task<DosResult> ChatStream(
            AiParam param,
            Func<string, Task> onChunkReceived);

        Task<DosResult> RecognizeIntent(AiParam param);

        Task<DosResult> NL2SQL(NL2SQLParam param);

        Task<DosResult> NL2SQLStream(
            NL2SQLParam param,
            Func<string, Task> onChunkReceived);

        Task<DosResult> NL2V8(NL2V8Param param);

        Task<DosResult> NL2V8Stream(
            NL2V8Param param,
            Func<string, Task> onChunkReceived);

        /// <summary>
        /// 创建绑定当前 V8 租户和用户的 MiniMax 视频任务。
        /// 脚本不得传入供应商密钥、Endpoint、用户或租户。
        /// </summary>
        Task<DosResult> CreateMiniMaxVideo(MiniMaxVideoCreateParam param);

        /// <summary>
        /// 使用服务器签名的 TaskHandle 查询当前用户的视频任务。
        /// </summary>
        Task<DosResult> GetMiniMaxVideoTask(MiniMaxVideoTaskParam param);

        /// <summary>
        /// 使用服务器签名的 FileHandle 获取临时下载地址。
        /// </summary>
        Task<DosResult> GetMiniMaxVideoFile(MiniMaxVideoFileParam param);

        /// <summary>
        /// 平台管理员将当前用户的视频文件句柄转存到当前租户公有 HDFS。
        /// </summary>
        Task<DosResult> PersistMiniMaxVideoFile(MiniMaxVideoFileParam param);

        /// <summary>
        /// 平台管理员提交音乐持久任务；Code=2 时使用 TaskId 查询。
        /// </summary>
        Task<DosResult> GenerateMiniMaxMusic(MiniMaxMusicGenerateParam param);

        Task<DosResult> GetMiniMaxMusicTask(string taskId);
        Task<DosResult> RecoverMiniMaxMusicTask(string taskId);

        /// <summary>当前已认证用户可用的脱敏媒体目录，不接受调用方租户或身份。</summary>
        Task<DosResult> GetMediaModels();
        /// <summary>使用既有持久任务运行时入队，身份与所有权绑定当前 V8 上下文。</summary>
        Task<DosResult> GenerateMiniMaxImage(MiniMaxImageGenerateParam param);
        Task<DosResult> GetMiniMaxImageTask(string taskId);
        Task<DosResult> RecoverMiniMaxImageTask(string taskId);

        /// <summary>
        /// 平台管理员生成固定男女音色的 MiniMax 短对白并转存当前租户 HDFS。
        /// </summary>
        Task<DosResult> GenerateMiniMaxSpeech(MiniMaxSpeechGenerateParam param);

        /// <summary>
        /// 平台管理员从 MiniMax 官方接口读取脱敏 Token Plan 用量。
        /// </summary>
        Task<DosResult> GetMiniMaxTokenPlanRemains();
    }
}
