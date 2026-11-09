using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class SmsCredentialCopyTests
{
    [Fact]
    public void SourceAlwaysUsesOneCompletePairAndNeverMixesCredentialSources()
    {
        var legacy=new JObject{["AliSmsAccessKeyId"]="legacy-id",["AliSmsAccessKeySecret"]="legacy-secret"};
        var values=new Dictionary<string,string>{{V8McpLogic.SmsCredentialKeys[0],"private-id"}};
        Assert.Equal(new[]{"legacy-id","legacy-secret"},V8McpLogic.SelectSmsCredentialPair(values,legacy));
        Assert.Null(V8McpLogic.SelectSmsCredentialPair(values,new JObject()));
        values[V8McpLogic.SmsCredentialKeys[1]]="private-secret";
        Assert.Equal(new[]{"private-id","private-secret"},V8McpLogic.SelectSmsCredentialPair(values,legacy));
    }
    [Fact]
    public void RevisionBindsSourceTargetCredentialPairAndTargetCipherState()
    {
        var pair=new[]{"fixture-id","fixture-secret"};var rows=new[]{new JObject{["ConfigKey"]=V8McpLogic.SmsCredentialKeys[0],["SecretCipher"]="old-cipher"}};
        string Rev(string source="main",string target="child",string[]? p=null,IEnumerable<JObject>? r=null)=>V8McpLogic.SmsCopyRevision(source,target,p??pair,r??rows,"fixture-signing-key-long-enough");
        var original=Rev();Assert.Equal(original,Rev());Assert.Matches("^[a-f0-9]{64}$",original);
        Assert.NotEqual(original,Rev(source:"other"));Assert.NotEqual(original,Rev(target:"other"));
        Assert.NotEqual(original,Rev(p:new[]{"fixture-id","changed-secret"}));Assert.NotEqual(original,Rev(r:Array.Empty<JObject>()));
    }
    [Fact]
    public void ProjectionContainsOnlyStatusNeverPlaintextOrCiphertext()
    {
        var row=new JObject{["ConfigKey"]=V8McpLogic.SmsCredentialKeys[1],["SecretCipher"]="fixture-cipher"};
        var projection=V8McpLogic.SmsCopyProjection("child",new string('a',64),new[]{"fixture-id","fixture-secret"},new[]{row});
        Assert.DoesNotContain("fixture",projection.ToString());Assert.True(projection.Value<bool>("SourceHasCredentialPair"));
        Assert.True(projection.Value<bool>("TargetHasSecret"));Assert.False(projection.Value<bool>("SecretValuesReturned"));
    }
    [Fact]
    public void ConcurrentMissingRowsUseStableTenantAndKeyScopedPrimaryKeys()
    {
        var id=V8McpLogic.SmsSettingStableId("child",V8McpLogic.SmsCredentialKeys[0]);
        Assert.Equal(id,V8McpLogic.SmsSettingStableId("child",V8McpLogic.SmsCredentialKeys[0]));Assert.Matches("^[a-f0-9]{32}$",id);
        Assert.NotEqual(id,V8McpLogic.SmsSettingStableId("other",V8McpLogic.SmsCredentialKeys[0]));
        Assert.NotEqual(id,V8McpLogic.SmsSettingStableId("child",V8McpLogic.SmsCredentialKeys[1]));
    }
    [Fact]
    public void MissingIdentityCannotInspectOrCopy()
    {
        foreach(var action in new[]{"Inspect","Copy"})Assert.NotEqual(1,V8McpLogic.CopyMainTenantSmsCredentials(new JObject{["Action"]=action,["TargetOsClient"]="child"},null!,CancellationToken.None).Code);
    }

    [Theory]
    [InlineData(0,0,true)]
    [InlineData(1,0,true)]
    [InlineData(9999,0,false)]
    [InlineData(10,0,false)]
    [InlineData(0,1,false)]
    public void SmsRegistrationCannotGrantElevatedOrDeletedRoles(int level,int deleted,bool expected)
    {
        Assert.Equal(expected,V8Method.IsSmsRegistrationRoleAllowed(new SysRole{Id="fixture-role",Level=level,IsDeleted=deleted}));
        Assert.False(V8Method.IsSmsRegistrationRoleAllowed(null!));
    }

    [Theory]
    [InlineData("123456",true)]
    [InlineData("Allow",false)]
    [InlineData("1234",false)]
    [InlineData("1234567",false)]
    [InlineData("１２３４５６",false)]
    [InlineData("",false)]
    public void SmsLoginRequiresARealSixDigitCode(string code,bool expected) => Assert.Equal(expected,V8Method.IsPlatformSmsCodeFormat(code));
}
