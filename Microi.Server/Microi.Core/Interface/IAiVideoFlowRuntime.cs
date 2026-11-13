using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>固定工作台协议的可信传输边界，不负责项目、费用或媒体队列编排。</summary>
    public interface IAiVideoFlowRuntime
    {
        Task<DosResult> DispatchAsync(string tenant, JObject trustedUser, string engineKey,
            AiVideoFlowDispatchParam request, CancellationToken cancellationToken);
        Task<DosResult> StreamAsync(string tenant, JObject trustedUser, string engineKey,
            AiVideoFlowDispatchParam request, CancellationToken cancellationToken);
        Task<DosResult> ValidateUploadAsync(string tenant, JObject trustedUser, string engineKey,
            AiVideoFlowUploadParam request);
        Task<DosResult> MirrorAsync(string tenant, JObject trustedUser, string engineKey,
            AiVideoFlowMirrorParam request, CancellationToken cancellationToken);
    }
}
