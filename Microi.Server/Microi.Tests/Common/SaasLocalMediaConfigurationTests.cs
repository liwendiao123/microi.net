using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class SaasLocalMediaConfigurationTests
{
    private static JObject Row() => new()
    {
        ["Id"] = "fixture-row", ["OsClient"] = "main", ["OsClientType"] = "Product", ["OsClientNetwork"] = "Internal",
        ["AiLocalMediaRuntime"] = new JObject { ["Enabled"] = true, ["OsClient"] = "main", ["CoordinatorTenant"] = "main",
            ["ResourceId"] = "fixture-gpu", ["Endpoint"] = "http://legacy:8188/", ["WorkflowRoot"] = "/approved",
            ["AdmissionApiEngine"] = "fixed-hook", ["MinimumIdleFreeVramMiB"] = 65536,
            ["Profiles"] = new JArray(LocalMediaPoolPolicyTests.Policy().Approvals.Select(a => new JObject
            { ["Key"] = a.ProfileKey, ["Version"] = a.ProfileVersion, ["Kind"] = a.Kind, ["GraphSha256"] = a.GraphSha256 })) }
            .ToString(Newtonsoft.Json.Formatting.None)
    };
    [Fact]
    public void PoolPatchPreservesLegacyRuntimeAndDerivesStableRevisionWithoutMutatingInput()
    {
        var before = Row(); var original = before.ToString(); var pool = JObject.FromObject(LocalMediaPoolPolicyTests.Policy());
        pool.Remove("PolicyRevision");
        var first = V8McpLogic.ApplyLocalMediaPatch(before, new JObject { ["enabled"] = false, ["pool"] = pool }, "main");
        var second = V8McpLogic.ApplyLocalMediaPatch(before, new JObject { ["enabled"] = false, ["pool"] = pool }, "main");
        Assert.Equal(original, before.ToString()); Assert.Null(pool["PolicyRevision"]);
        Assert.Equal(first.ToString(), second.ToString());
        var runtime = JObject.Parse(first.Value<string>("AiLocalMediaRuntime")!);
        Assert.Equal("http://legacy:8188/", runtime.Value<string>("Endpoint"));
        Assert.False(runtime.Value<bool>("Enabled")); Assert.Equal(2, runtime.Value<int>("SchemaVersion"));
        Assert.Matches("^[a-f0-9]{64}$", runtime["Pool"]!.Value<string>("PolicyRevision")!);
        Assert.NotEqual(new string('a', 64), runtime["Pool"]!.Value<string>("PolicyRevision"));
        Assert.NotEqual(V8McpLogic.LocalMediaRevision(before, "fixture-key"), V8McpLogic.LocalMediaRevision(first, "fixture-key"));
    }

    [Fact]
    public void ClosedTopologyCanBeStagedBeforeFirstCapacityMeasurementWithoutInventingApprovals()
    {
        var pool = JObject.FromObject(LocalMediaPoolPolicyTests.Policy());
        pool["Approvals"] = new JArray();
        var before = Row();
        var updated = V8McpLogic.ApplyLocalMediaPatch(before,
            new JObject { ["enabled"] = false, ["pool"] = pool }, "main");
        var candidate = JObject.Parse(updated.Value<string>("AiLocalMediaRuntime")!);
        Assert.False(candidate.Value<bool>("Enabled"));
        Assert.Equal(2, candidate.Value<int>("SchemaVersion"));
        Assert.Empty((JArray)candidate["Pool"]!["Approvals"]!);
        // 关闭态登记不是生产批准；既有严格解析器必须继续拒绝这组空批准。
        Assert.Throws<ArgumentException>(() => AiLocalMediaPoolPolicy.Parse(candidate["Pool"]));
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(updated,
            new JObject { ["enabled"] = true }, "main"));
    }

    [Theory]
    [InlineData(1, 0)]
    [InlineData(0, 1)]
    public void EmptyApprovalTopologyCannotReplacePolicyWhileFrozenOrdersOrClaimsExist(int claims, int pending)
    {
        var previous = new JObject { ["Enabled"] = false, ["SchemaVersion"] = 2,
            ["Pool"] = JObject.FromObject(LocalMediaPoolPolicyTests.Policy()) };
        var next = (JObject)previous.DeepClone();
        next["Pool"]!["Approvals"] = new JArray();
        Assert.Throws<InvalidOperationException>(() => V8McpLogic.ValidateLocalMediaPoolTransition(previous, next,
            new JObject { ["ActiveClaims"] = claims, ["PoolPendingOrRunning"] = pending,
                ["LegacyPendingOrRunning"] = 0, ["ClaimSchemaReady"] = true }));
    }
    [Theory]
    [InlineData("""{"endpoint":"http://caller"}""")] [InlineData("""{"schemaVersion":"2"}""")]
    [InlineData("""{"enabled":1}""")] [InlineData("""{"schemaVersion":3}""")] [InlineData("""{"pool":{}}""")]
    public void ControlPatchRejectsUnknownFieldsAndCoercion(string patch)
        => Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(), JObject.Parse(patch), "main"));

    [Fact]
    public void TimeoutPatchPreservesMediaPoolAndCanRemoveTheNewFieldForRollback()
    {
        var before = Row();
        var pool = JObject.FromObject(LocalMediaPoolPolicyTests.Policy());
        pool.Remove("PolicyRevision");
        before = V8McpLogic.ApplyLocalMediaPatch(before, new JObject { ["pool"] = pool }, "main");
        var originalRuntime = JObject.Parse(before.Value<string>("AiLocalMediaRuntime")!);
        var validTimeouts = JObject.Parse("""
            {"ImageBaselineSeconds":330,"VideoBaselineSeconds":600,"ImageQueueTimeoutSeconds":900,"VideoQueueTimeoutSeconds":3600}
            """);
        var after = V8McpLogic.ApplyLocalMediaPatch(before, new JObject { ["timeouts"] = validTimeouts }, "main");
        var runtime = JObject.Parse(after.Value<string>("AiLocalMediaRuntime")!);
        Assert.True(JToken.DeepEquals(validTimeouts, runtime["Timeouts"]));
        Assert.Equal(660, AiLocalMediaTimeoutPolicy.Parse(runtime["Timeouts"]).ExecutionSeconds("image"));
        Assert.Equal(1200, AiLocalMediaTimeoutPolicy.Parse(runtime["Timeouts"]).ExecutionSeconds("video"));
        runtime.Remove("Timeouts");
        Assert.True(JToken.DeepEquals(originalRuntime, runtime));

        var rollback = V8McpLogic.ApplyLocalMediaPatch(after, new JObject { ["timeouts"] = JValue.CreateNull() }, "main");
        Assert.Equal(before.Value<string>("AiLocalMediaRuntime"), rollback.Value<string>("AiLocalMediaRuntime"));
    }

    [Theory]
    [InlineData("""{"timeouts":{"VideoBaselineSeconds":601}}""")]
    [InlineData("""{"timeouts":{"VideoBaselineSeconds":"600"}}""")]
    [InlineData("""{"timeouts":{"Endpoint":"http://caller"}}""")]
    [InlineData("""{"timeouts":{"ImageBaselineSeconds":330},"enabled":false}""")]
    public void TimeoutPatchRejectsUnsupportedValuesAndMixedConfiguration(string patch)
        => Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(), JObject.Parse(patch), "main"));

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void IdleMemoryFloorChangesOnlyItsOwnField(bool explicitVersion)
    {
        var before = Row();
        var old = JObject.Parse(before.Value<string>("AiLocalMediaRuntime")!);
        if (explicitVersion)
        {
            old["SchemaVersion"] = 1;
            before["AiLocalMediaRuntime"] = old.ToString(Newtonsoft.Json.Formatting.None);
        }
        var after = V8McpLogic.ApplyLocalMediaPatch(before, new JObject { ["minimumIdleFreeVramMiB"] = 69632 }, "main");
        var actual = JObject.Parse(after.Value<string>("AiLocalMediaRuntime")!);
        Assert.Equal(69632, actual.Value<long>("MinimumIdleFreeVramMiB"));
        actual["MinimumIdleFreeVramMiB"] = old["MinimumIdleFreeVramMiB"]!.DeepClone();
        Assert.True(JToken.DeepEquals(old, actual));
    }

    [Theory]
    [InlineData("""{"minimumIdleFreeVramMiB":8191}""")]
    [InlineData("""{"minimumIdleFreeVramMiB":"69632"}""")]
    [InlineData("""{"minimumIdleFreeVramMiB":69632,"enabled":false}""")]
    public void IdleMemoryFloorRejectsInvalidOrMixedPatch(string patch)
        => Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(), JObject.Parse(patch), "main"));

    [Theory]
    [InlineData("LegacyPendingOrRunning")]
    [InlineData("PoolPendingOrRunning")]
    [InlineData("ActiveClaims")]
    public void IdleMemoryFloorCannotChangeUntilFrozenJobsAndClaimsDrain(string counter)
    {
        var old = JObject.Parse(Row().Value<string>("AiLocalMediaRuntime")!);
        var next = (JObject)old.DeepClone();
        next["MinimumIdleFreeVramMiB"] = 69632;
        var activity = new JObject { ["LegacyPendingOrRunning"] = 0, ["PoolPendingOrRunning"] = 0, ["ActiveClaims"] = 0 };
        V8McpLogic.ValidateLocalMediaPoolTransition(old, next, activity);
        activity[counter] = 1;
        Assert.Equal("LocalMediaIdleFloorRequiresDrain", Assert.Throws<InvalidOperationException>(
            () => V8McpLogic.ValidateLocalMediaPoolTransition(old, next, activity)).Message);
    }
    [Theory]
    [InlineData("claims", "LocalMediaPoolClaimsRequireDrain")]
    [InlineData("pending", "LocalMediaPoolTasksRequireDrain")]
    [InlineData("topology", "LocalMediaPoolTopologyRequiresDrain")]
    [InlineData("resource", "LocalMediaPoolTopologyRequiresDrain")]
    [InlineData("legacy", "LocalMediaLegacyTasksRequireDrain")]
    public void TransitionProtectsPendingFrozenEnvelopesAndExistingClaims(string scenario, string expected)
    {
        var old = new JObject { ["SchemaVersion"] = 2, ["Enabled"] = true, ["Pool"] = JObject.FromObject(LocalMediaPoolPolicyTests.Policy()) };
        var next = (JObject)old.DeepClone();
        var activity = new JObject { ["ActiveClaims"] = 0, ["PoolPendingOrRunning"] = 0, ["LegacyPendingOrRunning"] = 0 };
        if (scenario == "claims") { activity["ActiveClaims"] = 1; next["SchemaVersion"] = 1; }
        if (scenario == "pending") { activity["PoolPendingOrRunning"] = 1; next["SchemaVersion"] = 1; }
        if (scenario == "topology") { activity["PoolPendingOrRunning"] = 1; next["Pool"]!["Workers"]![0]!["InstanceId"] = new string('0', 64); }
        if (scenario == "resource") { activity["ActiveClaims"] = 1; next["Pool"]!["ResourceFingerprint"] = new string('0', 64); }
        if (scenario == "legacy") activity["LegacyPendingOrRunning"] = 1;
        Assert.Equal(expected, Assert.Throws<InvalidOperationException>(() =>
            V8McpLogic.ValidateLocalMediaPoolTransition(old, next, activity)).Message);
    }
    [Fact]
    public void PauseAndCategoryReductionDoNotStrandFrozenOrders()
    {
        var old = new JObject { ["SchemaVersion"] = 2, ["Enabled"] = true, ["Pool"] = JObject.FromObject(LocalMediaPoolPolicyTests.Policy()) };
        var next = (JObject)old.DeepClone(); next["Enabled"] = false; next["Pool"]!["ImageConcurrency"] = 0;
        next["Pool"]!["Workers"]![0]!["Enabled"] = false;
        V8McpLogic.ValidateLocalMediaPoolTransition(old, next,
            new JObject { ["ActiveClaims"] = 1, ["PoolPendingOrRunning"] = 3, ["LegacyPendingOrRunning"] = 0 });
    }

    [Fact]
    public void LegacyInspectSchemaGapAllowsClosedCandidateButBlocksActivation()
    {
        var old = new JObject { ["Enabled"] = true };
        var next = new JObject { ["SchemaVersion"] = 2, ["Enabled"] = false };
        var activity = new JObject { ["ActiveClaims"] = 0, ["PoolPendingOrRunning"] = 0,
            ["LegacyPendingOrRunning"] = 0, ["ClaimSchemaReady"] = false };
        V8McpLogic.ValidateLocalMediaPoolTransition(old, next, activity);
        next["Enabled"] = true;
        Assert.Equal("LocalMediaPoolSchemaNotReady", Assert.Throws<InvalidOperationException>(() =>
            V8McpLogic.ValidateLocalMediaPoolTransition(old, next, activity)).Message);
    }

    [Fact]
    public void NarrowLimitsPatchPreservesApprovalTopologyAndRuntimeWithoutMutatingInput()
    {
        var row = V8McpLogic.ApplyLocalMediaPatch(Row(), new JObject
            { ["enabled"] = false, ["pool"] = JObject.FromObject(LocalMediaPoolPolicyTests.Policy()) }, "main");
        var original = row.ToString();
        var oldRuntime = JObject.Parse(row.Value<string>("AiLocalMediaRuntime")!);
        var updated = V8McpLogic.ApplyLocalMediaPatch(row, new JObject
            { ["poolLimits"] = new JObject { ["ImageConcurrency"] = 1, ["VideoConcurrency"] = 0 } }, "main");
        var runtime = JObject.Parse(updated.Value<string>("AiLocalMediaRuntime")!);
        Assert.Equal(original, row.ToString());
        Assert.False(runtime.Value<bool>("Enabled"));
        Assert.Equal(1, runtime["Pool"]!.Value<int>("ImageConcurrency"));
        Assert.Equal(0, runtime["Pool"]!.Value<int>("VideoConcurrency"));
        Assert.NotEqual(oldRuntime["Pool"]!.Value<string>("PolicyRevision"), runtime["Pool"]!.Value<string>("PolicyRevision"));
        foreach (var name in new[] { "ImageConcurrency", "VideoConcurrency", "PolicyRevision" })
        { ((JObject)oldRuntime["Pool"]!).Remove(name); ((JObject)runtime["Pool"]!).Remove(name); }
        Assert.True(JToken.DeepEquals(oldRuntime, runtime));
    }

    [Theory]
    [InlineData("""{"poolLimits":null}""")]
    [InlineData("""{"poolLimits":{"ImageConcurrency":1}}""")]
    [InlineData("""{"poolLimits":{"ImageConcurrency":-1,"VideoConcurrency":1}}""")]
    [InlineData("""{"poolLimits":{"ImageConcurrency":11,"VideoConcurrency":1}}""")]
    [InlineData("""{"poolLimits":{"ImageConcurrency":"1","VideoConcurrency":1}}""")]
    [InlineData("""{"poolLimits":{"ImageConcurrency":1.0,"VideoConcurrency":1}}""")]
    [InlineData("""{"poolLimits":{"ImageConcurrency":999999999999999999999999,"VideoConcurrency":1}}""")]
    [InlineData("""{"poolLimits":{"ImageConcurrency":1,"VideoConcurrency":1,"Endpoint":"http://caller"}}""")]
    [InlineData("""{"enabled":true,"poolLimits":{"ImageConcurrency":1,"VideoConcurrency":1}}""")]
    public void NarrowLimitsRejectCoercionEscalationUnknownAndPartialFields(string patch)
        => Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(), JObject.Parse(patch), "main"));

    [Fact]
    public void NarrowLimitsNeverCreatePoolOrSwitchTenant()
    {
        var patch = JObject.Parse("""{"poolLimits":{"ImageConcurrency":1,"VideoConcurrency":1}}""");
        Assert.Equal("LocalMediaPoolNotConfigured", Assert.Throws<InvalidOperationException>(() =>
            V8McpLogic.ApplyLocalMediaPatch(Row(), patch, "main")).Message);
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(Row(), patch, "forged"));
    }

    [Theory]
    [InlineData("Inspect", """{"OsClient":"main"}""")]
    [InlineData("Inspect", """{"ImageConcurrency":1}""")]
    [InlineData("Plan", """{"ExpectedRevision":"aaa","ImageConcurrency":1,"VideoConcurrency":1}""")]
    [InlineData("Plan", """{"ExpectedRevision":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ImageConcurrency":1,"VideoConcurrency":1,"Configuration":{}}""")]
    [InlineData("Save", """{"ExpectedRevision":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","ImageConcurrency":1,"VideoConcurrency":1}""")]
    [InlineData("Queue", "{}")]
    public void LimitsRequestRejectsExtraFieldsAndMutationWithoutCas(string action, string parameters)
        => Assert.Throws<ArgumentException>(() => V8McpLogic.CreateLocalMediaLimitsRequest(action, JObject.Parse(parameters)));

    [Fact]
    public async Task NarrowControlRejectsMissingAndForgedSessionBeforeDatabaseAccess()
    {
        var request = new JObject();
        Assert.NotEqual(1, (await V8McpLogic.ManageSaasLocalMediaLimits("Inspect", request, null!, default)).Code);
        Assert.NotEqual(1, (await V8McpLogic.ManageSaasLocalMediaLimits("Inspect", request,
            JObject.Parse("""{"OsClient":"main","CurrentUser":{"Level":999,"Account":"admin"}}"""), default)).Code);
        var parameters = new JObject
        { ["ExpectedRevision"] = new string('a', 64), ["ImageConcurrency"] = 1, ["VideoConcurrency"] = 2 };
        var mapped = V8McpLogic.CreateLocalMediaLimitsRequest("Plan", parameters);
        Assert.Equal("Plan", mapped.Value<string>("Action"));
        Assert.Equal(2, mapped["Configuration"]!["poolLimits"]!.Count());
        Assert.Null(mapped["Configuration"]!["enabled"]);
        Assert.True(JToken.DeepEquals(parameters["ExpectedRevision"], mapped["ExpectedRevision"]));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task NarrowControlRejectsOrdinaryAndAccessKeySessionsBeforeDatabaseAccess(bool accessKey)
    {
        var user = new JObject { ["Id"] = "fixture-user", ["Level"] = accessKey ? 9999 : 1 };
        if (accessKey) user["_AccessKeySession"] = true;
        var result = await V8McpLogic.ManageSaasLocalMediaLimits("Inspect", new JObject(),
            new CurrentToken { OsClient = "main", CurrentUser = user }, default);
        Assert.Equal(0, result.Code);
        Assert.Null(result.Data);
    }

    [Fact]
    public void NarrowRuntimeIsBoundOnlyToItsManagedEngine()
    {
        var field = typeof(V8Method).GetField("PlatformApiRuntimeEngineKeys",
            System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!;
        var mapping = Assert.IsAssignableFrom<IReadOnlyDictionary<string, string[]>>(field.GetValue(null));
        Assert.Equal(new[] { "platform-local-media-limits" }, mapping["LocalMediaLimits"]);
    }
}
