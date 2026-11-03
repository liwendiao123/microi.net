using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>由存储协议实现的可选可信证明读取器；Core 不依赖 MCP，缺失时失败关闭。</summary>
    public interface ICompletedPublicUploadProofProvider
    {
        Task<DosResult> ReadAsync(string tenant, JObject currentAdministrator, string sessionId, CancellationToken token);
    }
}
