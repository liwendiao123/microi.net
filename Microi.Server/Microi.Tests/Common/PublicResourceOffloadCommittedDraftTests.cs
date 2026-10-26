using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class PublicResourceOffloadCommittedDraftTests
{
    private static (JObject App, JObject Version) Fixture(string type = "MicroService")
    {
        var sha = new string('b', 64);
        var hash = PublicResourceOffloadProtocol.Digest("asset.png\t" + sha + "\t12");
        var app = new JObject { ["Id"]="app", ["AppKey"]="Mixed-App", ["ApplicationType"]=type,
            ["Status"]="Published", ["BuildStatus"]="Changed", ["IsPublic"]=1, ["PublishProtocolVersion"]=3,
            ["PublishState"]="Completed", ["PublishFence"]=25, ["CommittedPublishVersionId"]="version", ["CommittedRuntimeManifestHash"]=hash };
        var version = new JObject { ["Id"]="version", ["AppId"]="app", ["PublishProtocolVersion"]=3,
            ["PublishState"]="Completed", ["FencingToken"]=25, ["VersionNo"]="v2.0.31", ["RequestFingerprint"]=new string('a',64),
            ["ReleasePrefix"]="microi/application-assets/v3/tenants/tenant/kinds/runtime/apps/Mixed-App/releases/v2.0.31/requests/"+new string('a',64),
            ["RuntimeManifestHash"]=hash,
            ["AssetManifestJson"]=new JArray(new JObject { ["Path"]="asset.png", ["Sha256"]=sha, ["Size"]=12 }).ToString() };
        return (app, version);
    }

    [Theory]
    [InlineData("MicroService")]
    [InlineData("Web")]
    [InlineData("UniApp")]
    public void ChangedRequiresCompleteCurrentCommitAndPreservesInput(string type)
    {
        var f=Fixture(type); var before=f.App.ToString()+f.Version.ToString();
        var proof=PublicResourceOffloadRuntime.ValidatePublicBuildAuthority("TENANT","Mixed-App",f.App,f.Version);
        Assert.Single(proof);
        Assert.Equal(f.Version.Value<string>("ReleasePrefix")+"/assets/asset.png",proof[0].Value<string>("ObjectKey"));
        Assert.Equal(before,f.App.ToString()+f.Version.ToString());
        if(type!="MicroService")
            Assert.Equal("v2.0.31",PublicResourceOffloadRuntime.BuildCommittedPublicWebManifest("tenant","Mixed-App",f.App,f.Version).Value<string>("BuildVersion"));
    }

    [Theory]
    [InlineData("Failed")]
    [InlineData("Building")]
    [InlineData("")]
    public void OtherDraftStatesDoNotInheritCommittedAuthority(string state)
    {
        var f=Fixture();f.App["BuildStatus"]=state;
        Assert.Throws<InvalidOperationException>(()=>PublicResourceOffloadRuntime.ValidatePublicBuildAuthority("tenant","Mixed-App",f.App,f.Version));
    }

    [Theory]
    [InlineData("IsPublic","0")]
    [InlineData("IsDeleted","1")]
    [InlineData("IsDeleted","2")]
    [InlineData("IsDeleted","-1")]
    [InlineData("Status","\"Draft\"")]
    [InlineData("PublishProtocolVersion","2")]
    [InlineData("PublishState","\"ProjectionPending\"")]
    [InlineData("CommittedPublishVersionId","\"other\"")]
    [InlineData("PublishFence","0")]
    [InlineData("PublishFence","26")]
    public void ChangedDoesNotRelaxCurrentApplicationAuthority(string field,string json)
    {
        var f=Fixture();f.App[field]=JToken.Parse(json);
        Assert.Throws<InvalidOperationException>(()=>PublicResourceOffloadRuntime.ValidatePublicBuildAuthority("tenant","Mixed-App",f.App,f.Version));
    }

    [Theory]
    [InlineData("AppId","\"other-app\"")]
    [InlineData("IsDeleted","1")]
    [InlineData("IsDeleted","2")]
    [InlineData("IsDeleted","-1")]
    [InlineData("PublishProtocolVersion","2")]
    [InlineData("PublishState","\"PointerCommitted\"")]
    [InlineData("FencingToken","24")]
    [InlineData("ReleasePrefix","\"other/source\"")]
    [InlineData("AssetManifestJson","\"[]\"")]
    [InlineData("RuntimeManifestHash","\"invalid\"")]
    public void ChangedDoesNotRelaxVersionOrManifestAuthority(string field,string json)
    {
        var f=Fixture();f.Version[field]=JToken.Parse(json);
        Assert.Throws<InvalidOperationException>(()=>PublicResourceOffloadRuntime.ValidatePublicBuildAuthority("tenant","Mixed-App",f.App,f.Version));
    }

    [Theory]
    [InlineData("null")]
    [InlineData("0")]
    public void ChangedAcceptsOnlySqlCompatibleUndeletedValues(string json)
    {
        var f=Fixture("Web");f.App["IsDeleted"]=JToken.Parse(json);f.Version["IsDeleted"]=JToken.Parse(json);
        Assert.Single(PublicResourceOffloadRuntime.ValidatePublicBuildAuthority("tenant","Mixed-App",f.App,f.Version));
        Assert.Equal("v2.0.31",PublicResourceOffloadRuntime.BuildCommittedPublicWebManifest("tenant","Mixed-App",f.App,f.Version).Value<string>("BuildVersion"));
    }

    [Fact]
    public void LegacyChangedFailsWhileSuccessKeepsExistingChecks()
    {
        var f=Fixture();f.App["CommittedPublishVersionId"]=null;f.App["PublishProtocolVersion"]=2;
        Assert.Throws<InvalidOperationException>(()=>PublicResourceOffloadRuntime.ValidatePublicBuildAuthority("tenant","Mixed-App",f.App,null));
        f.App["BuildStatus"]="Success";
        Assert.Null(PublicResourceOffloadRuntime.ValidatePublicBuildAuthority("tenant","Mixed-App",f.App,null));
    }
}
