using System;
using System.Threading.Tasks;
using Dos.Common;

namespace Microi.net
{
    /// <summary>AI 插件可选的在线扩展协议。当前身份由 V8 宿主绑定，连接配置只从当前租户读取。</summary>
    public interface IAiAssistantExtensions
    {
        Task<DosResult> ExecuteExtensionAsync(string tenant, string userId, string action, string id,
            string tool, string argumentsJson, string revision);
    }

    /// <summary>AI 域输出已授权的文本增量和结构化执行摘要；宿主只负责流式传输。</summary>
    public interface IAiEventStream
    {
        Task<DosResult> ChatEventsWithContextAsync(AiParam param, Func<string, string, Task> onEvent);
    }
}
