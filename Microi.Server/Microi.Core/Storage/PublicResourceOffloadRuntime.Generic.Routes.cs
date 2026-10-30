using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        private static string GenericUrl(Binding b, JObject state, string key)
        {
            var plan = GenericPlan(b, state);
            var prefix = GenericPublicResourcePlanner.TargetPrefix(plan, state.Value<string>("RunId"));
            if (prefix != state.Value<string>("TargetPrefix") || plan.ResourceId != state.Value<string>("ResourceId")
                || plan.SourceRevision != state.Value<string>("SourceRevision")) throw new InvalidOperationException("GenericReceiptPlanMismatch");
            GenericPublicResourcePlanner.ObjectKey(key);
            return b.Origin + "/" + b.Bucket + "/" + string.Join("/", (prefix + key).Split('/').Select(Uri.EscapeDataString));
        }

        private static async Task GenericVerifyDeliveryAsync(Binding b, JObject state, bool full, IMicroiLockLease lease, CancellationToken token)
        {
            state["HealthValidUntilUtc"] = 0;
            foreach (var asset in ((JArray)state["Assets"]).OfType<JObject>())
            {
                if (asset.SelectToken("Descriptor.Size").Value<long>() > GenericLegacyObjectByteLimit)
                {
                    await GenericVerifyLargeDeliveryAsync(b, state, asset, lease, token).ConfigureAwait(false);
                    continue;
                }
                var verifyFull = full && asset.Value<bool?>("PublicDeliveryVerified") != true;
                var key = asset.Value<string>("ObjectKey");
                var size = asset.SelectToken("Descriptor.Size").Value<long>();
                var url = GenericUrl(b, state, key);
                using var request = new HttpRequestMessage(verifyFull ? HttpMethod.Get : HttpMethod.Head, url);
                var origin = PublicResourceOffloadProtocol.HttpsOrigin(b.Config.Value<string>("ApiBase"));
                if (origin == null) throw new InvalidOperationException("GenericBrowserOriginMissing");
                request.Headers.TryAddWithoutValidation("Origin", origin);
                using var response = await b.DeliveryHttp.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
                if ((int)response.StatusCode != 200 || response.Content.Headers.ContentLength != size)
                    throw new InvalidOperationException("BackupAnonymousReadFailed");
                if (!PublicResourceOffloadProtocol.MimeMatches(key, response.Content.Headers.ContentType?.MediaType))
                    throw new InvalidOperationException("BackupContentTypeMismatch");
                var cors = response.Headers.TryGetValues("Access-Control-Allow-Origin", out var origins) ? origins.SingleOrDefault() : null;
                if (cors != "*" && cors != origin) throw new InvalidOperationException("BackupCorsNotConfirmed");
                if (verifyFull)
                {
                    using var sink = new PublicResourceHashSink();
                    using var bounded = new PublicResourceBoundedWriteStream(sink, size);
                    using var stream = await response.Content.ReadAsStreamAsync().ConfigureAwait(false);
                    await stream.CopyToAsync(bounded, 65536, token).ConfigureAwait(false);
                    if (sink.Bytes != size || sink.Finish() != asset.Value<string>("Sha256")) throw new InvalidOperationException("BackupAnonymousHashMismatch");
                }
                using var range = new HttpRequestMessage(HttpMethod.Get, url);
                range.Headers.Range = new System.Net.Http.Headers.RangeHeaderValue(0, 0);
                range.Headers.TryAddWithoutValidation("Origin", origin);
                using var rangeResponse = await b.DeliveryHttp.SendAsync(range, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
                var cr = rangeResponse.Content.Headers.ContentRange;
                if ((int)rangeResponse.StatusCode != 206 || cr?.From != 0 || cr.To != 0 || cr.Length != size
                    || rangeResponse.Content.Headers.ContentLength != 1) throw new InvalidOperationException("BackupRangeNotConfirmed");
                if (verifyFull)
                {
                    asset["PublicDeliveryVerified"] = true;
                    await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
                }
            }
        }

        private static readonly SemaphoreSlim GenericResolverMetadataGate = new SemaphoreSlim(8, 8);

        private static async Task GenericAwaitBudgetAsync(Task work, CancellationToken token)
        {
            async Task<bool> Completion() { await work.ConfigureAwait(false); return true; }
            await GenericAwaitBudgetAsync(Completion(), token).ConfigureAwait(false);
        }

        private static async Task<T> GenericAwaitBudgetAsync<T>(Task<T> work, CancellationToken token)
        {
            var cancelled = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            using (token.Register(() => cancelled.TrySetResult(true)))
            {
                if (await Task.WhenAny(work, cancelled.Task).ConfigureAwait(false) != work)
                {
                    _ = work.ContinueWith(task => { var observed = task.Exception; }, CancellationToken.None,
                        TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
                    throw new OperationCanceledException(token);
                }
                token.ThrowIfCancellationRequested(); return await work.ConfigureAwait(false);
            }
        }

        private static async Task GenericRequireClosureAsync(IPublicSourceObjectStore source, Binding b,
            JObject state, CancellationToken token)
        {
            async Task Check(JObject asset)
            {
                await GenericResolverMetadataGate.WaitAsync(token).ConfigureAwait(false);
                try { await GenericRequireCurrentAsync(source, b, asset, token).ConfigureAwait(false); }
                finally { GenericResolverMetadataGate.Release(); }
            }
            var work = Task.WhenAll(((JArray)state["Assets"]).OfType<JObject>().Select(Check));
            // Aliyun's metadata API is synchronous. Stop waiting at the HTTP budget while
            // keeping its global gate occupied until the bounded provider request really ends.
            var cancelled = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            using (token.Register(() => cancelled.TrySetResult(true)))
            {
                if (await Task.WhenAny(work, cancelled.Task).ConfigureAwait(false) != work)
                {
                    _ = work.ContinueWith(task => { var observed = task.Exception; }, CancellationToken.None,
                        TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
                    throw new OperationCanceledException(token);
                }
                token.ThrowIfCancellationRequested(); await work.ConfigureAwait(false);
            }
        }

        /// <summary>Read-only public selection; no source bodies, copy, qualification or credential inputs.</summary>
        public static async Task<DosResult> ResolvePublicObjectsAsync(IReadOnlyCollection<string> objectKeys, CancellationToken cancellationToken)
        {
            if (objectKeys == null || objectKeys.Count > 100) return new DosResult(0, null, "GenericBatchLimitExceeded");
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            deadline.CancelAfter(TimeSpan.FromSeconds(5));
            try { return await ResolvePublicObjectsBoundAsync(await GenericAwaitBudgetAsync(BindAsync(OsClientDefault.OsClient), deadline.Token).ConfigureAwait(false), objectKeys, deadline.Token).ConfigureAwait(false); }
            catch { return new DosResult(1, new JObject { ["Protocol"] = "GenericPublicResourceRoutes/1", ["Routes"] = new JArray(),
                ["BindingUnavailable"] = true, ["PrivateRoutingSupported"] = false }); }
        }

        private static async Task<DosResult> ResolvePublicObjectsBoundAsync(Binding b, IReadOnlyCollection<string> objectKeys, CancellationToken cancellationToken)
        {
            var rows = new JArray();
            var primary = PublicResourceOffloadProtocol.HttpsOrigin(b.Config.Value<string>("FileServer"));
            var source = MicroiEngine.GetService<IPublicSourceObjectStore>();
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            deadline.CancelAfter(TimeSpan.FromSeconds(5));
            var checkedGroups = new Dictionary<string, JObject>(StringComparer.Ordinal);
            foreach (var raw in objectKeys.Distinct(StringComparer.Ordinal))
            {
                var row = new JObject { ["ObjectKey"] = raw, ["UseBackup"] = false }; rows.Add(row);
                try
                {
                    if (deadline.IsCancellationRequested) continue;
                    var key = GenericPublicResourcePlanner.ObjectKey(raw);
                    var route = await GenericAwaitBudgetAsync(ReadSignedAsync(b, GenericRoot(b) + "route:" + GenericId(key)), deadline.Token).ConfigureAwait(false);
                    if (route?.Value<string>("ObjectKey") != key) continue;
                    var entry = route.Value<string>("EntryKey");
                    if (!checkedGroups.TryGetValue(entry, out var state))
                    {
                        if (checkedGroups.Count >= 10 || deadline.IsCancellationRequested) continue;
                        checkedGroups.Add(entry, null);
                        state = await GenericAwaitBudgetAsync(GenericReadAsync(b, entry), deadline.Token).ConfigureAwait(false);
                        if (state?.Value<string>("State") != "Ready" || state.Value<bool?>("Enabled") != true
                            || state.Value<bool?>("RevocationPending") == true || state.Value<string>("TargetConfigHash") != b.ConfigHash
                            || state.Value<string>("ConfiguredSourceBinding") != GenericSourceBinding(b)
                            || state.Value<long>("HealthValidUntilUtc") <= DateTimeOffset.UtcNow.ToUnixTimeSeconds()) continue;
                        await GenericRequireClosureAsync(source, b, state, deadline.Token).ConfigureAwait(false);
                        checkedGroups[entry] = state;
                    }
                    if (state == null || route.Value<string>("ResourceId") != state.Value<string>("ResourceId")
                        || route.Value<string>("SourceRevision") != state.Value<string>("SourceRevision")
                        || !((JArray)state["Assets"]).OfType<JObject>().Any(x => x.Value<string>("ObjectKey") == key)) continue;
                    var verifiedAsset = ((JArray)state["Assets"]).OfType<JObject>().Single(x => x.Value<string>("ObjectKey") == key);
                    row["VerifiedSha256"] = verifiedAsset["Sha256"];
                    row["VerifiedSize"] = verifiedAsset.SelectToken("Descriptor.Size");
                    row["Url"] = GenericUrl(b, state, key); row["UseBackup"] = true;
                    row["ResourceId"] = state["ResourceId"]; row["SourceRevision"] = state["SourceRevision"];
                    row["TargetConfigHash"] = b.ConfigHash;
                    row["ExpiresAtUtc"] = Math.Min(state.Value<long>("HealthValidUntilUtc"), DateTimeOffset.UtcNow.AddMinutes(2).ToUnixTimeSeconds());
                }
                catch { /* No body IO or write occurs; changed/private/unavailable dependencies fail closed. */ }
            }
            var mappings = new JArray(); if (primary != null) mappings.Add(new JObject { ["Origin"] = primary });
            var aliasCandidates = new JArray();
            if (objectKeys.Count == 0)
            {
                try { aliasCandidates = await ReadPublicAliasCandidatesAsync(b,deadline.Token).ConfigureAwait(false); }
                catch { /* Discovery failure does not disable the existing primary-origin route. */ }
            }
            return new DosResult(1, new JObject { ["Protocol"] = "GenericPublicResourceRoutes/1", ["TargetConfigHash"] = b.ConfigHash,
                ["Routes"] = rows, ["Binding"] = new JObject { ["StorageOwnerTenant"] = b.Owner.ToLowerInvariant(),
                    ["PrimaryBase"] = primary, ["BackupOrigin"] = b.Origin, ["PublicBucket"] = b.Bucket,
                    ["TargetConfigHash"] = b.ConfigHash, ["SourceMappings"] = mappings,
                    ["AliasUrlRoutingProtocol"] = AliasUrlRoutingProtocol,
                    ["AliasCandidates"] = new JArray(aliasCandidates.OfType<JObject>().Select(x=>new JObject { ["Origin"]=x["Origin"]?.DeepClone() })) }, ["PrivateRoutingSupported"] = false });
        }
    }
}
