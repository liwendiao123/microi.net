using System;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

public sealed class PublicResourceManagedLeafFallbackTests
{
    private const string Tenant = "microi_demo", App = "microi-ningbo-city-mall", Version = "v1.3.0";
    private const string Path = "assets/ningbo-landscape-grass-v1-D4kyoMhE.webp";
    private static readonly string Key = Tenant + "/micro-app/" + App + "/" + Version + "/" + Path;
    private static readonly string Sha = new('a', 64), Config = new('b',64), Id = new('c',64), Revision = new('d',64);
    private static JObject Asset() => new() { ["Path"] = Path, ["FilePathName"] = Key,
        ["HdfsPath"] = Key, ["Hash"] = Sha, ["Size"] = 914648 };
    private static DosResult Result(long now) => new(1, new JObject {
        ["Protocol"] = "GenericPublicResourceRoutes/1", ["TargetConfigHash"] = Config,
        ["Binding"] = new JObject { ["StorageOwnerTenant"] = "itdos", ["PublicBucket"] = "itdos",
            ["BackupOrigin"] = "https://hub.microi.net:1120", ["TargetConfigHash"] = Config },
        ["Routes"] = new JArray(new JObject { ["ObjectKey"] = Key, ["UseBackup"] = true,
            ["VerifiedSha256"] = Sha, ["VerifiedSize"] = 914648, ["ExpiresAtUtc"] = now + 120,
            ["ResourceId"] = Id, ["SourceRevision"] = Revision, ["TargetConfigHash"] = Config,
            ["Url"] = "https://hub.microi.net:1120/itdos/_microi-hotspot/public/v3/itdos/" + Id + "/" + Revision + "/" + new string('e',32) + "/" + Key }) });

