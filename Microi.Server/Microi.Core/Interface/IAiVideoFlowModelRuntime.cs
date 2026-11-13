using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>只完成固定网页导演的一轮模型协议，不执行任何模型提出的工具。</summary>
    public interface IAiVideoFlowModelRuntime
    {
        Task<DosResult> CompleteAsync(string tenant, JObject trustedUser, JObject request,
            CancellationToken cancellationToken);
    }
}
