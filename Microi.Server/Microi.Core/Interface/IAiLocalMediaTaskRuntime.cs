using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>本机媒体调度契约；工作流、设备和业务准入均由服务器冻结配置决定。</summary>
    public interface IAiLocalMediaTaskRuntime
    {
        Task<DosResult> GetModelsAsync(string tenant, JObject trustedUser);
        Task<DosResult> QueueAsync(string tenant, JObject trustedUser, string businessId);
        Task<DosResult> GetStatusAsync(string tenant, JObject trustedUser, string taskId);
        Task<DosResult> RunAsync(string taskId, long fence, string tenant, JObject trustedUser,
            JObject parameters, CancellationToken cancellationToken);
    }
}
