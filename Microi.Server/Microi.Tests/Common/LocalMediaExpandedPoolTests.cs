using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>扩大逻辑 worker 上限不等于实卡容量批准；以下预算只用于隔离准入回归。</summary>
public sealed class LocalMediaExpandedPoolTests
{
    internal static AiLocalMediaPoolPolicy ExpandedPolicy()
    {
        var policy = LocalMediaPoolPolicyTests.Policy();
        policy.ImageConcurrency = 10;
        policy.VideoConcurrency = 2;
        policy.Workers = Enumerable.Range(1, 10).Select(n => $"image-{n}")
            .Concat(Enumerable.Range(1, 2).Select(n => $"video-{n}"))
            .Select(id => new AiLocalMediaPoolWorker
            {
                Id = id, Kind = id.Split('-')[0], Enabled = true, Endpoint = $"http://isolated-{id}:8188/",
                InstanceId = AiLocalMediaBackgroundTaskService.Hash(id), RuntimeFingerprint = new string('f', 64)
            }).ToList();
        foreach (var approval in policy.Approvals)
        {
            approval.MeasuredImageConcurrency = 10;
            approval.MeasuredVideoConcurrency = 2;
            approval.ReservedVramMiB = 1000;
            approval.ReservedRamBytes = 1L << 30;
        }
        return policy;
    }

    private static string? Admit(AiLocalMediaPoolPolicy policy, int index, List<AiLocalMediaPoolClaim> claims,
        AiLocalMediaPoolObservation observed, DateTime now) => AiLocalMediaPoolAdmission.Evaluate(policy,
            policy.Approvals.Single(a => a.Kind == policy.Workers[index].Kind), policy.Workers[index], claims, observed, now);

    [Fact]
    public void TwelveApprovedWorkersHaveIndependentImageAndVideoCeilings()
    {
        var policy = AiLocalMediaPoolPolicy.Parse(JObject.FromObject(ExpandedPolicy()));
        var now = DateTime.UtcNow;
        var observed = LocalMediaPoolPolicyTests.Observation(policy, now);
        var claims = new List<AiLocalMediaPoolClaim>();
        for (var index = 0; index < 12; index++)
        {
            Assert.Null(Admit(policy, index, claims, observed, now));
            claims.Add(LocalMediaPoolPolicyTests.Claim(policy, index));
        }
        Assert.Equal(10, claims.Count(c => c.Kind == "image"));
        Assert.Equal(2, claims.Count(c => c.Kind == "video"));
        Assert.Equal("WorkerBusy", Admit(policy, 0, claims, observed, now));
    }

    [Theory]
    [InlineData("image-eleven")] [InlineData("video-three")] [InlineData("worker-eleven")]
    [InlineData("worker-leading-zero")] [InlineData("worker-zero")] [InlineData("approval-eleven")]
    [InlineData("approval-video-three")] [InlineData("fewer-enabled")] [InlineData("coerce")]
    public void ExpandedRangeStillRejectsInvalidIdentitiesAndUnboundedSettings(string scenario)
    {
        var json = JObject.FromObject(ExpandedPolicy());
        switch (scenario)
        {
            case "image-eleven": json["ImageConcurrency"] = 11; break;
            case "video-three": json["VideoConcurrency"] = 3; break;
            case "worker-eleven": json["Workers"]![9]!["Id"] = "image-11"; break;
            case "worker-leading-zero": json["Workers"]![9]!["Id"] = "image-01"; break;
            case "worker-zero": json["Workers"]![9]!["Id"] = "image-0"; break;
            case "approval-eleven": json["Approvals"]![0]!["MeasuredImageConcurrency"] = 11; break;
            case "approval-video-three": json["Approvals"]![0]!["MeasuredVideoConcurrency"] = 3; break;
            case "fewer-enabled": json["Workers"]![9]!["Enabled"] = false; break;
            case "coerce": json["ImageConcurrency"] = "10"; break;
        }
        Assert.Throws<ArgumentException>(() => AiLocalMediaPoolPolicy.Parse(json));
    }

    [Theory]
    [InlineData("old-approval", "CombinationNotMeasured")]
    [InlineData("unknown-budget", "ReservedResourceBudgetReached")]
    [InlineData("host-budget", "WaitingForHostMemory")]
    [InlineData("gpu-budget", "WaitingForGpuMemory")]
    [InlineData("dynamic-pause", "ConfiguredConcurrencyReached")]
    public void HigherConfiguredCeilingPreservesOldApprovalUnknownAndRealResourceGuards(string scenario, string reason)
    {
        var policy = ExpandedPolicy(); var now = DateTime.UtcNow;
        var observed = LocalMediaPoolPolicyTests.Observation(policy, now);
        var claims = new List<AiLocalMediaPoolClaim>();
        var worker = 2;
        claims.Add(LocalMediaPoolPolicyTests.Claim(policy, 0));
        claims.Add(LocalMediaPoolPolicyTests.Claim(policy, 1));
        switch (scenario)
        {
            case "old-approval": claims[0].MeasuredImageConcurrency = 2; break;
            case "unknown-budget":
                claims[0].State = "Unknown"; policy.MaximumReservedRamBytes = 2L << 30; break;
            case "host-budget": observed.HostAvailableRamBytes = 10L << 30; break;
            case "gpu-budget": observed.FreeVramMiB = 10000; break;
            case "dynamic-pause": policy.ImageConcurrency = 0; break;
        }
        Assert.Equal(reason, Admit(policy, worker, claims, observed, now));
        Assert.Equal(2, claims.Count);
    }

