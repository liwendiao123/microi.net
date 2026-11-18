using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>测量合同与完整证据回归；不把夹具数值当成实卡测量批准。</summary>
public sealed class LocalMediaMeasurementTests
{
    private static AiLocalMediaPoolPolicy Topology()
    {
        var topology = LocalMediaPoolPolicyTests.Policy();
        topology.Approvals.Clear();
        return topology;
    }

    private static AiLocalMediaMeasurementPlan Plan(AiLocalMediaPoolPolicy topology) => new()
    {
        Id = Guid.NewGuid().ToString("N"), Tenant = "fixture", OwnerId = "owner",
        ConfigurationRevision = new string('a', 64), PolicyRevision = topology.PolicyRevision,
        ResourceFingerprint = topology.ResourceFingerprint, MaximumObservedVramMiB = topology.MaximumReservedVramMiB,
        MinimumFreeVramMiB = topology.MinimumUnreservedVramMiB,
        MinimumAvailableRamBytes = topology.MinimumUnreservedRamBytes,
        Items = topology.Workers.Select(worker => new AiLocalMediaMeasurementReservation
        {
            WorkerId = worker.Id, BusinessId = "business-" + worker.Id, Kind = worker.Kind,
            ProfileKey = "profile-" + worker.Kind, ProfileVersion = "1", GraphSha256 = new string('a', 64),
            ProfileSha256 = new string('c', 64),
            RequestHash = new string('b', 64), RuntimeFingerprint = worker.RuntimeFingerprint,
            WorkerInstanceId = worker.InstanceId
        }).ToList()
    };

    private static AiLocalMediaMeasurementSample Sample(AiLocalMediaMeasurementPlan plan,
        AiLocalMediaPoolPolicy topology, int sequence, DateTime time) => new()
    {
        PlanId = plan.Id, Sequence = sequence, CapturedAtUtc = time,
        Observation = LocalMediaPoolPolicyTests.Observation(topology, time),
        RunningBusinessIds = plan.Items.Select(item => item.BusinessId).ToList()
    };

    [Fact]
    public void UnmeasuredPlanHasIndependentReservationAndNeverInventsProductionApproval()
    {
        var topology = Topology();
        var plan = Plan(topology);
        AiLocalMediaMeasurement.ValidatePlan(plan, topology);
        Assert.Empty(topology.Approvals);
        var serialized = JObject.FromObject(plan).ToString(Formatting.None);
        Assert.DoesNotContain("MeasurementSha256", serialized);
        Assert.DoesNotContain("MeasuredImageConcurrency", serialized);
        Assert.Throws<ArgumentException>(() => AiLocalMediaPoolPolicy.Parse(JObject.FromObject(topology)));
    }

