using System.Collections;
using System.Reflection;
using Microi.net;
using Newtonsoft.Json.Linq;
using StackExchange.Redis;

namespace Microi.Tests.Common;

public sealed class PublicResourceOffloadAuthoritySelectionTests
{
    private static (JObject App,JObject Version,JArray Stale) Fixture(string type="Web")
    {
        var app=new JObject{["Id"]="application",["AppKey"]="Camel-App",["ApplicationType"]=type,
            ["IsPublic"]=null,["Status"]="Published",["BuildStatus"]="Success",["PublishProtocolVersion"]=3,
            ["PublishState"]="Completed",["CommittedPublishVersionId"]="committed"};
        var version=new JObject{["Id"]="committed",["AppId"]="application",["VersionNo"]="v2.2.0",
            ["PublishProtocolVersion"]=3,["PublishState"]="Completed",["RequestFingerprint"]=new string('a',64),
            ["ReleasePrefix"]="microi/application-assets/v3/tenants/tenant/kinds/runtime/apps/Camel-App/releases/v2.2.0/requests/"+new string('a',64),
            ["AssetManifestJson"]=new JArray(new JObject{["Path"]="assets/game.zip",["Size"]=278657806L,["Sha256"]=new string('b',64)}).ToString()};
        return(app,version,new JArray(new JObject{["BuildVersion"]="v1.3.0",["StorageMode"]="file"}));
    }

    [Theory]
    [InlineData("Web",1)] [InlineData("Web",2)] [InlineData("UniApp",1)]
    public void CommittedApplicationTypeIgnoresStaleServiceRowsAndKeepsLargeArtifact(string type,int staleRows)
    {
        var f=Fixture(type);if(staleRows==2)f.Stale.Add(f.Stale[0].DeepClone());var before=f.Stale.ToString();
        var chosen=PublicResourceOffloadRuntime.SelectCurrentPublicRuntimeManifest("TENANT","camel-app",f.App,f.Version,f.Stale);
        Assert.Equal("v2.2.0",chosen.Value<string>("BuildVersion"));
        var asset=JObject.Parse(chosen.Value<string>("AssetManifestJson")!)["Assets"]![0]!;
        Assert.Equal(278657806L,asset.Value<long>("Size"));
        Assert.Contains("/apps/Camel-App/",asset.Value<string>("FilePathName"));
        Assert.Equal(before,f.Stale.ToString());
    }

    [Theory]
    [InlineData("IsPublic","0")] [InlineData("PublishState","\"ProjectionPending\"")]
    [InlineData("CommittedPublishVersionId","\"other\"")]
    public void WebAuthorityFailureCannotFallBackToStalePublicService(string field,string value)
    {
        var f=Fixture();f.App[field]=JToken.Parse(value);
        Assert.Throws<InvalidOperationException>(()=>PublicResourceOffloadRuntime.SelectCurrentPublicRuntimeManifest("tenant","Camel-App",f.App,f.Version,f.Stale));
    }

    [Fact]
    public void MicroserviceRetainsUniqueEnabledServiceAuthority()
    {
        var f=Fixture("MicroService");
        Assert.Same(f.Stale[0],PublicResourceOffloadRuntime.SelectCurrentPublicRuntimeManifest("tenant","Camel-App",f.App,f.Version,f.Stale));
        f.Stale.Add(f.Stale[0].DeepClone());
        Assert.Throws<InvalidOperationException>(()=>PublicResourceOffloadRuntime.SelectCurrentPublicRuntimeManifest("tenant","Camel-App",f.App,f.Version,f.Stale));
    }

    [Fact]
    public void LegacyMicroserviceAppIdLookupDoesNotRequireNewAppKey()
    {
        var f=Fixture("MicroService");f.App["AppKey"]=null;
        Assert.Equal("legacy-app-id",PublicResourceOffloadRuntime.CurrentPublicApplicationLookupKey(f.App,"legacy-app-id"));
        f.App["AppKey"]="other-modern-key";
        Assert.Equal("legacy-app-id",PublicResourceOffloadRuntime.CurrentPublicApplicationLookupKey(f.App,"legacy-app-id"));
        f.App["ApplicationType"]="Web";
        Assert.Equal("other-modern-key",PublicResourceOffloadRuntime.CurrentPublicApplicationLookupKey(f.App,"OTHER-MODERN-KEY"));
        f.App["AppKey"]=null;
        Assert.Throws<InvalidOperationException>(()=>PublicResourceOffloadRuntime.CurrentPublicApplicationLookupKey(f.App,"legacy-app-id"));
    }

    [Fact]
    public void ExistingMixedCaseIndexDeduplicatesByActualStateIdentityWithoutDeletingMembers()
    {
        var runtime=typeof(PublicResourceOffloadRuntime);
        var bindingType=runtime.GetNestedType("Binding",BindingFlags.NonPublic)!;
        var binding=Activator.CreateInstance(bindingType,true)!;
        bindingType.GetField("Owner",BindingFlags.NonPublic|BindingFlags.Instance)!.SetValue(binding,"iTdos");
        var members=new RedisValue[]{"iTdos|Camel-App","itdos|camel-app","ITDOS|CAMEL-APP","itdos|another","bad|../path"};
        var method=runtime.GetMethod("UniqueGroups",BindingFlags.NonPublic|BindingFlags.Static)!;
        var unique=((IEnumerable)method.Invoke(null,new object[]{binding,members})!).Cast<object>().ToArray();
        Assert.Equal(2,unique.Length);Assert.Equal(5,members.Length);
        Assert.Equal(("itdos","camel-app"),unique[0]);
        var write=runtime.GetMethod("GroupIndexEntry",BindingFlags.NonPublic|BindingFlags.Static)!;
        Assert.Equal("itdos|camel-app",write.Invoke(null,new object[]{"iTdos","Camel-App"}));
    }
}