    [Fact]
    public void TenImageCeilingDoesNotBlockTheSeparateVideoLane()
    {
        var policy = ExpandedPolicy(); var now = DateTime.UtcNow;
        var claims = Enumerable.Range(0, 10).Select(i => LocalMediaPoolPolicyTests.Claim(policy, i)).ToList();
        var observed = LocalMediaPoolPolicyTests.Observation(policy, now);
        Assert.Null(Admit(policy, 10, claims, observed, now));
        policy.VideoConcurrency = 0;
        Assert.Equal("ConfiguredConcurrencyReached", Admit(policy, 10, claims, observed, now));
    }

    [Fact]
    public void FullTwelveItemMeasurementProducesOnlyTheActuallyObservedApprovalDimensions()
    {
        var topology = ExpandedPolicy(); topology.Approvals.Clear();
        var plan = new AiLocalMediaMeasurementPlan
        {
            Id = Guid.NewGuid().ToString("N"), Tenant = "fixture", OwnerId = "owner",
            ConfigurationRevision = new string('a', 64), PolicyRevision = topology.PolicyRevision,
            ResourceFingerprint = topology.ResourceFingerprint, MaximumObservedVramMiB = topology.MaximumReservedVramMiB,
            MinimumFreeVramMiB = topology.MinimumUnreservedVramMiB,
            MinimumAvailableRamBytes = topology.MinimumUnreservedRamBytes,
            Items = topology.Workers.Select(w => new AiLocalMediaMeasurementReservation
            {
                BusinessId = "original-" + w.Id, WorkerId = w.Id, Kind = w.Kind, ProfileKey = w.Kind + "-fixture",
                ProfileVersion = "1", GraphSha256 = new string('a', 64), ProfileSha256 = new string('b', 64),
                RequestHash = new string('c', 64), RuntimeFingerprint = w.RuntimeFingerprint, WorkerInstanceId = w.InstanceId
            }).ToList()
        };
        AiLocalMediaMeasurement.ValidatePlan(plan, topology);
        var evidence = new AiLocalMediaMeasurementEvidence { PlanId = plan.Id };
        var samples = new List<AiLocalMediaMeasurementSample>();
        var now = DateTime.UtcNow;
        for (var sequence = 0; sequence < 6; sequence++)
        {
            var sample = new AiLocalMediaMeasurementSample
            {
                PlanId = plan.Id, Sequence = sequence, CapturedAtUtc = now.AddMilliseconds(500 * sequence),
                Observation = LocalMediaPoolPolicyTests.Observation(topology, now.AddMilliseconds(500 * sequence)),
                RunningBusinessIds = plan.Items.Select(i => i.BusinessId).ToList()
            };
            foreach (var usage in sample.Observation.Workers)
            { usage.UsedVramMiB = 100; usage.UsedRamBytes = 1024 * 1024; }
            samples.Add(sample);
            evidence = AiLocalMediaMeasurement.Append(plan, topology, evidence, sample);
        }
        var recovered = AiLocalMediaMeasurement.RebuildEvidence(plan, topology, evidence, samples);
        var terminal = plan.Items.ToDictionary(i => i.BusinessId, _ => "Succeeded");
        var approvals = AiLocalMediaMeasurement.CreateReviewedApprovals(plan, recovered, topology, terminal);
        Assert.Equal(2, approvals.Count);
        Assert.All(approvals, a => { Assert.Equal(10, a.MeasuredImageConcurrency); Assert.Equal(2, a.MeasuredVideoConcurrency); });
        terminal[plan.Items[9].BusinessId] = "Unknown";
        Assert.Throws<InvalidOperationException>(() =>
            AiLocalMediaMeasurement.CreateReviewedApprovals(plan, recovered, topology, terminal));
        Assert.Empty(topology.Approvals);
    }

