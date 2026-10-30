using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

// These call the exact internal orchestration and URL gates used by CollectAsync.
// Provider and primary-store callbacks are controlled fixtures, not a live CDN/DB.
public sealed class PublicResourceAliasCollectionTests
{
    internal const string Endpoint = "oss-cn-beijing.aliyuncs.com";
    internal const string Bucket = "public-bucket";
    internal static readonly string Binding = GenericPublicResourcePlanner.Digest("Aliyun\n" + Endpoint + "\n" + Bucket);
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-10-29T01:00:00Z");
    private static readonly DateTimeOffset Day = DateTimeOffset.Parse("2026-10-27T16:00:00Z");
    private const string Key = "openclaw/chromium/chrome-win64-137.0.7151.68.zip";

    internal static JObject Domains(string domain) => new JObject {
        ["RequestId"] = "test-request", ["PageNumber"] = 1, ["PageSize"] = 50, ["TotalCount"] = 1,
        ["Domains"] = new JObject { ["PageData"] = new JArray(new JObject {
            ["DomainName"] = domain, ["DomainStatus"] = "online", ["CdnType"] = "web",
            ["GmtModified"] = "2026-10-26T00:00:00Z",
            ["Sources"] = new JObject { ["Source"] = new JArray(new JObject {
                ["Type"] = "oss", ["Content"] = Bucket + "." + Endpoint,
                ["Port"] = 80, ["Priority"] = 20, ["Weight"] = 10 }) } }) } };
    internal static JObject Configs() => new JObject {
        ["RequestId"] = "test-request", ["DomainConfigs"] = new JObject { ["DomainConfig"] = new JArray(new JObject {
            ["FunctionName"] = "set_req_host_header", ["ConfigId"] = "486529523406849", ["ParentId"] = "0",
            ["Status"] = "success", ["FunctionArgs"] = new JObject { ["FunctionArg"] = new JArray(new JObject {
                ["ArgName"] = "domain_name", ["ArgValue"] = Bucket + "." + Endpoint }) } }) } };

    private sealed class Io
    {
        internal readonly Dictionary<string,JObject> Rows = new();
        internal readonly List<string> Calls = new();
        internal Func<string,IDictionary<string,string>,CancellationToken,Task<JObject>> Provider;
        internal Func<string,JObject,bool> RejectSave;
        internal DateTimeOffset Clock = Now;
        internal string Source = Binding;
        internal Task<JObject> Run(string[] domains, CancellationToken token = default)
        {
            Rows.TryGetValue(PublicResourceOffloadRuntime.CloudAliasCursorKey,out var cursor);
            return PublicResourceOffloadRuntime.RefreshCloudAliasBatchAsync(domains, Source, Endpoint, Bucket,
                cursor == null ? null : (JObject)cursor.DeepClone(),
                (key,ct) => { ct.ThrowIfCancellationRequested(); Calls.Add("read:"+key); return Task.FromResult(Rows.TryGetValue(key,out var value)?(JObject)value.DeepClone():null); },
                (key,state,ct) => {
                    ct.ThrowIfCancellationRequested(); Calls.Add("save:"+state.Value<string>("State"));
                    if(RejectSave?.Invoke(key,state)==true)throw new InvalidOperationException("OffloadDurableStateConflict");
                    Rows.TryGetValue(key,out var old);
                    Assert.Equal(old?.Value<string>("DurableRevision"),state.Value<string>("DurableRevision"));
                    state["DurableRevision"]=Guid.NewGuid().ToString("N"); state["DurableKey"]=key;
                    Rows[key]=(JObject)state.DeepClone();return Task.CompletedTask;
                },
                (action,args,ct) => {
                    Calls.Add("cloud:"+action+":"+args["DomainName"]);
                    if(Provider!=null)return Provider(action,args,ct);
                    if(action=="DescribeUserDomains") { Assert.Equal(3,args.Count);Assert.Equal("1",args["PageNumber"]);Assert.Equal("50",args["PageSize"]);return Task.FromResult(Domains(args["DomainName"])); }
                    Assert.Equal("DescribeCdnDomainConfigs",action); Assert.Equal(2,args.Count);
                    Assert.Equal(PublicResourceAliasOriginPolicy.FunctionNames,args["FunctionNames"]);
                    return Task.FromResult(Configs());
                },()=>Clock,token);
        }
        internal JObject Alias(string domain) => Rows.Values.Single(x=>x.Value<string>("Domain")==domain);
    }

