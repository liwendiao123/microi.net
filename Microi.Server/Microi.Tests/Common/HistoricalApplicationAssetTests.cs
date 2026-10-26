using System;
using System.IO;
using System.Linq;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common
{
    public class HistoricalApplicationAssetTests
    {
        private static readonly string[] Files={"Microi-Agent-1.4.2-windows-x64-setup.exe","Microi-Agent-1.3.6-mac-universal.dmg","Microi-Agent-1.3.4-mac-universal.zip"};
        private static JObject Fixture()
        {
            for(var dir=new DirectoryInfo(AppContext.BaseDirectory);dir!=null;dir=dir.Parent)
                foreach(var relative in new[]{"HistoricalArchiveAuthority.json","Common/Fixtures/HistoricalArchiveAuthority.json","Microi.Server/Microi.Tests/Common/Fixtures/HistoricalArchiveAuthority.json"})
                {var path=Path.Combine(dir.FullName,relative);if(File.Exists(path))return JObject.Parse(File.ReadAllText(path));}
            throw new FileNotFoundException("Historical archive authority test fixture missing");
        }
        private static JObject Read(JObject data,int index=0)
        {
            var version=(JObject)data["Versions"][index];
            return HistoricalApplicationAssetProtocol.Snapshot("iTdos","microi-code-downloads",version.Value<string>("Id"),Files[index],(JObject)data["Application"],version);
        }
        [Theory] [InlineData(0,264631649L,"v1.4.3")] [InlineData(1,668734276L,"v1.3.6")] [InlineData(2,426242249L,"v1.3.4")]
        public void ActualHistoricalManifestAuthenticatesOnlyExactVersionPath(int index,long length,string version)
        {
            var data=Fixture();var current=data.SelectToken("Application.CommittedPublishVersionId").Value<string>();
            var actual=Read(data,index);Assert.Equal(length,actual.Value<long>("Size"));Assert.Equal(version,actual.Value<string>("VersionNo"));
            Assert.NotEqual(current,actual.Value<string>("VersionId"));Assert.EndsWith("/assets/"+Files[index],actual.Value<string>("ObjectKey"));
            Assert.Equal(current,data.SelectToken("Application.CommittedPublishVersionId").Value<string>());
        }
        [Theory] [InlineData("IsPublic",0)] [InlineData("IsDeleted",1)]
        public void PrivateOrDeletedApplicationCannotExposeHistory(string field,int value)
        {var data=Fixture();data["Application"][field]=value;Assert.Throws<InvalidOperationException>(()=>Read(data));}
        [Theory] [InlineData("ApplicationType","MicroService")] [InlineData("Status","Draft")] [InlineData("AppKey","other-app")]
        public void ChangedApplicationAuthorityRefuses(string field,string value)
        {var data=Fixture();data["Application"][field]=value;Assert.Throws<InvalidOperationException>(()=>Read(data));}
        [Theory] [InlineData("Building")] [InlineData("Failed")]
        public void NewBuildDoesNotRewriteAnAlreadyCommittedHistoricalVersion(string status)
        {var data=Fixture();data["Application"]["BuildStatus"]=status;Assert.Equal("v1.4.3",Read(data).Value<string>("VersionNo"));}
        [Theory] [InlineData("AppId","other-app-id")] [InlineData("PublishState","Failed")] [InlineData("ReleasePrefix","itdos/private/asset")]
        [InlineData("RuntimeManifestHash","aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")]
        public void ChangedHistoricalRowRefuses(string field,string value)
        {var data=Fixture();data["Versions"][0][field]=value;Assert.Throws<InvalidOperationException>(()=>Read(data));}
        [Fact] public void AnyManifestEntryTamperInvalidatesTheSelectedInstaller()
        {
            var data=Fixture();var manifest=JArray.Parse(data["Versions"][0].Value<string>("AssetManifestJson"));manifest[1]["Size"]=1;
            data["Versions"][0]["AssetManifestJson"]=manifest.ToString();Assert.Throws<InvalidOperationException>(()=>Read(data));
        }
        [Theory] [InlineData("../setup.exe")] [InlineData("setup.exe?url=x")] [InlineData("index.html")] [InlineData("setup.EXE/")] [InlineData("private/setup.exe")]
        public void DangerousOrExecutableDependencyPathsAreNotArchiveLeaves(string path)
        {Assert.Throws<InvalidOperationException>(()=>HistoricalApplicationAssetProtocol.Identity("iTdos","app","version",path));}
        [Fact] public void SourceObjectVersionAndBindingBothChangeTheRevision()
        {
            var snapshot=Read(Fixture());var d=new PublicSourceObjectDescriptor {ObjectKey=snapshot.Value<string>("ObjectKey"),Size=snapshot.Value<long>("Size"),PublicReadVerified=true,SourceVersion="one",StorageBindingHash="source"};
            var first=HistoricalApplicationAssetProtocol.Revision(snapshot,d,new string('a',64));d.SourceVersion="two";
            Assert.NotEqual(first,HistoricalApplicationAssetProtocol.Revision(snapshot,d,new string('a',64)));d.SourceVersion="one";
            Assert.NotEqual(first,HistoricalApplicationAssetProtocol.Revision(snapshot,d,new string('b',64)));d.PublicReadVerified=false;
            Assert.Throws<InvalidOperationException>(()=>HistoricalApplicationAssetProtocol.Revision(snapshot,d,new string('a',64)));
        }
        [Fact] public void SameFilenameInDifferentVersionHasIndependentIdentity()
        {Assert.NotEqual(HistoricalApplicationAssetProtocol.Id("iTdos","app","old","setup.exe"),HistoricalApplicationAssetProtocol.Id("iTdos","app","new","setup.exe"));}
        [Fact] public void ExplicitPauseExpiredHealthRevocationOrChangedBindingAlwaysSuppressesReady()
        {
            var state=new JObject{["State"]="Ready",["Enabled"]=true,["SourceRevision"]="s",["ConfiguredSourceBinding"]="c",["TargetConfigHash"]="t",["HealthValidUntilUtc"]=500};
            Assert.True(HistoricalApplicationAssetProtocol.Ready(state,"s","c","t",100));
            Assert.False(HistoricalApplicationAssetProtocol.Ready(state,"s","c","t",500));
            Assert.False(HistoricalApplicationAssetProtocol.Ready(state,"s2","c","t",100));
            Assert.False(HistoricalApplicationAssetProtocol.Ready(state,"s","c2","t",100));
            Assert.False(HistoricalApplicationAssetProtocol.Ready(state,"s","c","t2",100));
            state["Enabled"]=false;Assert.False(HistoricalApplicationAssetProtocol.Ready(state,"s","c","t",100));
            state["Enabled"]=true;state["RevocationPending"]=true;Assert.False(HistoricalApplicationAssetProtocol.Ready(state,"s","c","t",100));
        }
    }
}
