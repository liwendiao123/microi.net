using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
namespace Microi.net
{
    /// <summary>可选AI插件只读采集面；仅由已重新核权的官方状态引擎调用，不接收Endpoint/用户参数。</summary>
    public interface IFrameworkStatusAiTelemetry
    {
        Task<JObject> ReadAsync(string trustedTenant, CancellationToken cancellation);
    }
}