    [Fact]
    public async Task CursorAndPendingAreSavedBeforeProviderAndEachRunIsBoundedAndFair()
    {
        var io=new Io();var domains=new[]{"c.example.com","a.example.com","b.example.com"};
        var first=await io.Run(domains);
        Assert.Equal(2,first.Value<int>("ProbedDomainCount"));Assert.Equal(2,((JArray)first["Mappings"]).Count);
        Assert.Equal("save:",io.Calls[0]);
        Assert.True(io.Calls.IndexOf("save:PendingVerification")<io.Calls.FindIndex(x=>x.StartsWith("cloud:")));
        Assert.Equal(4,io.Calls.Count(x=>x.StartsWith("cloud:")));
        Assert.Equal(2,io.Rows[PublicResourceOffloadRuntime.CloudAliasCursorKey].Value<int>("NextDomainIndex"));
        io.Calls.Clear();await io.Run(domains);
        Assert.Equal("cloud:DescribeUserDomains:c.example.com",io.Calls.First(x=>x.StartsWith("cloud:")));
    }

    [Fact]
    public async Task CancellationDuringMetadataLeavesPendingAndNextRunMovesOn()
    {
        var io=new Io();using var cancel=new CancellationTokenSource();
        io.Provider=(action,args,ct)=>{cancel.Cancel();ct.ThrowIfCancellationRequested();return Task.FromResult(new JObject());};
        await Assert.ThrowsAnyAsync<OperationCanceledException>(()=>io.Run(new[]{"a.example.com","b.example.com","c.example.com"},cancel.Token));
        Assert.Equal("PendingVerification",io.Alias("a.example.com").Value<string>("State"));
        Assert.Equal(0,io.Alias("a.example.com").Value<long>("ObservedSinceUtc"));
        Assert.Equal(1,io.Rows[PublicResourceOffloadRuntime.CloudAliasCursorKey].Value<int>("NextDomainIndex"));
        io.Provider=null;io.Calls.Clear();await io.Run(new[]{"a.example.com","b.example.com","c.example.com"});
        Assert.Equal("cloud:DescribeUserDomains:b.example.com",io.Calls.First(x=>x.StartsWith("cloud:")));
    }

    [Fact]
    public async Task OrdinaryProviderFailureRejectsAliasWithoutSkippingOtherDomains()
    {
        var io=new Io {Provider=(action,args,ct)=>throw new IOException("do-not-log-provider-body")};
        var result=await io.Run(new[]{"a.example.com","b.example.com"});
        Assert.Empty((JArray)result["Mappings"]);Assert.Equal(2,result.Value<int>("ProbedDomainCount"));
        Assert.All(((JArray)result["Observations"]).OfType<JObject>(),x=>Assert.Equal("AliasProviderReadFailed",x.Value<string>("ErrorCode")));
        Assert.DoesNotContain("do-not-log-provider-body",result.ToString());
    }

    [Fact]
    public async Task UnknownFinalSaveIsNotRetriedOrAccepted()
    {
        var io=new Io {RejectSave=(key,state)=>state.Value<string>("State")=="Verified"};
        await Assert.ThrowsAsync<InvalidOperationException>(()=>io.Run(new[]{"static.example.com"}));
        Assert.Equal(1,io.Calls.Count(x=>x=="save:Verified"));
        Assert.Equal("PendingVerification",io.Alias("static.example.com").Value<string>("State"));
    }

    [Fact]
    public async Task SourceBindingMismatchCannotReturnTheParsedMappingAsVerified()
    {
        var io=new Io {Source=new string('f',64)};
        var result=await io.Run(new[]{"static.example.com"});
        Assert.Empty((JArray)result["Mappings"]);
        Assert.Equal("AliasConfiguredSourceChanged",io.Alias("static.example.com").Value<string>("ErrorCode"));
    }