    [Theory]
    [InlineData("foreign-policy")] [InlineData("foreign-gpu")] [InlineData("duplicate-worker")]
    [InlineData("duplicate-business")] [InlineData("changed-instance")] [InlineData("changed-runtime")]
    [InlineData("profile-version")] [InlineData("profile-hash")] [InlineData("missing-owner")]
    [InlineData("too-fast")] [InlineData("too-slow")] [InlineData("long-gap")] [InlineData("too-long")]
    [InlineData("gpu-budget")] [InlineData("gpu-floor")] [InlineData("host-floor")]
    [InlineData("disabled-worker")] [InlineData("kind")] [InlineData("ceiling")]
    public void InvalidOrUnboundedPlanIsRejectedBeforeExecution(string scenario)
    {
        var topology = Topology(); var plan = Plan(topology);
        switch (scenario)
        {
            case "foreign-policy": plan.PolicyRevision = new string('9', 64); break;
            case "foreign-gpu": plan.ResourceFingerprint = new string('9', 64); break;
            case "duplicate-worker": plan.Items[1].WorkerId = plan.Items[0].WorkerId; break;
            case "duplicate-business": plan.Items[1].BusinessId = plan.Items[0].BusinessId; break;
            case "changed-instance": plan.Items[0].WorkerInstanceId = new string('9', 64); break;
            case "changed-runtime": plan.Items[0].RuntimeFingerprint = new string('9', 64); break;
            case "profile-version": plan.Items[0].ProfileVersion = "1\n"; break;
            case "profile-hash": plan.Items[0].GraphSha256 = "not-a-hash"; break;
            case "missing-owner": plan.OwnerId = ""; break;
            case "too-fast": plan.SampleIntervalMs = 10; break;
            case "too-slow": plan.SampleIntervalMs = 5000; break;
            case "long-gap": plan.MaximumSampleGapMs = 6000; break;
            case "too-long": plan.MaximumDurationSeconds = 999999; break;
            case "gpu-budget": plan.MaximumObservedVramMiB++; break;
            case "gpu-floor": plan.MinimumFreeVramMiB = 0; break;
            case "host-floor": plan.MinimumAvailableRamBytes = 0; break;
            case "disabled-worker": topology.Workers[0].Enabled = false; break;
            case "kind": plan.Items[0].Kind = "video"; break;
            case "ceiling": topology.ImageConcurrency = 1; break;
        }
        Assert.Throws<ArgumentException>(() => AiLocalMediaMeasurement.ValidatePlan(plan, topology));
    }

    [Fact]
    public void ContinuousSamplesPreserveInputsAndProduceVerifiableOrderedChain()
    {
        var topology = Topology(); var plan = Plan(topology); var time = DateTime.UtcNow;
        var original = new AiLocalMediaMeasurementEvidence { PlanId = plan.Id };
        var before = JObject.FromObject(original).ToString();
        var first = Sample(plan, topology, 0, time);
        var once = AiLocalMediaMeasurement.Append(plan, topology, original, first);
        var replay = AiLocalMediaMeasurement.Append(plan, topology, original, first);
        Assert.Equal(before, JObject.FromObject(original).ToString());
        Assert.Equal(1, once.SampleCount);
        Assert.Equal(once.SampleChainSha256, replay.SampleChainSha256);
        Assert.Matches("^[a-f0-9]{64}$", once.SampleChainSha256);
        var twice = AiLocalMediaMeasurement.Append(plan, topology, once, Sample(plan, topology, 1, time.AddMilliseconds(500)));
        Assert.NotEqual(once.SampleChainSha256, twice.SampleChainSha256);
        Assert.Equal(500, twice.LongestSampleGapMs);
    }

    [Theory]
    [InlineData("wrong-plan")] [InlineData("wrong-sequence")] [InlineData("clock-kind")]
    [InlineData("stale")] [InlineData("future")] [InlineData("negative-resource")]
    [InlineData("duplicate-worker")] [InlineData("foreign-running")] [InlineData("duplicate-running")]
    public void MalformedSamplesCannotBeAppended(string scenario)
    {
        var topology = Topology(); var plan = Plan(topology); var time = DateTime.UtcNow;
        var before = new AiLocalMediaMeasurementEvidence { PlanId = plan.Id };
        var sample = Sample(plan, topology, 0, time);
        switch (scenario)
        {
            case "wrong-plan": sample.PlanId = Guid.NewGuid().ToString("N"); break;
            case "wrong-sequence": sample.Sequence = 1; break;
            case "clock-kind": sample.CapturedAtUtc = DateTime.SpecifyKind(time, DateTimeKind.Unspecified); break;
            case "stale": sample.Observation.ObservedAtUtc = time.AddSeconds(-10); break;
            case "future": sample.Observation.ObservedAtUtc = time.AddMilliseconds(1); break;
            case "negative-resource": sample.Observation.FreeVramMiB = -1; break;
            case "duplicate-worker": sample.Observation.Workers.Add(sample.Observation.Workers[0]); break;
            case "foreign-running": sample.RunningBusinessIds[0] = "unrelated"; break;
            case "duplicate-running": sample.RunningBusinessIds.Add(sample.RunningBusinessIds[0]); break;
        }
        Assert.Throws<ArgumentException>(() => AiLocalMediaMeasurement.Append(plan, topology, before, sample));
        Assert.Equal(0, before.SampleCount);
    }

