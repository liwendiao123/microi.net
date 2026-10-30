using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        // Bounded protocol implementation limits; not a replacement for the SaaS traffic threshold.
        private const int GenericChunkBytes = 8 * 1024 * 1024;
        private const int GenericAssetLimit = 128;
        private const long GenericLegacyObjectByteLimit = 64L * 1024 * 1024;
        private const long GenericObjectByteLimit = 2L * 1024 * 1024 * 1024;
        private const long GenericGroupByteLimit = 2L * 1024 * 1024 * 1024;
        private static readonly HashSet<string> GenericLeafExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        { ".json", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".mp4", ".webm", ".mp3", ".wav", ".ogg", ".zip", ".bin", ".hdr", ".ktx", ".ktx2", ".basis", ".woff", ".woff2", ".ttf", ".otf",
            ".exe", ".dmg", ".apk", ".pdf", ".7z", ".rar", ".tar", ".gz" };

        private static async Task<JArray> GenericTickAsync(Binding b, IMicroiLockLease pumpLease, CancellationToken token)
        {
            var outcomes = new JArray();
            foreach (var value in (await b.Redis.SetMembersAsync(GenericRoot(b) + "entries").ConfigureAwait(false)).Take(1000))
            {
                token.ThrowIfCancellationRequested();
                var key = value.ToString();
                try { GenericPublicResourcePlanner.ObjectKey(key); } catch { continue; }
                var state = await GenericReadAsync(b, key).ConfigureAwait(false);
                AdoptSignedLegacyPreference(b,state);
                if (state?.Value<bool?>("Enabled") == false && state?.Value<bool?>("RevocationPending") != true && state?.Value<bool?>("LargeTransferAbandonPending") != true || state?.Value<long?>("RetryAtUtc") > DateTimeOffset.UtcNow.ToUnixTimeSeconds()
                    || state?.Value<long?>("HealthValidUntilUtc") > DateTimeOffset.UtcNow.AddMinutes(1).ToUnixTimeSeconds() && state?.Value<bool?>("StagingCleanupComplete") == true) continue;
                if (state?.Value<bool?>("Enabled") != false && state?.Value<bool?>("RevocationPending") != true
                    && state?.Value<bool?>("LargeTransferAbandonPending") != true && state?.Value<string>("State") != "Ready"
                    && !HasPersistentPreference(b,state) && !GenericHistoricalSelectionMatches(b,state) && !PendingSizeCandidate(b,state)
                    && await GenericQualificationAsync(b, key).ConfigureAwait(false) == null) continue;
                await pumpLease.EnsureHeldAsync().ConfigureAwait(false);
                var result = await PrepareGenericAsync(b, key, token).ConfigureAwait(false);
                outcomes.Add(result);
                if (outcomes.Count >= 10) break;
            }
            return outcomes;
        }

        private static async Task<JObject> PrepareGenericAsync(Binding b, string key, CancellationToken callerToken)
            => await PrepareGenericWithinModeAsync(b, key, callerToken, false).ConfigureAwait(false);

        private static async Task<JObject> PrepareGenericWithinModeAsync(Binding b, string key, CancellationToken callerToken, bool renewOnly)
        {
            JObject outcome = null;
            var locked = await MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam
            { OsClient = b.Owner, Key = "PublicResourceOffload:storage:" + b.ConfigHash, Expiry = TimeSpan.FromSeconds(30),
                AcquireTimeout = TimeSpan.FromSeconds(1), AutoRenew = true, MaxLeaseDuration = TimeSpan.FromMinutes(20), CancellationToken = callerToken }, async lease =>
            {
                using var ioLifetime = new PublicResourceLeaseCancellation(lease, callerToken);
                var token = ioLifetime.Token;
                var state = await GenericReadAsync(b, key).ConfigureAwait(false);
                if (renewOnly && !NeedsReadyMaintenance(state, DateTimeOffset.UtcNow.ToUnixTimeSeconds()))
                { outcome = state == null ? new JObject { ["State"] = "MaintenanceNotApplicable" } : GenericSafe(state); return; }
                AdoptSignedLegacyPreference(b,state);
                var source = MicroiEngine.GetService<IPublicSourceObjectStore>();
                var target = MicroiEngine.HDFSFactory(HDFSType.MinIO);
                try
                {
                    if (state?.Value<bool?>("Enabled") == false || state?.Value<bool?>("RevocationPending") == true || state?.Value<bool?>("LargeTransferAbandonPending") == true)
                    {
                        var revoked = state.Value<bool?>("Enabled") == false || state.Value<bool?>("LargeTransferAbandonPending") == true
                            ? await GenericRetireStagingAsync(b, state, target, lease, token).ConfigureAwait(false)
                            : await GenericRevokePublishedRunsAsync(b, state, target, lease, token).ConfigureAwait(false);
                        if (!revoked || state.Value<bool?>("Enabled") == false || state.Value<bool?>("LargeTransferAbandonPending") == true) { outcome = GenericSafe(state); return; }
                    }
                    var qualification = await GenericQualificationAsync(b, key).ConfigureAwait(false);
                    var entry = await source.DescribePublicObjectAsync(b.Client, key, token).ConfigureAwait(false);
                    if (!entry.PublicReadVerified) throw new InvalidOperationException("CurrentPublicSourceAclRequired");
                    var sizeQualification = PublicResourceSizePolicy.Qualify(b.Config, GenericSourceBinding(b), entry.ObjectKey, entry.Size, entry.SourceVersion);
                    var historicalSelection = GenericHistoricalSelectionMatches(b,state,entry)
                        ? (JObject)state["PendingHistoricalObjectSelection"].DeepClone() : null;
                    var same = state?.Value<string>("EntrySourceVersion") == entry.SourceVersion
                        && state.Value<bool?>("SourceResetRequired") != true
                        && state.Value<string>("StorageBindingHash") == entry.StorageBindingHash
                        && state.Value<string>("ConfiguredSourceBinding") == GenericSourceBinding(b)
                        && state.Value<string>("TargetConfigHash") == b.ConfigHash;
                    if (!same)
                    {
                        if (renewOnly)
                        {
                            state["HealthValidUntilUtc"] = 0; state["State"] = "Queued"; state["SourceResetRequired"] = true;
                            await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
                            outcome = GenericSafe(state); return;
                        }
                        if (qualification == null && sizeQualification == null && !HasPersistentPreference(b,state) && historicalSelection == null) throw new InvalidOperationException("VerifiedTrafficOrSizeThresholdRequired");
                        var previousRuns = state?["PublishedRuns"] as JArray;
                        if (state != null)
                        {
                            if (!await GenericRetireStagingAsync(b, state, target, lease, token).ConfigureAwait(false))
                                throw new InvalidOperationException("GenericPreviousPublicationRevocationPending");
                            if (state.Value<bool?>("StagingCleanupComplete") != true)
                                throw new InvalidOperationException("GenericRetiredStagingCleanupPending");
                        }
                        var previousState = state;
                        state = new JObject { ["PublishedRuns"] = previousRuns == null ? new JArray() : new JArray(previousRuns.OfType<JObject>().TakeLast(16)), ["ObjectKey"] = key, ["State"] = "Staging", ["Enabled"] = true,
                            ["EntrySourceVersion"] = entry.SourceVersion, ["StorageBindingHash"] = entry.StorageBindingHash,
                            ["ConfiguredSourceBinding"] = GenericSourceBinding(b), ["TargetConfigHash"] = b.ConfigHash,
                            ["RunId"] = Guid.NewGuid().ToString("N"), ["Assets"] = new JArray(), ["PendingKeys"] = new JArray(key),
                            ["Qualification"] = qualification?.DeepClone(), ["CopiedBytes"] = 0L };
                        PreservePersistentState(previousState,state);
                        state["HistoricalObjectSelection"] = previousState?["HistoricalObjectSelection"]?.DeepClone();
                        if (historicalSelection == null)
                        {
                            if (qualification != null) AdmitPersistentPreference(b,state,qualification);
                            else AdmitPersistentSizePreference(b,state,sizeQualification);
                        }
                    }
                    if (historicalSelection != null)
                    {
                        AdmitPersistentPreference(b,state,null,true);
                        state["HistoricalObjectSelection"] = historicalSelection;
                        state["PendingHistoricalObjectSelection"] = null;
                    }
                    if (state.Value<string>("State") != "Ready" && qualification == null && !HasPersistentPreference(b,state))
                        throw new InvalidOperationException("VerifiedDayThresholdRequired");
                    await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
                    var assets = (JArray)state["Assets"];
                    var pending = (JArray)state["PendingKeys"];
                    foreach (var asset in assets.OfType<JObject>())
                        await GenericRequireCurrentAsync(source, b, asset, token).ConfigureAwait(false);
                    while (pending.Count > 0)
                    {
                        token.ThrowIfCancellationRequested();
                        var next = pending[0].Value<string>();
                        var asset = assets.OfType<JObject>().SingleOrDefault(x => x.Value<string>("ObjectKey") == next);
                        if (asset == null)
                        {
                            if (assets.Count >= GenericAssetLimit) throw new InvalidOperationException("GenericDependencyCountExceeded");
                            var metadata = await source.DescribePublicObjectAsync(b.Client, next, token).ConfigureAwait(false);
                            if (!metadata.PublicReadVerified || metadata.StorageBindingHash != entry.StorageBindingHash
                                || metadata.Size <= 0 || metadata.Size > GenericObjectByteLimit)
                                throw new InvalidOperationException("GenericSourceOutsideBoundedPublicScope");
                            if (assets.OfType<JObject>().Sum(x => x.SelectToken("Descriptor.Size").Value<long>()) > GenericGroupByteLimit - metadata.Size)
                                throw new InvalidOperationException("GenericDependencyByteLimitExceeded");
                            var extension = Path.GetExtension(next).ToLowerInvariant();
                            if (!GenericLeafExtensions.Contains(extension) && extension != ".glb" && extension != ".gltf")
                                throw new InvalidOperationException("GenericCommittedDependencyManifestRequired");
                            var durableDescriptor = JObject.FromObject(metadata);
                            // Date auto-parsing changes +00:00 to Z during signed JSON readback.
                            // Observation time is informational; persist its Unix value separately.
                            durableDescriptor.Remove("ObservedAtUtc");
                            asset = new JObject { ["ObjectKey"] = next, ["Descriptor"] = durableDescriptor, ["ObservedAtUtc"] = metadata.ObservedAtUtc.ToUnixTimeSeconds(), ["Chunks"] = new JArray(),
                                ["ContentType"] = ObjectStorageContentTypes.GetContentType(next).Split(';')[0] };
                            assets.Add(asset);
                            await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
                        }
                        var large = asset.SelectToken("Descriptor.Size").Value<long>() > GenericLegacyObjectByteLimit;
                        if (large) await GenericCaptureLargeAssetAsync(b, state, asset, target, lease, token).ConfigureAwait(false);
                        else await GenericStageAssetAsync(b, state, asset, source, target, lease, token).ConfigureAwait(false);
                        // Stage -> inspect uses only the verified NAS private chunks, never a second OSS GET.
                        if (asset.Value<bool?>("DependenciesComplete") != true)
                        {
                            if (large) await GenericInspectLargeDependenciesAsync(b, asset, target, token).ConfigureAwait(false);
                            else await GenericWithStagedFileAsync(b, asset, target, async file =>
                            {
                                using var sha = SHA256.Create();
                                asset["Sha256"] = PublicResourceOffloadProtocol.Hex(sha.ComputeHash(file));
                                file.Position = 0;
                                var extension = Path.GetExtension(next).ToLowerInvariant();
                                IReadOnlyList<string> dependencies = Array.Empty<string>();
                                if (extension == ".glb") dependencies = GenericPublicResourceDependencies.Glb(next, file, file.Length);
                                if (extension == ".gltf")
                                {
                                    if (file.Length > 4 * 1024 * 1024) throw new InvalidOperationException("GenericDependencyManifestTooLarge");
                                    var bytes = new byte[(int)file.Length];
                                    var read = 0;
                                    while (read < bytes.Length) { var n = await file.ReadAsync(bytes, read, bytes.Length - read, token).ConfigureAwait(false); if (n == 0) break; read += n; }
                                    if (read != bytes.Length) throw new InvalidOperationException("GenericStagedObjectTruncated");
                                    dependencies = GenericPublicResourceDependencies.Gltf(next, bytes);
                                }
                                asset["Dependencies"] = new JArray(dependencies);
                                asset["DependenciesComplete"] = true;
                            }, token).ConfigureAwait(false);
                            foreach (var dependency in ((JArray)asset["Dependencies"]).Values<string>())
                                if (!assets.OfType<JObject>().Any(x => x.Value<string>("ObjectKey") == dependency)
                                    && !pending.Values<string>().Contains(dependency)) pending.Add(dependency);
                            if (pending.Count + assets.Count > GenericAssetLimit * 2) throw new InvalidOperationException("GenericDependencyCountExceeded");
                        }
                        pending.RemoveAt(0);
                        await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
                    }
                    var plan = GenericPlan(b, state);
                    state["ResourceId"] = plan.ResourceId; state["SourceRevision"] = plan.SourceRevision;
                    state["TargetPrefix"] = GenericPublicResourcePlanner.TargetPrefix(plan, state.Value<string>("RunId"));
                    if (state.Value<string>("State") == "Ready")
                    {
                        await GenericVerifyDeliveryAsync(b, state, false, lease, token).ConfigureAwait(false);
                    }
                    else
                    {
                        state["State"] = "Publishing";
                        await GenericRecordPublicationAsync(b, state, lease, token).ConfigureAwait(false);
                        await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
                        foreach (var asset in assets.OfType<JObject>())
                        {
                            if (asset.Value<bool?>("PublicCopyVerified") == true) continue;
                            token.ThrowIfCancellationRequested();
                            await lease.EnsureHeldAsync().ConfigureAwait(false);
                            if (asset.SelectToken("Descriptor.Size").Value<long>() > GenericLegacyObjectByteLimit)
                                await GenericPublishLargeAssetAsync(b, state, asset, lease, token).ConfigureAwait(false);
                            else await GenericPublishAssetAsync(b, state, asset, target, lease, token).ConfigureAwait(false);
                            asset["PublicCopyVerified"] = true;
                            await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
                        }
                        foreach (var asset in assets.OfType<JObject>())
                            await GenericRequireCurrentAsync(source, b, asset, token).ConfigureAwait(false);
                        await lease.EnsureHeldAsync().ConfigureAwait(false);
                        var policy = target as IPublicResourceReplicaStore ?? throw new InvalidOperationException("BackupStorageCapabilityMissing");
                        var allow = await policy.AllowVerifiedPublicReplicaPrefixAsync(b.Client, state.Value<string>("TargetPrefix"), lease, token).ConfigureAwait(false);
                        if (allow.Code != 1) throw new InvalidOperationException("BackupPublicReadNotConfirmed");
                        await GenericVerifyDeliveryAsync(b, state, true, lease, token).ConfigureAwait(false);
                    }
                    // 匿名分段可能跨越数分钟；最后一段返回后再复核全部源身份/公开权限，
                    // 也覆盖 Ready 健康续期，避免用开始时的授权为已撤权源续发 NAS 租约。
                    foreach (var asset in assets.OfType<JObject>())
                        await GenericRequireCurrentAsync(source, b, asset, token).ConfigureAwait(false);
                    await lease.EnsureHeldAsync().ConfigureAwait(false);
                    if (state.Value<string>("State") != "Ready")
                    { state["State"] = "Ready"; state["VerifiedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds(); }
                    state["HealthValidUntilUtc"] = DateTimeOffset.UtcNow.AddMinutes(5).ToUnixTimeSeconds();
                    state["Attempt"] = 0; state["RetryAtUtc"] = 0; state["LastErrorCode"] = null;
                    await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
                    foreach (var asset in assets.OfType<JObject>())
                    {
                        await WriteSignedFencedAsync(b, GenericRoot(b) + "route:" + GenericId(asset.Value<string>("ObjectKey")),
                            new JObject { ["EntryKey"] = key, ["ObjectKey"] = asset["ObjectKey"], ["ResourceId"] = plan.ResourceId,
                                ["SourceRevision"] = plan.SourceRevision }, lease).ConfigureAwait(false);
                    }
                    await GenericCleanupReadyStagingAsync(b, state, target, lease, token).ConfigureAwait(false);
                    outcome = GenericSafe(state);
                }
                catch (OperationCanceledException) { throw; }
                catch (Exception error)
                {
                    state ??= new JObject { ["ObjectKey"] = key, ["State"] = "PendingNativeCheck", ["Enabled"] = true };
                    await GenericHandleCopyFailureAsync(b, state, target, lease, error, token).ConfigureAwait(false);
                    outcome = GenericSafe(state);
                }
            }).ConfigureAwait(false);
            return locked.Code == 1 && outcome != null ? outcome : new JObject { ["ObjectKey"] = key, ["LastErrorCode"] = "GenericWorkerLeaseUnavailable" };
        }

        private static async Task<bool> GenericRetireStagingAsync(Binding b, JObject state, IMicroiHDFS target,
            IMicroiLockLease lease, CancellationToken token)
        {
            // Save the retirement intent before either external operation. A cancellation after
            // successful policy revocation must not lose the remaining private cleanup work.
            state["SourceResetRequired"] = true;
            state["LargeTransferAbandonPending"] = true;
            state["StagingCleanupComplete"] = false;
            await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
            if (!await GenericRevokePublishedRunsAsync(b, state, target, lease, token).ConfigureAwait(false)) return false;
            await GenericCleanupReadyStagingAsync(b, state, target, lease, token, true).ConfigureAwait(false);
            state["LargeTransferAbandonPending"] = state.Value<bool?>("StagingCleanupComplete") != true;
            await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
            return state.Value<bool?>("LargeTransferAbandonPending") != true;
        }

        private static async Task GenericHandleCopyFailureAsync(Binding b, JObject state, IMicroiHDFS target,
            IMicroiLockLease lease, Exception error, CancellationToken token)
        {
            state["HealthValidUntilUtc"] = 0;
            state["LastErrorCode"] = GenericErrorCode(error);
            if (new[] { "GenericSourceChangedDuringCopy", "LargeTransferSourceChanged", "CurrentPublicSourceAclRequired", "PublicSourceChangedBeforeRead" }
                .Contains(state.Value<string>("LastErrorCode")))
                await GenericRetireStagingAsync(b, state, target, lease, token).ConfigureAwait(false);
            else if ((state["PublishedRuns"] as JArray)?.OfType<JObject>().Any(x => x.Value<bool?>("AnonymousRevoked") != true) == true)
                // A transient network/unknown-write result revokes delivery, but retains signed
                // byte capture and MPU receipts so the next tick reconciles instead of re-reading OSS.
                await GenericRevokePublishedRunsAsync(b, state, target, lease, token).ConfigureAwait(false);
            state["Attempt"] = Math.Min(10, state.Value<int>("Attempt") + 1);
            state["RetryAtUtc"] = DateTimeOffset.UtcNow.AddMinutes(Math.Min(60, Math.Pow(2, state.Value<int>("Attempt")))).ToUnixTimeSeconds();
            await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
        }

        private static async Task GenericCleanupReadyStagingAsync(Binding b, JObject state, IMicroiHDFS target,
            IMicroiLockLease lease, CancellationToken token, bool retired = false)
        {
            if (!(state["Assets"] is JArray registeredAssets) || registeredAssets.Count == 0)
            {
                state["StagingCleanupComplete"] = true; state["StagingCleanupPending"] = false;
                await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false); return;
            }
            if (!retired && state.Value<string>("State") != "Ready" || state.Value<string>("TargetConfigHash") != b.ConfigHash) return;
            var deleted = 0;
            foreach (var asset in (state["Assets"] as JArray ?? new JArray()).OfType<JObject>())
            {
                if (asset["LargeCapture"] is JObject)
                {
                    if (retired) await GenericAbandonLargeAssetAsync(b, state, asset, lease, token).ConfigureAwait(false);
                    else if (asset["LargeTransfer"]?.Value<bool?>("Complete") != true)
                        throw new InvalidOperationException("LargeTransferCleanupPending");
                    continue;
                }
                if (retired && asset["LegacyFinalize"] is JObject)
                    await GenericAbortLegacyFinalizeAsync(b, state, asset, target, lease, token).ConfigureAwait(false);
                var descriptor = asset["Descriptor"].ToObject<PublicSourceObjectDescriptor>();
                var expected = PublicResourceChunkPlanner.Resume(descriptor.ObjectKey, descriptor.SourceVersion, descriptor.Size,
                    b.ConfigHash, state.Value<string>("RunId"), GenericChunkBytes, Array.Empty<NativePublicResourceChunkReceipt>()).PendingRanges;
                var cleanupChunks = ((JArray)asset["Chunks"]).OfType<JObject>().ToList();
                if (asset["PendingChunk"] is JObject pendingChunk && !cleanupChunks.Any(x => x.Value<string>("TargetKey") == pendingChunk.Value<string>("TargetKey"))) cleanupChunks.Add(pendingChunk);
                foreach (var chunk in cleanupChunks)
                {
                    if (chunk.Value<bool?>("PrivateChunkDeleted") == true) continue;
                    token.ThrowIfCancellationRequested(); await lease.EnsureHeldAsync().ConfigureAwait(false);
                    var range = expected.SingleOrDefault(x => x.Index == chunk.Value<int>("Index"));
                    if (range == null || range.PrivateStagingKey != chunk.Value<string>("TargetKey")
                        || range.Offset != chunk.Value<long>("Offset") || range.Length != chunk.Value<long>("Length"))
                        throw new InvalidOperationException("GenericStagingCleanupScopeMismatch");
                    // Exact signed current-run objects only. Never list/delete a prefix, source object or public replica.
                    var result = await target.DeleteObject(new HDFSParam { ClientModel = b.Client, Limit = true,
                        FileFullPath = range.PrivateStagingKey, CancellationToken = token, TimeoutSeconds = 30 }).ConfigureAwait(false);
                    await lease.EnsureHeldAsync().ConfigureAwait(false);
                    if (result.Code != 1) { state["StagingCleanupPending"] = true; await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false); return; }
                    chunk["PrivateChunkDeleted"] = true;
                    await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
                    if (++deleted >= 128) { state["StagingCleanupPending"] = true; await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false); return; }
                }
            }
            state["StagingCleanupComplete"] = true; state["StagingCleanupPending"] = false;
            await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
        }

        private static string GenericErrorCode(Exception error)
        {
            var code = error is InvalidOperationException || error is ResourcePolicyException ? error.Message : "GenericReplicaOperationFailed";
            if (code == "CurrentPublicSourceAclRequired" || code == "SeparatePublicSourceBucketRequired" || code == "VerifiedPublicSourceRequired") return code;
            return code != null && System.Text.RegularExpressions.Regex.IsMatch(code, "\\A(?:Generic|LargeCapture|LargeTransfer|PublicSource|PublicObject|ObjectKey|SourceObject|SourceVersion|SourceRange|SourceRead|AliyunPublic|Backup|VerifiedDay|Invalid|Unsupported|Missing|Forbidden|Unexpected|Encoded|Glb|Gltf|Dependency)[A-Za-z0-9]{1,90}\\z")
                ? code : "GenericReplicaOperationFailed";
        }

        private static async Task GenericRequireCurrentAsync(IPublicSourceObjectStore source, Binding b, JObject asset, CancellationToken token)
        {
            var old = asset["Descriptor"].ToObject<PublicSourceObjectDescriptor>();
            var current = await source.DescribePublicObjectAsync(b.Client, asset.Value<string>("ObjectKey"), token).ConfigureAwait(false);
            if (!current.PublicReadVerified || current.StorageBindingHash != old.StorageBindingHash || current.SourceVersion != old.SourceVersion
                || current.Size != old.Size || current.ObjectKey != old.ObjectKey) throw new InvalidOperationException("GenericSourceChangedDuringCopy");
        }

        private static PublicResourceCopyPlan GenericPlan(Binding b, JObject state)
        {
            var catalog = new Dictionary<string, NativePublicResource>(StringComparer.Ordinal);
            foreach (var asset in ((JArray)state["Assets"]).OfType<JObject>())
            {
                var d = asset["Descriptor"].ToObject<PublicSourceObjectDescriptor>();
                catalog.Add(d.ObjectKey, new NativePublicResource { OwnerTenant = b.Owner, StorageBindingHash = d.StorageBindingHash,
                    ObjectKey = d.ObjectKey, SourceVersion = d.SourceVersion, Sha256 = asset.Value<string>("Sha256"), Size = d.Size,
                    ContentType = asset.Value<string>("ContentType"), CurrentPublicAuthorityVerified = d.PublicReadVerified,
                    DependenciesComplete = asset.Value<bool>("DependenciesComplete"), RequiresByteRange = true,
                    DependencyKeys = (asset["Dependencies"] as JArray ?? new JArray()).Values<string>().ToArray() });
            }
            return GenericPublicResourcePlanner.BuildCopyPlan(b.Owner, state.Value<string>("StorageBindingHash"), state.Value<string>("ObjectKey"),
                catalog.Values.ToArray(), GenericAssetLimit, GenericGroupByteLimit);
        }

        private static async Task GenericStageAssetAsync(Binding b, JObject state, JObject asset, IPublicSourceObjectStore source,
            IMicroiHDFS target, IMicroiLockLease lease, CancellationToken token)
        {
            var descriptor = asset["Descriptor"].ToObject<PublicSourceObjectDescriptor>();
            var chunks = (JArray)asset["Chunks"];
            var completed = chunks.OfType<JObject>().Select(x => new NativePublicResourceChunkReceipt
            { Index = x.Value<int>("Index"), Offset = x.Value<long>("Offset"), Length = x.Value<long>("Length"),
                SourceVersion = descriptor.SourceVersion, TargetConfigHash = b.ConfigHash, PrivateStagingKey = x.Value<string>("TargetKey"),
                SourceChunkSha256 = x.Value<string>("Sha256"), TargetReadbackSha256 = x.Value<string>("Sha256"),
                SignatureVerified = true, PrivateStagingReadbackVerified = true }).ToArray();
            var plan = PublicResourceChunkPlanner.Resume(descriptor.ObjectKey, descriptor.SourceVersion, descriptor.Size,
                b.ConfigHash, state.Value<string>("RunId"), GenericChunkBytes, completed);
            foreach (var range in plan.PendingRanges)
            {
                token.ThrowIfCancellationRequested(); await lease.EnsureHeldAsync().ConfigureAwait(false);
                async Task<DosResult> Read(Stream destination) => await target.CopyObjectToStream(new HDFSParam
                { ClientModel = b.Client, Limit = true, FileFullPath = range.PrivateStagingKey, FileStream = destination,
                    CancellationToken = token, TimeoutSeconds = 120 }).ConfigureAwait(false);
                async Task<DosResult> Write(Stream bytes)
                {
                    await lease.EnsureHeldAsync().ConfigureAwait(false);
                    return await target.PutObject(new HDFSParam { ClientModel = b.Client, Limit = true, FileFullPath = range.PrivateStagingKey,
                        FileStream = bytes, ContentLength = range.Length, CancellationToken = token, TimeoutSeconds = 120 }).ConfigureAwait(false);
                }
                var receipt = await PublicResourceChunkTransfer.EnsureAsync(range, asset["PendingChunk"] as JObject, Read, Write,
                    () => source.OpenPinnedPublicObjectAsync(b.Client, descriptor, token, range.Offset, range.Length),
                    async pending => { asset["PendingChunk"] = pending; await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false); }, token).ConfigureAwait(false);
                await lease.EnsureHeldAsync().ConfigureAwait(false);
                chunks.Add(receipt); asset["PendingChunk"] = null;
                state["CopiedBytes"] = state.Value<long>("CopiedBytes") + range.Length;
                await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
            }
        }

        private static async Task GenericWithStagedFileAsync(Binding b, JObject asset, IMicroiHDFS target,
            Func<FileStream, Task> use, CancellationToken token)
        {
            var size = asset.SelectToken("Descriptor.Size").Value<long>();
            if (size > GenericLegacyObjectByteLimit) throw new InvalidOperationException("GenericWholeFilePathSizeExceeded");
            if (size > new DriveInfo(Path.GetTempPath()).AvailableFreeSpace - 64L * 1024 * 1024)
                throw new InvalidOperationException("ReplicaScratchSpaceInsufficient");
            var path = Path.Combine(Path.GetTempPath(), "microi-generic-public-" + Guid.NewGuid().ToString("N"));
            try
            {
                using var file = new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 65536,
                    FileOptions.Asynchronous | FileOptions.DeleteOnClose);
                foreach (var chunk in ((JArray)asset["Chunks"]).OfType<JObject>().OrderBy(x => x.Value<int>("Index")))
                {
                    if (file.Position != chunk.Value<long>("Offset")) throw new InvalidOperationException("GenericChunkSequenceInvalid");
                    using var buffer = new MemoryStream((int)chunk.Value<long>("Length"));
                    using var bounded = new PublicResourceBoundedWriteStream(buffer, chunk.Value<long>("Length"));
                    var read = await target.CopyObjectToStream(new HDFSParam { ClientModel = b.Client, Limit = true,
                        FileFullPath = chunk.Value<string>("TargetKey"), FileStream = bounded, CancellationToken = token, TimeoutSeconds = 120 }).ConfigureAwait(false);
                    token.ThrowIfCancellationRequested();
                    if (read.Code != 1 || buffer.Length != chunk.Value<long>("Length")) throw new InvalidOperationException("GenericStagedObjectTruncated");
                    buffer.Position = 0;
                    using (var sha = SHA256.Create())
                        if (PublicResourceOffloadProtocol.Hex(sha.ComputeHash(buffer)) != chunk.Value<string>("Sha256"))
                            throw new InvalidOperationException("GenericStagedObjectChanged");
                    buffer.Position = 0;
                    await buffer.CopyToAsync(file, 65536, token).ConfigureAwait(false);
                }
                if (file.Length != size) throw new InvalidOperationException("GenericStagedObjectTruncated");
                file.Position = 0; await use(file).ConfigureAwait(false);
            }
            finally { if (File.Exists(path)) File.Delete(path); }
        }

        private static async Task GenericPublishAssetAsync(Binding b, JObject state, JObject asset, IMicroiHDFS target, IMicroiLockLease lease, CancellationToken token)
        {
            var key = state.Value<string>("TargetPrefix") + asset.Value<string>("ObjectKey");
            var size = asset.SelectToken("Descriptor.Size").Value<long>();
            if (size >= PublicResourceLegacyChunkFinalize.MinimumObjectBytes && size <= GenericLegacyObjectByteLimit)
            {
                await GenericPublishLegacyChunksAsync(b, state, asset, target, lease, token).ConfigureAwait(false);
                return;
            }
            if (size > GenericLegacyObjectByteLimit) throw new InvalidOperationException("GenericWholeFilePathSizeExceeded");
            using (var hash = new PublicResourceHashSink())
            using (var bounded = new PublicResourceBoundedWriteStream(hash, size))
            {
                var read = await target.CopyObjectToStream(new HDFSParam { ClientModel = b.Client, Limit = false,
                    FileFullPath = key, FileStream = bounded, CancellationToken = token, TimeoutSeconds = 120 }).ConfigureAwait(false);
                token.ThrowIfCancellationRequested();
                if (read.Code == 1)
                {
                    if (hash.Bytes != size || hash.Finish() != asset.Value<string>("Sha256")) throw new InvalidOperationException("ExistingReplicaMismatch");
                    return;
                }
                var append = read.DataAppend as JObject ?? (read.DataAppend == null ? null : JObject.FromObject(read.DataAppend));
                if (append?.Value<string>("StorageReadErrorCode") != "NoSuchKey") throw new InvalidOperationException("ReplicaExistenceUnknown");
            }
            await GenericWithStagedFileAsync(b, asset, target, async file =>
            {
                using (var sha = SHA256.Create())
                    if (PublicResourceOffloadProtocol.Hex(sha.ComputeHash(file)) != asset.Value<string>("Sha256"))
                        throw new InvalidOperationException("GenericStagedObjectChanged");
                file.Position = 0;
                await lease.EnsureHeldAsync().ConfigureAwait(false);
                var write = await target.PutObject(new HDFSParam { ClientModel = b.Client, Limit = false,
                    FileFullPath = key, FileStream = file, ContentLength = file.Length, CancellationToken = token, TimeoutSeconds = 120 }).ConfigureAwait(false);
                token.ThrowIfCancellationRequested();
                if (write.Code != 1) throw new InvalidOperationException("BackupWriteNotConfirmed");
            }, token).ConfigureAwait(false);
            using var verifyHash = new PublicResourceHashSink();
            using var verifyBounded = new PublicResourceBoundedWriteStream(verifyHash, size);
            var verify = await target.CopyObjectToStream(new HDFSParam { ClientModel = b.Client, Limit = false,
                FileFullPath = key, FileStream = verifyBounded, CancellationToken = token, TimeoutSeconds = 120 }).ConfigureAwait(false);
            token.ThrowIfCancellationRequested();
            if (verify.Code != 1 || verifyHash.Bytes != size || verifyHash.Finish() != asset.Value<string>("Sha256"))
                throw new InvalidOperationException("BackupReadbackMismatch");
        }
    }
}