    [Fact]
    public async Task FirstObservationDoesNotAuthorizeEarlierCompleteDayAndRestartKeepsOnlySameProof()
    {
        var io=new Io {Clock=Day.AddHours(-1)};
        await io.Run(new[]{"static.example.com"});var first=io.Alias("static.example.com").Value<long>("ObservedSinceUtc");
        // Persisted primary records survive a new IO instance; no cache-derived authority.
        var restarted=new Io {Clock=Day.AddHours(20)};
        foreach(var pair in io.Rows)restarted.Rows[pair.Key]=(JObject)pair.Value.DeepClone();
        await restarted.Run(new[]{"static.example.com"});
        restarted.Clock=Day.AddHours(25);var result=await restarted.Run(new[]{"static.example.com"});
        var mapping=(JObject)((JArray)result["Mappings"])[0];
        Assert.Equal(first,mapping.Value<long>("ObservedSinceUtc"));
        Assert.True(PublicResourceOffloadRuntime.CloudAliasWindowMatches(mapping,Binding,"static.example.com",Day,Day.AddDays(1)));
        Assert.False(PublicResourceOffloadRuntime.CloudAliasWindowMatches(mapping,Binding,"static.example.com",Day.AddDays(-1),Day));
    }

    [Theory]
    [InlineData("RoutingFingerprint")]
    [InlineData("ConfiguredSourceBinding")]
    [InlineData("PendingVerification")]
    [InlineData("LongGap")]
    public void ChangedOrUnknownObservationCannotInheritOldWindow(string change)
    {
        var mapping=PublicResourceAliasOriginPolicy.Parse("static.example.com",Endpoint,Bucket,Domains("static.example.com"),Configs(),PublicResourceAliasOriginPolicy.FunctionNames);
        var previous=PublicResourceOffloadRuntime.CompleteCloudAliasObservation(null,mapping,Binding,"static.example.com",Day.AddDays(-1).ToUnixTimeSeconds(),null);
        previous["LastObservedAtUtc"]=Now.AddHours(-1).ToUnixTimeSeconds();
        if(change=="RoutingFingerprint"||change=="ConfiguredSourceBinding")previous[change]=new string('f',64);
        if(change=="PendingVerification")previous["State"]="PendingVerification";
        if(change=="LongGap")previous["LastObservedAtUtc"]=Now.AddDays(-2).ToUnixTimeSeconds();
        var result=PublicResourceOffloadRuntime.CompleteCloudAliasObservation(previous,mapping,Binding,"static.example.com",Now.ToUnixTimeSeconds(),null);
        Assert.Equal(Now.ToUnixTimeSeconds(),result.Value<long>("ObservedSinceUtc"));
    }

    [Fact]
    public void AliasWindowAndExactUrlGateKeepPrimaryCompatibilityAndRejectSignedOrCrossSourceUrls()
    {
        var raw=PublicResourceAliasOriginPolicy.Parse("static.example.com",Endpoint,Bucket,Domains("static.example.com"),Configs(),PublicResourceAliasOriginPolicy.FunctionNames);
        var mapping=PublicResourceOffloadRuntime.CompleteCloudAliasObservation(null,raw,Binding,"static.example.com",Day.AddHours(-1).ToUnixTimeSeconds(),null);
        mapping["LastObservedAtUtc"]=Now.ToUnixTimeSeconds();var aliases=new JArray(mapping);
        bool Map(string url,string domain,string binding= null) => PublicResourceOffloadRuntime.TryMapCollectedPublicUrl("https://file.example.com",binding??Binding,url,domain,Day,aliases,out _);
        Assert.True(Map("https://static.example.com/"+Key,"static.example.com"));
        Assert.True(Map("https://file.example.com/"+Key,"file.example.com"));
        Assert.False(Map("https://static.example.com/"+Key+"?Signature=secret","static.example.com"));
        Assert.False(Map("https://static.example.com/"+Key,"static.example.com",new string('f',64)));
        Assert.False(Map("https://other.example.com/"+Key,"static.example.com"));
        mapping["ObservedSinceUtc"]=Now.ToUnixTimeSeconds();
        Assert.False(Map("https://static.example.com/"+Key,"static.example.com"));
    }

