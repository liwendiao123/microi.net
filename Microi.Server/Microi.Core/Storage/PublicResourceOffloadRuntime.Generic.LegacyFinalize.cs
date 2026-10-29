using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        private static async Task GenericPublishLegacyChunksAsync(Binding b, JObject state, JObject asset,
            IMicroiHDFS target, IMicroiLockLease lease, CancellationToken token)
        {
            var plan = GenericPlan(b, state);
            if (state.Value<string>("ConfiguredSourceBinding") != GenericSourceBinding(b)
                || state.Value<string>("TargetConfigHash") != b.ConfigHash
                || state.Value<string>("SourceRevision") != plan.SourceRevision
                || state.Value<string>("TargetPrefix") != GenericPublicResourcePlanner.TargetPrefix(plan, state.Value<string>("RunId")))
                throw new InvalidOperationException("GenericLegacyFinalizeBindingMismatch");
            var source = MicroiEngine.GetService<IPublicSourceObjectStore>();
            var progress = asset["LegacyFinalize"] as JObject;
            do
            {
                token.ThrowIfCancellationRequested();
                progress = await PublicResourceLegacyChunkFinalize.AdvanceAsync(b.Owner, b.Client,
                    asset["Descriptor"].ToObject<PublicSourceObjectDescriptor>(), asset.Value<string>("Sha256"),
                    state.Value<string>("TargetPrefix") + asset.Value<string>("ObjectKey"), b.ConfigHash,
                    state.Value<string>("RunId"), (JArray)asset["Chunks"], progress, target,
                    target as IPublicResourceMultipartStore, lease,
                    () => GenericRequireCurrentAsync(source, b, asset, token),
                    async p => { asset["LegacyFinalize"] = p; await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false); }, token).ConfigureAwait(false);
            } while (progress.Value<bool?>("Complete") != true);
        }

        private static async Task GenericAbortLegacyFinalizeAsync(Binding b, JObject state, JObject asset,
            IMicroiHDFS target, IMicroiLockLease lease, CancellationToken token)
        {
            // Caller already revoked every recorded public prefix. Abort only this signed run's
            // exact upload; existing public object and old private chunks stay under old cleanup.
            var progress = (JObject)asset["LegacyFinalize"];
            if (progress.Value<bool?>("Aborted") == true || progress.Value<bool?>("Complete") == true) return;
            var multipart = target as IPublicResourceMultipartStore ?? throw new InvalidOperationException("BackupStorageCapabilityMissing");
            PublicResourceLegacyChunkFinalize.RequireIdentity(b.Owner, asset["Descriptor"].ToObject<PublicSourceObjectDescriptor>(),
                asset.Value<string>("Sha256"), state.Value<string>("TargetPrefix") + asset.Value<string>("ObjectKey"),
                b.ConfigHash, state.Value<string>("RunId"), (JArray)asset["Chunks"], progress);
            var upload = progress.Value<string>("UploadId");
            if (string.IsNullOrEmpty(upload) && progress.Value<string>("Phase") == "BeginMultipart")
                upload = await multipart.FindReplicaUploadAsync(b.Client, progress.Value<string>("TargetKey"), lease, token).ConfigureAwait(false);
            if (!string.IsNullOrEmpty(upload))
                await multipart.AbortReplicaAsync(b.Client, progress.Value<string>("TargetKey"), upload, lease, token).ConfigureAwait(false);
            token.ThrowIfCancellationRequested(); await lease.EnsureHeldAsync().ConfigureAwait(false);
            progress["Aborted"] = true;
            await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
        }
    }

    // The only entry is the native Generic worker, after HMAC/CAS/source admission. No V8
    // arguments, source GET, public policy writes or fabricated new Capture receipts occur here.
    internal static class PublicResourceLegacyChunkFinalize
    {
        private const string Contract = "NativeLegacyGenericFinalize/1";
        internal const long MinimumObjectBytes = 5L * 1024 * 1024;
        private const int Block = 8 * 1024 * 1024;
        private static void Need(bool value, string code) { if (!value) throw new InvalidOperationException(code); }
        private static string Hash(byte[] bytes) { using var sha = SHA256.Create(); return PublicResourceOffloadProtocol.Hex(sha.ComputeHash(bytes)); }
        private static string Scope(string owner, PublicSourceObjectDescriptor d, string sha, string target, string config, string run) =>
            PublicResourceOffloadProtocol.Digest(string.Join("\n", Contract, owner.ToLowerInvariant(), d.StorageBindingHash, d.SourceVersion,
                d.ObjectKey, d.Size.ToString(System.Globalization.CultureInfo.InvariantCulture), sha, target, config, run));

        internal static void RequireIdentity(string owner, PublicSourceObjectDescriptor d, string sha, string target,
            string config, string run, JArray chunks, JObject progress)
        {
            Need(d != null && d.PublicReadVerified && d.Size >= MinimumObjectBytes && d.Size <= 64L * 1024 * 1024
                && PublicResourceOffloadProtocol.Hash(sha) && PublicResourceOffloadProtocol.Hash(d.StorageBindingHash)
                && !string.IsNullOrWhiteSpace(owner) && target != null
                && target.StartsWith("_microi-hotspot/public/v3/" + owner.ToLowerInvariant() + "/", StringComparison.Ordinal)
                && target.EndsWith("/" + run + "/" + d.ObjectKey, StringComparison.Ordinal), "GenericLegacyFinalizeAuthorityRequired");
            var ranges = PublicResourceChunkPlanner.Resume(d.ObjectKey, d.SourceVersion, d.Size, config, run, Block,
                Array.Empty<NativePublicResourceChunkReceipt>()).AllRanges;
            Need(chunks != null && chunks.Count == ranges.Count, "GenericLegacyFinalizeChunksIncomplete");
            for (var i = 0; i < ranges.Count; i++)
            {
                var c = chunks[i]; var range = ranges[i];
                Need(c.Value<int>("Index") == i && c.Value<long>("Offset") == range.Offset && c.Value<long>("Length") == range.Length
                    && c.Value<string>("TargetKey") == range.PrivateStagingKey && PublicResourceOffloadProtocol.Hash(c.Value<string>("Sha256"))
                    && c.Value<bool?>("PrivateChunkDeleted") != true, "GenericLegacyFinalizeChunkIdentityMismatch");
            }
            if (progress == null) return;
            Need(progress.Value<string>("Contract") == Contract && progress.Value<string>("ScopeHash") == Scope(owner, d, sha, target, config, run)
                && progress.Value<string>("TargetKey") == target && progress.Value<string>("TargetConfigHash") == config
                && progress.Value<string>("RunId") == run && progress.Value<string>("ExpectedSha256") == sha
                && progress.Value<string>("ChunkIdentity") == ChunkIdentity(chunks), "GenericLegacyFinalizeResumeIdentityMismatch");
        }

        private static string ChunkIdentity(JArray chunks) => PublicResourceOffloadProtocol.Digest(new JArray(chunks.OfType<JObject>().Select(c =>
            new JObject { ["Index"] = c["Index"], ["Offset"] = c["Offset"], ["Length"] = c["Length"], ["TargetKey"] = c["TargetKey"], ["Sha256"] = c["Sha256"] })).ToString(Newtonsoft.Json.Formatting.None));

        internal static async Task<JObject> AdvanceAsync(string owner, OsClientSecret client, PublicSourceObjectDescriptor d,
            string expectedSha, string targetKey, string config, string run, JArray chunks, JObject progress,
            IMicroiHDFS target, IPublicResourceMultipartStore multipart, IMicroiLockLease lease,
            Func<Task> requireCurrent, Func<JObject, Task> save, CancellationToken caller)
        {
            RequireIdentity(owner, d, expectedSha, targetKey, config, run, chunks, progress);
            Need(target != null && multipart != null && lease != null && requireCurrent != null && save != null, "BackupStorageCapabilityMissing");
            using var lifetime = new PublicResourceLeaseCancellation(lease, caller);
            using var budget = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token); budget.CancelAfter(TimeSpan.FromSeconds(120));
            var token = budget.Token;
            token.ThrowIfCancellationRequested(); await lease.EnsureHeldAsync().ConfigureAwait(false);
            await requireCurrent().ConfigureAwait(false); token.ThrowIfCancellationRequested();
            if (progress == null)
                progress = new JObject { ["Contract"] = Contract, ["ScopeHash"] = Scope(owner, d, expectedSha, targetKey, config, run),
                    ["TargetKey"] = targetKey, ["TargetConfigHash"] = config, ["RunId"] = run, ["ExpectedSha256"] = expectedSha,
                    ["ChunkIdentity"] = ChunkIdentity(chunks), ["Phase"] = "InspectTarget", ["Parts"] = new JArray() };
            async Task Persist() { token.ThrowIfCancellationRequested(); await lease.EnsureHeldAsync().ConfigureAwait(false); await save(progress).ConfigureAwait(false); }
            Need(progress.Value<bool?>("Aborted") != true, "GenericLegacyFinalizeAborted");
            var phase = progress.Value<string>("Phase");
            if (phase == "Complete")
            {
                Need(progress.Value<bool?>("Complete") == true && progress.Value<string>("VerifiedSha256") == expectedSha
                    && progress.Value<long>("VerifiedSize") == d.Size, "GenericLegacyFinalizeReceiptInvalid");
                return progress;
            }
            if (phase == "InspectTarget" || phase == "Completing")
            {
                var found = await multipart.DescribeReplicaAsync(client, targetKey, token).ConfigureAwait(false);
                if (found.Exists)
                {
                    Need(found.Size == d.Size, "ExistingReplicaMismatch");
                    progress["TargetETag"] = found.ETag; progress["TargetShaState"] = null; progress["VerifiedBytes"] = 0L; progress["Phase"] = "VerifyTarget";
                }
                else if (phase == "InspectTarget") progress["Phase"] = "VerifyPrivateChunks";
                else
                {
                    var parts = progress["Parts"] as JArray;
                    Need(parts != null && parts.Count == chunks.Count, "GenericLegacyFinalizePartsIncomplete");
                    await multipart.CompleteReplicaAsync(client, targetKey, progress.Value<string>("UploadId"),
                        parts.OfType<JObject>().Select(p => new PublicReplicaMultipartPart { Number = p.Value<int>("Number"), ETag = p.Value<string>("ETag") }).ToArray(), lease, token).ConfigureAwait(false);
                    // Persist Completing; next step HEAD reconciles even a lost completion response.
                }
                await Persist().ConfigureAwait(false); return progress;
            }
            if (phase == "VerifyPrivateChunks")
            {
                var hash = new PublicResourceResumableSha256(progress["PrivateShaState"] as JObject);
                var index = progress.Value<int>("VerifiedPrivateChunks");
                Need(index >= 0 && index < chunks.Count && hash.Bytes == (long)index * Block, "GenericLegacyFinalizePrivateOffsetInvalid");
                var chunk = chunks[index]; var length = chunk.Value<long>("Length");
                using var memory = new MemoryStream((int)length);
                using (var bounded = new PublicResourceBoundedWriteStream(memory, length))
                {
                    var read = await target.CopyObjectToStream(new HDFSParam { ClientModel = client, Limit = true, FileFullPath = chunk.Value<string>("TargetKey"),
                        FileStream = bounded, CancellationToken = token, TimeoutSeconds = 120 }).ConfigureAwait(false);
                    token.ThrowIfCancellationRequested(); Need(read.Code == 1 && memory.Length == length, "GenericStagedObjectTruncated");
                }
                var bytes = memory.ToArray(); Need(Hash(bytes) == chunk.Value<string>("Sha256"), "GenericStagedObjectChanged");
                hash.Append(bytes, bytes.Length); progress["PrivateShaState"] = hash.Save(); progress["VerifiedPrivateChunks"] = index + 1;
                if (index + 1 == chunks.Count) { Need(hash.Bytes == d.Size && hash.Finish() == expectedSha, "GenericStagedObjectChanged"); progress["Phase"] = "BeginMultipart"; }
                await Persist().ConfigureAwait(false); return progress;
            }
            if (phase == "BeginMultipart")
            {
                var hash = new PublicResourceResumableSha256(progress["PrivateShaState"] as JObject);
                Need(hash.Bytes == d.Size && hash.Finish() == expectedSha && progress.Value<int>("VerifiedPrivateChunks") == chunks.Count, "GenericLegacyFinalizePrivateProofRequired");
                // Reconcile again after private verification; never blindly overwrite a target
                // that became visible after an earlier unknown whole-object write.
                var found = await multipart.DescribeReplicaAsync(client, targetKey, token).ConfigureAwait(false);
                if (found.Exists)
                {
                    Need(found.Size == d.Size, "ExistingReplicaMismatch");
                    progress["TargetETag"] = found.ETag; progress["TargetShaState"] = null; progress["VerifiedBytes"] = 0L;
                    progress["Phase"] = "VerifyTarget"; await Persist().ConfigureAwait(false); return progress;
                }
                await Persist().ConfigureAwait(false); // durable intent before a possibly unknown initiation
                progress["UploadId"] = await multipart.BeginOrResumeReplicaAsync(client, targetKey, ObjectStorageContentTypes.GetContentType(d.ObjectKey), lease, token).ConfigureAwait(false);
                progress["Phase"] = "CopyParts"; await Persist().ConfigureAwait(false); return progress;
            }
            if (phase == "CopyParts")
            {
                var parts = progress["Parts"] as JArray;
                Need(parts != null && parts.Count <= chunks.Count && parts.OfType<JObject>().Select((p, i) => p.Value<int>("Number") == i + 1).All(x => x), "GenericLegacyFinalizePartSequenceInvalid");
                if (parts.Count == chunks.Count) progress["Phase"] = "Completing";
                else
                {
                    var chunk = chunks[parts.Count];
                    var etag = await multipart.CopyReplicaPartAsync(client, targetKey, progress.Value<string>("UploadId"), parts.Count + 1,
                        chunk.Value<string>("TargetKey"), chunk.Value<long>("Length"), lease, token).ConfigureAwait(false);
                    parts.Add(new JObject { ["Number"] = parts.Count + 1, ["ETag"] = etag });
                }
                await Persist().ConfigureAwait(false); return progress;
            }
            if (phase == "VerifyTarget")
            {
                var hash = new PublicResourceResumableSha256(progress["TargetShaState"] as JObject); var offset = progress.Value<long>("VerifiedBytes");
                Need(offset == hash.Bytes && offset >= 0 && offset < d.Size && offset % Block == 0, "GenericLegacyFinalizeTargetOffsetInvalid");
                var chunk = chunks[(int)(offset / Block)]; var length = chunk.Value<long>("Length");
                using var memory = new MemoryStream((int)length);
                using (var bounded = new PublicResourceBoundedWriteStream(memory, length))
                    await multipart.ReadReplicaRangeAsync(client, targetKey, progress.Value<string>("TargetETag"), d.Size, offset, length, bounded, token).ConfigureAwait(false);
                token.ThrowIfCancellationRequested(); var bytes = memory.ToArray();
                Need(bytes.LongLength == length && Hash(bytes) == chunk.Value<string>("Sha256"), "BackupReadbackMismatch");
                hash.Append(bytes, bytes.Length); progress["TargetShaState"] = hash.Save(); progress["VerifiedBytes"] = hash.Bytes;
                if (hash.Bytes == d.Size) { Need(hash.Finish() == expectedSha, "BackupReadbackMismatch"); progress["Phase"] = "Metadata"; }
                await Persist().ConfigureAwait(false); return progress;
            }
            if (phase == "Metadata")
            {
                var found = await multipart.DescribeReplicaAsync(client, targetKey, token).ConfigureAwait(false);
                Need(found.Exists && found.Size == d.Size && found.ETag == progress.Value<string>("TargetETag"), "GenericLegacyFinalizeTargetChanged");
                var mime = ObjectStorageContentTypes.GetContentType(d.ObjectKey);
                Need(string.Equals((found.ContentType ?? "").Split(';')[0].Trim(), mime.Split(';')[0].Trim(), StringComparison.OrdinalIgnoreCase), "GenericLegacyFinalizeMimeMismatch");
                await requireCurrent().ConfigureAwait(false); token.ThrowIfCancellationRequested();
                progress["Phase"] = "Complete"; progress["Complete"] = true; progress["VerifiedSha256"] = expectedSha; progress["VerifiedSize"] = d.Size;
                // Old chunks deliberately survive until the original worker's ACL/anonymous
                // SHA/current-source checks produce Ready and invoke its exact cleanup.
                await Persist().ConfigureAwait(false); return progress;
            }
            throw new InvalidOperationException("GenericLegacyFinalizePhaseInvalid");
        }
    }
}
