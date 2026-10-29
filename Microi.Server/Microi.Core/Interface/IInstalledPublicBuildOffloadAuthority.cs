using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>
    /// Native host-only read of a complete installed public build. Catalog privacy is
    /// retained; this is not authority to read private source or expose an application.
    /// No HTTP/V8 input may supply a proof or replace this provider.
    /// </summary>
    public interface IInstalledPublicBuildOffloadAuthority
    {
        Task<JObject> ReadAsync(string tenant, string appKey, CancellationToken token);
    }
}
