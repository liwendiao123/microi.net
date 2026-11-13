using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class SaasVideoFlowConfigurationTests
{
    private static JObject Row() => JObject.Parse("""
      {"Id":"row","OsClient":"main","OsClientType":"Product","OsClientNetwork":"Internal",
       "AiVideoFlowEnabled":1,"AiVideoFlowServiceUrl":"http://videoflow:3016",
       "AiVideoFlowSharedSecret":"fixture-secret-private-12345678901234567890","AiVideoFlowTimeoutSeconds":120,
       "AiVideoFlowAllowedOrigins":"[\"https://portal.example.test:61698\"]","AiVideoFlowModelId":"model-1"}
      """);

    [Fact]
    public void PatchPreservesOmittedSecretAndOriginalRow()
    {
        var row = Row(); var copy = V8McpLogic.ApplySaasVideoFlowPatch(row, new JObject { ["timeoutSeconds"] = 180 });
        Assert.Equal(row.Value<string>("AiVideoFlowSharedSecret"), copy.Value<string>("AiVideoFlowSharedSecret"));
        Assert.Equal(120, row.Value<int>("AiVideoFlowTimeoutSeconds"));
        Assert.Equal(180, copy.Value<int>("AiVideoFlowTimeoutSeconds"));
    }

    [Theory]
    [InlineData("{\"OsClient\":\"other\"}")]
    [InlineData("{\"sharedSecret\":null}")]
    [InlineData("{\"sharedSecret\":\"short\"}")]
    [InlineData("{\"enabled\":1}")]
    [InlineData("{\"timeoutSeconds\":601}")]
    [InlineData("{\"timeoutSeconds\":4}")]
    [InlineData("{\"serviceUrl\":\"https://user:private@service.test\"}")]
    [InlineData("{\"serviceUrl\":\"https://service.test/path\"}")]
    [InlineData("{\"serviceUrl\":\"https://service.test?token=x\"}")]
    [InlineData("{\"serviceUrl\":\"file:///tmp/a\"}")]
    [InlineData("{\"allowedOrigins\":[\"http://portal.example.test\"]}")]
    [InlineData("{\"allowedOrigins\":[\"https://portal.example.test/path\"]}")]
    [InlineData("{\"allowedOrigins\":[\"https://portal.example.test/\"]}")]
    [InlineData("{\"allowedOrigins\":[]}")]
    [InlineData("{\"allowedOrigins\":\"https://portal.example.test\"}")]
    public void InvalidPatchesFailClosed(string patch) => Assert.Throws<ArgumentException>(() =>
        V8McpLogic.ApplySaasVideoFlowPatch(Row(), JObject.Parse(patch)));

    [Fact]
    public void DisableCanRepairIncompleteHistoricalConfigurationWithoutClearingSecret()
    {
        var row = Row(); row["AiVideoFlowServiceUrl"] = null; row["AiVideoFlowAllowedOrigins"] = null;
        var copy = V8McpLogic.ApplySaasVideoFlowPatch(row, new JObject { ["enabled"] = false });
        Assert.Equal(0, copy.Value<int>("AiVideoFlowEnabled"));
        Assert.Equal(row["AiVideoFlowSharedSecret"], copy["AiVideoFlowSharedSecret"]);
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplySaasVideoFlowPatch(copy, new JObject { ["enabled"] = true }));
    }

    [Theory]
    [InlineData(32)]
    [InlineData(256)]
    public void SharedSecretBoundariesMatchVideoFlowServer(int length)
    {
        var value = new string('s', length);
        var patched = V8McpLogic.ApplySaasVideoFlowPatch(Row(), new JObject { ["sharedSecret"] = value });
        Assert.Equal(value, patched.Value<string>("AiVideoFlowSharedSecret"));
    }

    [Theory]
    [InlineData(31)]
    [InlineData(257)]
    public void SharedSecretOutsideServerLimitsIsRejectedBeforeSaving(int length)
    {
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplySaasVideoFlowPatch(Row(),
            new JObject { ["sharedSecret"] = new string('s', length) }));
        var legacy = Row(); legacy["AiVideoFlowEnabled"] = 0; legacy["AiVideoFlowSharedSecret"] = new string('s', length);
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplySaasVideoFlowPatch(legacy, new JObject { ["enabled"] = true }));
    }

    [Fact]
    public void RevisionBindsSecretAllConfigurationAndExactCoordinateWithoutRevealingValues()
    {
        var row = Row(); var key = "fixture-revision-signing-key";
        var revision = V8McpLogic.SaasVideoFlowRevision(row, key);
        Assert.Matches("^[a-f0-9]{64}$", revision);
        foreach (var name in new[] { "Id", "OsClient", "OsClientType", "OsClientNetwork", "AiVideoFlowSharedSecret",
                     "AiVideoFlowServiceUrl", "AiVideoFlowAllowedOrigins", "AiVideoFlowTimeoutSeconds", "AiVideoFlowModelId", "AiVideoFlowEnabled" })
        {
            var changed = (JObject)row.DeepClone(); changed[name] = "changed";
            Assert.NotEqual(revision, V8McpLogic.SaasVideoFlowRevision(changed, key));
        }
        var request = new JObject { ["ExpectedRevision"] = revision, ["ConfirmExecution"] = "SAVE_VIDEOFLOW:main:" + revision };
        Assert.True(V8McpLogic.SaasVideoFlowMatchesRevision(request, row, revision));
        request["ExpectedRevision"] = new string('a', 64);
        Assert.False(V8McpLogic.SaasVideoFlowMatchesRevision(request, row, revision));
    }

    [Fact]
    public void SafeProjectionNeverEchoesSecretOrCredentialBearingUrl()
    {
        var row = Row(); row["AiVideoFlowServiceUrl"] = "https://user:fixture-secret@service.test";
        var data = V8McpLogic.SaasVideoFlowProjection(row, new string('a', 64));
        Assert.True(data.Value<bool>("HasSharedSecret")); Assert.False(data.Value<bool>("SecretValuesReturned"));
        Assert.Equal(JTokenType.Null, data["ServiceUrl"]!.Type);
        Assert.DoesNotContain("fixture-secret", data.ToString()); Assert.Null(data["AiVideoFlowSharedSecret"]);
    }

    [Fact]
    public async Task AnonymousAndAccessKeyAreRejectedBeforeDatabaseOrNetwork()
    {
        var anonymous = await V8McpLogic.ManageSaasVideoFlow(new JObject { ["Action"] = "Inspect" }, null, CancellationToken.None);
        Assert.Equal(0, anonymous.Code); Assert.Null(anonymous.Data);
        var accessKey = new CurrentToken { OsClient = "main", CurrentUser = new JObject { ["Id"] = "admin", ["Level"] = 9999,
            ["_AccessKeySession"] = true } };
        var rejected = await V8McpLogic.ManageSaasVideoFlow(new JObject { ["Action"] = "Inspect" }, accessKey, CancellationToken.None);
        Assert.Equal(0, rejected.Code); Assert.Null(rejected.Data);
    }

    [Fact]
    public void OrdinarySaasReadsAndWritesCannotRevealOrReplaceBridgeSecretAndDestination()
    {
        var original = Row(); var notSaved = new List<string>();
        var projected = TenantConfigurationSecurity.ProjectSigningKeyForFormRead(original, "sys_osclients", notSaved);
        Assert.Null(projected["AiVideoFlowSharedSecret"]); Assert.Null(projected["AuthSecret"]);
        Assert.Contains("AiVideoFlowSharedSecret", notSaved);
        Assert.NotNull(original["AiVideoFlowSharedSecret"]);
        var param = new DiyTableRowParam { _RowModel = (JObject)original.DeepClone() };
        Assert.True(TenantConfigurationSecurity.ProtectStableSigningKeyWrite(param, "sys_osclients"));
        foreach (var field in new[] { "AiVideoFlowSharedSecret", "AiVideoFlowServiceUrl", "AiVideoFlowEnabled" })
        { Assert.Null(param._RowModel[field]); Assert.Contains(field, param._NotSaveField); }
    }
}