    [Fact]
    public async Task RejectedAliasDoesNotConvertSubscriptionSuccessToFailureOrSkipSdkDays()
    {
        var io=new Io {Provider=(action,args,ct)=>throw new IOException("offline")};
        var sdkCalls=0;var cloudCalls=0;JObject batch=null;
        var summary=await PublicResourceOffloadRuntime.CollectWindowBatchAsync(Now,Binding,
            new JObject { ["ConfiguredSourceBinding"]=Binding,["ObservedSinceUtc"]=1L },null,
            (state,ct)=>Task.CompletedTask,
            (start,ct)=>{sdkCalls++;return Task.FromResult(new JObject());},
            async ct=>{batch=await io.Run(new[]{"static.example.com"},ct);return new JObject();},
            (start,content,ct)=>{cloudCalls++;Assert.Empty((JArray)batch["Mappings"]);return Task.FromResult(new JObject {
                ["WindowStartUtc"]=start.ToUnixTimeSeconds(),["WindowEndUtc"]=start.AddDays(1).ToUnixTimeSeconds(),["State"]="ObservedPositiveLowerBounds" });},CancellationToken.None);
        Assert.Equal(2,sdkCalls);Assert.Equal(2,cloudCalls);Assert.Equal(0,summary.Value<int>("FailedWindowCount"));
        Assert.Equal(1,io.Calls.Count(x=>x.StartsWith("cloud:")));
    }

    [Theory]
    [InlineData("same",true)]
    [InlineData("source",false)]
    [InlineData("target",false)]
    [InlineData("old-node",false)]
    public void ExistingParentPreservesOnlySameBindingsAndOldNodeLossCannotBackdate(string change,bool retained)
    {
        var target=new string('b',64);
        var previous=new JObject { ["ConfiguredSourceBinding"]=Binding,["ObservedSinceUtc"]=1L,
            ["DurableKey"]="control:source-observation-v1",["DurableRevision"]=new string('d',32) };
        PublicResourceOffloadRuntime.PrepareCloudAliasLedger(previous,Binding,target,new[]{"static.example.com"});
        PublicResourceOffloadRuntime.WriteCloudAliasLedgerNode(previous,"alias:"+GenericPublicResourcePlanner.Digest("static.example.com"),
            new JObject { ["State"]="Verified",["ObservedSinceUtc"]=1L,["LastObservedAtUtc"]=2L });
        if(change=="old-node")previous.Remove("CdnAliasCollector");
        var next=new JObject { ["ConfiguredSourceBinding"]=change=="source"?new string('c',64):Binding };
        PublicResourceOffloadRuntime.PreserveCloudAliasLedger(previous,next,change=="target"?new string('c',64):target);
        Assert.Equal(retained,next["CdnAliasCollector"]!=null);
        PublicResourceOffloadRuntime.PrepareCloudAliasLedger(next,next.Value<string>("ConfiguredSourceBinding"),change=="target"?new string('c',64):target,new[]{"static.example.com"});
        var row=PublicResourceOffloadRuntime.ReadCloudAliasLedgerNode(next,"alias:"+GenericPublicResourcePlanner.Digest("static.example.com"));
        Assert.Equal(retained,row!=null);
        if(!retained)Assert.Null(row); // First subsequent native verification must start at now, not root ObservedSince=1.
    }

    [Fact]
    public void ParentLedgerIsBoundedAndCannotWritePhysicalKeysOrAlterParentRevision()
    {
        var observation=new JObject { ["ConfiguredSourceBinding"]=Binding,["DurableKey"]="control:source-observation-v1",
            ["DurableRevision"]=new string('a',32),["ObservedSinceUtc"]=123L };
        PublicResourceOffloadRuntime.PrepareCloudAliasLedger(observation,Binding,new string('b',64),new[]{"static.example.com"});
        Assert.Throws<InvalidOperationException>(()=>PublicResourceOffloadRuntime.WriteCloudAliasLedgerNode(observation,"control:unknown",new JObject()));
        PublicResourceOffloadRuntime.WriteCloudAliasLedgerNode(observation,PublicResourceOffloadRuntime.CloudAliasCursorKey,
            new JObject { ["NextDomainIndex"]=0,["DurableRevision"]="caller-child",["OffloadPreference"]=new JObject() });
        Assert.Equal(new string('a',32),observation.Value<string>("DurableRevision"));
        Assert.Equal(123L,observation.Value<long>("ObservedSinceUtc"));
        Assert.Null(observation.SelectToken("CdnAliasCollector.Cursor.DurableRevision"));
        Assert.Null(observation.SelectToken("CdnAliasCollector.Cursor.OffloadPreference"));
        var rows=(JObject)observation.SelectToken("CdnAliasCollector.Observations");
        for(var i=0;i<51;i++)rows[GenericPublicResourcePlanner.Digest(i.ToString())]=new JObject();
        Assert.Throws<InvalidOperationException>(()=>PublicResourceOffloadRuntime.PrepareCloudAliasLedger(observation,Binding,new string('b',64),new[]{"static.example.com"}));
    }
}
