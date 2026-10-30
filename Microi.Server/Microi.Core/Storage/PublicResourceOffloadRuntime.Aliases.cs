using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        // Logical children, never physical StateKeys: old nodes accept the
        // existing parent row and may conservatively discard these new fields.
        internal const string CloudAliasCursorKey = "cursor";
        private const string CloudAliasParentKey = "control:source-observation-v1";
        // Only a small, fair slice is probed each collection. It shares the existing
        // four-minute lease/budget and never scans an OSS bucket or creates a job.
        internal const int CloudAliasProbeLimit = 2;
        internal const long CloudAliasObservationGapSeconds = 24 * 60 * 60;
        private static string CloudAliasStateKey(string domain) => "alias:" + GenericPublicResourcePlanner.Digest(domain);

        private static async Task<JObject> ObserveCloudAliasesAsync(Binding binding, JObject subscriptions,
            JObject sourceObservation, IMicroiLockLease lease, CancellationToken token)
        {
            var primary = PublicResourceOffloadProtocol.HttpsOrigin(binding.Config.Value<string>("FileServer"));
            var domains = SubscribedReportDomains(subscriptions, DateTimeOffset.UtcNow).OrderBy(x => x, StringComparer.Ordinal)
                .Where(x => primary == null || new Uri(primary).Host != x).Take(50).ToArray();
            PrepareCloudAliasLedger(sourceObservation, GenericSourceBinding(binding), binding.ConfigHash, domains);
            var cursor = ReadCloudAliasLedgerNode(sourceObservation, CloudAliasCursorKey);
            return await RefreshCloudAliasBatchAsync(domains, GenericSourceBinding(binding),
                binding.Client.OsClientModel.Value<string>("AliOssPublicEndpoint"),
                binding.Client.OsClientModel.Value<string>("AliOssPublicBucketName"), cursor,
                (key, ct) => { ct.ThrowIfCancellationRequested(); return Task.FromResult(ReadCloudAliasLedgerNode(sourceObservation, key)); },
                async (key, state, ct) =>
                {
                    ct.ThrowIfCancellationRequested();
                    WriteCloudAliasLedgerNode(sourceObservation, key, state);
                    // Parent CAS is the only storage revision. Do not create new
                    // physical control keys which old node validators reject.
                    await GenericAwaitBudgetAsync(WriteDurableAsync(binding, CloudAliasParentKey, sourceObservation, lease, ct), ct).ConfigureAwait(false);
                },
                async (action, parameters, ct) =>
                {
                    // Bound each of the two fixed metadata calls; do not let a
                    // slow alias consume the complete worker budget indefinitely.
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    timeout.CancelAfter(TimeSpan.FromSeconds(15));
                    try { return await CloudReadAsync(binding, action, parameters, timeout.Token).ConfigureAwait(false); }
                    catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                    { throw new InvalidOperationException("AliasProviderReadTimedOut"); }
                }, () => DateTimeOffset.UtcNow, token).ConfigureAwait(false);
        }

        internal static void PreserveCloudAliasLedger(JObject previous, JObject next, string targetHash)
        {
            if (previous?.Value<string>("ConfiguredSourceBinding") != next.Value<string>("ConfiguredSourceBinding")) return;
            var ledger = previous?["CdnAliasCollector"] as JObject;
            if (ledger == null || ledger.Value<string>("TargetConfigHash") != targetHash) return;
            ValidateCloudAliasLedger(ledger, next.Value<string>("ConfiguredSourceBinding"), targetHash);
            next["CdnAliasCollector"] = ledger.DeepClone();
        }

        internal static void PrepareCloudAliasLedger(JObject observation, string sourceBinding, string targetHash, string[] domains)
        {
            if (observation?.Value<string>("ConfiguredSourceBinding") != sourceBinding
                || !PublicResourceOffloadProtocol.Hash(sourceBinding) || !PublicResourceOffloadProtocol.Hash(targetHash)
                || domains == null || domains.Length > 50) throw new InvalidOperationException("AliasLedgerBindingInvalid");
            var ledger = observation["CdnAliasCollector"] as JObject;
            if (ledger == null || ledger.Value<string>("ConfiguredSourceBinding") != sourceBinding
                || ledger.Value<string>("TargetConfigHash") != targetHash)
                ledger = new JObject { ["Contract"] = "NativePublicSourceAliasLedger/1",
                    ["ConfiguredSourceBinding"] = sourceBinding, ["TargetConfigHash"] = targetHash,
                    ["Observations"] = new JObject() };
            ValidateCloudAliasLedger(ledger, sourceBinding, targetHash);
            // Only this feature's obsolete observation metadata is pruned. No
            // copy, qualification, pause or public-prefix ledger is touched.
            var current = new HashSet<string>(domains.Select(GenericPublicResourcePlanner.Digest), StringComparer.Ordinal);
            foreach (var property in ((JObject)ledger["Observations"]).Properties().ToArray())
                if (!current.Contains(property.Name)) property.Remove();
            observation["CdnAliasCollector"] = ledger;
        }

        private static void ValidateCloudAliasLedger(JObject ledger, string sourceBinding, string targetHash)
        {
            if (ledger.Value<string>("Contract") != "NativePublicSourceAliasLedger/1"
                || ledger.Value<string>("ConfiguredSourceBinding") != sourceBinding
                || ledger.Value<string>("TargetConfigHash") != targetHash
                || !(ledger["Observations"] is JObject rows) || rows.Count > 50
                || rows.Properties().Any(x => !PublicResourceOffloadProtocol.Hash(x.Name) || !(x.Value is JObject))
                || ledger["Cursor"] != null && !(ledger["Cursor"] is JObject)
                || System.Text.Encoding.UTF8.GetByteCount(ledger.ToString(Newtonsoft.Json.Formatting.None)) > 128 * 1024)
                throw new InvalidOperationException("AliasLedgerStateInvalid");
        }

        internal static JObject ReadCloudAliasLedgerNode(JObject observation, string key)
        {
            var ledger = observation?["CdnAliasCollector"] as JObject;
            if (ledger == null) return null;
            if (key == CloudAliasCursorKey) return ledger["Cursor"] is JObject cursor ? (JObject)cursor.DeepClone() : null;
            var digest = key?.StartsWith("alias:", StringComparison.Ordinal) == true ? key.Substring(6) : null;
            if (!PublicResourceOffloadProtocol.Hash(digest)) throw new InvalidOperationException("AliasLedgerKeyInvalid");
            return ledger["Observations"]?[digest] is JObject row ? (JObject)row.DeepClone() : null;
        }

        internal static void WriteCloudAliasLedgerNode(JObject observation, string key, JObject state)
        {
            var ledger = observation?["CdnAliasCollector"] as JObject;
            if (ledger == null || state == null) throw new InvalidOperationException("AliasLedgerStateInvalid");
            var node = (JObject)state.DeepClone();
            node.Remove("DurableKey"); node.Remove("DurableRevision"); node.Remove("OffloadPreference");
            if (key == CloudAliasCursorKey) ledger["Cursor"] = node;
            else
            {
                var digest = key?.StartsWith("alias:", StringComparison.Ordinal) == true ? key.Substring(6) : null;
                if (!PublicResourceOffloadProtocol.Hash(digest)) throw new InvalidOperationException("AliasLedgerKeyInvalid");
                ((JObject)ledger["Observations"])[digest] = node;
            }
            ValidateCloudAliasLedger(ledger, observation.Value<string>("ConfiguredSourceBinding"), ledger.Value<string>("TargetConfigHash"));
        }

        private static HashSet<string> SubscribedReportDomains(JObject content, DateTimeOffset eligibleAt)
        {
            var domains = new HashSet<string>(StringComparer.Ordinal);
            foreach (var sub in (content?["data"] as JArray ?? new JArray()).OfType<JObject>())
            {
                if (sub.Value<string>("status") != "enable"
                    || !(sub["reportId"] as JArray ?? new JArray()).Any(id => id.ToString() == "3")
                    || !DateTimeOffset.TryParse(sub.Value<string>("effectiveFrom"), CultureInfo.InvariantCulture,
                        DateTimeStyles.RoundtripKind, out var effective) || effective > eligibleAt) continue;
                foreach (var raw in (sub["domains"] as JArray ?? new JArray()).Values<string>())
                {
                    var domain = raw?.ToLowerInvariant();
                    if (Uri.CheckHostName(domain ?? "") == UriHostNameType.Dns && domain.Contains('.')
                        && domain.Length <= 253 && !domain.EndsWith(".", StringComparison.Ordinal)) domains.Add(domain);
                }
            }
            return domains;
        }

        // Production-called orchestration seam. The caller supplies only native
        // store/lease/HTTP callbacks; none is exposed to V8 or deserialized from MCP.
        internal static async Task<JObject> RefreshCloudAliasBatchAsync(string[] domains, string sourceBinding,
            string rawEndpoint, string rawBucket, JObject previousCursor,
            Func<string, CancellationToken, Task<JObject>> readState,
            Func<string, JObject, CancellationToken, Task> saveState,
            Func<string, IDictionary<string, string>, CancellationToken, Task<JObject>> readCloud,
            Func<DateTimeOffset> clock, CancellationToken token)
        {
            if (!PublicResourceOffloadProtocol.Hash(sourceBinding) || domains == null || domains.Length > 50
                || domains.Any(x => string.IsNullOrEmpty(x) || x != x.ToLowerInvariant()
                    || Uri.CheckHostName(x) != UriHostNameType.Dns || !x.Contains('.') || x.Length > 253
                    || x.EndsWith(".", StringComparison.Ordinal))
                || domains.Distinct(StringComparer.Ordinal).Count() != domains.Length)
                throw new InvalidOperationException("AliasDomainSetInvalid");
            domains = domains.OrderBy(x => x, StringComparer.Ordinal).ToArray();
            var setHash = GenericPublicResourcePlanner.Digest(string.Join("\n", domains));
            var cursor = previousCursor == null ? new JObject() : (JObject)previousCursor.DeepClone();
            var index = cursor.Value<string>("ConfiguredSourceBinding") == sourceBinding
                && cursor.Value<string>("DomainSetHash") == setHash ? cursor.Value<int?>("NextDomainIndex") ?? 0 : 0;
            if (index < 0 || index >= domains.Length) index = 0;
            var verified = new JArray(); var observations = new JArray();
            for (var count = 0; count < Math.Min(CloudAliasProbeLimit, domains.Length); count++)
            {
                token.ThrowIfCancellationRequested();
                var domain = domains[index]; index = (index + 1) % domains.Length;
                cursor["Contract"] = "PublicSourceAliasCursor/1";
                cursor["ConfiguredSourceBinding"] = sourceBinding; cursor["DomainSetHash"] = setHash;
                cursor["NextDomainIndex"] = index; cursor["UpdatedAtUtc"] = clock().ToUnixTimeSeconds();
                // Signed primary-store cursor MUST precede any per-domain read or
                // cloud call; cancellation cannot starve aliases later in the list.
                await saveState(CloudAliasCursorKey, cursor, token).ConfigureAwait(false);
                var key = CloudAliasStateKey(domain);
                var previous = await readState(key, token).ConfigureAwait(false);
                var pending = new JObject { ["Contract"] = "NativePublicSourceAlias/1", ["Domain"] = domain,
                    ["ConfiguredSourceBinding"] = sourceBinding, ["State"] = "PendingVerification",
                    ["ObservedSinceUtc"] = 0L, ["LastObservedAtUtc"] = 0L };
                PreservePersistentState(previous, pending);
                // A cancelled/unknown metadata read leaves no reusable valid alias.
                await saveState(key, pending, token).ConfigureAwait(false);
                JObject mapping = null; string errorCode = null;
                try
                {
                    var details = await readCloud("DescribeUserDomains", new Dictionary<string, string>
                    { ["DomainName"] = domain, ["PageNumber"] = "1", ["PageSize"] = "50" }, token).ConfigureAwait(false);
                    token.ThrowIfCancellationRequested();
                    var configs = await readCloud("DescribeCdnDomainConfigs", new Dictionary<string, string>
                    { ["DomainName"] = domain, ["FunctionNames"] = PublicResourceAliasOriginPolicy.FunctionNames }, token).ConfigureAwait(false);
                    token.ThrowIfCancellationRequested();
                    mapping = PublicResourceAliasOriginPolicy.Parse(domain, rawEndpoint, rawBucket, details, configs,
                        PublicResourceAliasOriginPolicy.FunctionNames);
                    if (mapping.Value<string>("ConfiguredSourceBinding") != sourceBinding)
                        throw new InvalidOperationException("AliasConfiguredSourceChanged");
                }
                catch (OperationCanceledException) { throw; }
                catch (Exception error)
                {
                    mapping = null;
                    errorCode = error is InvalidOperationException && error.Message.Length <= 96
                        && error.Message.StartsWith("Alias", StringComparison.Ordinal) && SafeCode(error.Message)
                        ? error.Message : "AliasProviderReadFailed";
                }
                var now = clock().ToUnixTimeSeconds();
                var final = CompleteCloudAliasObservation(previous, mapping, sourceBinding, domain, now, errorCode);
                PreservePersistentState(pending, final);
                // CAS/lease/unknown-save failures propagate, never turn into a
                // successful alias or blindly overwrite a possibly newer receipt.
                await saveState(key, final, token).ConfigureAwait(false);
                observations.Add(new JObject { ["Domain"] = domain, ["State"] = final["State"],
                    ["ErrorCode"] = final["ErrorCode"], ["ObservedSinceUtc"] = final["ObservedSinceUtc"],
                    ["LastObservedAtUtc"] = final["LastObservedAtUtc"] });
                if (mapping != null) verified.Add(final.DeepClone());
            }
            return new JObject { ["Protocol"] = "NativePublicSourceAliasBatch/1", ["ConfiguredSourceBinding"] = sourceBinding,
                ["CandidateDomainCount"] = domains.Length, ["ProbedDomainCount"] = observations.Count,
                ["MaximumProbesPerCollection"] = CloudAliasProbeLimit, ["NextDomainIndex"] = index,
                ["Mappings"] = verified, ["Observations"] = observations, ["AllDomainsCovered"] = false };
        }

        internal static JObject CompleteCloudAliasObservation(JObject previous, JObject mapping, string sourceBinding,
            string domain, long now, string errorCode)
        {
            var state = mapping == null ? new JObject() : (JObject)mapping.DeepClone();
            state["Contract"] = "NativePublicSourceAlias/1"; state["Domain"] = domain;
            state["ConfiguredSourceBinding"] = sourceBinding; state["State"] = mapping == null ? "Rejected" : "Verified";
            var since = previous?.Value<long?>("ObservedSinceUtc") ?? 0L;
            var last = previous?.Value<long?>("LastObservedAtUtc") ?? 0L;
            var continuous = mapping != null && previous?.Value<string>("State") == "Verified"
                && previous.Value<string>("ConfiguredSourceBinding") == sourceBinding
                && previous.Value<string>("Origin") == mapping.Value<string>("Origin")
                && previous.Value<string>("RoutingFingerprint") == mapping.Value<string>("RoutingFingerprint")
                && previous.Value<string>("SourceHostHash") == mapping.Value<string>("SourceHostHash")
                && since > 0 && since <= last && last <= now && now - last <= CloudAliasObservationGapSeconds;
            state["ObservedSinceUtc"] = mapping == null ? 0L : continuous ? since : now;
            state["LastObservedAtUtc"] = mapping == null ? 0L : now;
            state["LastAttemptAtUtc"] = now; state["ErrorCode"] = errorCode;
            return state;
        }

        internal static bool CloudAliasWindowMatches(JObject mapping, string sourceBinding, string domain,
            DateTimeOffset start, DateTimeOffset end) => mapping?.Value<string>("Contract") == "NativePublicSourceAlias/1"
            && mapping.Value<string>("State") == "Verified" && mapping.Value<string>("Domain") == domain
            && mapping.Value<string>("ConfiguredSourceBinding") == sourceBinding
            && PublicResourceOffloadProtocol.Hash(mapping.Value<string>("RoutingFingerprint"))
            && PublicResourceOffloadProtocol.Hash(mapping.Value<string>("SourceHostHash"))
            && mapping.Value<long>("ObservedSinceUtc") > 0
            && mapping.Value<long>("ObservedSinceUtc") <= start.ToUnixTimeSeconds()
            && mapping.Value<long>("LastObservedAtUtc") >= end.ToUnixTimeSeconds();

        internal static bool TryMapCollectedPublicUrl(string primary, string sourceBinding, string url, string domain,
            DateTimeOffset start, JArray currentAliases, out string key)
        {
            key = null;
            try
            {
                domain = domain.ToLowerInvariant();
                var origin = PublicResourceOffloadProtocol.HttpsOrigin(primary);
                if (origin == null || new Uri(origin).Host != domain)
                {
                    var mapping = (currentAliases ?? new JArray()).OfType<JObject>().SingleOrDefault(x =>
                        CloudAliasWindowMatches(x, sourceBinding, domain, start, start.AddDays(1)));
                    origin = mapping?.Value<string>("Origin");
                    if (origin == null || new Uri(origin).Host != domain) return false;
                }
                key = GenericPublicResourcePlanner.MapReportUrl(url, origin); return true;
            }
            catch { return false; }
        }
    }
}
