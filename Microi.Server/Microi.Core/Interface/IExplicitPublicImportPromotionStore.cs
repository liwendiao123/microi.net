using System;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>可选的可信跨桶发布原子；无自由桶/URL参数，也不增加旧存储 adapter 的实现义务。</summary>
    public interface IExplicitPublicImportPromotionStore
    {
        Task<DosResult> PromoteVerifiedPublicImportAsync(OsClientSecret storage, string tenant, string operatorId,
            string sourceBinding, string publicOrigin, JObject verified, IMicroiLockLease lease,
            Func<Task> revalidate, Func<JObject, CancellationToken, Task<JObject>> anonymousReadback, CancellationToken token);
        Task<DosResult> InspectPromotedPublicImportAsync(OsClientSecret storage, string tenant, string operatorId,
            string sourceBinding, string publicOrigin, JObject verified, CancellationToken token);
    }
}
