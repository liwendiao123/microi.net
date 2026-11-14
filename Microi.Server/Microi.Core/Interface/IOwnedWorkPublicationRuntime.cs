using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>本人作品发布的受控文件边界；只接受业务身份，不接收 URL、桶或对象路径。</summary>
    public interface IOwnedWorkPublicationRuntime
    {
        Task<DosResult> ExecuteAsync(string tenant, JObject user, string action, JObject request, CancellationToken token);
        Task<DosResult> RunAsync(string taskId, long fence, string tenant, JObject user, JObject envelope, CancellationToken token);
    }
}