    [Fact]
    public void McpLimitsAndMeasurementAcceptTenPlusTwoWithoutAcceptingCallerApprovals()
    {
        var request = new JObject { ["ExpectedRevision"] = new string('a', 64), ["ImageConcurrency"] = 10, ["VideoConcurrency"] = 2 };
        var mapped = V8McpLogic.CreateLocalMediaLimitsRequest("Plan", request);
        Assert.Equal(10, mapped["Configuration"]!["poolLimits"]!.Value<int>("ImageConcurrency"));
        var items = new JArray(ExpandedPolicy().Workers.Select(w =>
            new JObject { ["BusinessId"] = "original-" + w.Id, ["WorkerId"] = w.Id }));
        var measurement = new JObject { ["RequestId"] = "isolated-expanded-measurement", ["ExpectedRevision"] = new string('a', 64), ["Items"] = items };
        V8McpLogic.ValidateMeasurementRequest("PlanMeasurement", measurement);
        items.Add(new JObject { ["BusinessId"] = "original-extra", ["WorkerId"] = "image-11" });
        Assert.Throws<ArgumentException>(() => V8McpLogic.ValidateMeasurementRequest("PlanMeasurement", measurement));
        request["ImageConcurrency"] = 11;
        Assert.Throws<ArgumentException>(() => V8McpLogic.CreateLocalMediaLimitsRequest("Plan", request));
    }

    [Fact]
    public void DynamicTenImagePatchKeepsOriginalApprovalAndPausedOrdersFrozen()
    {
        var policy = ExpandedPolicy();
        policy.ImageConcurrency = 2;
        foreach (var approval in policy.Approvals) approval.MeasuredImageConcurrency = 2;
        var runtime = new JObject
        {
            ["SchemaVersion"] = 2, ["Enabled"] = true, ["OsClient"] = "main", ["CoordinatorTenant"] = "main",
            ["ResourceId"] = "isolated-resource", ["Pool"] = JObject.FromObject(policy),
            ["Profiles"] = new JArray(policy.Approvals.Select(a => new JObject
            { ["Key"] = a.ProfileKey, ["Version"] = a.ProfileVersion, ["Kind"] = a.Kind, ["GraphSha256"] = a.GraphSha256 }))
        };
        var row = new JObject { ["AiLocalMediaRuntime"] = runtime.ToString() };
        var before = row.ToString();
        var updated = V8McpLogic.ApplyLocalMediaPatch(row, new JObject
        { ["poolLimits"] = new JObject { ["ImageConcurrency"] = 10, ["VideoConcurrency"] = 2 } }, "main");
        var after = JObject.Parse(updated.Value<string>("AiLocalMediaRuntime")!);
        Assert.Equal(10, after["Pool"]!.Value<int>("ImageConcurrency"));
        Assert.True(JToken.DeepEquals(runtime["Pool"]!["Approvals"], after["Pool"]!["Approvals"]));
        Assert.True(JToken.DeepEquals(runtime["Pool"]!["Workers"], after["Pool"]!["Workers"]));
        Assert.Equal(before, row.ToString());
        V8McpLogic.ValidateLocalMediaPoolTransition(runtime, after,
            new JObject { ["ActiveClaims"] = 2, ["PoolPendingOrRunning"] = 12, ["ClaimSchemaReady"] = true });
        after["Pool"]!["ImageConcurrency"] = 0; after["Enabled"] = false;
        V8McpLogic.ValidateLocalMediaPoolTransition(runtime, after,
            new JObject { ["ActiveClaims"] = 2, ["PoolPendingOrRunning"] = 12, ["ClaimSchemaReady"] = true });
    }

    [Fact]
    public void BoundedClaimReadPreservesAllTwelveIncludingUnknownAndRejectsThirteenth()
    {
        var policy = ExpandedPolicy();
        var claims = Enumerable.Range(0, 12).Select(i => LocalMediaPoolPolicyTests.Claim(policy, i)).ToList();
        claims[9].State = "Unknown";
        Assert.Same(claims, AiLocalMediaPoolStore.BoundedClaims(claims));
        Assert.Equal("Unknown", claims[9].State);
        claims.Add(LocalMediaPoolPolicyTests.Claim(policy, 0));
        Assert.Throws<InvalidOperationException>(() => AiLocalMediaPoolStore.BoundedClaims(claims));
    }

    [Theory]
    [InlineData("image-3")] [InlineData("image-9")] [InlineData("image-10")] [InlineData("video-2")]
    public void NewWorkerIdentityIsNativeRetainedAndExcludedWhenRuntimeUnavailable(string id)
    {
        var key = AiLocalMediaBackgroundTaskService.KeyForPoolWorker(id);
        Assert.Equal("__microi_native_ai_local_" + id.Replace('-', '_') + "__", key);
        Assert.True(AiLocalMediaBackgroundTaskService.IsWorker(key));
        Assert.True(BackgroundTaskArtifactRetention.IsRetainedWorker(key));
        Assert.Contains(key, AiLocalMediaBackgroundTaskService.ExcludeUnsupportedWorkers(Array.Empty<string>(), false));
    }
}
