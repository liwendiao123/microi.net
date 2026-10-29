using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

public sealed class PublicResourceAliasRouteTests
{
    private const string Url="https://static.example.com/media/clip.mp4";
    private static readonly string Source=new('a',64),Target=new('b',64),Fingerprint=new('c',64);
    private static JObject Observation(long now)
    {
        var parent=new JObject { ["ConfiguredSourceBinding"]=Source };
        PublicResourceOffloadRuntime.PrepareCloudAliasLedger(parent,Source,Target,new[]{"static.example.com"});
        PublicResourceOffloadRuntime.WriteCloudAliasLedgerNode(parent,"alias:"+GenericPublicResourcePlanner.Digest("static.example.com"),
            new JObject { ["Contract"]="NativePublicSourceAlias/1",["State"]="Verified",["Domain"]="static.example.com",
                ["Origin"]="https://static.example.com",["ConfiguredSourceBinding"]=Source,["RoutingFingerprint"]=Fingerprint,
                ["SourceHostHash"]=new string('d',64),["ObservedSinceUtc"]=now,["LastObservedAtUtc"]=now });
        return parent;
    }
    private static JObject Proof(long expires)=>new() { ["Origin"]="https://static.example.com",["RoutingFingerprint"]=Fingerprint,["ExpiresAtUtc"]=expires };

    [Theory]
    [InlineData("same",1)]
    [InlineData("source",0)]
    [InlineData("target",0)]
    [InlineData("old-node",0)]
    [InlineData("stale",0)]
    public void DiscoveryRequiresSignedParentCurrentBindingsAndIsNotSourceMapping(string change,int count)
    {
        var row=Observation(100000);if(change=="old-node")row.Remove("CdnAliasCollector");
        var candidates=PublicResourceOffloadRuntime.PublicAliasCandidates(row,change=="source"?Target:Source,
            change=="target"?Source:Target,change=="stale"?200000:100001);
        Assert.Equal(count,candidates.Count);
        Assert.Null(row["SourceMappings"]);
    }
    [Theory]
    [InlineData("https://static.example.com/x.png?signature=a")]
    [InlineData("https://user@static.example.com/x.png")]
    [InlineData("https://static.example.com/a/../x.png")]
    [InlineData("https://static.example.com/a/%2e%2e/x.png")]
    [InlineData("http://static.example.com/x.png")]
    public void DecoratedTraversalAndNonTlsUrlsCannotBecomePublicKeys(string url)
        =>Assert.False(PublicResourceOffloadRuntime.TryPublicSourceUrl(url,out _,out _));