    [Theory]
    [InlineData("gap", "SampleGapExceeded")]
    [InlineData("gpu-ceiling", "MeasurementResourceLimitExceeded")]
    [InlineData("gpu-floor", "MeasurementResourceLimitExceeded")]
    [InlineData("host-floor", "MeasurementResourceLimitExceeded")]
    [InlineData("instance", "WorkerInstanceChanged")]
    [InlineData("duration", "MeasurementDurationExceeded")]
    public void AnInvalidMeasurementStaysRejectedAfterLaterHealthyObservations(string scenario, string expected)
    {
        var topology = Topology(); var plan = Plan(topology); var time = DateTime.UtcNow;
        var first = AiLocalMediaMeasurement.Append(plan, topology, new() { PlanId = plan.Id }, Sample(plan, topology, 0, time));
        var sample = Sample(plan, topology, 1, time.AddMilliseconds(500));
        switch (scenario)
        {
            case "gap": sample.CapturedAtUtc = time.AddSeconds(4); sample.Observation.ObservedAtUtc = sample.CapturedAtUtc; break;
            case "gpu-ceiling": sample.Observation.FreeVramMiB = 9000; break;
            case "gpu-floor": sample.Observation.FreeVramMiB = 7999; break;
            case "host-floor": sample.Observation.HostAvailableRamBytes = 1; break;
            case "instance": sample.Observation.Workers[0].InstanceId = new string('9', 64); break;
            case "duration": sample.CapturedAtUtc = time.AddHours(2); sample.Observation.ObservedAtUtc = sample.CapturedAtUtc; break;
        }
        var failed = AiLocalMediaMeasurement.Append(plan, topology, first, sample);
        Assert.Contains(expected, failed.RejectionReasons);
        var healthy = AiLocalMediaMeasurement.Append(plan, topology, failed,
            Sample(plan, topology, 2, sample.CapturedAtUtc.AddMilliseconds(500)));
        Assert.Contains(expected, healthy.RejectionReasons);
    }

    [Fact]
    public void SubmittedOrSerialSuccessIsNotProofOfSimultaneousCombination()
    {
        var topology = Topology(); var plan = Plan(topology); var time = DateTime.UtcNow;
        var evidence = new AiLocalMediaMeasurementEvidence { PlanId = plan.Id };
        for (var i = 0; i < 6; i++)
        {
            var sample = Sample(plan, topology, i, time.AddMilliseconds(i * 500));
            sample.RunningBusinessIds = new() { plan.Items[0].BusinessId };
            evidence = AiLocalMediaMeasurement.Append(plan, topology, evidence, sample);
        }
        var terminal = plan.Items.ToDictionary(item => item.BusinessId, _ => "Succeeded");
        Assert.Equal("MeasurementOverlapNotObserved", AiLocalMediaMeasurement.ReviewRejection(plan, evidence, terminal));
    }

    [Theory]
    [InlineData("Unknown")] [InlineData("Failed")] [InlineData("Submitted")]
    public void EveryOriginalMustHaveSucceededBeforeEvidenceCanBeReviewed(string state)
    {
        var topology = Topology(); var plan = Plan(topology);
        var terminal = plan.Items.ToDictionary(item => item.BusinessId, _ => "Succeeded");
        terminal[plan.Items[0].BusinessId] = state;
        Assert.Equal("MeasurementTasksIncomplete", AiLocalMediaMeasurement.ReviewRejection(plan,
            new() { PlanId = plan.Id }, terminal));
    }