    [Fact]
    public async Task ActualAdapterQueriesExactManifestKeyAndDoesNotInventTenantOwner()
    {
        var calls = 0;
        var selected = await PublicResourceOffloadRuntime.ResolveManagedLeafCoreAsync(Tenant, App, Version,
            Path, Asset(), false, CancellationToken.None, (keys, token) => {
                calls++; Assert.Equal(new[] { Key }, keys); return Task.FromResult(Result(DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
            });
        Assert.Equal(1,calls); Assert.Contains("/itdos/_microi-hotspot/public/v3/itdos/",selected);
        Assert.EndsWith("/"+Key,selected);
    }

    [Theory]
    [InlineData("OriginalStorage")]
    [InlineData("Cancelled")]
    [InlineData("html")]
    [InlineData("js")]
    [InlineData("css")]
    [InlineData("json")]
    [InlineData("svg")]
    [InlineData("pathConflict")]
    [InlineData("keyConflict")]
    [InlineData("crossTenant")]
    [InlineData("crossApp")]
    [InlineData("wrongVersion")]
    [InlineData("hashConflict")]
    [InlineData("invalidHash")]
    [InlineData("missingHash")]
    [InlineData("missingSize")]
    [InlineData("sizeType")]
    [InlineData("sizeConflict")]
    public async Task InvalidOrExecutableEntriesNeverCallGenericResolver(string scenario)
    {
        var a=Asset(); var requested=Path; using var stop=new CancellationTokenSource();
        if(scenario is "html" or "js" or "css" or "json" or "svg") {requested="assets/index."+scenario;a["Path"]=requested;}
        if(scenario=="Cancelled")stop.Cancel();
        if(scenario=="pathConflict")a["path"]="other.webp";
        if(scenario=="keyConflict")a["HdfsPath"]=Key.Replace("v1.3.0/","");
        if(scenario=="crossTenant")a["HdfsPath"]=a["FilePathName"]=Key.Replace(Tenant,"other");
        if(scenario=="crossApp")a["HdfsPath"]=a["FilePathName"]=Key.Replace(App,"other");
        if(scenario=="wrongVersion")a["HdfsPath"]=a["FilePathName"]=Key.Replace(Version,"v1.2.0");
        if(scenario=="hashConflict")a["Sha256"]=new string('f',64);
        if(scenario=="invalidHash")a["Hash"]="etag";
        if(scenario=="missingHash")a.Remove("Hash");
        if(scenario=="missingSize")a.Remove("Size");
        if(scenario=="sizeType")a["Size"]="914648";
        if(scenario=="sizeConflict")a["size"]=1;
        var calls=0;
        var selected=await PublicResourceOffloadRuntime.ResolveManagedLeafCoreAsync(Tenant,App,Version,requested,a,
            scenario=="OriginalStorage",stop.Token,(keys,token)=>{calls++;return Task.FromResult(Result(100));});
        Assert.Null(selected);Assert.Equal(0,calls);
    }

    [Theory]
    [InlineData("privateOrNotReady")]
    [InlineData("wrongKeySameHash")]
    [InlineData("wrongSha")]
    [InlineData("wrongSize")]
    [InlineData("expiry")]
    [InlineData("missingExpiry")]
    [InlineData("excessExpiry")]
    [InlineData("binding")]
    [InlineData("host")]
    [InlineData("query")]
    [InlineData("run")]
    [InlineData("duplicate")]
    public void NativeResultMustStillMatchManifestAndCurrentHealthExactly(string scenario)
    {
        var result=Result(100);var data=(JObject)result.Data;var row=(JObject)data["Routes"][0];
        if(scenario=="privateOrNotReady")row["UseBackup"]=false;
        if(scenario=="wrongKeySameHash")row["ObjectKey"]=Key.Replace("v1.3.0/","");
        if(scenario=="wrongSha")row["VerifiedSha256"]=new string('f',64);
        if(scenario=="wrongSize")row["VerifiedSize"]=914649;
        if(scenario=="expiry")row["ExpiresAtUtc"]=100;
        if(scenario=="missingExpiry")row.Remove("ExpiresAtUtc");
        if(scenario=="excessExpiry")row["ExpiresAtUtc"]=221;
        if(scenario=="binding")data["Binding"]["TargetConfigHash"]=new string('f',64);
        if(scenario=="host")row["Url"]=row.Value<string>("Url").Replace("hub.microi.net","other.example");
        if(scenario=="query")row["Url"]=row.Value<string>("Url")+"?token=not-saved";
        if(scenario=="run")row["Url"]=row.Value<string>("Url").Replace(new string('e',32),"unknown");
        if(scenario=="duplicate")((JArray)data["Routes"]).Add(row.DeepClone());
        Assert.Null(PublicResourceOffloadRuntime.ManagedLeafSelectedUrl(
            PublicResourceOffloadRuntime.ManagedLeafCandidate(Tenant,App,Version,Path,Asset()),result,100));
    }

    [Fact]
    public async Task CancellationAfterNativeReadAndNativeFailureKeepOriginalDelivery()
    {
        using var stop=new CancellationTokenSource();
        Assert.Null(await PublicResourceOffloadRuntime.ResolveManagedLeafCoreAsync(Tenant,App,Version,Path,Asset(),false,
            stop.Token,(keys,token)=>{stop.Cancel();return Task.FromResult(Result(DateTimeOffset.UtcNow.ToUnixTimeSeconds()));}));
        Assert.Null(await PublicResourceOffloadRuntime.ResolveManagedLeafCoreAsync(Tenant,App,Version,Path,Asset(),false,
            CancellationToken.None,(keys,token)=>Task.FromException<DosResult>(new InvalidOperationException("unavailable"))));
    }

    [Fact]
    public void V3UsesExactCommittedImmutableObjectAndCannotSubstituteAlias()
    {
        var a=Asset();var key="microi/application-assets/v3/tenants/"+Tenant+"/kinds/runtime/apps/"+App
            +"/releases/"+Version+"/requests/"+new string('f',64)+"/assets/"+Path;
        a["HdfsPath"]=a["FilePathName"]=key;
        Assert.Equal(key,PublicResourceOffloadRuntime.ManagedLeafCandidate(Tenant,App,Version,Path,a).Value<string>("ObjectKey"));
        a["HdfsPath"]=a["FilePathName"]=key.Replace(new string('f',64),"not-a-request");
        Assert.Null(PublicResourceOffloadRuntime.ManagedLeafCandidate(Tenant,App,Version,Path,a));
    }
}
