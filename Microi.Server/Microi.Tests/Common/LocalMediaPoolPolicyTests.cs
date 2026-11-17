using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>纯容量准入；实卡峰值和 MySQL 行锁由独立验收证明。</summary>
public sealed class LocalMediaPoolPolicyTests
{
    internal static AiLocalMediaPoolPolicy Policy()
    {
        var policy = new AiLocalMediaPoolPolicy
        {
            Protocol = AiLocalMediaPoolPolicy.CurrentProtocol, PolicyRevision = new string('a', 64),
            ResourceFingerprint = new string('b', 64), ImageConcurrency = 2, VideoConcurrency = 2,
            MaximumReservedVramMiB = 64000, MaximumReservedRamBytes = 112L << 30,
            MinimumUnreservedVramMiB = 8000, MinimumUnreservedRamBytes = 8L << 30, MaximumObservationAgeMs = 5000,
            HostGrowthReserveBytes = 0, HostGrowthMeasurementSha256 = new string('c', 64)
        };
        // 保留既有2+2配置夹具；新上限由独立扩容回归验证，不能随运行时白名单改变旧样本。
        foreach (var id in new[] { "image-1", "image-2", "video-1", "video-2" })
            policy.Workers.Add(new AiLocalMediaPoolWorker { Id = id, Kind = id.Split('-')[0], Enabled = true,
                Endpoint = "http://microi-media-" + id + ":8188/", InstanceId = new string((char)('c' + policy.Workers.Count), 64),
                RuntimeFingerprint = new string('f', 64) });
        foreach (var kind in new[] { "image", "video" })
            policy.Approvals.Add(new AiLocalMediaPoolApproval { ProfileKey = kind + "-fixture", ProfileVersion = "1", Kind = kind,
                GraphSha256 = new string('a', 64), RuntimeFingerprint = new string('f', 64), MeasurementSha256 = new string('b', 64),
                ReservedVramMiB = kind == "image" ? 6000 : 25000, ReservedRamBytes = (kind == "image" ? 16L : 36L) << 30,
                MeasuredImageConcurrency = 2, MeasuredVideoConcurrency = 2 });
        return policy;
    }
    internal static AiLocalMediaPoolObservation Observation(AiLocalMediaPoolPolicy policy, DateTime now) => new()
    {
        ResourceFingerprint = policy.ResourceFingerprint, ObservedAtUtc = now, TotalVramMiB = 73415, FreeVramMiB = 73415,
        HostAvailableRamBytes = 128L << 30, Workers = policy.Workers.Select(worker => new AiLocalMediaPoolWorkerUsage
        { WorkerId = worker.Id, InstanceId = worker.InstanceId, UsedVramMiB = 0, UsedRamBytes = 0 }).ToList()
    };
    internal static AiLocalMediaPoolClaim Claim(AiLocalMediaPoolPolicy policy, int index)
    {
        var worker = policy.Workers[index]; var approval = policy.Approvals.Single(item => item.Kind == worker.Kind);
        return new() { ResourceId = "isolated-resource", WorkerId = worker.Id, WorkerInstanceId = worker.InstanceId,
            TaskKey = Guid.NewGuid().ToString("N"), BackgroundTaskId = Guid.NewGuid().ToString("N"), Fence = 1,
            PromptId = Guid.NewGuid().ToString("D"), State = "Preparing", Kind = worker.Kind, ProfileKey = approval.ProfileKey,
            ReservedVramMiB = approval.ReservedVramMiB, ReservedRamBytes = approval.ReservedRamBytes,
            MeasuredImageConcurrency = approval.MeasuredImageConcurrency, MeasuredVideoConcurrency = approval.MeasuredVideoConcurrency,
            RuntimeFingerprint = approval.RuntimeFingerprint, ProfileHash = new string('a', 64), PolicyRevision = policy.PolicyRevision };
    }
    private static string? Admit(AiLocalMediaPoolPolicy p, int worker, List<AiLocalMediaPoolClaim> claims,
        AiLocalMediaPoolObservation o, DateTime now) => AiLocalMediaPoolAdmission.Evaluate(p,
            p.Approvals.Single(item => item.Kind == p.Workers[worker].Kind), p.Workers[worker], claims, o, now);

