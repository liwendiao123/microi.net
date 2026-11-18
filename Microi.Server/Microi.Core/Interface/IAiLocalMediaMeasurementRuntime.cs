using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>管理员测量协议和独立连续观察者；普通媒体生成不通过该入口。</summary>
    public interface IAiLocalMediaMeasurementRuntime
    {
        Task<DosResult> ManageMeasurementAsync(string action, JObject parameters, string tenant, JObject trustedUser,
            CancellationToken cancellationToken);
        Task<DosResult> RunMeasurementAsync(string taskId, long fence, string tenant, JObject trustedUser,
            JObject parameters, CancellationToken cancellationToken);
    }
}