    [Fact]
    public void CompleteObservedOverlapAllowsReviewWithoutAutomaticallyCreatingAnApproval()
    {
        var topology = Topology(); var plan = Plan(topology); var time = DateTime.UtcNow;
        var evidence = new AiLocalMediaMeasurementEvidence { PlanId = plan.Id };
        for (var i = 0; i < 6; i++)
        {
            var sample = Sample(plan, topology, i, time.AddMilliseconds(i * 500));
            foreach (var usage in sample.Observation.Workers) { usage.UsedVramMiB = 100; usage.UsedRamBytes = 1024 * 1024; }
            evidence = AiLocalMediaMeasurement.Append(plan, topology, evidence, sample);
        }
        Assert.Null(AiLocalMediaMeasurement.ReviewRejection(plan, evidence,
            plan.Items.ToDictionary(item => item.BusinessId, _ => "Succeeded")));
        Assert.Empty(topology.Approvals);
    }

    private static (List<AiLocalMediaMeasurementSample> Samples, AiLocalMediaMeasurementEvidence Evidence)
        Observed(AiLocalMediaMeasurementPlan plan, AiLocalMediaPoolPolicy topology, long vram = 100, long ram = 1024 * 1024)
    {
        var samples = new List<AiLocalMediaMeasurementSample>();
        var evidence = new AiLocalMediaMeasurementEvidence { PlanId = plan.Id };
        var time = DateTime.UtcNow;
        for (var i = 0; i < 6; i++)
        {
            var sample = Sample(plan, topology, i, time.AddMilliseconds(i * 500));
            foreach (var usage in sample.Observation.Workers) { usage.UsedVramMiB = vram; usage.UsedRamBytes = ram; }
            samples.Add(sample);
            evidence = AiLocalMediaMeasurement.Append(plan, topology, evidence, sample);
        }
        return (samples, evidence);
    }

    [Theory]
    [InlineData(1, 0)] [InlineData(0, 1)] [InlineData(2, 0)] [InlineData(0, 2)] [InlineData(2, 2)]
    public void ReviewedApprovalUsesActualCombinationAndTenPercentWorstWorkerMargin(int images, int videos)
    {
        var topology = Topology(); var plan = Plan(topology);
        plan.Items = plan.Items.Where(item => item.Kind == "image").Take(images)
            .Concat(plan.Items.Where(item => item.Kind == "video").Take(videos)).ToList();
        var (samples, evidence) = Observed(plan, topology);
        var recovered = AiLocalMediaMeasurement.RebuildEvidence(plan, topology, evidence, samples);
        var approvals = AiLocalMediaMeasurement.CreateReviewedApprovals(plan, recovered, topology,
            plan.Items.ToDictionary(item => item.BusinessId, _ => "Succeeded"));
        Assert.Equal((images > 0 ? 1 : 0) + (videos > 0 ? 1 : 0), approvals.Count);
        Assert.All(approvals, approval =>
        {
            Assert.Equal(110, approval.ReservedVramMiB);
            Assert.Equal(1153434, approval.ReservedRamBytes);
            Assert.Equal(images, approval.MeasuredImageConcurrency);
            Assert.Equal(videos, approval.MeasuredVideoConcurrency);
            Assert.Matches("^[a-f0-9]{64}$", approval.MeasurementSha256);
        });
        Assert.Empty(topology.Approvals);
    }

