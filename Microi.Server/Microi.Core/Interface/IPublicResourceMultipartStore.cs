using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
namespace Microi.net
{
    /// <summary>Native-only, exact owned public replica target. Never exposed through V8/HTTP.</summary>
    public sealed class PublicReplicaObjectIdentity
    {
        public bool Exists { get; set; }
        public long Size { get; set; }
        public string ETag { get; set; }
        public string ContentType { get; set; }
    }
    public sealed class PublicReplicaMultipartPart
    {
        public int Number { get; set; }
        public string ETag { get; set; }
    }
    public interface IPublicResourceMultipartStore
    {
        Task<PublicReplicaObjectIdentity> DescribeReplicaAsync(OsClientSecret client, string targetKey, CancellationToken token);
        Task ReadReplicaRangeAsync(OsClientSecret client, string targetKey, string etag, long totalSize, long offset, long length, Stream destination, CancellationToken token);
        // Reconciles the exact target upload after a lost initiation response. No broad bucket enumeration.
        Task<string> FindReplicaUploadAsync(OsClientSecret client, string targetKey, IMicroiLockLease lease, CancellationToken token);
        Task<string> BeginOrResumeReplicaAsync(OsClientSecret client, string targetKey, string contentType, IMicroiLockLease lease, CancellationToken token);
        Task<string> CopyReplicaPartAsync(OsClientSecret client, string targetKey, string uploadId, int partNumber, string privateChunkKey, long expectedLength, IMicroiLockLease lease, CancellationToken token);
        Task CompleteReplicaAsync(OsClientSecret client, string targetKey, string uploadId, IReadOnlyList<PublicReplicaMultipartPart> parts, IMicroiLockLease lease, CancellationToken token);
        Task RepairReplicaMetadataAsync(OsClientSecret client, string targetKey, string expectedETag, string contentType, IMicroiLockLease lease, CancellationToken token);
        Task AbortReplicaAsync(OsClientSecret client, string targetKey, string uploadId, IMicroiLockLease lease, CancellationToken token);
    }
}
