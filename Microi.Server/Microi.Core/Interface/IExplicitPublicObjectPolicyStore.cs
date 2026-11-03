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

    /// <summary>可选只读诊断，不改变既有存储适配器的接口义务与二进制兼容性。</summary>
    public interface IExplicitPublicObjectPolicyInspector
    {
        Task<DosResult> InspectVerifiedImportedObjectReadAsync(OsClientSecret storageOwner, string tenant,
            string finalKey, CancellationToken token);
    }
}
