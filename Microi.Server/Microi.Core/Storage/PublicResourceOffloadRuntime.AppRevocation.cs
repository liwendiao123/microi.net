using System;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        private static string AppOwnedPrefix(JObject state)
        {
            var tenant = state.Value<string>("SourceTenant"); var app = state.Value<string>("AppKey");
            var revision = state.Value<string>("SourceRevision"); var run = state.Value<string>("RunId");
            if (!PublicResourceOffloadProtocol.Identifier(tenant, 64) || !PublicResourceOffloadProtocol.Identifier(app)
                || !PublicResourceOffloadProtocol.Hash(revision)
                || !System.Text.RegularExpressions.Regex.IsMatch(run ?? "", "\\A[a-f0-9]{32}\\z"))
                throw new InvalidOperationException("PublicPublicationOwnershipMismatch");
            return PublicResourceOffloadProtocol.Prefix + tenant.ToLowerInvariant() + "/" + app.ToLowerInvariant() + "/" + revision + "/" + run + "/";
        }

        private static async Task RecordAppPublicationAsync(Binding b, JObject state, IMicroiLockLease lease, bool regrant = false)
        {
            if (string.IsNullOrEmpty(state?.Value<string>("TargetPrefix"))) return;
            var prefix = AppOwnedPrefix(state);
            if (prefix != state.Value<string>("TargetPrefix") || !(state["Assets"] is JArray assets) || assets.Count == 0
                || assets.Any(x => !PublicResourceOffloadProtocol.AssetPath(x.Value<string>("Path"))))
                throw new InvalidOperationException("PublicPublicationOwnershipMismatch");
            var grants = state["PublishedRuns"] as JArray;
            if (grants == null) { grants = new JArray(); state["PublishedRuns"] = grants; }
            var current = grants.OfType<JObject>().SingleOrDefault(x => x.Value<string>("TargetPrefix") == prefix);
            if (current == null)
            {
                if (grants.Count >= 128) throw new InvalidOperationException("PublicPublicationLedgerCapacityReached");
                current = new JObject { ["SourceTenant"] = state["SourceTenant"], ["AppKey"] = state["AppKey"],
                    ["SourceRevision"] = state["SourceRevision"], ["RunId"] = state["RunId"],
                    ["TargetPrefix"] = prefix, ["TargetConfigHash"] = state["TargetConfigHash"],
                    ["Paths"] = new JArray(assets.Select(x => x.Value<string>("Path"))), ["AnonymousRevoked"] = false };
                grants.Add(current);
            }
            else if (regrant) current["AnonymousRevoked"] = false;
            await WriteAsync(b, state.Value<string>("SourceTenant"), state.Value<string>("AppKey"), state, lease).ConfigureAwait(false);
        }

        private static async Task<bool> RevokeAppPublicationsAsync(Binding b, JObject state, IMicroiHDFS target,
            IMicroiLockLease lease, CancellationToken token)
        {
            await RecordAppPublicationAsync(b, state, lease).ConfigureAwait(false);
            state["HealthValidUntilUtc"] = 0; state["RevocationPending"] = true;
            if (state.Value<string>("State") == "Ready") state["State"] = "Copying";
            async Task Save() => await WriteAsync(b, state.Value<string>("SourceTenant"), state.Value<string>("AppKey"), state, lease).ConfigureAwait(false);
            await Save().ConfigureAwait(false);
            foreach (var grant in (state["PublishedRuns"] as JArray ?? new JArray()).OfType<JObject>().Where(x => x.Value<bool?>("AnonymousRevoked") != true))
            {
                token.ThrowIfCancellationRequested(); await lease.EnsureHeldAsync().ConfigureAwait(false);
                if (grant.Value<string>("TargetConfigHash") != b.ConfigHash)
                { state["RevocationState"] = "PreviousTargetBindingUnavailable"; await Save().ConfigureAwait(false); return false; }
                var prefix = AppOwnedPrefix(grant);
                if (prefix != grant.Value<string>("TargetPrefix")) throw new InvalidOperationException("PublicPublicationOwnershipMismatch");
                var policy = target as IPublicResourceReplicaStore ?? throw new InvalidOperationException("BackupStorageCapabilityMissing");
                var result = await policy.RevokeVerifiedPublicReplicaPrefixAsync(b.Client, prefix, lease, token).ConfigureAwait(false);
                if (result.Code != 1) { state["RevocationState"] = "PolicyReadbackPending"; await Save().ConfigureAwait(false); return false; }
                foreach (var path in (grant["Paths"] as JArray ?? throw new InvalidOperationException("PublicPublicationOwnershipMismatch")).Values<string>())
                {
                    var url = PublicResourceOffloadProtocol.BackupUrl(b.Origin, b.Bucket, prefix, path);
                    if (url == null) throw new InvalidOperationException("PublicPublicationOwnershipMismatch");
                    using var request = new HttpRequestMessage(HttpMethod.Head, url);
                    request.Headers.CacheControl = new System.Net.Http.Headers.CacheControlHeaderValue { NoCache = true, NoStore = true };
                    using var response = await b.DeliveryHttp.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
                    if ((int)response.StatusCode != 403 && (int)response.StatusCode != 404)
                    { state["RevocationState"] = "AnonymousRevocationUnverified"; await Save().ConfigureAwait(false); return false; }
                }
                grant["AnonymousRevoked"] = true; grant["RevokedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds(); await Save().ConfigureAwait(false);
            }
            state["RevocationPending"] = false; state["RevocationState"] = "OwnedPublishedRunsAnonymousDenied";
            await Save().ConfigureAwait(false); return true;
        }
    }
}
