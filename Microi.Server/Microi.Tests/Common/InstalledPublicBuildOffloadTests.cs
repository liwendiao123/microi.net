using System.Security.Cryptography;
using System.Text;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class InstalledPublicBuildOffloadTests
{
    private static readonly DateTimeOffset Now = new(2026,10,27,0,0,0,TimeSpan.Zero);
    private const string Tenant="demo", Key="private-catalog", Version="v1.0.0";

    [Fact]
    public void CompletePublicBuildPreservesPrivateCatalogAndLegacyProtocol()
    {
        var authority=Fixture();var before=authority.ToString(Formatting.None);
        var proof=V8McpLogic.BuildInstalledPublicBuildOffloadProof(Tenant,Key,authority,Now);
        var snapshot=PublicResourceOffloadRuntime.InstalledPublicBuildSnapshot(Tenant,Key,proof,new string('c',64));
        Assert.Equal("Private",snapshot.Value<string>("ApplicationVisibility"));
        Assert.Equal("LegacyUnverified",snapshot.Value<string>("PublishState"));
        Assert.Equal(2,snapshot.Value<int>("PublishProtocolVersion"));
        Assert.Equal(3,((JArray)snapshot["Assets"]!).Count);
        Assert.Equal(before,authority.ToString(Formatting.None));
    }

    [Theory]
    [InlineData("PrivateSource")][InlineData("MissingDependency")][InlineData("DuplicateDependency")]
    [InlineData("WrongTenant")][InlineData("WrongHash")][InlineData("WrongSize")]
    [InlineData("ActivePublish")][InlineData("DisabledService")][InlineData("VersionMismatch")]
    [InlineData("CheckpointExpired")][InlineData("CheckpointFuture")][InlineData("CheckpointStaleHash")]
    [InlineData("CheckpointUnstable")][InlineData("UnknownCheckpoint")][InlineData("CrossTenantObject")]
    public void UnsafeOrIncompleteAuthorityNeverCreatesProof(string fault)
    {
        var a=Fixture();var app=(JObject)a["Application"]!;var v=(JObject)a["Versions"]![0]!;var s=(JObject)a["Services"]![0]!;
        var f=(JObject)a["Files"]![0]!;var log=JObject.Parse(v.Value<string>("BuildLog")!);var cp=(JObject)log["Checkpoint"]!;
        switch(fault){
            case "PrivateSource": f["StorageScope"]="PrivateSource"; break;
            case "MissingDependency": ((JArray)a["Files"]!).RemoveAt(0); break;
            case "DuplicateDependency": a["Files"]![1]=f.DeepClone(); break;
            case "WrongTenant": app["PublicPublishPath"]="other/micro-app/"+Key+"/"+Version+"/";break;
            case "WrongHash": f["ContentHash"]=new string('b',64);break;
            case "WrongSize": f["Size"]=1234;break;
            case "ActivePublish":app["ActivePublishVersionId"]="new";break;
            case "DisabledService":s["IsEnable"]=0;break;
            case "VersionMismatch":v["VersionNo"]="v2";break;
            case "CheckpointExpired":cp["UpdatedAtUtc"]=Now.AddDays(-1).ToString("O");cp["NextCheckAtUtc"]=Now.ToString("O");break;
            case "CheckpointFuture":cp["UpdatedAtUtc"]=Now.AddMinutes(1).ToString("O");break;
            case "CheckpointStaleHash":cp["AuthorityHash"]=new string('d',64);break;
            case "CheckpointUnstable":cp["StablePasses"]=2;break;
            case "UnknownCheckpoint":cp["Unknown"]=true;break;
            case "CrossTenantObject":f["HdfsPath"]="other/secret.js";break;
        }
        if(fault.StartsWith("Checkpoint")||fault=="UnknownCheckpoint")v["BuildLog"]=log.ToString(Formatting.None);
        Assert.Throws<InvalidOperationException>(()=>V8McpLogic.BuildInstalledPublicBuildOffloadProof(Tenant,Key,a,Now));
    }

    [Fact]
    public void ReorderedOrChangedAuthorityCannotReuseCheckpoint()
    {
        var a=Fixture();var proof=V8McpLogic.BuildInstalledPublicBuildOffloadProof(Tenant,Key,a,Now);
        var first=PublicResourceOffloadRuntime.InstalledPublicBuildSnapshot(Tenant,Key,proof,new string('a',64));
        a["Files"]![0]!["UpdateTime"]="reinstalled";
        Assert.Throws<InvalidOperationException>(()=>V8McpLogic.BuildInstalledPublicBuildOffloadProof(Tenant,Key,a,Now));
        Checkpoint(a);
        var next=PublicResourceOffloadRuntime.InstalledPublicBuildSnapshot(Tenant,Key,V8McpLogic.BuildInstalledPublicBuildOffloadProof(Tenant,Key,a,Now),new string('a',64));
        Assert.NotEqual(first.Value<string>("SourceRevision"),next.Value<string>("SourceRevision"));
    }

    [Theory]
    [InlineData("wrongTenant")][InlineData("wrongApp")][InlineData("privateObject")]
    [InlineData("duplicatePath")][InlineData("invalidHash")][InlineData("tooLarge")]
    public void CoreRejectsUnboundOrMalformedNativeProof(string fault)
    {
        var p=V8McpLogic.BuildInstalledPublicBuildOffloadProof(Tenant,Key,Fixture(),Now);var a=(JObject)p["Assets"]![0]!;
        switch(fault){case "wrongTenant":p["SourceTenant"]="other";break;case "wrongApp":p["AppKey"]="other";break;
            case "privateObject":a["ObjectKey"]="private/source.js";break;case "duplicatePath":p["Assets"]![1]=a.DeepClone();break;
            case "invalidHash":a["Sha256"]="x";break;case "tooLarge":a["Size"]=3L*1024*1024*1024;break;}
        Assert.Throws<InvalidOperationException>(()=>PublicResourceOffloadRuntime.InstalledPublicBuildSnapshot(Tenant,Key,p,new string('a',64)));
    }

    [Fact]
    public void MissingReadyOrUnhealthyReplicaFallsBack()
    {
        var p=V8McpLogic.BuildInstalledPublicBuildOffloadProof(Tenant,Key,Fixture(),Now);
        var s=PublicResourceOffloadRuntime.InstalledPublicBuildSnapshot(Tenant,Key,p,new string('a',64));
        var a=(JObject)s["Assets"]![0]!;var current=new JObject{["Hash"]=a["Sha256"],["Size"]=a["Size"]};
        Assert.False(PublicResourceOffloadRuntime.ReadyAssetMatches(null,new string('b',64),Version,a.Value<string>("Path"),current,Now.ToUnixTimeSeconds()));
        s["Enabled"]=true;s["State"]="Copying";s["TargetConfigHash"]=new string('b',64);s["HealthValidUntilUtc"]=Now.AddMinutes(5).ToUnixTimeSeconds();
        Assert.False(PublicResourceOffloadRuntime.ReadyAssetMatches(s,new string('b',64),Version,a.Value<string>("Path"),current,Now.ToUnixTimeSeconds()));
        s["State"]="Ready";Assert.True(PublicResourceOffloadRuntime.ReadyAssetMatches(s,new string('b',64),Version,a.Value<string>("Path"),current,Now.ToUnixTimeSeconds()));
        s["HealthValidUntilUtc"]=0;Assert.False(PublicResourceOffloadRuntime.ReadyAssetMatches(s,new string('b',64),Version,a.Value<string>("Path"),current,Now.ToUnixTimeSeconds()));
    }

    [Theory]
    [InlineData("valid")][InlineData("aclRevoked")][InlineData("sourceVersionChanged")]
    [InlineData("sourceBucketChanged")][InlineData("sourceSizeChanged")][InlineData("sourceKeyChanged")]
    [InlineData("otherRun")][InlineData("otherTarget")][InlineData("otherConfig")]
    [InlineData("hashMismatch")][InlineData("incomplete")][InlineData("missingReceipt")]
    public void CurrentAclAndExactRunReplicaReceiptAreRequired(string fault)
    {
        var p=V8McpLogic.BuildInstalledPublicBuildOffloadProof(Tenant,Key,Fixture(),Now);
        var s=PublicResourceOffloadRuntime.InstalledPublicBuildSnapshot(Tenant,Key,p,new string('a',64));
        s["RunId"]="run";s["TargetPrefix"]="_microi-hotspot/public/v2/demo/run/";
        var a=(JObject)s["Assets"]![0]!;
        var current=new PublicSourceObjectDescriptor{ObjectKey=a.Value<string>("ObjectKey"),Size=a.Value<long>("Size"),
            StorageBindingHash=new string('a',64),SourceVersion="provider-version",PublicReadVerified=true};
        var receipt=new JObject{["Complete"]=true,["RunId"]="run",["TargetConfigHash"]=new string('b',64),
            ["TargetKey"]=s.Value<string>("TargetPrefix")+a.Value<string>("Path"),["VerifiedSha256"]=a["Sha256"],
            ["VerifiedSize"]=a["Size"],["SourceDescriptor"]=JObject.FromObject(current)};
        switch(fault){case "aclRevoked":current.PublicReadVerified=false;break;case "sourceVersionChanged":current.SourceVersion="other";break;
            case "sourceBucketChanged":current.StorageBindingHash=new string('c',64);break;case "sourceSizeChanged":current.Size++;break;
            case "sourceKeyChanged":current.ObjectKey="other";break;case "otherRun":receipt["RunId"]="other";break;
            case "otherTarget":receipt["TargetKey"]="other";break;case "otherConfig":receipt["TargetConfigHash"]=new string('d',64);break;
            case "hashMismatch":receipt["VerifiedSha256"]=new string('e',64);break;case "incomplete":receipt["Complete"]=false;break;
            case "missingReceipt":receipt=null;break;}
        if(fault=="valid")PublicResourceOffloadRuntime.ValidateInstalledPublicBuildReplicaMember(s,a,receipt,current,new string('b',64));
        else Assert.Throws<InvalidOperationException>(()=>PublicResourceOffloadRuntime.ValidateInstalledPublicBuildReplicaMember(s,a,receipt,current,new string('b',64)));
    }

    [Theory]
    [InlineData("Ready", "valid")][InlineData("Ready", "authorityChanged")]
    [InlineData("Ready", "bindingChanged")][InlineData("Ready", "aclRevoked")]
    [InlineData("Health", "valid")][InlineData("Health", "authorityChanged")]
    [InlineData("Health", "bindingChanged")][InlineData("Health", "aclRevoked")]
    public async Task LastDeliveryResponseCannotAuthorizeChangedSource(string phase, string fault)
    {
        var proof=V8McpLogic.BuildInstalledPublicBuildOffloadProof(Tenant,Key,Fixture(),Now);
        var state=PublicResourceOffloadRuntime.InstalledPublicBuildSnapshot(Tenant,Key,proof,new string('a',64));
        state["RunId"]="run";state["TargetPrefix"]="_microi-hotspot/public/v2/demo/run/";
        state["State"]=phase=="Ready"?"Copying":"Ready";state["HealthValidUntilUtc"]=0;
        var before=state.ToString(Formatting.None);var currentSource=(JObject)state.DeepClone();
        var asset=(JObject)state["Assets"]![0]!;
        var descriptor=new PublicSourceObjectDescriptor{ObjectKey=asset.Value<string>("ObjectKey"),Size=asset.Value<long>("Size"),
            StorageBindingHash=new string('a',64),SourceVersion="current",PublicReadVerified=true};
        var progress=new JObject{["Complete"]=true,["RunId"]="run",["TargetConfigHash"]=new string('b',64),
            ["TargetKey"]=state.Value<string>("TargetPrefix")+asset.Value<string>("Path"),["VerifiedSha256"]=asset["Sha256"],
            ["VerifiedSize"]=asset["Size"],["SourceDescriptor"]=JObject.FromObject(descriptor)};
        var order=new List<string>();var committed=false;
        var operation=PublicResourceOffloadRuntime.CompletePublicBuildDeliveryAsync(state,
            _=>{order.Add("lastNasResponse");if(fault=="authorityChanged")currentSource["SourceRevision"]=new string('f',64);
                if(fault=="bindingChanged")currentSource["ConfiguredSourceBinding"]=new string('f',64);
                if(fault=="aclRevoked")descriptor.PublicReadVerified=false;return Task.CompletedTask;},
            _=>{order.Add("currentAuthority");return Task.FromResult(currentSource);},
            _=>{order.Add("currentAcl");PublicResourceOffloadRuntime.ValidateInstalledPublicBuildReplicaMember(state,asset,progress,descriptor,new string('b',64));return Task.CompletedTask;},
            ()=>{order.Add("lease");return Task.CompletedTask;},
            ()=>{order.Add("commit");committed=true;state["State"]="Ready";state["HealthValidUntilUtc"]=Now.AddMinutes(5).ToUnixTimeSeconds();return Task.CompletedTask;},
            CancellationToken.None);
        if(fault=="valid"){
            await operation;Assert.True(committed);
            Assert.Equal(new[]{"lastNasResponse","currentAuthority","currentAcl","lease","commit"},order);
        }else{
            await Assert.ThrowsAsync<InvalidOperationException>(()=>operation);Assert.False(committed);
            Assert.DoesNotContain("lease",order);Assert.DoesNotContain("commit",order);
            Assert.Equal(before,state.ToString(Formatting.None));
        }
    }

    [Fact]
    public async Task RouteBudgetStopsWaitingAndPreventsSubsequentProviderReads()
    {
        using var deadline=new CancellationTokenSource();
        var entered=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var firstSql=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var exited=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var nextReads=0;
        var operation=PublicResourceOffloadRuntime.ReadPublicBuildAuthorityWithinBudgetAsync(async token=>{
            entered.SetResult(true);
            try{await firstSql.Task;token.ThrowIfCancellationRequested();Interlocked.Increment(ref nextReads);return new JObject();}
            finally{exited.SetResult(true);}
        },deadline.Token);
        try{
            await entered.Task.WaitAsync(TimeSpan.FromSeconds(1));deadline.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(()=>operation.WaitAsync(TimeSpan.FromSeconds(1)));
            Assert.False(exited.Task.IsCompleted);Assert.Equal(0,nextReads);
        }finally{firstSql.TrySetResult(true);await exited.Task.WaitAsync(TimeSpan.FromSeconds(1));}
        Assert.Equal(0,nextReads);
    }

    private static JObject Fixture()
    {
        var root=Tenant+"/micro-app/"+Key+"/"+Version+"/";var assets=new JArray();var files=new JArray();
        foreach(var path in new[]{"assets/main.css","assets/main.js","index.html"}){
            var bytes=Encoding.UTF8.GetBytes(path);var hash=Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
            assets.Add(new JObject{["Path"]=path,["HdfsPath"]=root+path,["Hash"]=hash,["Size"]=bytes.Length});
            files.Add(new JObject{["Id"]=path,["AppId"]="app",["FilePath"]="dist/"+path,["HdfsPath"]=root+path,["PublishHdfsPath"]=root+path,["ContentHash"]=hash,["Size"]=bytes.Length,["StorageScope"]="PrivateSource+PublicBuild",["IsDeleted"]=0,["IsDirectory"]=0});}
        var manifest=new JObject{["MsKey"]=Key,["BuildVersion"]=Version,["EntryPath"]="index.html",["StorageMode"]="file",["Assets"]=assets.DeepClone()};
        var result=new JObject{
            ["Application"]=new JObject{["Id"]="app",["AppKey"]=Key,["AppVersion"]=Version,["ApplicationType"]="MicroService",["Status"]="Published",["BuildStatus"]="Success",["PublishState"]="LegacyUnverified",["PublishProtocolVersion"]=2,["PublicPublishPath"]=root},
            ["Versions"]=new JArray(new JObject{["Id"]="version",["AppId"]="app",["VersionNo"]=Version,["Status"]="Published",["PublishState"]="LegacyUnverified",["PublishProtocolVersion"]=2,["PublishPath"]=root,["BuildLog"]="",["FileCount"]=3}),
            ["Services"]=new JArray(new JObject{["Id"]="service",["MsKey"]=Key,["MsUrl"]="/micro-app/"+Tenant+"/"+Key+"/index.html",["BuildVersion"]=Version,["StorageMode"]="file",["IsEnable"]=1,["EntryPath"]="index.html",["AssetCount"]=3,["AssetsJson"]=assets.ToString(Formatting.None),["AssetManifestJson"]=manifest.ToString(Formatting.None)}),["Files"]=files};
        Checkpoint(result);return result;
    }
    private static void Checkpoint(JObject a)=>a["Versions"]![0]!["BuildLog"]=new JObject{["Contract"]="InstalledAliasReconciliation/1",["Checkpoint"]=new JObject{
        ["AuthorityHash"]=V8McpLogic.ComputeInstalledApplicationAliasAuthorityHash(Tenant,a),["Status"]="Verified",["StablePasses"]=3,["Attempt"]=0,
        ["UpdatedAtUtc"]=Now.AddMinutes(-5).ToString("O"),["NextCheckAtUtc"]=Now.AddHours(23).ToString("O")}}.ToString(Formatting.None);
}
