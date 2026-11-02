using System.Threading;
using System.Threading.Tasks;
using Dos.Common;

namespace Microi.net
{
    /// <summary>Native-only, read-only policy check. No credential or bucket override is accepted from V8/HTTP.</summary>
    public interface IPrivateStoragePolicyProbe
    {
        Task<DosResult> VerifyPrivateStoragePolicyAsync(OsClientSecret tenant, CancellationToken token);
    }
}
