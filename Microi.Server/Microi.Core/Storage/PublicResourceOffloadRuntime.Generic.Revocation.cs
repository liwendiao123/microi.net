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
        private static async Task GenericRecordPublicationAsync(Binding b, JObject state, IMicroiLockLease lease, CancellationToken token)
        {
            var prefix = state.Value<string>("TargetPrefix");
            if (string.IsNullOrEmpty(prefix)) return;
            // Recompute the immutable plan before persisting any ownership record.
            GenericUrl(b, state, state.Value<string>("ObjectKey"));
            var grants = state["PublishedRuns"] as JArray;
            if (grants == null) { grants = new JArray(); state["PublishedRuns"] = grants; }
            var existing = grants.OfType<JObject>().SingleOrDefault(x => x.Value<string>("Prefix") == prefix);
            if (existing != null && existing.Value<bool?>("AnonymousRevoked") == true)
            {
                existing["AnonymousRevoked"] = false; existing["GrantOutcome"] = "MayBecomePublic";
                await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
            }
            if (existing == null)
            {
                if (grants.Count >= 128) throw new InvalidOperationException("GenericPublicationLedgerCapacityReached");
                grants.Add(new JObject { ["Prefix"] = prefix, ["TargetConfigHash"] = b.ConfigHash,
                    ["ObjectKeys"] = new JArray(((JArray)state["Assets"]).OfType<JObject>().Select(x => x.Value<string>("ObjectKey"))),
                    ["RunId"] = state["RunId"], ["SourceRevision"] = state["SourceRevision"], ["ResourceId"] = state["ResourceId"],
                    ["GrantOutcome"] = "MayBecomePublic", ["AnonymousRevoked"] = false });
                // Persist before PUT/Allow, including an uncertain Allow response or process termination.
                await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
            }
        }

        private static async Task<bool> GenericRevokePublishedRunsAsync(Binding b, JObject state, IMicroiHDFS target,
            IMicroiLockLease lease, CancellationToken token)
        {
            state["HealthValidUntilUtc"] = 0;
            // A revoked Ready receipt must re-enter the publication gate on re-enable.
            // Copy hashes remain valid; anonymous verification cannot survive revocation.
            if (state.Value<string>("State") == "Ready") state["State"] = "Publishing";
            foreach (var asset in (state["Assets"] as JArray ?? new JArray()).OfType<JObject>())
                asset["PublicDeliveryVerified"] = false;
            var grants = state["PublishedRuns"] as JArray;
            if (grants == null) { grants = new JArray(); state["PublishedRuns"] = grants; }
            state["RevocationPending"] = true;
            await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
            foreach (var grant in grants.OfType<JObject>().Where(x => x.Value<bool?>("AnonymousRevoked") != true))
            {
                token.ThrowIfCancellationRequested(); await lease.EnsureHeldAsync().ConfigureAwait(false);
                if (grant.Value<string>("TargetConfigHash") != b.ConfigHash)
                {
                    state["RevocationState"] = "PreviousTargetBindingUnavailable";
                    await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false); return false;
                }
                var prefix = grant.Value<string>("Prefix");
                var expectedPrefix = "_microi-hotspot/public/v3/" + b.Owner.ToLowerInvariant() + "/"
                    + grant.Value<string>("ResourceId") + "/" + grant.Value<string>("SourceRevision") + "/" + grant.Value<string>("RunId") + "/";
                if (prefix != expectedPrefix || !PublicResourceOffloadProtocol.Hash(grant.Value<string>("ResourceId"))
                    || !PublicResourceOffloadProtocol.Hash(grant.Value<string>("SourceRevision"))
                    || !System.Text.RegularExpressions.Regex.IsMatch(grant.Value<string>("RunId") ?? "", "\\A[a-f0-9]{32}\\z"))
                    throw new InvalidOperationException("GenericPublicationOwnershipMismatch");
                var policy = target as IPublicResourceReplicaStore ?? throw new InvalidOperationException("BackupStorageCapabilityMissing");
                var result = await policy.RevokeVerifiedPublicReplicaPrefixAsync(b.Client, prefix, lease, token).ConfigureAwait(false);
                if (result.Code != 1)
                {
                    state["RevocationState"] = "PolicyReadbackPending";
                    await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false); return false;
                }
                foreach (var raw in (grant["ObjectKeys"] as JArray ?? throw new InvalidOperationException("GenericPublicationOwnershipMissing")).Values<string>())
                {
                    var key = GenericPublicResourcePlanner.ObjectKey(raw);
                    var url = b.Origin + "/" + b.Bucket + "/" + string.Join("/", (prefix + key).Split('/').Select(Uri.EscapeDataString));
                    using var request = new HttpRequestMessage(HttpMethod.Head, url);
                    request.Headers.CacheControl = new System.Net.Http.Headers.CacheControlHeaderValue { NoCache = true, NoStore = true };
                    using var response = await b.DeliveryHttp.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
                    if ((int)response.StatusCode != 403 && (int)response.StatusCode != 404)
                    {
                        state["RevocationState"] = "AnonymousRevocationUnverified";
                        await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false); return false;
                    }
                }
                grant["AnonymousRevoked"] = true; grant["GrantOutcome"] = "ManagedGrantRemovedAndAnonymousDenied";
                grant["RevokedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
            }
            state["RevocationPending"] = false; state["RevocationState"] = "OwnedPublishedRunsAnonymousDenied";
            await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false); return true;
        }
    }
}