    [Theory]
    [InlineData("missing")] [InlineData("extra")] [InlineData("reordered")] [InlineData("modified")]
    [InlineData("fake-summary")] [InlineData("fake-chain")]
    public void FullRawSampleReplayRejectsAnyMissingOrAlteredEvidence(string scenario)
    {
        var topology = Topology(); var plan = Plan(topology);
        var (samples, evidence) = Observed(plan, topology);
        switch (scenario)
        {
            case "missing": samples.RemoveAt(5); break;
            case "extra": samples.Add(Sample(plan, topology, 6, samples[5].CapturedAtUtc.AddMilliseconds(500))); break;
            case "reordered": (samples[1], samples[2]) = (samples[2], samples[1]); break;
            case "modified": samples[2].Observation.Workers[0].UsedVramMiB++; break;
            case "fake-summary": evidence.MaximumObservedVramMiB++; break;
            case "fake-chain": evidence.SampleChainSha256 = new string('0', 64); break;
        }
        Assert.ThrowsAny<Exception>(() => AiLocalMediaMeasurement.RebuildEvidence(plan, topology, evidence, samples));
        Assert.Empty(topology.Approvals);
    }

    [Theory]
    [InlineData("vram")] [InlineData("ram")]
    public void MarginMustFitForEveryConcurrentWorkerAndCannotBeClipped(string resource)
    {
        var topology = Topology(); var plan = Plan(topology);
        var (samples, evidence) = Observed(plan, topology, resource == "vram" ? 15000 : 100,
            resource == "ram" ? 27L << 30 : 1024 * 1024);
        Assert.Null(AiLocalMediaMeasurement.ReviewRejection(plan, evidence,
            plan.Items.ToDictionary(item => item.BusinessId, _ => "Succeeded")));
        Assert.Equal("MeasurementReserveMarginUnavailable", Assert.Throws<InvalidOperationException>(() =>
            AiLocalMediaMeasurement.CreateReviewedApprovals(plan, evidence, topology,
                plan.Items.ToDictionary(item => item.BusinessId, _ => "Succeeded"))).Message);
    }

    [Theory]
    [InlineData("Unknown")] [InlineData("Failed")] [InlineData("Submitted")]
    public void ApprovalCreationRejectsNonSuccessfulOriginalDespiteHealthyOverlap(string status)
    {
        var topology = Topology(); var plan = Plan(topology);
        var (_, evidence) = Observed(plan, topology);
        var terminal = plan.Items.ToDictionary(item => item.BusinessId, _ => "Succeeded");
        terminal[plan.Items[0].BusinessId] = status;
        Assert.Equal("MeasurementTasksIncomplete", Assert.Throws<InvalidOperationException>(() =>
            AiLocalMediaMeasurement.CreateReviewedApprovals(plan, evidence, topology, terminal)).Message);
    }

    [Fact]
    public void SameProfileKeyCannotCombineDifferentFrozenBindingsIntoOneApproval()
    {
        var topology = Topology(); var plan = Plan(topology);
        plan.Items[1].ProfileSha256 = new string('d', 64);
        var (_, evidence) = Observed(plan, topology);
        Assert.Equal("MeasurementProfileIdentityConflict", Assert.Throws<InvalidOperationException>(() =>
            AiLocalMediaMeasurement.CreateReviewedApprovals(plan, evidence, topology,
                plan.Items.ToDictionary(item => item.BusinessId, _ => "Succeeded"))).Message);
    }

    [Theory]
    [InlineData(null, 0, 0, false)]
    [InlineData("observer", 1, 0, true)]
    [InlineData(null, 0, 1, true)]
    [InlineData("observer", 1, 5, true)]
    public void PersistedObserverBeforeFirstSampleStillMakesRecoveryUnapprovable(string? observer, long fence, int samples, bool rejected)
    {
        var state = new JObject
        {
            ["ObserverTaskId"] = observer, ["ObserverFence"] = fence, ["CancelRequested"] = false,
            ["Evidence"] = JObject.FromObject(new AiLocalMediaMeasurementEvidence { SampleCount = samples })
        };
        LocalMediaMeasurementLedger.MarkObserverRestart(state);
        LocalMediaMeasurementLedger.MarkObserverRestart(state);
        Assert.Equal(rejected, state.Value<bool>("CancelRequested"));
        Assert.Equal(rejected ? 1 : 0, ((JArray)state["Evidence"]!["RejectionReasons"]!).Count);
    }
}
