using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class LocalMediaExclusivePoolRoutingTests
{
    internal const string Policy = "MeasuredPoolWithLegacyExclusive/1";

    internal static JObject Configuration()
    {
        var pool = LocalMediaPoolPolicyTests.Policy();
        var profiles = pool.Approvals.Select(a => new JObject
        {
            ["Key"] = a.ProfileKey, ["Version"] = a.ProfileVersion, ["Kind"] = a.Kind,
            ["Enabled"] = true, ["GraphSha256"] = a.GraphSha256
        }).ToArray();
        return new JObject
        {
            ["SchemaVersion"] = 2, ["RoutingPolicy"] = Policy, ["Enabled"] = true, ["OsClient"] = "fixture",
            ["CoordinatorTenant"] = "fixture", ["ResourceId"] = "shared-physical-gpu",
            ["Endpoint"] = "http://legacy.test/", ["AdmissionApiEngine"] = "fixed-hook",
            ["WorkflowRoot"] = Path.GetFullPath(Path.GetTempPath()), ["MinimumIdleFreeVramMiB"] = 8192,
            ["Profiles"] = new JArray(profiles.Concat(new[]
            {
                new JObject { ["Key"] = "speech-original", ["Kind"] = "audio", ["Enabled"] = true },
                new JObject { ["Key"] = "unmeasured-original", ["Kind"] = "image", ["Enabled"] = true }
            })),
            ["Pool"] = JObject.FromObject(pool)
        };
    }

    [Fact]
    public void ExplicitHybridPolicyPreservesExistingUnmeasuredAndAudioProfiles()
    {
        var json = Configuration();
        var parsed = AiLocalMediaConfiguration.ParseConfiguration(json.ToString(Formatting.None), "fixture", true);
        Assert.Equal(4, parsed.Profiles.Count);
        Assert.All(parsed.Profiles, profile => Assert.True(profile.Enabled));
        Assert.Equal("shared-physical-gpu", parsed.ResourceId);
        Assert.Equal(2, parsed.Pool.Approvals.Count);
    }

    [Fact]
    public void V1RejectsAnExplicitRoutingPolicyRatherThanIgnoringTheNewContract()
    {
        var json = Configuration();
        json.Remove("SchemaVersion"); json.Remove("Pool");
        Assert.Throws<InvalidOperationException>(() =>
            AiLocalMediaConfiguration.ParseConfiguration(json.ToString(Formatting.None), "fixture", true));
    }

    [Theory]
    [InlineData("MeasuredPoolWithLegacyExclusive/2")]
    [InlineData("MeasuredPoolWithLegacyExclusive/1\n")]
    [InlineData("MeasuredPoolWithLegacyExclusive/1\u2028")]
    [InlineData("Legacy")]
    public void UnknownOrControlRoutingPoliciesAreRejected(string value)
    {
        var json = Configuration(); json["RoutingPolicy"] = value;
        Assert.Throws<InvalidOperationException>(() =>
            AiLocalMediaConfiguration.ParseConfiguration(json.ToString(Formatting.None), "fixture", true));
    }

    [Fact]
    public void OnlyUnmeasuredProfilesUseExclusiveWhilePausingAnApprovedLaneDoesNotBypassThePause()
    {
        var config = AiLocalMediaConfiguration.ParseConfiguration(Configuration().ToString(), "fixture", true);
        Assert.Equal(AiLocalMediaRouting.PoolMode, AiLocalMediaRouting.Mode(config, config.Profiles[0]));
        Assert.Equal(AiLocalMediaRouting.ExclusiveMode, AiLocalMediaRouting.Mode(config, config.Profiles[2]));
        Assert.Equal(AiLocalMediaRouting.ExclusiveMode, AiLocalMediaRouting.Mode(config, config.Profiles[3]));
        config.Pool.ImageConcurrency = 0;
        Assert.Equal(AiLocalMediaRouting.PoolMode, AiLocalMediaRouting.Mode(config, config.Profiles[0]));
        config.RoutingPolicy = null;
        Assert.False(AiLocalMediaRouting.PreservesLegacy(config, config.Profiles[2]));
    }

    [Fact]
    public void ExclusiveFreezeUsesTheLegacyLaneWithoutAddingAnyPoolApproval()
    {
        var config = AiLocalMediaConfiguration.ParseConfiguration(Configuration().ToString(), "fixture", true);
        config.ExecutionMode = AiLocalMediaRouting.ExclusiveMode;
        var before = JObject.FromObject(config.Pool).ToString();
        var frozen = AiLocalMediaTaskRuntime.FreezeRuntime(config);
        Assert.Equal(AiLocalMediaBackgroundTaskService.WorkerApiEngineKey,
            AiLocalMediaBackgroundTaskService.WorkerForFrozenRuntime(frozen));
        Assert.Null(frozen["Worker"]); Assert.Null(frozen["Approval"]); Assert.Null(frozen["Measurement"]);
        Assert.Equal(before, frozen["Pool"]!.ToString());
        frozen["RoutingPolicy"] = "caller";
        Assert.Throws<ArgumentException>(() => AiLocalMediaBackgroundTaskService.WorkerForFrozenRuntime(frozen));
    }

    [Fact]
    public void NewRouteRequiresReprobingAllEnabledProfilesEvenWhenGlobalEnabledStaysTrue()
    {
        var previous = Configuration(); previous.Remove("RoutingPolicy");
        var next = Configuration();
        Assert.Equal(4, V8McpLogic.LocalMediaProfilesRequiringProbe(previous, next).Length);
        Assert.Empty(V8McpLogic.LocalMediaProfilesRequiringProbe(next, next));
    }

    [Theory]
    [InlineData("ActiveClaims")]
    [InlineData("PoolPendingOrRunning")]
    [InlineData("LegacyPendingOrRunning")]
    public void ChangingRoutesRequiresEveryOldFrozenTaskToDrain(string active)
    {
        var previous = Configuration(); previous.Remove("RoutingPolicy");
        var next = Configuration();
        var activity = new JObject
        { ["ActiveClaims"] = 0, ["PoolPendingOrRunning"] = 0, ["LegacyPendingOrRunning"] = 0, [active] = 1 };
        Assert.Throws<InvalidOperationException>(() => V8McpLogic.ValidateLocalMediaPoolTransition(previous, next, activity));
    }

    [Fact]
    public void AWaitingExclusiveIntentCannotBeClearedByAConfigurationSaveOrPause()
    {
        var previous = Configuration(); var next = Configuration(); next["Enabled"] = false;
        Assert.Throws<InvalidOperationException>(() => V8McpLogic.ValidateLocalMediaPoolTransition(previous, next,
            new JObject { ["ActiveClaims"] = 0, ["PoolPendingOrRunning"] = 0, ["LegacyPendingOrRunning"] = 0,
                ["ExclusiveIntent"] = 1 }));
    }

    [Fact]
    public void ManagedHybridPatchPreservesAllProfilesAndCannotChangeThePhysicalAuthority()
    {
        var before = ManagedRow();
        var source = JObject.Parse(before.Value<string>("AiLocalMediaRuntime")!);
        var patch = new JObject
        {
            ["enabled"] = false, ["schemaVersion"] = 2, ["routingPolicy"] = Policy,
            ["pool"] = JObject.FromObject(LocalMediaPoolPolicyTests.Policy())
        };
        var changed = V8McpLogic.ApplyLocalMediaPatch(before, patch, "main");
        var runtime = JObject.Parse(changed.Value<string>("AiLocalMediaRuntime")!);
        Assert.Equal(Policy, runtime.Value<string>("RoutingPolicy"));
        Assert.True(JToken.DeepEquals(source["Profiles"], runtime["Profiles"]));
        Assert.Equal(source.Value<string>("Endpoint"), runtime.Value<string>("Endpoint"));
        Assert.Equal(source.Value<string>("ResourceId"), runtime.Value<string>("ResourceId"));
        patch["ResourceId"] = "other-physical-gpu";
        Assert.Throws<ArgumentException>(() => V8McpLogic.ApplyLocalMediaPatch(before, patch, "main"));
    }

    [Fact]
    public void AnInvalidStoredRoutingPolicyCannotBePreservedByAnUnrelatedSave()
    {
        var before = ManagedRow();
        var source = JObject.Parse(before.Value<string>("AiLocalMediaRuntime")!);
        source["RoutingPolicy"] = "MeasuredPoolWithLegacyExclusive/1\n";
        before["AiLocalMediaRuntime"] = source.ToString();
        Assert.Throws<ArgumentException>(() =>
            V8McpLogic.ApplyLocalMediaPatch(before, new JObject { ["enabled"] = false }, "main"));
        var repaired = V8McpLogic.ApplyLocalMediaPatch(before,
            new JObject { ["enabled"] = false, ["routingPolicy"] = JValue.CreateNull() }, "main");
        Assert.Null(JObject.Parse(repaired.Value<string>("AiLocalMediaRuntime")!)["RoutingPolicy"]);
    }

    [Theory]
    [InlineData("revision")]
    [InlineData("resource")]
    [InlineData("worker")]
    [InlineData("limit")]
    [InlineData("approval")]
    public void ExclusiveFinalAdmissionRejectsAnyPoolAuthorityChangeEvenWithAnUnchangedRevision(string change)
    {
        var frozen = AiLocalMediaConfiguration.ParseConfiguration(Configuration().ToString(), "fixture", true);
        frozen.ExecutionMode = AiLocalMediaRouting.ExclusiveMode;
        frozen.ExecutionProfileKey = frozen.Profiles[3].Key;
        frozen.ExecutionProfileHash = AiLocalMediaBackgroundTaskService.Hash(JObject.FromObject(frozen.Profiles[3]).ToString(Formatting.None));
        var current = AiLocalMediaConfiguration.ParseConfiguration(Configuration().ToString(), "fixture", true);
        Assert.True(AiLocalMediaQueuePersistenceFence.CurrentAuthorityMatches(frozen, current));
        switch (change)
        {
            case "revision": current.Pool.PolicyRevision = new string('9', 64); break;
            case "resource": current.Pool.ResourceFingerprint = new string('9', 64); break;
            case "worker": current.Pool.Workers[0].InstanceId = new string('9', 64); break;
            case "limit": current.Pool.ImageConcurrency = 1; break;
            case "approval": current.Pool.Approvals[0].MeasurementSha256 = new string('9', 64); break;
        }
        Assert.False(AiLocalMediaQueuePersistenceFence.CurrentAuthorityMatches(frozen, current));
    }

    private static JObject ManagedRow()
    {
        var row = SaasLocalMediaProfileConfigurationTests.Row();
        var runtime = JObject.Parse(row.Value<string>("AiLocalMediaRuntime")!);
        runtime["Profiles"] = new JArray(LocalMediaPoolPolicyTests.Policy().Approvals.Select(approval =>
        {
            var profile = SaasLocalMediaProfileConfigurationTests.Profile(approval.ProfileKey, true);
            profile["Kind"] = approval.Kind; profile["GraphSha256"] = approval.GraphSha256;
            return profile;
        }));
        row["AiLocalMediaRuntime"] = runtime.ToString(Formatting.None); return row;
    }

    [Theory]
    [InlineData(0, true)]
    [InlineData(14, true)]
    [InlineData(15, false)]
    [InlineData(60, false)]
    public void FairPoolTurnIsBoundedWithoutReleasingAnySubmittedClaim(int seconds, bool protectedTurn)
    {
        var now = DateTime.UtcNow;
        var gate = new AiLocalMediaGpuStore.Row
        { PromptId = AiLocalMediaExclusivePoolStore.YieldPromptId, UpdateTime = now.AddSeconds(-seconds) };
        Assert.Equal(protectedTurn, AiLocalMediaExclusivePoolStore.YieldIsProtected(gate, now));
        gate.PromptId = Guid.NewGuid().ToString("D");
        Assert.True(AiLocalMediaExclusivePoolStore.HasIntent(gate));
        Assert.False(AiLocalMediaExclusivePoolStore.YieldIsProtected(gate, now),
            "a submitted/unknown intent is never subject to the handoff timer");
    }
}