    [Fact]
    public void ApprovedFourWorkerBudgetCanFitWithoutClaimingActualGpuCapacity()
    {
        var p = AiLocalMediaPoolPolicy.Parse(JObject.FromObject(Policy())); var now = DateTime.UtcNow;
        var observed = Observation(p, now); var claims = new List<AiLocalMediaPoolClaim>();
        for (var i = 0; i < p.Workers.Count; i++) { Assert.Null(Admit(p, i, claims, observed, now)); claims.Add(Claim(p, i)); }
        Assert.Equal(4, claims.Count);
    }
    [Fact]
    public void DeserializedApprovedWorkerAndProfileKeepAdmissionButChangesAreRejected()
    {
        var p = Policy(); var now = DateTime.UtcNow; var o = Observation(p, now);
        var worker = JObject.FromObject(p.Workers[0]).ToObject<AiLocalMediaPoolWorker>()!;
        var approval = JObject.FromObject(p.Approvals[0]).ToObject<AiLocalMediaPoolApproval>()!;
        Assert.Null(AiLocalMediaPoolAdmission.Evaluate(p, approval, worker, new List<AiLocalMediaPoolClaim>(), o, now));
        approval.ReservedRamBytes--;
        Assert.Equal("WorkerNotApproved", AiLocalMediaPoolAdmission.Evaluate(p, approval, worker, new List<AiLocalMediaPoolClaim>(), o, now));
        approval.ReservedRamBytes++;
        worker.InstanceId = new string('9', 64);
        Assert.Equal("WorkerNotApproved", AiLocalMediaPoolAdmission.Evaluate(p, approval, worker, new List<AiLocalMediaPoolClaim>(), o, now));
    }
    [Theory]
    [InlineData("Endpoint")] [InlineData("ConcurrencyKey")] [InlineData("ApiKey")]
    public void UnknownPoolFieldsAreRejected(string field)
    {
        var raw = JObject.FromObject(Policy()); raw[field] = "caller";
        Assert.Throws<ArgumentException>(() => AiLocalMediaPoolPolicy.Parse(raw));
    }
    [Theory]
    [InlineData("coerce-number")] [InlineData("coerce-bool")] [InlineData("worker-prefix")]
    [InlineData("duplicate-endpoint")] [InlineData("ceiling-three")] [InlineData("unmeasured")]
    public void InvalidControlContractsFailClosed(string scenario)
    {
        var raw = JObject.FromObject(Policy());
        switch (scenario)
        {
            case "coerce-number": raw["ImageConcurrency"] = "2"; break;
            case "coerce-bool": raw["Workers"]![0]!["Enabled"] = "true"; break;
            case "worker-prefix": raw["Workers"]![0]!["Id"] = "image-1-extra"; break;
            case "duplicate-endpoint": raw["Workers"]![1]!["Endpoint"] = raw["Workers"]![0]!["Endpoint"]!.DeepClone(); break;
            case "ceiling-three": raw["VideoConcurrency"] = 3; break;
            case "unmeasured": raw["Approvals"]![0]!["MeasuredImageConcurrency"] = 0; break;
        }
        Assert.Throws<ArgumentException>(() => AiLocalMediaPoolPolicy.Parse(raw));
    }
    [Theory]
    [InlineData("same-worker", "WorkerBusy")]
    [InlineData("category", "ConfiguredConcurrencyReached")]
    [InlineData("budget", "ReservedResourceBudgetReached")]
    [InlineData("host", "WaitingForHostMemory")]
    [InlineData("gpu", "WaitingForGpuMemory")]
    [InlineData("stale", "ResourceObservationUnavailable")]
    [InlineData("future", "ResourceObservationUnavailable")]
    [InlineData("new-instance", "WorkerInstanceChanged")]
    [InlineData("unknown", "ReservedResourceBudgetReached")]
    [InlineData("future-growth", "WaitingForHostMemory")]
    [InlineData("frozen-limit", "CombinationNotMeasured")]
    [InlineData("mixed", "CombinationNotMeasured")]
    [InlineData("overrun", "MeasuredBudgetExceeded")]
    [InlineData("duplicate", "PoolStateUncertain")]
    [InlineData("unknown-state", "PoolStateUncertain")]
    [InlineData("cpu-future-growth", "WaitingForHostMemory")]
    public void ResourcesAndFrozenClaimsConstrainConfiguredCeilings(string scenario, string reason)
    {
        var p = Policy(); var now = DateTime.UtcNow; var o = Observation(p, now);
        var claims = new List<AiLocalMediaPoolClaim>(); var worker = 0;
        switch (scenario)
        {
            case "same-worker": claims.Add(Claim(p, 0)); break;
            case "category": p.ImageConcurrency = 1; claims.Add(Claim(p, 1)); break;
            case "budget": p.MaximumReservedRamBytes = 90L << 30; claims.AddRange(new[] { Claim(p, 0), Claim(p, 1), Claim(p, 2) }); worker = 3; break;
            case "host": o.HostAvailableRamBytes = 40L << 30; worker = 2; break;
            case "gpu": o.FreeVramMiB = 32000; worker = 2; break;
            case "stale": o.ObservedAtUtc = now.AddSeconds(-6); break;
            case "future": o.ObservedAtUtc = now.AddSeconds(1); break;
            case "new-instance": o.Workers[1].InstanceId = new string('a', 64); claims.Add(Claim(p, 1)); break;
            case "unknown": p.MaximumReservedRamBytes = 40L << 30; claims.Add(Claim(p, 2)); claims[0].State = "Unknown"; break;
            case "future-growth": o.HostAvailableRamBytes = 70L << 30; o.Workers[2].UsedRamBytes = 1L << 30; claims.Add(Claim(p, 2)); worker = 3; break;
            case "frozen-limit": claims.Add(Claim(p, 2)); claims[0].MeasuredImageConcurrency = 0; claims[0].MeasuredVideoConcurrency = 1; break;
            case "mixed": p.Approvals[0].MeasuredVideoConcurrency = 0; claims.Add(Claim(p, 2)); break;
            case "overrun": o.Workers[1].UsedVramMiB = 7000; claims.Add(Claim(p, 1)); break;
            case "duplicate": claims.AddRange(new[] { Claim(p, 1), Claim(p, 1) }); break;
            case "unknown-state": claims.Add(Claim(p, 1)); claims[0].State = "unexpected"; break;
            case "cpu-future-growth": o.HostAvailableRamBytes = 48L << 30; p.HostGrowthReserveBytes = 32L << 30; break;
        }
        Assert.Equal(reason, Admit(p, worker, claims, o, now));
    }
    [Fact]
    public void ResidentResourcesAreNotDoubleCounted()
    {
        var p = Policy(); var now = DateTime.UtcNow; var o = Observation(p, now);
        o.HostAvailableRamBytes = 48L << 30; o.FreeVramMiB = 40000;
        o.Workers[2].UsedRamBytes = 36L << 30; o.Workers[2].UsedVramMiB = 25000;
        Assert.Null(Admit(p, 3, new() { Claim(p, 2) }, o, now));
    }
}
