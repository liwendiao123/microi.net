using System;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    // Shared production algorithm. Tests supply fake transports, not a second implementation.
    internal static class PublicResourceChunkTransfer
    {
        internal static async Task<JObject> EnsureAsync(PublicResourceChunkRange range, JObject pending,
            Func<Stream, Task<DosResult>> readTarget, Func<Stream, Task<DosResult>> writeTarget,
            Func<Task<Stream>> openSource, Func<JObject, Task> persistPending, CancellationToken token)
        {
            if (range == null || range.Length <= 0 || range.Length > 64L * 1024 * 1024)
                throw new InvalidOperationException("GenericChunkLimitExceeded");
            var expectedHash = pending?.Value<string>("TargetKey") == range.PrivateStagingKey
                && pending.Value<long>("Length") == range.Length ? pending.Value<string>("Sha256") : null;
            using (var existing = new PublicResourceHashSink())
            using (var bounded = new PublicResourceBoundedWriteStream(existing, range.Length))
            {
                var read = await readTarget(bounded).ConfigureAwait(false);
                if (read.Code == 1)
                {
                    if (!PublicResourceOffloadProtocol.Hash(expectedHash) || existing.Bytes != range.Length || existing.Finish() != expectedHash)
                        throw new InvalidOperationException("GenericUnexpectedStagingObject");
                    return Receipt(range, expectedHash);
                }
                token.ThrowIfCancellationRequested();
                var append = read.DataAppend as JObject ?? (read.DataAppend == null ? null : JObject.FromObject(read.DataAppend));
                if (append?.Value<string>("StorageReadErrorCode") != "NoSuchKey")
                    throw new InvalidOperationException("GenericChunkExistenceUnknown");
            }
            using var bytes = new MemoryStream((int)range.Length);
            using (var source = await openSource().ConfigureAwait(false))
            using (var bounded = new PublicResourceBoundedWriteStream(bytes, range.Length))
                await source.CopyToAsync(bounded, 65536, token).ConfigureAwait(false);
            if (bytes.Length != range.Length) throw new InvalidOperationException("GenericChunkSourceTruncated");
            bytes.Position = 0;
            string hash;
            using (var sha = SHA256.Create()) hash = PublicResourceOffloadProtocol.Hex(sha.ComputeHash(bytes));
            var receipt = Receipt(range, hash);
            // A durable signed hash precedes PUT, making an unknown response reconcilable.
            await persistPending(receipt).ConfigureAwait(false);
            bytes.Position = 0;
            var write = await writeTarget(bytes).ConfigureAwait(false);
            token.ThrowIfCancellationRequested();
            if (write.Code != 1) throw new InvalidOperationException("GenericChunkWriteUnknown");
            using var targetHash = new PublicResourceHashSink();
            using var targetBounded = new PublicResourceBoundedWriteStream(targetHash, range.Length);
            var verify = await readTarget(targetBounded).ConfigureAwait(false);
            token.ThrowIfCancellationRequested();
            if (verify.Code != 1 || targetHash.Bytes != range.Length || targetHash.Finish() != hash)
                throw new InvalidOperationException("GenericChunkReadbackMismatch");
            return receipt;
        }
        private static JObject Receipt(PublicResourceChunkRange range, string hash) => new JObject
        { ["Index"] = range.Index, ["Offset"] = range.Offset, ["Length"] = range.Length,
            ["TargetKey"] = range.PrivateStagingKey, ["Sha256"] = hash };
    }
}
