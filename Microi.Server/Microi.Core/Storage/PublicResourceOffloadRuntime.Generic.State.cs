using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;
using StackExchange.Redis;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        private static string GenericRoot(Binding b) => RootKey(b) + "generic-v3:";
        private static string GenericId(string key) => PublicResourceOffloadProtocol.Digest(GenericPublicResourcePlanner.ObjectKey(key));
        private static string GenericStateKey(Binding b, string key) => GenericRoot(b) + "state:" + GenericId(key);
        private static string GenericSourceBinding(Binding b) => PublicResourceOffloadProtocol.Digest("Aliyun\n"
            + b.Client.OsClientModel.Value<string>("AliOssPublicEndpoint") + "\n"
            + b.Client.OsClientModel.Value<string>("AliOssPublicBucketName"));
        private static async Task<JObject> GenericReadAsync(Binding b, string key)
        {
            var durable = await ReadDurableAsync(b,ObjectDurableKey(key)).ConfigureAwait(false);
            if (durable != null) return durable;
            var legacy = await ReadSignedAsync(b,GenericStateKey(b,key)).ConfigureAwait(false);
            if (legacy?["DurableRevision"] != null) throw new InvalidOperationException("OffloadDurableStateMissing");
            return legacy;
        }

        private static async Task GenericWriteAsync(Binding b, JObject state, IMicroiLockLease lease, CancellationToken token)
        {
            state["UpdatedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            state["FencingToken"] = lease.FencingToken;
            state["ProjectionPending"] = true;
            await GenericAwaitBudgetAsync(WriteDurableAsync(b,ObjectDurableKey(state.Value<string>("ObjectKey")),state,lease,token),token).ConfigureAwait(false);
            await GenericAwaitBudgetAsync(WriteSignedFencedAsync(b, GenericStateKey(b, state.Value<string>("ObjectKey")), state, lease, token), token).ConfigureAwait(false);
            await GenericAwaitBudgetAsync(b.Redis.SetAddAsync(GenericRoot(b) + "entries", state.Value<string>("ObjectKey")), token).ConfigureAwait(false);
            // Projection is for management only. It can never authorize a copy or URL.
            // Signed state above is recoverable even if the marketplace table is absent.
            var wasPending = state.Value<bool?>("ProjectionPending") == true;
            try { await GenericProjectAsync(b, state, lease, token).ConfigureAwait(false); state["ProjectionPending"] = false; }
            catch (OperationCanceledException) { throw; }
            catch { state["ProjectionPending"] = true; }
            if (state.Value<bool>("ProjectionPending") != wasPending)
            {
                await GenericAwaitBudgetAsync(WriteDurableAsync(b,ObjectDurableKey(state.Value<string>("ObjectKey")),state,lease,token),token).ConfigureAwait(false);
                await GenericAwaitBudgetAsync(WriteSignedFencedAsync(b, GenericStateKey(b, state.Value<string>("ObjectKey")), state, lease, token), token).ConfigureAwait(false);
            }
        }

        private static JObject GenericSafe(JObject state) => new JObject
        {
            ["ObjectKey"] = state["ObjectKey"], ["State"] = state["State"], ["Enabled"] = state["Enabled"],
            ["ResourceId"] = state["ResourceId"], ["SourceRevision"] = state["SourceRevision"],
            ["HistoricalObjectSelection"] = state["HistoricalObjectSelection"], ["PendingHistoricalObjectSelection"] = state["PendingHistoricalObjectSelection"],
            ["CopiedBytes"] = state["CopiedBytes"], ["Qualification"] = state["Qualification"], ["OffloadPreference"] = state["OffloadPreference"],
            ["HealthValidUntilUtc"] = state["HealthValidUntilUtc"], ["LastErrorCode"] = state["LastErrorCode"],
            ["RetryAtUtc"] = state["RetryAtUtc"], ["UpdatedAtUtc"] = state["UpdatedAtUtc"],
            ["ProjectionPending"] = state["ProjectionPending"], ["StagingCleanupPending"] = state["StagingCleanupPending"],
            ["StagingCleanupComplete"] = state["StagingCleanupComplete"], ["RevocationPending"] = state["RevocationPending"],
            ["RevocationState"] = state["RevocationState"], ["LargeTransferAbandonPending"] = state["LargeTransferAbandonPending"],
            ["LargeAssets"] = new JArray((state["Assets"] as JArray ?? new JArray()).OfType<JObject>()
                .Where(asset => asset["LargeCapture"] is JObject).Select(asset => new JObject {
                    ["ObjectKey"] = asset["ObjectKey"], ["Size"] = asset.SelectToken("Descriptor.Size"),
                    ["Phase"] = asset.SelectToken("LargeTransfer.Phase") ?? asset.SelectToken("LargeCapture.Phase"),
                    ["StagedBytes"] = asset.SelectToken("LargeCapture.StagedBytes"),
                    ["VerifiedTargetBytes"] = asset.SelectToken("LargeTransfer.VerifiedTargetBytes"),
                    ["PublicVerifiedChunks"] = asset.SelectToken("LargePublicVerification.VerifiedChunks"),
                    ["Complete"] = asset.SelectToken("LargeTransfer.Complete") })), ["PrivateRoutingSupported"] = false
        };

        private static async Task<JArray> GenericListAsync(Binding b)
        {
            var list = new JArray();
            foreach (var member in (await b.Redis.SetMembersAsync(GenericRoot(b) + "entries").ConfigureAwait(false)).Take(1000))
            {
                try { var state = await GenericReadAsync(b, member.ToString()).ConfigureAwait(false); if (state != null) list.Add(GenericSafe(state)); }
                catch { }
            }
            return list;
        }

        // Existing marketplace table schema is used through the trusted native FormEngine.
        // No migrations, caller user/token, storage secret or arbitrary table name are accepted.
        private static async Task GenericProjectAsync(Binding b, JObject s, IMicroiLockLease lease, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            await GenericAwaitBudgetAsync(lease.EnsureHeldAsync(), token).ConfigureAwait(false);
            var key = s.Value<string>("ObjectKey");
            var id = PublicResourceOffloadProtocol.Digest(b.Owner.ToLowerInvariant() + "|generic-public|" + key).Substring(0, 32);
            var entry = (s["Assets"] as JArray)?.OfType<JObject>().FirstOrDefault(x => x.Value<string>("ObjectKey") == key);
            var row = new JObject { ["Id"] = id, ["Tenant"] = b.Owner, ["ResourceKey"] = "object:" + GenericId(key),
                ["Name"] = key.Split('/').Last().Substring(0, Math.Min(160, key.Split('/').Last().Length)),
                ["Kind"] = "PublicObject", ["SourceTenant"] = b.Owner, ["SourceProvider"] = "Aliyun", ["ObjectKey"] = key,
                ["Visibility"] = "Public", ["Enabled"] = s.Value<bool?>("Enabled") == false ? 0 : 1,
                ["AuthorityState"] = entry == null ? "PendingNativeCheck" : "NativePublicVerified",
                ["ContentHash"] = entry?["Sha256"], ["Size"] = entry?.SelectToken("Descriptor.Size"),
                ["ContentType"] = entry?["ContentType"], ["SourceRevision"] = s["SourceRevision"], ["RowVersion"] = 1 };
            var write = await GenericAwaitBudgetAsync(MicroiEngine.FormEngine.UptFormDataAsync(new DiyTableRowParam
            { OsClient = b.Owner, FormEngineKey = "mci_file_resource", Id = id, _RowModel = row, _NoLineForAdd = true }), token).ConfigureAwait(false);
            if (write.Code != 1) throw new InvalidOperationException("GenericProjectionUnavailable");
            if (s["Qualification"] is JObject q)
            {
                var request = "generic:" + GenericId(key) + ":" + q.Value<long>("WindowEndUtc");
                var trafficId = PublicResourceOffloadProtocol.Digest(b.Owner + "|" + request).Substring(0, 32);
                var traffic = new JObject { ["Id"] = trafficId, ["Tenant"] = b.Owner, ["ResourceId"] = id,
                    ["VersionHash"] = s["SourceRevision"], ["WindowStartUtc"] = q["WindowStartUtc"], ["WindowEndUtc"] = q["WindowEndUtc"],
                    ["Metric"] = "ObservedResponseBytesLowerBound", ["Bytes"] = q["ConfirmedBytesLowerBound"], ["DataSource"] = "NativeCdnAndDirectSdk",
                    ["CoverageScope"] = "CurrentPublicObjectKey", ["CoverageComplete"] = 0, ["EvidenceState"] = "NativeSigned",
                    ["ObservedThroughUtc"] = q["WindowEndUtc"], ["CollectedAtUtc"] = q["CollectedAtUtc"],
                    ["FreshUntilUtc"] = q.Value<long>("WindowEndUtc") + 172800, ["RequestKey"] = request,
                    ["EvidenceHash"] = PublicResourceOffloadProtocol.Digest(q.ToString(Newtonsoft.Json.Formatting.None)) };
                var observation = await GenericAwaitBudgetAsync(MicroiEngine.FormEngine.UptFormDataAsync(new DiyTableRowParam
                { OsClient = b.Owner, FormEngineKey = "mci_file_traffic_window", Id = trafficId, _RowModel = traffic, _NoLineForAdd = true }), token).ConfigureAwait(false);
                if (observation.Code != 1) throw new InvalidOperationException("GenericProjectionUnavailable");
            }
            if (entry != null)
            {
                var request = "generic:" + GenericId(key);
                var replicaId = PublicResourceOffloadProtocol.Digest(b.Owner + "|replica|" + request).Substring(0, 32);
                var replica = new JObject { ["Id"] = replicaId, ["Tenant"] = b.Owner, ["ResourceId"] = id,
                    ["SourceRevision"] = s["SourceRevision"], ["TargetConfigHash"] = s["TargetConfigHash"],
                    ["TargetObjectKey"] = s.Value<string>("TargetPrefix") + key, ["State"] = s["State"],
                    ["VerifiedSize"] = s.Value<string>("State") == "Ready" ? entry.SelectToken("Descriptor.Size") : null,
                    ["VerifiedSha256"] = s.Value<string>("State") == "Ready" ? entry["Sha256"] : null,
                    ["VerifiedAtUtc"] = s["VerifiedAtUtc"], ["LastErrorCode"] = s["LastErrorCode"], ["RequestKey"] = request,
                    ["FencingToken"] = lease.FencingToken, ["RowVersion"] = 1 };
                var result = await GenericAwaitBudgetAsync(MicroiEngine.FormEngine.UptFormDataAsync(new DiyTableRowParam
                { OsClient = b.Owner, FormEngineKey = "mci_file_replica", Id = replicaId, _RowModel = replica, _NoLineForAdd = true }), token).ConfigureAwait(false);
                if (result.Code != 1) throw new InvalidOperationException("GenericProjectionUnavailable");
            }
            token.ThrowIfCancellationRequested();
            await GenericAwaitBudgetAsync(lease.EnsureHeldAsync(), token).ConfigureAwait(false);
        }

        private static async Task<DosResult> GenericManageAsync(Binding b, string action, string objectKey, CancellationToken token)
        {
            if (action == "PinHistoricalPublicObject") return await GenericPinHistoricalAsync(b, objectKey, token).ConfigureAwait(false);
            if (action == "ListPublicObjects") return new DosResult(1, await GenericListAsync(b).ConfigureAwait(false));
            objectKey = GenericPublicResourcePlanner.ObjectKey(objectKey);
            JObject outcome = null;
            var result = await MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam
            { OsClient = b.Owner, Key = "PublicResourceOffload:storage:" + b.ConfigHash, Expiry = TimeSpan.FromSeconds(30),
                AcquireTimeout = TimeSpan.FromSeconds(2), CancellationToken = token }, async lease =>
            {
                var state = await GenericReadAsync(b, objectKey).ConfigureAwait(false);
                if (action == "RegisterPublicObject")
                    state ??= new JObject { ["ObjectKey"] = objectKey, ["State"] = "AwaitingTraffic", ["Enabled"] = true,
                        ["ConfiguredSourceBinding"] = GenericSourceBinding(b) };
                else if (state == null) throw new InvalidOperationException("GenericObjectNotRegistered");
                if (action == "DisablePublicObject") { state["Enabled"] = false; state["HealthValidUntilUtc"] = 0; state["RevocationPending"] = true; }
                if (action == "EnablePublicObject") { state["Enabled"] = true; state["RetryAtUtc"] = 0; }
                // A registration is an intent only; it cannot pin historical traffic or make a resource Ready.
                await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
                outcome = GenericSafe(state);
            }).ConfigureAwait(false);
            return result.Code == 1 && outcome != null ? new DosResult(1, outcome) : new DosResult(0, null, "GenericQueueBusy");
        }

        private static bool GenericCloudKey(Binding b, string url, string domain, out string key)
        {
            key = null;
            try
            {
                var origin = PublicResourceOffloadProtocol.HttpsOrigin(b.Config.Value<string>("FileServer"));
                if (origin == null || new Uri(origin).Host != domain.ToLowerInvariant()) return false;
                key = GenericPublicResourcePlanner.MapReportUrl(url, origin);
                return true;
            }
            catch { return false; }
        }

        private static async Task RecordGenericSourceReadAsync(Binding b, string key, long actualBytes)
        {
            GenericPublicResourcePlanner.ObjectKey(key);
            var day = new DateTimeOffset(DateTimeOffset.UtcNow.ToOffset(TimeSpan.FromHours(8)).Date, TimeSpan.FromHours(8)).ToUniversalTime();
            var root = GenericRoot(b) + "sdk:" + day.ToUnixTimeSeconds() + ":";
            var metric = root + GenericId(key);
            const string cas = "local old=redis.call('GET',KEYS[1]); if (old or '') ~= ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2],'EX',604800); return 1";
            for (var attempt = 0; attempt < 3; attempt++)
            {
                var old = await b.Redis.StringGetAsync(metric).ConfigureAwait(false);
                var row = old.HasValue ? PublicResourceOffloadProtocol.Open(old.ToString(), b.Owner, b.SigningSecret) : null;
                if (old.HasValue && row == null) return;
                row ??= new JObject { ["ObjectKey"] = key, ["WindowStartUtc"] = day.ToUnixTimeSeconds(),
                    ["ConfiguredSourceBinding"] = GenericSourceBinding(b), ["Bytes"] = 0L };
                if (row.Value<string>("ConfiguredSourceBinding") != GenericSourceBinding(b)) return;
                row["Bytes"] = checked(row.Value<long>("Bytes") + actualBytes);
                if ((long)await b.Redis.ScriptEvaluateAsync(cas, new RedisKey[] { metric },
                    new RedisValue[] { old.ToString(), PublicResourceOffloadProtocol.Seal(row, b.Owner, b.SigningSecret) }).ConfigureAwait(false) != 1) continue;
                await b.Redis.SetAddAsync(root + "objects", key).ConfigureAwait(false);
                await b.Redis.KeyExpireAsync(root + "objects", TimeSpan.FromDays(7)).ConfigureAwait(false);
                return;
            }
        }

        private static async Task<JObject> CollectGenericObjectsAsync(Binding b, DateTimeOffset start,
            DateTimeOffset end, IDictionary<string, long> cdnRows, IMicroiLockLease collectorLease, CancellationToken token)
        {
            if (!GenericPublicResourcePlanner.CompleteDay(start, end, DateTimeOffset.UtcNow)) throw new InvalidOperationException("CompleteDayRequired");
            var totals = new Dictionary<string, long>(cdnRows, StringComparer.Ordinal);
            var root = GenericRoot(b) + "sdk:" + start.ToUnixTimeSeconds() + ":";
            foreach (var keyValue in (await b.Redis.SetMembersAsync(root + "objects").ConfigureAwait(false)).Take(10000))
            {
                token.ThrowIfCancellationRequested();
                string key; try { key = GenericPublicResourcePlanner.ObjectKey(keyValue.ToString()); } catch { continue; }
                var observation = await ReadSignedAsync(b, root + GenericId(key)).ConfigureAwait(false);
                if (observation?.Value<string>("ObjectKey") != key || observation.Value<string>("ConfiguredSourceBinding") != GenericSourceBinding(b)
                    || observation.Value<long>("WindowStartUtc") != start.ToUnixTimeSeconds() || observation.Value<long>("Bytes") <= 0) continue;
                totals[key] = checked((totals.TryGetValue(key, out var previous) ? previous : 0) + observation.Value<long>("Bytes"));
            }
            var qualified = 0;
            foreach (var pair in totals.OrderByDescending(x => x.Value).Take(1000))
            {
                if (!PublicResourceOffloadProtocol.ReachedThreshold(pair.Value, b.Config.Value<decimal?>("FileServerBakThresholdGiB"))) continue;
                // Existing application groups keep their native current-manifest path and do not get duplicated.
                if (TryReportApplication("https://source.invalid/" + pair.Key, "source.invalid", out _, out _)) continue;
                var proof = new JObject { ["ObjectKey"] = pair.Key, ["ConfiguredSourceBinding"] = GenericSourceBinding(b),
                    ["WindowStartUtc"] = start.ToUnixTimeSeconds(), ["WindowEndUtc"] = end.ToUnixTimeSeconds(),
                    ["ConfirmedBytesLowerBound"] = pair.Value, ["CollectedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
                    ["Metric"] = "CdnAndObservedDirectSdkResponseBytesLowerBound", ["AllDeliveryCoverageClaimed"] = false,
                    ["ContentVersionDuringWindowKnown"] = false };
                await WriteQualificationSnapshotAsync(b, GenericRoot(b) + "qualification:" + GenericId(pair.Key), proof, collectorLease, token).ConfigureAwait(false);
                // Collector never writes copy progress; storage lease is the sole state owner.
                await b.Redis.SetAddAsync(GenericRoot(b) + "entries", pair.Key).ConfigureAwait(false);
                qualified++;
            }
            return new JObject { ["QualifiedPublicObjectKeys"] = qualified, ["ObservedObjectKeys"] = totals.Count,
                ["AllDeliveryCoverageClaimed"] = false, ["PrivateRoutingSupported"] = false };
        }

        private static async Task<JObject> GenericQualificationAsync(Binding b, string key)
        {
            var q = await ReadSignedAsync(b, GenericRoot(b) + "qualification:" + GenericId(key)).ConfigureAwait(false);
            return q?.Value<string>("ObjectKey") == key && q.Value<string>("ConfiguredSourceBinding") == GenericSourceBinding(b)
                && q.Value<long>("WindowEndUtc") >= DateTimeOffset.UtcNow.AddHours(-48).ToUnixTimeSeconds()
                && PublicResourceOffloadProtocol.ReachedThreshold(q.Value<long?>("ConfirmedBytesLowerBound"), b.Config.Value<decimal?>("FileServerBakThresholdGiB")) ? q : null;
        }
    }
}
