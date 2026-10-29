using System;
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
        private static string ArchiveRoot(Binding b) => RootKey(b) + "archive-v1:";
        private static string ArchiveDurableKey(string id)
        {
            if (!PublicResourceOffloadProtocol.Hash(id)) throw new InvalidOperationException("HistoricalAssetIdentityInvalid");
            return "archive:" + id;
        }
        private static async Task<JObject> ArchiveReadAsync(Binding b, string id) => await ReadDurableAsync(b, ArchiveDurableKey(id)).ConfigureAwait(false);
        private static async Task ArchiveWriteAsync(Binding b, JObject s, IMicroiLockLease lease, CancellationToken token)
        {
            s["UpdatedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds(); s["FencingToken"] = lease.FencingToken;
            await GenericAwaitBudgetAsync(WriteDurableAsync(b, ArchiveDurableKey(s.Value<string>("ArchiveId")), s, lease, token), token).ConfigureAwait(false);
            await GenericAwaitBudgetAsync(b.Redis.SetAddAsync(ArchiveRoot(b) + "entries", s.Value<string>("ArchiveId")), token).ConfigureAwait(false);
        }
        private static JObject ArchiveSafe(JObject s) => new JObject
        {
            ["ArchiveId"] = s["ArchiveId"], ["Snapshot"] = (s["Snapshot"] ?? s.SelectToken("PendingSelection.Snapshot"))?.DeepClone(), ["State"] = s["State"], ["Enabled"] = s["Enabled"],
            ["SourceRevision"] = s["SourceRevision"], ["ConfiguredSourceBinding"] = s["ConfiguredSourceBinding"], ["TargetConfigHash"] = s["TargetConfigHash"],
            ["RunId"] = s["RunId"], ["TargetPrefix"] = s["TargetPrefix"], ["OffloadPreference"] = s["OffloadPreference"]?.DeepClone(),
            ["HealthValidUntilUtc"] = s["HealthValidUntilUtc"], ["LastErrorCode"] = s["LastErrorCode"], ["RetryAtUtc"] = s["RetryAtUtc"],
            ["RevocationPending"] = s["RevocationPending"], ["RevocationState"] = s["RevocationState"],
            ["CleanupPending"] = s["CleanupPending"],
            ["StagedBytes"] = s.SelectToken("Transfer.StagedBytes"), ["VerifiedTargetBytes"] = s.SelectToken("Transfer.VerifiedTargetBytes"),
            ["TransferPhase"] = s.SelectToken("Transfer.Phase"), ["AnonymousVerifiedChunks"] = s["AnonymousVerifiedChunks"],
            ["PendingSelection"] = s["PendingSelection"] != null && s["PendingSelection"].Type != JTokenType.Null,
            ["PrivateRoutingSupported"] = false
        };
        private static async Task<JArray> ArchiveListAsync(Binding b)
        {
            var result = new JArray();
            foreach (var id in (await b.Redis.SetMembersAsync(ArchiveRoot(b) + "entries").ConfigureAwait(false)).Take(200))
            { var state = await ArchiveReadAsync(b, id.ToString()).ConfigureAwait(false); if (state != null) result.Add(ArchiveSafe(state)); }
            return result;
        }
        private static async Task<JObject> ArchiveSnapshotAsync(Binding b, JObject request, CancellationToken token)
        {
            var tenant = request.Value<string>("SourceTenant"); var app = request.Value<string>("AppKey");
            var version = request.Value<string>("VersionId"); var path = request.Value<string>("AssetPath");
            HistoricalApplicationAssetProtocol.Identity(tenant, app, version, path);
            return await GenericAwaitBudgetAsync(Task.Run(() =>
            {
                var source = OsClientExtend.GetClient(tenant);
                foreach (var field in new[] { "AliOssPublicEndpoint", "AliOssPublicBucketName" })
                    if (source.OsClientModel.Value<string>(field) != b.Client.OsClientModel.Value<string>(field))
                        throw new InvalidOperationException("PublicStorageOwnerMismatch");
                if (source.OsClientModel.Value<string>("HDFS") != "Aliyun") throw new InvalidOperationException("PublicSourceProviderUnsupported");
                var applications = JArray.FromObject(source.Db.FromSql(
                    "SELECT Id,AppKey,ApplicationType,IsPublic,Status,BuildStatus,IsDeleted FROM sys_microistore WHERE AppKey=@app AND (IsDeleted IS NULL OR IsDeleted=0)")
                    .AddInParameter("@app", app).SetCommandTimeout(5).ToArray());
                if (applications.Count != 1) throw new InvalidOperationException("HistoricalCommittedPublicVersionRequired");
                var versions = JArray.FromObject(source.Db.FromSql(
                    "SELECT Id,AppId,VersionNo,PublishProtocolVersion,PublishState,RequestFingerprint,ReleasePrefix,RuntimeManifestHash,EntryPath,AssetManifestJson,IsDeleted FROM mci_ai_app_version WHERE Id=@id AND AppId=@app AND (IsDeleted IS NULL OR IsDeleted=0)")
                    .AddInParameter("@id", version).AddInParameter("@app", applications[0].Value<string>("Id")).SetCommandTimeout(5).ToArray());
                if (versions.Count != 1) throw new InvalidOperationException("HistoricalCommittedPublicVersionRequired");
                token.ThrowIfCancellationRequested();
                return HistoricalApplicationAssetProtocol.Snapshot(tenant, app, version, path, (JObject)applications[0], (JObject)versions[0]);
            }), token).ConfigureAwait(false);
        }
        private static async Task<JObject> ArchiveSelectionAsync(Binding b, JObject request, CancellationToken token)
        {
            var snapshot = await ArchiveSnapshotAsync(b, request, token).ConfigureAwait(false);
            var source = await GenericAwaitBudgetAsync(MicroiEngine.GetService<IPublicSourceObjectStore>()
                .DescribePublicObjectAsync(b.Client, snapshot.Value<string>("ObjectKey"), token), token).ConfigureAwait(false);
            var descriptor = JObject.FromObject(source); descriptor.Remove("ObservedAtUtc");
            return new JObject { ["Snapshot"] = snapshot, ["Descriptor"] = descriptor,
                ["SourceRevision"] = HistoricalApplicationAssetProtocol.Revision(snapshot, source, GenericSourceBinding(b)),
                ["ConfiguredSourceBinding"] = GenericSourceBinding(b) };
        }
        private static async Task<DosResult> ArchiveManageAsync(Binding b, string action, JObject request, CancellationToken token)
        {
            if (action == "ListHistoricalAssets") return new DosResult(1, await ArchiveListAsync(b).ConfigureAwait(false));
            var id = HistoricalApplicationAssetProtocol.Id(request.Value<string>("SourceTenant"), request.Value<string>("AppKey"), request.Value<string>("VersionId"), request.Value<string>("AssetPath"));
            JObject result = null;
            var locked = await MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam { OsClient = b.Owner,
                Key = "PublicResourceOffload:storage:" + b.ConfigHash, Expiry = TimeSpan.FromSeconds(30), AcquireTimeout = TimeSpan.FromSeconds(2),
                CancellationToken = token, AutoRenew = true, MaxLeaseDuration = TimeSpan.FromMinutes(1) }, async lease =>
            {
                var state = await ArchiveReadAsync(b, id).ConfigureAwait(false);
                if (action == "PinHistoricalAsset")
                {
                    var selected = await ArchiveSelectionAsync(b, request, token).ConfigureAwait(false);
                    state ??= new JObject { ["ArchiveId"] = id, ["Enabled"] = true, ["State"] = "Queued", ["PublishedRuns"] = new JArray() };
                    if (state.Value<string>("SourceRevision") != selected.Value<string>("SourceRevision") || state.Value<string>("TargetConfigHash") != b.ConfigHash)
                    { state["PendingSelection"] = selected; state["HealthValidUntilUtc"] = 0; state["RevocationPending"] = true; }
                    // Selecting history is not Enable: an explicit pause survives repeated admission.
                }
                else
                {
                    if (state == null) throw new InvalidOperationException("HistoricalAssetNotRegistered");
                    if (action == "DisableHistoricalAsset") { state["Enabled"] = false; state["HealthValidUntilUtc"] = 0; state["RevocationPending"] = true; state["CleanupPending"] = true; }
                    else if (action == "EnableHistoricalAsset") { state["Enabled"] = true; }
                    else throw new InvalidOperationException("UnknownOffloadAction");
                }
                state["RetryAtUtc"] = 0;
                await ArchiveWriteAsync(b, state, lease, token).ConfigureAwait(false); result = ArchiveSafe(state);
            }).ConfigureAwait(false);
            return locked.Code == 1 && result != null ? new DosResult(1,result) : new DosResult(0,null,"HistoricalQueueBusy");
        }
        private static string ArchiveUrl(Binding b, JObject state)
        {
            var prefix = HistoricalApplicationAssetProtocol.Prefix(b.Owner,state);
            if (prefix != state.Value<string>("TargetPrefix")) throw new InvalidOperationException("HistoricalReplicaIdentityInvalid");
            return b.Origin + "/" + b.Bucket + "/" + string.Join("/",(prefix + state.SelectToken("Snapshot.AssetPath").Value<string>()).Split('/').Select(Uri.EscapeDataString));
        }
        private static async Task<bool> ArchiveRevokeAsync(Binding b, JObject state, IMicroiLockLease lease, CancellationToken token)
        {
            state["HealthValidUntilUtc"] = 0; state["AnonymousVerifiedChunks"] = 0;
            if (state.Value<string>("State") == "Ready") state["State"] = "Publishing";
            state["RevocationPending"] = true;
            await ArchiveWriteAsync(b,state,lease,token).ConfigureAwait(false);
            var grants = state["PublishedRuns"] as JArray ?? new JArray();
            foreach (var grant in grants.OfType<JObject>().Where(x => x.Value<bool?>("AnonymousRevoked") != true))
            {
                if (grant.Value<string>("TargetConfigHash") != b.ConfigHash)
                { state["RevocationState"] = "PreviousTargetBindingUnavailable"; await ArchiveWriteAsync(b,state,lease,token).ConfigureAwait(false); return false; }
                var prefix = HistoricalApplicationAssetProtocol.Prefix(b.Owner,grant);
                var path = grant.Value<string>("AssetPath");
                if (prefix != grant.Value<string>("TargetPrefix") || !PublicResourceOffloadProtocol.AssetPath(path)) throw new InvalidOperationException("HistoricalPublicationOwnershipMismatch");
                var policy = MicroiEngine.HDFSFactory(HDFSType.MinIO) as IPublicResourceReplicaStore ?? throw new InvalidOperationException("BackupStorageCapabilityMissing");
                var revoke = await policy.RevokeVerifiedPublicReplicaPrefixAsync(b.Client,prefix,lease,token).ConfigureAwait(false);
                if (revoke.Code != 1) { state["RevocationState"] = "PolicyReadbackPending"; await ArchiveWriteAsync(b,state,lease,token).ConfigureAwait(false); return false; }
                var url = b.Origin+"/"+b.Bucket+"/"+string.Join("/",(prefix+path).Split('/').Select(Uri.EscapeDataString));
                using var head = new HttpRequestMessage(HttpMethod.Head,url);
                head.Headers.CacheControl = new System.Net.Http.Headers.CacheControlHeaderValue { NoStore=true,NoCache=true };
                using var response = await b.DeliveryHttp.SendAsync(head,HttpCompletionOption.ResponseHeadersRead,token).ConfigureAwait(false);
                if ((int)response.StatusCode != 403 && (int)response.StatusCode != 404)
                { state["RevocationState"]="AnonymousRevocationUnverified"; await ArchiveWriteAsync(b,state,lease,token).ConfigureAwait(false); return false; }
                grant["AnonymousRevoked"] = true;
                await ArchiveWriteAsync(b,state,lease,token).ConfigureAwait(false);
            }
            state["RevocationPending"]=false; state["RevocationState"]="OwnedPublishedRunsAnonymousDenied";
            await ArchiveWriteAsync(b,state,lease,token).ConfigureAwait(false); return true;
        }
        private static async Task ArchiveRecordGrantAsync(Binding b,JObject state,IMicroiLockLease lease,CancellationToken token)
        {
            ArchiveUrl(b,state);
            var grants=(JArray)state["PublishedRuns"];
            var grant=grants.OfType<JObject>().SingleOrDefault(x=>x.Value<string>("TargetPrefix")==state.Value<string>("TargetPrefix"));
            if(grant==null)
            {
                if(grants.Count>=128) throw new InvalidOperationException("HistoricalPublicationLedgerCapacityReached");
                grant=new JObject(); foreach(var name in new[]{"ArchiveId","SourceRevision","RunId","TargetPrefix","TargetConfigHash"}) grant[name]=state[name];
                grant["AssetPath"]=state.SelectToken("Snapshot.AssetPath"); grants.Add(grant);
            }
            grant["AnonymousRevoked"]=false;
            await ArchiveWriteAsync(b,state,lease,token).ConfigureAwait(false);
        }
        public static async Task<DosResult> ResolveHistoricalAssetAsync(JObject request,CancellationToken callerToken)
        {
            using var deadline=CancellationTokenSource.CreateLinkedTokenSource(callerToken); deadline.CancelAfter(TimeSpan.FromSeconds(5));
            try
            {
                var token=deadline.Token;
                var b=await GenericAwaitBudgetAsync(BindAsync(OsClientDefault.OsClient),token).ConfigureAwait(false);
                var current=await ArchiveSelectionAsync(b,request,token).ConfigureAwait(false);
                var snapshot=(JObject)current["Snapshot"];
                var state=await GenericAwaitBudgetAsync(ArchiveReadAsync(b,snapshot.Value<string>("ArchiveId")),token).ConfigureAwait(false);
                var primary=PublicResourceOffloadProtocol.HttpsOrigin(b.Config.Value<string>("FileServer"));
                if(primary==null) throw new InvalidOperationException("HistoricalSourceOriginUnavailable");
                var url=primary+"/"+string.Join("/",snapshot.Value<string>("ObjectKey").Split('/').Select(Uri.EscapeDataString));
                var use=HistoricalApplicationAssetProtocol.Ready(state,current.Value<string>("SourceRevision"),GenericSourceBinding(b),b.ConfigHash,DateTimeOffset.UtcNow.ToUnixTimeSeconds())
                    && HasPersistentPreference(b,state);
                if(use)
                {
                    try { await ArchiveVerifyPublicHeadersAsync(b,state,token).ConfigureAwait(false); url=ArchiveUrl(b,state); }
                    catch { use=false; } // Current public authority was established above; keep this exact historical cloud URL.
                }
                return new DosResult(1,new JObject { ["AuthorizedPublic"]=true,["UseBackup"]=use,["Url"]=url,
                    ["ArchiveId"]=snapshot["ArchiveId"],["VersionId"]=snapshot["VersionId"],["AssetPath"]=snapshot["AssetPath"],
                    ["Sha256"]=snapshot["Sha256"],["Size"]=snapshot["Size"],["SourceRevision"]=current["SourceRevision"] });
            }
            catch { return new DosResult(0,null,"HistoricalPublicDownloadUnavailable"); }
        }
    }
}
