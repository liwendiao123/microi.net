using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>固定文件控制任务的可信执行器；Core 不引用 MCP，不接受脚本或存储凭据。</summary>
    public interface IPrivateUploadTaskRuntime
    {
        Task<DosResult> RunAsync(string taskId, long fencingToken, string tenant,
            JObject trustedOwner, JObject frozenParameter, CancellationToken cancellationToken);
    }
}
