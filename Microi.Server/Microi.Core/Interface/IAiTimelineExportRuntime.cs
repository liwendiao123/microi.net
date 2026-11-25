using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>CPU时间线任务契约；不与GPU推理槽交换状态，不运行任意脚本。</summary>
    public interface IAiTimelineExportRuntime
    {
        Task<DosResult> CapabilitiesAsync(string tenant, JObject trustedUser);
        Task<DosResult> InspectAsync(string tenant, JObject trustedUser, AiTimelineSourceInspectParam request);
        Task<DosResult> InspectPrivateAudioAsync(string tenant, JObject trustedUser, AiPrivateAudioAssetInspectParam request);
        Task<DosResult> InspectPrivateVideoAsync(string tenant, JObject trustedUser, AiPrivateVideoAssetInspectParam request);
        Task<DosResult> QueueAsync(string tenant, JObject trustedUser, AiTimelineExportParam request);
        Task<DosResult> StatusAsync(string tenant, JObject trustedUser, string taskId);
        Task<DosResult> RunAsync(string taskId, long fence, string tenant, JObject trustedUser,
            JObject parameters, CancellationToken cancellationToken);
    }
}
