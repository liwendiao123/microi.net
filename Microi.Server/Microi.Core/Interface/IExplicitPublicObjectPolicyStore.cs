using System.Threading;
using System.Threading.Tasks;
using Dos.Common;

namespace Microi.net
{
    /// <summary>仅供可信后端为已校验且明确公开的单个导入对象授权，不向可编辑 V8 暴露。</summary>
    public interface IExplicitPublicObjectPolicyStore
    {
        Task<DosResult> SetVerifiedImportedObjectReadAsync(OsClientSecret storageOwner, string tenant,
            string finalKey, bool allow, IMicroiLockLease storageLease, CancellationToken token);
    }
}
