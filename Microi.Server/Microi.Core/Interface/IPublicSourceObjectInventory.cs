using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace Microi.net
{
    // Metadata discovery is not public-read authority. Every selected member must
    // still pass IPublicSourceObjectStore's current ACL/version checks before copy.
    public sealed class PublicSourceInventoryItem
    {
        public string ObjectKey { get; set; }
        public long Size { get; set; }
    }
    public sealed class PublicSourceInventoryPage
    {
        public IReadOnlyList<PublicSourceInventoryItem> Items { get; set; }
        public string NextMarker { get; set; }
        public bool Truncated { get; set; }
    }
    public interface IPublicSourceObjectInventory
    {
        Task<PublicSourceInventoryPage> ListCurrentPublicBucketAsync(OsClientSecret client,
            string marker, int maximumKeys, CancellationToken cancellationToken);
    }
}
