using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        private static bool PendingSizeCandidate(Binding b, JObject state) => PublicResourceSizePolicy.ThresholdBytes(b.Config).HasValue
            && state?.SelectToken("SizeDiscovery.ConfiguredSourceBinding")?.Value<string>() == GenericSourceBinding(b)
            && state.SelectToken("SizeDiscovery.ObjectKey")?.Value<string>() == state.Value<string>("ObjectKey");

        // This runs in the existing native scheduler/tick lease. Only metadata is
        // enumerated; body copying remains under the existing storage lease/worker.
        private static async Task<JObject> DiscoverLargeObjectsAsync(Binding b, IMicroiLockLease tickLease, CancellationToken token)
        {
            var threshold = PublicResourceSizePolicy.ThresholdBytes(b.Config);
            if (!threshold.HasValue) return new JObject { ["State"] = "Disabled" };
            var inventory = b.SizeInventoryReader == null ? MicroiEngine.GetService<IPublicSourceObjectStore>() as IPublicSourceObjectInventory : null;
            if (inventory == null && b.SizeInventoryReader == null) throw new InvalidOperationException("PublicSizeInventoryCapabilityMissing");
            var sourceBinding = GenericSourceBinding(b);
            var parent = await ReadDurableAsync(b, CloudAliasParentKey).ConfigureAwait(false)
                ?? new JObject { ["ConfiguredSourceBinding"] = sourceBinding, ["ObservedSinceUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds() };
            if (parent.Value<string>("ConfiguredSourceBinding") != sourceBinding)
                throw new InvalidOperationException("PublicSizeInventorySourceChanged");
            var cursor = parent["LargeObjectInventory"] as JObject;
            if (cursor?.Value<string>("ConfiguredSourceBinding") != sourceBinding
                || cursor.Value<long?>("ThresholdBytes") != threshold || cursor.Value<string>("TargetConfigHash") != b.ConfigHash)
                cursor = new JObject { ["Contract"] = "CurrentPublicBucketMetadataPages/1", ["ConfiguredSourceBinding"] = sourceBinding,
                    ["TargetConfigHash"] = b.ConfigHash, ["ThresholdBytes"] = threshold.Value, ["Marker"] = "" };
            if (cursor.Value<long>("NextAtUtc") > DateTimeOffset.UtcNow.ToUnixTimeSeconds()) return (JObject)cursor.DeepClone();
            parent["LargeObjectInventory"] = cursor;
            // JObject 重新挂接已有子节点时可能克隆；后续必须修改真正进入 CAS 回执的节点，
            // 不能只让返回值前进、主库仍停在上一页而反复扫描同一批对象。
            cursor = (JObject)parent["LargeObjectInventory"];
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
            deadline.CancelAfter(TimeSpan.FromSeconds(25));
            var scanned = 0; var selected = 0; var excluded = 0; var lastError = "";
            try
            {
                await tickLease.EnsureHeldAsync().ConfigureAwait(false);
                var page = b.SizeInventoryReader == null
                    ? await inventory.ListCurrentPublicBucketAsync(b.Client, cursor.Value<string>("Marker"), 200, deadline.Token).ConfigureAwait(false)
                    : await b.SizeInventoryReader(cursor.Value<string>("Marker"), 200, deadline.Token).ConfigureAwait(false);
                foreach (var item in page.Items)
                {
                    deadline.Token.ThrowIfCancellationRequested();
                    await tickLease.EnsureHeldAsync().ConfigureAwait(false);
                    if (PublicResourceSizePolicy.Exceeds(item.Size, threshold))
                    {
                        // An object exceeding the bounded copy protocol is visible as
                        // excluded, never silently claimed copied or publicly routed.
                        var admitted = false;
                        if (item.Size <= GenericObjectByteLimit)
                        {
                            try { admitted = b.SizeCandidateWriter == null
                                ? await QueueSizeCandidateAsync(b, item, deadline.Token).ConfigureAwait(false)
                                : await b.SizeCandidateWriter(item, deadline.Token).ConfigureAwait(false); }
                            catch (InvalidOperationException error)
                            {
                                excluded++; lastError = CollectionErrorCode(error);
                                if (lastError.EndsWith("QueueBusy", StringComparison.Ordinal) || lastError.StartsWith("OffloadDurable", StringComparison.Ordinal)
                                    || lastError == "PublicSizeInventoryStateCapacityReached") break;
                            }
                        }
                        else { excluded++; lastError = "PublicSizeObjectExceedsProtocolLimit"; }
                        if (admitted) selected++;
                    }
                    cursor["Marker"] = item.ObjectKey;
                    cursor["ScannedObjects"] = cursor.Value<long>("ScannedObjects") + 1;
                    scanned++;
                    // Save progress after each candidate and every 25 metadata rows.
                    // Cancellation before commit repeats a bounded, idempotent intent.
                    if (selected > 0 || scanned % 25 == 0)
                        await WriteDurableAsync(b, CloudAliasParentKey, parent, tickLease, deadline.Token).ConfigureAwait(false);
                    if (selected >= 5) break;
                }
                var consumedPage = page.Items.Count == 0 || cursor.Value<string>("Marker") == page.Items.Last().ObjectKey;
                if (consumedPage && !page.Truncated)
                { cursor["Marker"] = ""; cursor["CompletedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds(); cursor["NextAtUtc"] = DateTimeOffset.UtcNow.AddHours(6).ToUnixTimeSeconds(); }
                cursor["State"] = consumedPage && !page.Truncated ? "MetadataPassCompleted" : "PartialMetadataPass";
            }
            catch (OperationCanceledException) when (!token.IsCancellationRequested)
            { cursor["State"] = "MetadataBudgetReached"; }
            cursor["LastScanned"] = scanned; cursor["LastQueued"] = selected; cursor["LastExcluded"] = excluded;
            cursor["LastExclusionCode"] = lastError;
            cursor["LastObservedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            await WriteDurableAsync(b, CloudAliasParentKey, parent, tickLease, token).ConfigureAwait(false);
            return (JObject)cursor.DeepClone();
        }

        private static async Task<bool> QueueSizeCandidateAsync(Binding b, PublicSourceInventoryItem item, CancellationToken token)
        {
            GenericPublicResourcePlanner.ObjectKey(item.ObjectKey);
            // Script/dependency groups are selected from CURRENT native authority,
            // never from an old object version or guessed JS imports.
            var bucketHost = b.Client.OsClientModel.Value<string>("AliOssPublicBucketName") + "."
                + b.Client.OsClientModel.Value<string>("AliOssPublicEndpoint").Replace("https://", "").TrimEnd('/');
            if (TryReportApplication("https://" + bucketHost + "/" + item.ObjectKey, bucketHost, out var tenant, out var app))
            {
                var snapshot = await SourceSnapshotAsync(b, tenant, app, token).ConfigureAwait(false);
                if (PublicResourceSizePolicy.QualifyApplication(b.Config, GenericSourceBinding(b), snapshot) == null) return false;
                var existing = await ReadAsync(b, tenant, app).ConfigureAwait(false);
                if (existing?.Value<bool?>("Enabled") == false || HasPersistentPreference(b, existing)) return false;
                var result = await QueueAsync(b, tenant, app, "Prepare", token).ConfigureAwait(false);
                if (result.Code != 1) throw new InvalidOperationException("PublicSizeApplicationQueueBusy");
                return true;
            }
            var extension = Path.GetExtension(item.ObjectKey);
            if (!GenericLeafExtensions.Contains(extension) && !extension.Equals(".glb", StringComparison.OrdinalIgnoreCase)
                && !extension.Equals(".gltf", StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("GenericCommittedDependencyManifestRequired");
            var queued = false;
            var locked = await MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam { OsClient = b.Owner,
                Key = "PublicResourceOffload:storage:" + b.ConfigHash, Expiry = TimeSpan.FromSeconds(30),
                AcquireTimeout = TimeSpan.FromSeconds(1), CancellationToken = token }, async lease =>
            {
                var state = await GenericReadAsync(b, item.ObjectKey).ConfigureAwait(false);
                if (state?.Value<bool?>("Enabled") == false || HasPersistentPreference(b, state)) return;
                if (state == null && b.DurableStore.List(token).Count >= 1800)
                    throw new InvalidOperationException("PublicSizeInventoryStateCapacityReached");
                state ??= new JObject { ["ObjectKey"] = item.ObjectKey, ["State"] = "PendingNativeSizeCheck", ["Enabled"] = true,
                    ["ConfiguredSourceBinding"] = GenericSourceBinding(b) };
                state["SizeDiscovery"] = new JObject { ["ObjectKey"] = item.ObjectKey, ["ListedSize"] = item.Size,
                    ["ConfiguredSourceBinding"] = GenericSourceBinding(b), ["MetadataOnly"] = true };
                await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false); queued = true;
            }).ConfigureAwait(false);
            if (locked.Code != 1) throw new InvalidOperationException("PublicSizeObjectQueueBusy");
            return queued;
        }
    }
}
