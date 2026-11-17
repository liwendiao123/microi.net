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
    public void CpuConcurrencyIsBoundedAuditedAndLegacyMissingColumnCannotPretendToSave()
    {
        var legacy = Row();
        Assert.Equal(1, VideoFlowDirectorCpuPolicy.ReadConcurrency(legacy));
        Assert.False(V8McpLogic.SaasVideoFlowProjection(legacy, "revision").Value<bool>("CpuConcurrencySupported"));
        Assert.Throws<InvalidOperationException>(() => V8McpLogic.ApplySaasVideoFlowPatch(legacy,
            new JObject { ["cpuConcurrency"] = 2 }));
        var row = Row(); row[VideoFlowDirectorCpuPolicy.Field] = JValue.CreateNull();
        foreach (var limit in new[] { 1, 2, 4 })
        {
            var next = V8McpLogic.ApplySaasVideoFlowPatch(row, new JObject { ["cpuConcurrency"] = limit });
            Assert.Equal(limit, VideoFlowDirectorCpuPolicy.ReadConcurrency(next));
            Assert.Equal(limit, V8McpLogic.SaasVideoFlowProjection(next, "revision").Value<int>("CpuConcurrency"));
            Assert.True(V8McpLogic.SaasVideoFlowProjection(next, "revision").Value<bool>("CpuConcurrencySupported"));
            Assert.Equal(row["AiVideoFlowSharedSecret"], next["AiVideoFlowSharedSecret"]);
        }
        row[VideoFlowDirectorCpuPolicy.Field] = 2;
        Assert.Equal(2, V8McpLogic.ApplySaasVideoFlowPatch(row,
            new JObject { ["timeoutSeconds"] = 180 }).Value<int>(VideoFlowDirectorCpuPolicy.Field));
    }

    [Theory]
    [InlineData("0")]
    [InlineData("-1")]
    [InlineData("5")]
    [InlineData("2.5")]
    [InlineData("\"2\"")]
    [InlineData("true")]
    [InlineData("null")]
    public void CpuConcurrencyRejectsNonIntegerOrOutsideBudgetBeforeSaving(string input)
    {
        var row = Row(); row[VideoFlowDirectorCpuPolicy.Field] = 1;
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplySaasVideoFlowPatch(row,
            new JObject { ["cpuConcurrency"] = JToken.Parse(input) }));
    }

    [Fact]
    public void PatchPreservesOmittedSecretAndOriginalRow()
    {
        var row = Row(); var copy = V8McpLogic.ApplySaasVideoFlowPatch(row, new JObject { ["timeoutSeconds"] = 180 });
        Assert.Equal(row.Value<string>("AiVideoFlowSharedSecret"), copy.Value<string>("AiVideoFlowSharedSecret"));
        Assert.Equal(120, row.Value<int>("AiVideoFlowTimeoutSeconds"));
        Assert.Equal(180, copy.Value<int>("AiVideoFlowTimeoutSeconds"));
    }

    [Fact]
    public void DirectorAllowlistCanBeSavedWithoutClearingLegacyDefaultOrBridgeSecret()
    {
        var row = Row();
        var models = JArray.Parse("""
          [{"Alias":"director:local-qwen","ModelId":"local-model","Label":"本地千问","ContextWindow":16384,"MaxOutputTokens":2048}]
          """);
        var copy = V8McpLogic.ApplySaasVideoFlowPatch(row, new JObject { ["models"] = models });
        Assert.True(JToken.DeepEquals(models, JArray.Parse(copy.Value<string>("AiVideoFlowModels")!)));
        Assert.Equal("model-1", copy.Value<string>("AiVideoFlowModelId"));
        Assert.Equal(row.Value<string>("AiVideoFlowSharedSecret"), copy.Value<string>("AiVideoFlowSharedSecret"));
        Assert.Null(row["AiVideoFlowModels"]);
    }

    [Theory]
    [InlineData("{\"Endpoint\":\"http://caller/v1\"}")]
    [InlineData("{\"ApiKey\":\"caller-key\"}")]
    [InlineData("{\"Alias\":\"director\"}")]
    [InlineData("{\"ModelId\":\"../other\"}")]
    [InlineData("{\"ContextWindow\":1024}")]
    [InlineData("{\"MaxOutputTokens\":16384}")]
    [InlineData("{\"Label\":\" bad \"}")]
    public void DirectorDirectoryRejectsSecretsUnknownFieldsAndInvalidBudgets(string changes)
    {
        var model = JObject.Parse("""{"Alias":"director:local","ModelId":"local-model","Label":"本地","ContextWindow":16384,"MaxOutputTokens":2048}""");
        foreach (var property in JObject.Parse(changes).Properties()) model[property.Name] = property.Value;
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplySaasVideoFlowPatch(Row(), new JObject { ["models"] = new JArray(model) }));
    }

    [Fact]
    public void DirectorAliasesRemainTenantBoundAndLegacyDefaultDoesNotChooseFirstItem()
    {
        var row = Row();
        row["AiVideoFlowModels"] = """[{"Alias":"director:local","ModelId":"local-model","Label":"本地","ContextWindow":16384,"MaxOutputTokens":2048}]""";
        Assert.Equal("model-1", VideoFlowDirectorModelPolicy.Resolve(row, "director").ModelId);
        var local = VideoFlowDirectorModelPolicy.Resolve(row, "director:local");
        Assert.Equal("local-model", local.ModelId);
        var safe = local.SafeProjection(false);
        Assert.Null(safe["ModelId"]); Assert.Null(safe["ApiKey"]); Assert.Null(safe["Endpoint"]);
        Assert.DoesNotContain("local-model", safe.ToString());
        foreach (var alias in new[] { "local-model", "director:other", "DIRECTOR:LOCAL" })
            Assert.Throws<InvalidOperationException>(() => VideoFlowDirectorModelPolicy.Resolve(row, alias));
        row.Remove("AiVideoFlowModelId");
        Assert.Throws<InvalidOperationException>(() => VideoFlowDirectorModelPolicy.Resolve(row, "director"));
        row["AiVideoFlowModels"] = "damaged";
        Assert.Throws<ArgumentException>(() => VideoFlowDirectorModelPolicy.Resolve(row, "director:local"));
    }

    [Fact]
    public void DirectorDefaultInDirectoryInheritsBudgetAndDuplicateAliasesOrIdsAreRejected()
    {
        var row = Row(); row["AiVideoFlowModels"] = """[{"Alias":"director:cloud","ModelId":"model-1","Label":"默认云模型","ContextWindow":131072,"MaxOutputTokens":4096}]""";
        var model = VideoFlowDirectorModelPolicy.Resolve(row, null);
        Assert.Equal("director", model.Alias); Assert.Equal(131072, model.ContextWindow); Assert.Equal(4096, model.MaxOutputTokens);
        var selections = VideoFlowDirectorModelPolicy.Selections(row);
        Assert.Equal(new[] { "director", "director:cloud" }, selections.Select(item => item.Alias).ToArray());
        Assert.Equal(model.ModelId, selections[1].ModelId);
        Assert.Null(selections[0].SafeProjection(true)["AliasOf"]);
        Assert.Equal("director", selections[1].SafeProjection(false).Value<string>("AliasOf"));
        Assert.Equal("director:cloud", VideoFlowDirectorModelPolicy.Resolve(row, "director:cloud").Alias);
        var array = JArray.Parse(row.Value<string>("AiVideoFlowModels")!);
        array.Add(array[0].DeepClone());
        Assert.Throws<ArgumentException>(() => VideoFlowDirectorModelPolicy.Normalize(array));
        array[1]!["Alias"] = "director:other";
        Assert.Throws<ArgumentException>(() => VideoFlowDirectorModelPolicy.Normalize(array));
    }

    [Fact]
    public void DirectorAliasRelationshipUsesActualRecordAndNeverMatchingLabels()
    {
        var row = Row();
        row["AiVideoFlowModels"] = """
          [{"Alias":"director:default","ModelId":"model-1","Label":"相同名称","ContextWindow":16384,"MaxOutputTokens":2048},
           {"Alias":"director:another","ModelId":"model-2","Label":"相同名称","ContextWindow":16384,"MaxOutputTokens":2048}]
          """;
        var selections = VideoFlowDirectorModelPolicy.Selections(row);
        Assert.Equal("director", selections[1].AliasOf);
        Assert.Null(selections[2].AliasOf);
        var projection = selections[1].SafeProjection(false).ToString();
        Assert.DoesNotContain("model-1", projection);
        Assert.DoesNotContain("ModelId", projection);
        Assert.DoesNotContain("Endpoint", projection);
        Assert.DoesNotContain("ApiKey", projection);
    }

    [Fact]
    public void DirectorAliasRelationshipFollowsCurrentDefaultWithoutRewritingNamedSelection()
    {
        var row = Row();
        row["AiVideoFlowModels"] = """
          [{"Alias":"director:first","ModelId":"model-1","Label":"第一个","ContextWindow":16384,"MaxOutputTokens":2048},
           {"Alias":"director:second","ModelId":"model-2","Label":"第二个","ContextWindow":32768,"MaxOutputTokens":4096}]
          """;
        Assert.Equal("director", VideoFlowDirectorModelPolicy.Resolve(row, "director:first").AliasOf);
        row["AiVideoFlowModelId"] = "model-2";
        Assert.Null(VideoFlowDirectorModelPolicy.Resolve(row, "director:first").AliasOf);
        Assert.Equal("model-1", VideoFlowDirectorModelPolicy.Resolve(row, "director:first").ModelId);
        Assert.Equal("director", VideoFlowDirectorModelPolicy.Resolve(row, "director:second").AliasOf);
        Assert.Equal("model-2", VideoFlowDirectorModelPolicy.Resolve(row, "director").ModelId);
    }

    [Fact]
    public void LegacyDefaultRemainsAvailableWithHistoricalClientCompatibilityBudget()
    {
        var row = Row();
        var models = VideoFlowDirectorModelPolicy.Selections(row);
        var model = Assert.Single(models);
        Assert.Equal("director", model.Alias); Assert.Equal("model-1", model.ModelId);
        Assert.Equal(131072, model.ContextWindow); Assert.Equal(4096, model.MaxOutputTokens);
    }

    [Theory]
    [InlineData("Ollama", "qwen3.5:9b-q4_K_M", "http://microi-ollama:11434/v1", true)]
    [InlineData("Ollama", "qwen3.5:9b", "http://127.0.0.1:11434/v1", true)]
    [InlineData("Ollama", "qwen3.5:9b", "http://192.168.1.10:11434/v1", true)]
    [InlineData("Ollama", "qwen3.5:9b", "http://8.8.8.8:11434/v1", false)]
    [InlineData("Ollama", "qwen3.5:9b", "https://example.com/v1", false)]
    [InlineData("OpenAI", "qwen3.5:9b", "http://microi-ollama:11434/v1", false)]
    [InlineData("Ollama", "qwen3.5:9b", "http://user:secret@microi-ollama/v1", false)]
    [InlineData("Ollama", "qwen3.5:9b", "http://microi-ollama/v1?token=x", false)]
    [InlineData("Ollama", "qwen3.5:9b", "http://microi-ollama/v1/../api", false)]
    public void OnlyExplicitInternalOllamaRecordsQualifyForTrustedNoKeyBranch(string name, string model, string endpoint, bool expected)
        => Assert.Equal(expected, VideoFlowDirectorModelPolicy.IsLocalOllama(name, model, endpoint));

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
                     "AiVideoFlowServiceUrl", "AiVideoFlowAllowedOrigins", "AiVideoFlowTimeoutSeconds", "AiVideoFlowModelId", "AiVideoFlowModels", "AiVideoFlowEnabled", VideoFlowDirectorCpuPolicy.Field })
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
        foreach (var field in new[] { "AiVideoFlowSharedSecret", "AiVideoFlowServiceUrl", "AiVideoFlowEnabled", "AiVideoFlowModels", VideoFlowDirectorCpuPolicy.Field })
        { Assert.Null(param._RowModel[field]); Assert.Contains(field, param._NotSaveField); }
    }
}