    [Fact]
    public async Task ActualUrlPipelineRechecksOnlyCandidateAndBindsExactReturnedUrlAndShorterLease()
    {
        var candidates=PublicResourceOffloadRuntime.PublicAliasCandidates(Observation(1000),Source,Target,1001);
        var proofs=0;var keyCalls=0;
        var result=await PublicResourceOffloadRuntime.ResolvePublicSourceUrlsCoreAsync(new[]{Url,"https://other.example/x.png"},candidates,
            row=>{proofs++;return Task.FromResult(Proof(1060));},keys=>{keyCalls++;Assert.Equal(new[]{"media/clip.mp4"},keys);
                return Task.FromResult(new DosResult(1,new JObject { ["Protocol"]="GenericPublicResourceRoutes/1",["TargetConfigHash"]=Target,
                    ["Routes"]=new JArray(new JObject { ["ObjectKey"]="media/clip.mp4",["UseBackup"]=true,["Url"]="native-verified",
                        ["ExpiresAtUtc"]=1200 }) }));},()=>1001,CancellationToken.None);
        var rows=(JArray)JObject.FromObject(result.Data)["Routes"];
        Assert.Equal(1,proofs);Assert.Equal(1,keyCalls);Assert.True(rows[0].Value<bool>("UseBackup"));
        Assert.Equal(Url,rows[0].Value<string>("SourceUrl"));Assert.Equal(1060,rows[0].Value<long>("ExpiresAtUtc"));
        Assert.False(rows[1].Value<bool>("UseBackup"));
    }
    [Fact]
    public async Task ActualUrlPipelineFailedCurrentMappingNeverInvokesGenericResolver()
    {
        var candidates=PublicResourceOffloadRuntime.PublicAliasCandidates(Observation(1000),Source,Target,1001);
        var result=await PublicResourceOffloadRuntime.ResolvePublicSourceUrlsCoreAsync(new[]{Url},candidates,
            _=>throw new InvalidOperationException("AliasRuleChanged"),_=>throw new Exception("key resolver must not run"),()=>1001,CancellationToken.None);
        Assert.False(JObject.FromObject(result.Data)["Routes"][0].Value<bool>("UseBackup"));
    }
    [Fact]
    public async Task ActualUrlPipelinePrivateOrNotReadyNativeResultDoesNotRoute()
    {
        var candidates=PublicResourceOffloadRuntime.PublicAliasCandidates(Observation(1000),Source,Target,1001);
        var result=await PublicResourceOffloadRuntime.ResolvePublicSourceUrlsCoreAsync(new[]{Url},candidates,
            _=>Task.FromResult(Proof(1060)),_=>Task.FromResult(new DosResult(1,new JObject { ["Routes"]=new JArray(
                new JObject { ["ObjectKey"]="media/clip.mp4",["UseBackup"]=false }) })),()=>1001,CancellationToken.None);
        Assert.False(JObject.FromObject(result.Data)["Routes"][0].Value<bool>("UseBackup"));
    }
    [Fact]
    public async Task ActualUrlPipelineCannotReturnProofThatExpiredDuringAclRead()
    {
        long now=1000;var candidates=PublicResourceOffloadRuntime.PublicAliasCandidates(Observation(now),Source,Target,now);
        var result=await PublicResourceOffloadRuntime.ResolvePublicSourceUrlsCoreAsync(new[]{Url},candidates,_=>Task.FromResult(Proof(1060)),
            _=>{now=1061;return Task.FromResult(new DosResult(1,new JObject { ["Routes"]=new JArray(
                new JObject { ["ObjectKey"]="media/clip.mp4",["UseBackup"]=true,["ExpiresAtUtc"]=1200 }) }));},()=>now,CancellationToken.None);
        Assert.False(JObject.FromObject(result.Data)["Routes"][0].Value<bool>("UseBackup"));
    }
    [Fact]
    public async Task MetadataCacheSharesInflightAndExpiresWithoutRepeatingPerObjectCloudReads()
    {
        long now=1000;var calls=0;var release=new TaskCompletionSource<JObject>();var cache=new PublicResourceAliasRouteCache(()=>now);
        var a=cache.GetAsync("identity",_=>{calls++;return release.Task;},CancellationToken.None);
        var b=cache.GetAsync("identity",_=>throw new Exception("duplicate provider"),CancellationToken.None);
        release.SetResult(Proof(999999));Assert.Equal(1060,(await a).Value<long>("ExpiresAtUtc"));await b;Assert.Equal(1,calls);
        now=1061;await cache.GetAsync("identity",_=>{calls++;return Task.FromResult(Proof(999999));},CancellationToken.None);Assert.Equal(2,calls);
    }
    [Fact]
    public async Task UnknownProviderFailureIsNegativeCachedWithoutErrorDisclosure()
    {
        var calls=0;var cache=new PublicResourceAliasRouteCache(()=>1000);
        Assert.Null(await cache.GetAsync("identity",_=>{calls++;throw new Exception("raw-secret-provider-body");},CancellationToken.None));
        Assert.Null(await cache.GetAsync("identity",_=>{calls++;throw new Exception("unexpected retry");},CancellationToken.None));Assert.Equal(1,calls);
    }
    [Fact]
    public async Task SynchronousColdProviderDoesNotBlockCallerCancellationOrAnotherIdentity()
    {
        var cache=new PublicResourceAliasRouteCache(()=>1000);
        using var started=new ManualResetEventSlim();using var release=new ManualResetEventSlim();
        using var caller=new CancellationTokenSource();
        // Direct call deliberately: wrapping GetAsync in Task.Run would hide the old lock bug.
        var slow=cache.GetAsync("slow",_=>{started.Set();release.Wait(TimeSpan.FromSeconds(5));return Task.FromResult(Proof(999999));},caller.Token);
        try
        {
            Assert.True(started.Wait(TimeSpan.FromSeconds(2)));
            caller.Cancel();
            Assert.Same(slow,await Task.WhenAny(slow,Task.Delay(1000)));
            await Assert.ThrowsAnyAsync<OperationCanceledException>(()=>slow);
            var other=cache.GetAsync("other",_=>Task.FromResult(Proof(999999)),CancellationToken.None);
            Assert.Same(other,await Task.WhenAny(other,Task.Delay(1000)));
            Assert.NotNull(await other);
        }
        finally {release.Set();}
    }

    [Fact]
    public async Task CallerCancellationDoesNotReleaseProviderSlotBeforeSynchronousWorkEnds()
    {
        var cache=new PublicResourceAliasRouteCache(()=>1000);
        using var started=new CountdownEvent(4);using var release=new ManualResetEventSlim();
        using var callers=new CancellationTokenSource();
        var tasks=Enumerable.Range(0,4).Select(i=>cache.GetAsync("slow-"+i,
            _=>{started.Signal();release.Wait(TimeSpan.FromSeconds(6));return Task.FromResult(Proof(999999));},callers.Token)).ToArray();
        var fifthCalls=0;
        try
        {
            Assert.True(started.Wait(TimeSpan.FromSeconds(3)));
            callers.Cancel();
            foreach(var task in tasks)await Assert.ThrowsAnyAsync<OperationCanceledException>(()=>task);
            using var fifthCaller=new CancellationTokenSource();
            var fifth=cache.GetAsync("fifth",_=>{Interlocked.Increment(ref fifthCalls);return Task.FromResult(Proof(999999));},fifthCaller.Token);
            // It cannot enter a fifth provider while all four actual delegates remain blocked.
            await Task.Delay(80);Assert.Equal(0,Volatile.Read(ref fifthCalls));
            fifthCaller.Cancel();await Assert.ThrowsAnyAsync<OperationCanceledException>(()=>fifth);
            release.Set();
        }
        finally {release.Set();}
    }

}
