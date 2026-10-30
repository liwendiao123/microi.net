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
        private static async Task<JArray> ArchiveTickAsync(Binding b,IMicroiLockLease pumpLease,CancellationToken token)
        {
            var pending=new System.Collections.Generic.List<JObject>();
            foreach(var member in (await b.Redis.SetMembersAsync(ArchiveRoot(b)+"entries").ConfigureAwait(false)).Take(200))
            {
                token.ThrowIfCancellationRequested();
                var s=await ArchiveReadAsync(b,member.ToString()).ConfigureAwait(false);
                if(s==null || s.Value<bool?>("Enabled")==false && s.Value<bool?>("RevocationPending")!=true && s.Value<bool?>("CleanupPending")!=true
                    || s.Value<long?>("RetryAtUtc")>DateTimeOffset.UtcNow.ToUnixTimeSeconds()
                    || s.Value<long?>("HealthValidUntilUtc")>DateTimeOffset.UtcNow.AddMinutes(1).ToUnixTimeSeconds()) continue;
                pending.Add(s);
            }
            var results=new JArray(); var copying=0;
            // Health refresh precedes copying. The host owns the four-minute tick budget;
            // the shared transfer bounds each resumable 8 MiB step to 120 seconds.
            foreach(var s in pending.OrderBy(x=>x.Value<string>("State")=="Ready"?0:1).ThenBy(x=>x.Value<long>("UpdatedAtUtc")))
            {
                if(s.Value<string>("State")!="Ready" && copying++>=3) continue;
                if(results.Count>=20) break;
                await pumpLease.EnsureHeldAsync().ConfigureAwait(false);
                try { results.Add(await ArchiveAdvanceAsync(b,s.Value<string>("ArchiveId"),token).ConfigureAwait(false)); }
                catch(OperationCanceledException) when(!token.IsCancellationRequested)
                { results.Add(new JObject{["ArchiveId"]=s["ArchiveId"],["State"]="YieldedAtCopyBudget"}); }
            }
            return results;
        }
        private static async Task<JObject> ArchiveAdvanceAsync(Binding b,string id,CancellationToken callerToken)
            => await ArchiveAdvanceWithinModeAsync(b, id, callerToken, false).ConfigureAwait(false);

        private static async Task<JObject> ArchiveAdvanceWithinModeAsync(Binding b,string id,CancellationToken callerToken,bool renewOnly)
        {
            JObject result=null;
            var locked=await MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam {OsClient=b.Owner,Key="PublicResourceOffload:storage:"+b.ConfigHash,
                Expiry=TimeSpan.FromSeconds(30),AcquireTimeout=TimeSpan.FromSeconds(1),AutoRenew=true,MaxLeaseDuration=TimeSpan.FromMinutes(5),CancellationToken=callerToken},async lease=>
            {
                using var lifetime=new PublicResourceLeaseCancellation(lease,callerToken); var token=lifetime.Token;
                var s=await ArchiveReadAsync(b,id).ConfigureAwait(false); if(s==null)return;
                if(renewOnly && !NeedsReadyMaintenance(s,DateTimeOffset.UtcNow.ToUnixTimeSeconds())) {result=ArchiveSafe(s);return;}
                try
                {
                    if(s.Value<bool?>("RevocationPending")==true || s.Value<bool?>("Enabled")==false)
                    {
                        if(!await ArchiveRevokeAsync(b,s,lease,token).ConfigureAwait(false)) {result=ArchiveSafe(s);return;}
                        if(s.Value<bool?>("Enabled")==false)
                        {await ArchiveAbandonTransferAsync(b,s,lease,token).ConfigureAwait(false);result=ArchiveSafe(s);return;}
                    }
                    var selected=s["PendingSelection"] as JObject;
                    var expected=(JObject)(selected?["Snapshot"] ?? s["Snapshot"]);
                    var current=await ArchiveSelectionAsync(b,expected,token).ConfigureAwait(false);
                    if(selected!=null)
                    {
                        if(selected.Value<string>("SourceRevision")!=current.Value<string>("SourceRevision")
                            || selected.Value<string>("ConfiguredSourceBinding")!=GenericSourceBinding(b)) throw new InvalidOperationException("HistoricalSelectedSourceChanged");
                        if(!await ArchiveRevokeAsync(b,s,lease,token).ConfigureAwait(false)){result=ArchiveSafe(s);return;}
                        await ArchiveAbandonTransferAsync(b,s,lease,token).ConfigureAwait(false);
                        ArchivePreserveRetiredTransfer(s);
                        s["Snapshot"]=current["Snapshot"].DeepClone(); s["Descriptor"]=current["Descriptor"].DeepClone();
                        s["SourceRevision"]=current["SourceRevision"]; s["ConfiguredSourceBinding"]=GenericSourceBinding(b); s["TargetConfigHash"]=b.ConfigHash;
                        s["RunId"]=Guid.NewGuid().ToString("N"); s["TargetPrefix"]=HistoricalApplicationAssetProtocol.Prefix(b.Owner,s);
                        s["Transfer"]=null; s["State"]="Copying"; s["PendingSelection"]=null; s["AnonymousVerifiedChunks"]=0; s["AnonymousETag"]=null;
                        s["OffloadPreference"]=null; AdmitPersistentPreference(b,s,null,true);
                        await ArchiveWriteAsync(b,s,lease,token).ConfigureAwait(false);
                    }
                    if(s.Value<string>("SourceRevision")!=current.Value<string>("SourceRevision") || !HasPersistentPreference(b,s)
                        || s.Value<string>("TargetConfigHash")!=b.ConfigHash) throw new InvalidOperationException("HistoricalSelectedSourceChanged");
                    if(s.SelectToken("Transfer.Abandoned")?.Value<bool>()==true && s.SelectToken("Transfer.Complete")?.Value<bool>()!=true)
                    {
                        await ArchiveAbandonTransferAsync(b,s,lease,token).ConfigureAwait(false);
                        ArchivePreserveRetiredTransfer(s);s["Transfer"]=null;s["State"]="Copying";
                        s["AnonymousVerifiedChunks"]=0;s["AnonymousETag"]=null;
                        await ArchiveWriteAsync(b,s,lease,token).ConfigureAwait(false);
                    }
                    if(s.Value<string>("State")=="Ready")
                    {
                        await ArchiveVerifyPublicHeadersAsync(b,s,token).ConfigureAwait(false);
                        s["HealthValidUntilUtc"]=DateTimeOffset.UtcNow.AddMinutes(5).ToUnixTimeSeconds();
                    }
                    else
                    {
                        var progress=s["Transfer"] as JObject;
                        if(progress?.Value<bool?>("Complete")!=true)
                        {
                            await ArchiveRecordGrantAsync(b,s,lease,token).ConfigureAwait(false);
                            await AdvanceHistoricalTransferAsync(b,s,lease,token).ConfigureAwait(false);
                            progress=(JObject)s["Transfer"];
                            if(progress.Value<bool?>("Complete")!=true){result=ArchiveSafe(s);return;}
                        }
                        if(progress.Value<string>("VerifiedSha256")!=s.SelectToken("Snapshot.Sha256").Value<string>()
                            || progress.Value<long?>("VerifiedSize")!=s.SelectToken("Snapshot.Size").Value<long>()) throw new InvalidOperationException("HistoricalReplicaHashRequired");
                        s["State"]="Publishing";
                        await ArchiveRecordGrantAsync(b,s,lease,token).ConfigureAwait(false);
                        var policy=MicroiEngine.HDFSFactory(HDFSType.MinIO) as IPublicResourceReplicaStore ?? throw new InvalidOperationException("BackupStorageCapabilityMissing");
                        var allow=await policy.AllowVerifiedPublicReplicaPrefixAsync(b.Client,s.Value<string>("TargetPrefix"),lease,token).ConfigureAwait(false);
                        if(allow.Code!=1) throw new InvalidOperationException("BackupPublicReadNotConfirmed");
                        var done=false;
                        while(!done) { token.ThrowIfCancellationRequested(); done=await ArchiveVerifyPublicChunkAsync(b,s,lease,token).ConfigureAwait(false); }
                        if(done)
                        {
                            var latest=await ArchiveSelectionAsync(b,(JObject)s["Snapshot"],token).ConfigureAwait(false);
                            if(latest.Value<string>("SourceRevision")!=s.Value<string>("SourceRevision")) throw new InvalidOperationException("HistoricalSelectedSourceChanged");
                            await ArchiveVerifyPublicHeadersAsync(b,s,token).ConfigureAwait(false);
                            s["State"]="Ready"; s["HealthValidUntilUtc"]=DateTimeOffset.UtcNow.AddMinutes(5).ToUnixTimeSeconds();
                        }
                    }
                    s["LastErrorCode"]=null;s["RetryAtUtc"]=0;s["Attempt"]=0;
                    await ArchiveWriteAsync(b,s,lease,token).ConfigureAwait(false); result=ArchiveSafe(s);
                }
                catch(OperationCanceledException){throw;}
                catch(Exception error)
                {
                    s["HealthValidUntilUtc"]=0;
                    var code=error is InvalidOperationException && System.Text.RegularExpressions.Regex.IsMatch(error.Message??"","\\A[A-Za-z]{4,90}\\z")?error.Message:"HistoricalReplicaOperationFailed";
                    s["LastErrorCode"]=code;s["Attempt"]=Math.Min(10,s.Value<int>("Attempt")+1);s["RetryAtUtc"]=DateTimeOffset.UtcNow.AddMinutes(Math.Min(60,Math.Pow(2,s.Value<int>("Attempt")))).ToUnixTimeSeconds();
                    await ArchiveRevokeAsync(b,s,lease,token).ConfigureAwait(false);
                    if(new[]{"HistoricalSelectedSourceChanged","HistoricalCommittedPublicVersionRequired","HistoricalPublicSourceMismatch","CurrentPublicSourceAclRequired","LargeTransferSourceChanged"}.Contains(code))
                        await ArchiveAbandonTransferAsync(b,s,lease,token).ConfigureAwait(false);
                    await ArchiveWriteAsync(b,s,lease,token).ConfigureAwait(false);result=ArchiveSafe(s);
                }
            }).ConfigureAwait(false);
            return locked.Code==1 && result!=null?result:new JObject{["ArchiveId"]=id,["LastErrorCode"]="HistoricalWorkerLeaseUnavailable"};
        }
        private static async Task ArchiveAbandonTransferAsync(Binding b,JObject state,IMicroiLockLease lease,CancellationToken token)
        {
            var progress=state["Transfer"] as JObject;
            state["CleanupPending"]=progress!=null&&progress.Value<bool?>("AbandonComplete")!=true;
            await ArchiveWriteAsync(b,state,lease,token).ConfigureAwait(false);
            while(progress!=null&&progress.Value<bool?>("AbandonComplete")!=true)
            {
                token.ThrowIfCancellationRequested();
                progress=await PublicResourceLargeAssetTransfer.AbandonAsync(b.Client,b.ConfigHash,progress,lease,async saved=>
                {state["Transfer"]=saved;await ArchiveWriteAsync(b,state,lease,token).ConfigureAwait(false);},token).ConfigureAwait(false);
            }
            state["CleanupPending"]=false;await ArchiveWriteAsync(b,state,lease,token).ConfigureAwait(false);
        }
        private static void ArchivePreserveRetiredTransfer(JObject state)
        {
            // An old private multipart upload is not a public grant, but its exact ownership
            // receipt must survive a source change for bounded native cleanup/reconciliation.
            if (!(state["Transfer"] is JObject transfer) || !transfer.HasValues) return;
            var retired=state["RetiredTransfers"] as JArray ?? new JArray();
            if(retired.Count>=32) throw new InvalidOperationException("HistoricalTransferCleanupRequired");
            retired.Add(new JObject { ["RunId"]=state["RunId"], ["TargetPrefix"]=state["TargetPrefix"],
                ["TargetConfigHash"]=state["TargetConfigHash"], ["Descriptor"]=state["Descriptor"]?.DeepClone(),
                ["Snapshot"]=state["Snapshot"]?.DeepClone(), ["Transfer"]=transfer.DeepClone() });
            state["RetiredTransfers"]=retired;
        }
        private static async Task AdvanceHistoricalTransferAsync(Binding b,JObject state,IMicroiLockLease lease,CancellationToken token)
        {
            var progress=state["Transfer"] as JObject;
            while(progress?.Value<bool?>("Complete")!=true)
            {
                token.ThrowIfCancellationRequested();await lease.EnsureHeldAsync().ConfigureAwait(false);
                progress=await PublicResourceLargeAssetTransfer.AdvanceAsync(b.Client,b.Client,state["Descriptor"].ToObject<PublicSourceObjectDescriptor>(),
                    state.SelectToken("Snapshot.Sha256").Value<string>(),state.Value<string>("TargetPrefix")+state.SelectToken("Snapshot.AssetPath").Value<string>(),
                    b.ConfigHash,state.Value<string>("RunId"),progress,lease,async saved=>
                    { state["Transfer"]=saved; await ArchiveWriteAsync(b,state,lease,token).ConfigureAwait(false); },token).ConfigureAwait(false);
                state["Transfer"]=progress;
            }
        }
        private static async Task<bool> ArchiveVerifyPublicChunkAsync(Binding b,JObject s,IMicroiLockLease lease,CancellationToken token)
        {
            var chunks=s.SelectToken("Transfer.Chunks") as JArray ?? throw new InvalidOperationException("HistoricalChunkReceiptRequired");
            var index=s.Value<int>("AnonymousVerifiedChunks"); var total=s.SelectToken("Snapshot.Size").Value<long>();
            if(chunks.Count==0 || index<0 || index>chunks.Count) throw new InvalidOperationException("HistoricalChunkReceiptInvalid");
            long offset=0;
            foreach(var item in chunks.OfType<JObject>())
            {
                var length=item.Value<long>("Length");
                if(item.Value<long>("Offset")!=offset || length<=0 || length>16L*1024*1024 || !PublicResourceOffloadProtocol.Hash(item.Value<string>("Sha256"))) throw new InvalidOperationException("HistoricalChunkReceiptInvalid");
                offset=checked(offset+length);
            }
            if(offset!=total || chunks.Any(x=>!(x is JObject))) throw new InvalidOperationException("HistoricalChunkReceiptInvalid");
            if(index==chunks.Count)return true;
            var chunk=(JObject)chunks[index]; var start=chunk.Value<long>("Offset"); var count=chunk.Value<long>("Length");
            using var request=new HttpRequestMessage(HttpMethod.Get,ArchiveUrl(b,s));
            request.Headers.Range=new System.Net.Http.Headers.RangeHeaderValue(start,start+count-1);
            var expectedOrigin=PublicResourceOffloadProtocol.HttpsOrigin(b.Config.Value<string>("ApiBase"));
            if(expectedOrigin==null)throw new InvalidOperationException("HistoricalBrowserOriginMissing");
            request.Headers.TryAddWithoutValidation("Origin",expectedOrigin);
            using var response=await b.DeliveryHttp.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,token).ConfigureAwait(false);
            var cr=response.Content.Headers.ContentRange;var etag=response.Headers.ETag?.ToString();
            if((int)response.StatusCode!=206 || cr?.From!=start || cr.To!=start+count-1 || cr.Length!=total || response.Content.Headers.ContentLength!=count
                || string.IsNullOrEmpty(etag) || s.Value<string>("AnonymousETag")!=null && s.Value<string>("AnonymousETag")!=etag)
                throw new InvalidOperationException("HistoricalAnonymousRangeMismatch");
            ArchiveRequireHeaders(s,response,expectedOrigin);
            using var hash=new PublicResourceHashSink();using var bounded=new PublicResourceBoundedWriteStream(hash,count);
            using var body=await response.Content.ReadAsStreamAsync().ConfigureAwait(false);await body.CopyToAsync(bounded,65536,token).ConfigureAwait(false);
            if(hash.Bytes!=count || hash.Finish()!=chunk.Value<string>("Sha256"))throw new InvalidOperationException("HistoricalAnonymousHashMismatch");
            await lease.EnsureHeldAsync().ConfigureAwait(false);
            s["AnonymousETag"]=etag;s["AnonymousVerifiedChunks"]=index+1;await ArchiveWriteAsync(b,s,lease,token).ConfigureAwait(false);
            return index+1==chunks.Count;
        }
        private static void ArchiveRequireHeaders(JObject state,HttpResponseMessage response,string expectedOrigin)
        {
            var origins=response.Headers.TryGetValues("Access-Control-Allow-Origin",out var values)?values.ToArray():Array.Empty<string>();
            if(!PublicResourceOffloadProtocol.MimeMatches(state.SelectToken("Snapshot.AssetPath").Value<string>(),response.Content.Headers.ContentType?.MediaType)
                || origins.Length!=1 || origins[0]!="*" && !string.Equals(origins[0],expectedOrigin,StringComparison.Ordinal))
                throw new InvalidOperationException("HistoricalBrowserHeadersMismatch");
        }
        private static async Task ArchiveVerifyPublicHeadersAsync(Binding b,JObject s,CancellationToken token)
        {
            var total=s.SelectToken("Snapshot.Size").Value<long>();var url=ArchiveUrl(b,s);
            using var request=new HttpRequestMessage(HttpMethod.Head,url);
            var expectedOrigin=PublicResourceOffloadProtocol.HttpsOrigin(b.Config.Value<string>("ApiBase"));
            if(expectedOrigin==null)throw new InvalidOperationException("HistoricalBrowserOriginMissing");
            request.Headers.TryAddWithoutValidation("Origin",expectedOrigin);
            using var response=await b.DeliveryHttp.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,token).ConfigureAwait(false);
            if((int)response.StatusCode!=200 || response.Content.Headers.ContentLength!=total || string.IsNullOrEmpty(s.Value<string>("AnonymousETag"))
                || response.Headers.ETag?.ToString()!=s.Value<string>("AnonymousETag"))throw new InvalidOperationException("HistoricalAnonymousHealthMismatch");
            ArchiveRequireHeaders(s,response,expectedOrigin);
            using var range=new HttpRequestMessage(HttpMethod.Get,url);range.Headers.Range=new System.Net.Http.Headers.RangeHeaderValue(0,0);
            using var one=await b.DeliveryHttp.SendAsync(range,HttpCompletionOption.ResponseHeadersRead,token).ConfigureAwait(false);
            if((int)one.StatusCode!=206 || one.Content.Headers.ContentLength!=1 || one.Content.Headers.ContentRange?.From!=0
                || one.Content.Headers.ContentRange?.To!=0 || one.Content.Headers.ContentRange?.Length!=total || one.Headers.ETag?.ToString()!=s.Value<string>("AnonymousETag"))
                throw new InvalidOperationException("HistoricalAnonymousHealthMismatch");
        }
    }
}
