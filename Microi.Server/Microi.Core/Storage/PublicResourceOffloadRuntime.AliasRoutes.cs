using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        private static readonly PublicResourceAliasRouteCache AliasRouteCache = new PublicResourceAliasRouteCache();
        internal const string AliasUrlRoutingProtocol = "PublicSourceUrlRoutes/1";

        // Candidate discovery is NOT routing authority. Only signed native observations
        // tied to the current source and target may cause a fixed metadata recheck.
        internal static JArray PublicAliasCandidates(JObject observation, string sourceBinding,
            string targetHash, long now)
        {
            var result = new JArray();
            if (observation?.Value<string>("ConfiguredSourceBinding") != sourceBinding) return result;
            var ledger = observation["CdnAliasCollector"] as JObject;
            if (ledger == null || ledger.Value<string>("ConfiguredSourceBinding") != sourceBinding
                || ledger.Value<string>("TargetConfigHash") != targetHash) return result;
            ValidateCloudAliasLedger(ledger, sourceBinding, targetHash);
            foreach (var property in ((JObject)ledger["Observations"]).Properties())
            {
                var row = (JObject)property.Value;
                var domain = row.Value<string>("Domain");
                var origin = PublicResourceOffloadProtocol.HttpsOrigin(row.Value<string>("Origin"));
                var last = row.Value<long?>("LastObservedAtUtc") ?? 0;
                if (row.Value<string>("Contract") != "NativePublicSourceAlias/1" || row.Value<string>("State") != "Verified"
                    || row.Value<string>("ConfiguredSourceBinding") != sourceBinding || origin == null
                    || new Uri(origin).Host != domain || property.Name != GenericPublicResourcePlanner.Digest(domain)
                    || !PublicResourceOffloadProtocol.Hash(row.Value<string>("RoutingFingerprint"))
                    || !PublicResourceOffloadProtocol.Hash(row.Value<string>("SourceHostHash"))
                    || last <= 0 || last > now || now-last > CloudAliasObservationGapSeconds) continue;
                result.Add(new JObject { ["Origin"] = origin, ["Domain"] = domain,
                    ["RoutingFingerprint"] = row["RoutingFingerprint"]?.DeepClone() });
            }
            return new JArray(result.OfType<JObject>().OrderBy(x=>x.Value<string>("Origin"),StringComparer.Ordinal));
        }

        private static async Task<JArray> ReadPublicAliasCandidatesAsync(Binding binding, CancellationToken token)
        {
            var state = await GenericAwaitBudgetAsync(ReadDurableAsync(binding,CloudAliasParentKey),token).ConfigureAwait(false);
            return PublicAliasCandidates(state,GenericSourceBinding(binding),binding.ConfigHash,DateTimeOffset.UtcNow.ToUnixTimeSeconds());
        }

        internal static bool TryPublicSourceUrl(string value,out string origin,out string key)
        {
            origin=null;key=null;
            try
            {
                if (value==null || value.Length>1600 || value.IndexOfAny(new[]{'\\','?','#','@'})>=0
                    || value.Any(c=>char.IsControl(c)||char.IsWhiteSpace(c))) return false;
                var url=new Uri(value,UriKind.Absolute);
                if (url.Scheme!="https" || url.UserInfo.Length!=0 || url.Query.Length!=0 || url.Fragment.Length!=0) return false;
                origin=url.GetLeftPart(UriPartial.Authority);
                key=GenericPublicResourcePlanner.MapReportUrl(value,origin); return true;
            }
            catch {origin=null;key=null;return false;}
        }

        /// <summary>Exact public URLs from native-discovered aliases only. Never fetches their bodies.</summary>
        public static async Task<DosResult> ResolvePublicSourceUrlsAsync(IReadOnlyCollection<string> sourceUrls,CancellationToken token)
        {
            if(sourceUrls==null || sourceUrls.Count>100) return new DosResult(0,null,"GenericBatchLimitExceeded");
            using var deadline=CancellationTokenSource.CreateLinkedTokenSource(token);
            deadline.CancelAfter(TimeSpan.FromSeconds(5));
            try
            {
                var binding=await GenericAwaitBudgetAsync(BindAsync(OsClientDefault.OsClient),deadline.Token).ConfigureAwait(false);
                var candidates=await ReadPublicAliasCandidatesAsync(binding,deadline.Token).ConfigureAwait(false);
                return await ResolvePublicSourceUrlsCoreAsync(sourceUrls,candidates,
                    async candidate=>
                    {
                        var domain=candidate.Value<string>("Domain");
                        var identity=GenericPublicResourcePlanner.Digest(binding.Owner+"\n"+binding.ConfigHash+"\n"
                            +GenericSourceBinding(binding)+"\n"+domain+"\n"+candidate.Value<string>("RoutingFingerprint"));
                        return await AliasRouteCache.GetAsync(identity,async ct=>
                        {
                            var detail=await CloudReadAsync(binding,"DescribeUserDomains",new Dictionary<string,string>
                                { ["DomainName"]=domain,["PageNumber"]="1",["PageSize"]="50" },ct).ConfigureAwait(false);
                            var config=await CloudReadAsync(binding,"DescribeCdnDomainConfigs",new Dictionary<string,string>
                                { ["DomainName"]=domain,["FunctionNames"]=PublicResourceAliasOriginPolicy.FunctionNames },ct).ConfigureAwait(false);
                            var proof=PublicResourceAliasOriginPolicy.Parse(domain,
                                binding.Client.OsClientModel.Value<string>("AliOssPublicEndpoint"),
                                binding.Client.OsClientModel.Value<string>("AliOssPublicBucketName"),detail,config,PublicResourceAliasOriginPolicy.FunctionNames);
                            if(proof.Value<string>("ConfiguredSourceBinding")!=GenericSourceBinding(binding))
                                throw new InvalidOperationException("AliasConfiguredSourceChanged");
                            return proof;
                        },deadline.Token).ConfigureAwait(false);
                    },keys=>ResolvePublicObjectsBoundAsync(binding,keys,deadline.Token),
                    ()=>DateTimeOffset.UtcNow.ToUnixTimeSeconds(),deadline.Token).ConfigureAwait(false);
            }
            catch {return new DosResult(1,new JObject { ["Protocol"]=AliasUrlRoutingProtocol,["Routes"]=new JArray(),["BindingUnavailable"]=true });}
        }

        // Actual production orchestration seam; all callbacks are native-only.
        internal static async Task<DosResult> ResolvePublicSourceUrlsCoreAsync(IReadOnlyCollection<string> sourceUrls,
            JArray candidates,Func<JObject,Task<JObject>> readProof,Func<IReadOnlyCollection<string>,Task<DosResult>> resolveKeys,
            Func<long> clock,CancellationToken token)
        {
            var parsed=new List<(string Url,string Origin,string Key,JObject Proof)>();
            var proofs=new Dictionary<string,JObject>(StringComparer.Ordinal);
            var rows=new JArray();
            foreach(var url in sourceUrls.Distinct(StringComparer.Ordinal))
            {
                token.ThrowIfCancellationRequested();
                rows.Add(new JObject { ["SourceUrl"]=url,["UseBackup"]=false });
                if(!TryPublicSourceUrl(url,out var origin,out var key))continue;
                var candidate=candidates.OfType<JObject>().SingleOrDefault(x=>x.Value<string>("Origin")==origin);
                if(candidate==null)continue;
                if(!proofs.TryGetValue(origin,out var proof))
                {
                    // Caller partitions alias work by two origins; malformed callers
                    // remain bounded and other URLs preserve their original location.
                    if(proofs.Count>=2)continue;
                    proofs[origin]=null;
                    try {proof=await readProof(candidate).ConfigureAwait(false);}
                    catch(OperationCanceledException){throw;}
                    catch {continue;}
                    if(proof?.Value<string>("Origin")!=origin || !PublicResourceOffloadProtocol.Hash(proof.Value<string>("RoutingFingerprint"))
                        || proof.Value<long>("ExpiresAtUtc")<=clock())continue;
                    proofs[origin]=proof;
                }
                if(proof!=null)parsed.Add((url,origin,key,proof));
            }
            var resolved=parsed.Count==0?null:await resolveKeys(parsed.Select(x=>x.Key).Distinct(StringComparer.Ordinal).ToArray()).ConfigureAwait(false);
            var data=resolved?.Code==1 && resolved.Data!=null?JObject.FromObject(resolved.Data):null;
            var nativeRows=data?["Routes"] as JArray ?? new JArray();
            foreach(var item in parsed)
            {
                var matches=nativeRows.OfType<JObject>().Where(x=>x.Value<string>("ObjectKey")==item.Key).ToArray();
                if(matches.Length!=1 || matches[0].Value<bool?>("UseBackup")!=true)continue;
                var expires=Math.Min(matches[0].Value<long>("ExpiresAtUtc"),item.Proof.Value<long>("ExpiresAtUtc"));
                if(expires<=clock())continue;
                var accepted=(JObject)matches[0].DeepClone();accepted["SourceUrl"]=item.Url;
                accepted["SourceOrigin"]=item.Origin;accepted["SourceRoutingFingerprint"]=item.Proof["RoutingFingerprint"]?.DeepClone();
                accepted["ExpiresAtUtc"]=expires;
                rows[rows.OfType<JObject>().ToList().FindIndex(x=>x.Value<string>("SourceUrl")==item.Url)]=accepted;
            }
            return new DosResult(1,new JObject { ["Protocol"]=AliasUrlRoutingProtocol,["Routes"]=rows,
                ["TargetConfigHash"]=data?["TargetConfigHash"]?.DeepClone(),["Binding"]=data?["Binding"]?.DeepClone(),["PrivateRoutingSupported"]=false });
        }
    }

    // Process-only native proof cache: no credential/state persistence and no
    // caller-written cache values. Restart clears all authority. <=512 attempts,
    // one fixed metadata pair per identity per minute, including ordinary failures.
    internal sealed class PublicResourceAliasRouteCache
    {
        private sealed class Entry { internal long Until; internal Task<JObject> Work; }
        private readonly object gate=new object();
        private readonly Dictionary<string,Entry> entries=new Dictionary<string,Entry>(StringComparer.Ordinal);
        private readonly SemaphoreSlim providerGate=new SemaphoreSlim(4,4);
        private readonly Func<long> clock;
        internal PublicResourceAliasRouteCache(Func<long> clock=null) {this.clock=clock??(()=>DateTimeOffset.UtcNow.ToUnixTimeSeconds());}
        internal async Task<JObject> GetAsync(string identity,Func<CancellationToken,Task<JObject>> load,CancellationToken token)
        {
            Entry selected;
            lock(gate)
            {
                var now=clock();
                foreach(var old in entries.Where(x=>x.Value.Until<=now && x.Value.Work.IsCompleted).Select(x=>x.Key).ToArray())entries.Remove(old);
                if(!entries.TryGetValue(identity,out selected))
                {
                    if(entries.Count>=512)return null;
                    selected=new Entry {Until=now+60};entries.Add(identity,selected);
                    // The cloud delegate can read synchronous cache/DB before its first await.
                    // Schedule it outside the caller/cache lock so caller cancellation remains bounded;
                    // LoadAsync retains providerGate until the actual delegate has completed.
                    var until=selected.Until;
                    selected.Work=Task.Run(()=>LoadAsync(load,until));
                }
            }
            var result=await PublicResourceOffloadRuntime.AwaitAliasRouteProofAsync(selected.Work,token).ConfigureAwait(false);
            return result==null || selected.Until<=clock()?null:(JObject)result.DeepClone();
        }
        private async Task<JObject> LoadAsync(Func<CancellationToken,Task<JObject>> load,long until)
        {
            using var budget=new CancellationTokenSource(TimeSpan.FromSeconds(4));
            var entered=false;
            try {await providerGate.WaitAsync(budget.Token).ConfigureAwait(false);entered=true;
                var proof=await load(budget.Token).ConfigureAwait(false);budget.Token.ThrowIfCancellationRequested();
                if(proof==null || until<=clock())return null;
                var copy=(JObject)proof.DeepClone();copy["ExpiresAtUtc"]=until;return copy;}
            catch {return null;}
            finally {if(entered)providerGate.Release();}
        }
    }

    public static partial class PublicResourceOffloadRuntime
    {
        internal static Task<JObject> AwaitAliasRouteProofAsync(Task<JObject> task,CancellationToken token)=>GenericAwaitBudgetAsync(task,token);
    }
}
