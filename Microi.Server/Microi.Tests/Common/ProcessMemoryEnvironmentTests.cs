using Microi.net;

namespace Microi.Tests.Common;

public sealed class ProcessMemoryEnvironmentTests
{
    private const long MiB = 1024L * 1024;
    private const long GiB = 1024L * MiB;

    [Fact]
    public void UnlimitedLeaf_UsesVisibleAncestorBudgetAndMatchingUsage()
    {
        var files = Fixture("/pool/api");
        Group(files, "/pool/api", 1 * GiB, "max");
        Group(files, "/pool", 13 * GiB, (14 * GiB).ToString());
        Group(files, "", 15 * GiB, "max");
        var value = Read(files);
        Assert.Equal(14 * GiB, value.EffectiveMemoryBytes);
        Assert.Equal("CgroupV2AncestorMemoryMax", value.EffectiveMemorySource);
        Assert.Equal(1 * GiB, value.Cgroups[0].CurrentBytes);
        Assert.Equal(13 * GiB, value.Cgroups[1].CurrentBytes);
        Assert.Equal("VisibleAncestors", value.HierarchyVisibility);
    }

    [Fact]
    public void FiniteLeaf_WinsOverLargerAncestorAndHost()
    {
        var files = Fixture("/pool/api");
        Group(files, "/pool/api", 1 * GiB, (2 * GiB).ToString());
        Group(files, "/pool", 13 * GiB, (14 * GiB).ToString());
        var value = Read(files);
        Assert.Equal(2 * GiB, value.EffectiveMemoryBytes);
        Assert.Equal("CgroupV2MemoryMax", value.EffectiveMemorySource);
    }

    [Fact]
    public void HostRootCurrent_DoesNotReplaceSelectedLeaf()
    {
        var files = Fixture("/api");
        Group(files, "/api", 512 * MiB, (2 * GiB).ToString());
        Group(files, "", 15 * GiB, "max");
        Assert.Equal(512 * MiB, Read(files).Cgroups[0].CurrentBytes);
    }

    [Fact]
    public void PrivateNamespace_DoesNotInventHiddenAncestorBudget()
    {
        var files = Fixture("/");
        Group(files, "", 1 * GiB, "max");
        var value = Read(files);
        Assert.Single(value.Cgroups);
        Assert.Equal("MountRootOnly", value.HierarchyVisibility);
        Assert.True(value.HiddenAncestorsPossible);
        Assert.Equal(16 * GiB, value.EffectiveMemoryBytes);
        Assert.Equal("LinuxMemTotal", value.EffectiveMemorySource);
    }

    [Fact]
    public void BindMountRoot_IsRemovedFromMembershipExactlyOnce()
    {
        var files = Fixture("/pool/api");
        files["/proc/self/mountinfo"] = "31 23 0:26 /pool /sys/fs/cgroup rw - cgroup2 cgroup rw\n";
        Group(files, "/api", 512 * MiB, (2 * GiB).ToString());
        Group(files, "", 1 * GiB, (4 * GiB).ToString());
        var value = Read(files);
        Assert.Equal(512 * MiB, value.Cgroups[0].CurrentBytes);
        Assert.Equal(2 * GiB, value.EffectiveMemoryBytes);
    }

    [Fact]
    public void TraversalMembership_IsRejectedInsteadOfReadingOutsideCgroups()
    {
        var files = Fixture("/../../etc");
        var reads = new List<string>();
        var value = ProcessMemoryEnvironment.ReadLinux(path => { reads.Add(path); return files.GetValueOrDefault(path); });
        Assert.Empty(value.Cgroups);
        Assert.DoesNotContain(reads, path => path.Contains("..", StringComparison.Ordinal));
        Assert.Equal(16 * GiB, value.EffectiveMemoryBytes);
    }

    [Fact]
    public void DeepHierarchy_IsBoundedAndReportsIncompleteEvidence()
    {
        var member = "/" + string.Join('/', Enumerable.Range(0, 30).Select(n => "g" + n));
        var files = Fixture(member);
        var path = member;
        while (path.Length > 0)
        {
            Group(files, path, 1 * GiB, (2 * GiB).ToString());
            path = path[..path.LastIndexOf('/')];
        }
        var value = Read(files);
        Assert.Equal(ProcessMemoryEnvironment.MaximumCgroups, value.Cgroups.Count);
        Assert.True(value.HierarchyTruncated);
    }

    [Fact]
    public void MissingMemoryAndPsi_AreUnknownAndDoNotRejectHealthyWork()
    {
        var value = Read(new Dictionary<string, string>());
        Assert.Null(value.HostAvailableBytes);
        Assert.Null(value.EffectiveMemoryBytes);
        Assert.Equal("", value.AdmissionPressureReason());
        Assert.Equal("Unavailable", value.HierarchyVisibility);
    }

    [Fact]
    public void HostPressure_DoesNotTurnHealthyApiRssIntoHardPressure()
    {
        var files = Fixture("/");
        files["/proc/meminfo"] = "MemTotal: 16777216 kB\nMemAvailable: 409600 kB\n";
        var environment = Read(files);
        var options = ProcessMemoryGuardOptions.ForCapacity(new ProcessMemoryCapacity(16 * GiB, "TestHost"));
        Assert.Equal("HostMemoryPressure", environment.AdmissionPressureReason());
        Assert.Equal(ProcessMemoryPressureLevel.Normal, options.Evaluate(512 * MiB));
    }

    [Theory]
    [InlineData(2143875072L)]
    [InlineData(2355453952L)]
    [InlineData(2812538880L)]
    public void SharedHostRecoversWhenAvailableMemoryStabilizesWithoutStalls(long available)
    {
        var sample = new ProcessMemoryEnvironmentSnapshot
        {
            HostTotalBytes = 32688967680L, HostAvailableBytes = available,
            HostMemorySomeAvg10 = 0, HostMemoryFullAvg10 = 0
        };
        Assert.Empty(sample.AdmissionPressureReason());
        Assert.Empty(sample.AdmissionPressureReason(recovering: true));
        sample.HostMemorySomeAvg10 = null;
        sample.HostMemoryFullAvg10 = null;
        Assert.Empty(sample.AdmissionPressureReason(recovering: true));
    }

    [Fact]
    public void HostReserveNeedsMemoryStallsExceptAtCriticalHeadroom()
    {
        var sample = new ProcessMemoryEnvironmentSnapshot { HostTotalBytes = 32 * GiB, HostAvailableBytes = 1500 * MiB };
        Assert.Empty(sample.AdmissionPressureReason());
        sample.HostMemorySomeAvg10 = 1.5;
        Assert.Equal("HostMemoryPressure", sample.AdmissionPressureReason());
        sample.HostMemorySomeAvg10 = 0;
        sample.HostMemoryFullAvg10 = 0.5;
        Assert.Equal("HostMemoryPressure", sample.AdmissionPressureReason());
        sample.HostAvailableBytes = 2300 * MiB;
        Assert.Empty(sample.AdmissionPressureReason(recovering: true));
        sample.HostMemoryFullAvg10 = 0;
        sample.HostAvailableBytes = 450 * MiB;
        Assert.Equal("HostMemoryPressure", sample.AdmissionPressureReason());
        sample.HostAvailableBytes = 550 * MiB;
        Assert.Equal("HostMemoryPressure", sample.AdmissionPressureReason(recovering: true));
        sample.HostAvailableBytes = 750 * MiB;
        Assert.Empty(sample.AdmissionPressureReason(recovering: true));
    }

    [Fact]
    public void SmallHostStillHasAProportionalEmergencyReserve()
    {
        var sample = new ProcessMemoryEnvironmentSnapshot { HostTotalBytes = GiB, HostAvailableBytes = 24 * MiB };
        Assert.Equal("HostMemoryPressure", sample.AdmissionPressureReason());
        sample.HostAvailableBytes = 90 * MiB;
        Assert.Empty(sample.AdmissionPressureReason(recovering: true));
    }

    [Fact]
    public void SharedPoolPressure_UsesAncestorCurrent_NotApiRss()
    {
        var files = Fixture("/pool/api");
        Group(files, "/pool/api", 512 * MiB, "max");
        Group(files, "/pool", 9700 * MiB, (10000 * MiB).ToString(), inactiveFile: 0);
        var value = Read(files);
        Assert.Equal("SharedCgroupMemoryPressure", value.AdmissionPressureReason());
        var options = ProcessMemoryGuardOptions.ForCapacity(new ProcessMemoryCapacity(10 * GiB, "SharedTest"));
        Assert.Equal(ProcessMemoryPressureLevel.Normal, options.Evaluate(512 * MiB));
    }

    [Fact]
    public void ReclaimableFileCacheAlone_DoesNotCauseAdmissionRejection()
    {
        var files = Fixture("/api");
        Group(files, "/api", 9700 * MiB, (10000 * MiB).ToString(), inactiveFile: 8000 * MiB);
        Assert.Equal("", Read(files).AdmissionPressureReason());
        files["/sys/fs/cgroup/api/memory.pressure"] = "some avg10=1.20 avg60=0.5 avg300=0.1 total=100\n";
        Assert.Equal("CgroupMemoryPressure", Read(files).AdmissionPressureReason());
    }

    [Fact]
    public void Recovery_HasHysteresisButDoesNotLatchWhenSignalsDisappear()
    {
        var files = Fixture("/api");
        Group(files, "/api", 9000 * MiB, (10000 * MiB).ToString(), inactiveFile: 0);
        var value = Read(files);
        Assert.Equal("", value.AdmissionPressureReason());
        Assert.Equal("CgroupMemoryPressure", value.AdmissionPressureReason(recovering: true));
        Group(files, "/api", 5000 * MiB, (10000 * MiB).ToString(), inactiveFile: 0);
        Assert.Equal("", Read(files).AdmissionPressureReason(recovering: true));
    }

    [Fact]
    public void OwnRssRecovery_DoesNotRelatchWhileSharedPressureKeepsRequestsRejected()
    {
        var options = new ProcessMemoryGuardOptions { Enabled = true, SoftLimitBytes = 1000, HardLimitBytes = 1200 };
        var ownPressure = options.ShouldRejectForOwnMemory(1000, previouslyOwnPressure: false);
        Assert.True(ownPressure);
        // 共享池仍有压力，组合拒绝及日志位可以保留；自身状态已在849时恢复。
        ownPressure = options.ShouldRejectForOwnMemory(849, ownPressure);
        Assert.False(ownPressure);
        ownPressure = options.ShouldRejectForOwnMemory(900, ownPressure);
        Assert.False(ownPressure);
    }

    [Fact]
    public void OwnRssPressure_PreservesOriginal85PercentRecoveryBoundary()
    {
        var options = new ProcessMemoryGuardOptions { Enabled = true, SoftLimitBytes = 1000, HardLimitBytes = 1200 };
        var ownPressure = options.ShouldRejectForOwnMemory(1000, previouslyOwnPressure: false);
        ownPressure = options.ShouldRejectForOwnMemory(900, ownPressure);
        Assert.True(ownPressure);
        ownPressure = options.ShouldRejectForOwnMemory(850, ownPressure);
        Assert.True(ownPressure);
        ownPressure = options.ShouldRejectForOwnMemory(849, ownPressure);
        Assert.False(ownPressure);
        Assert.False(options.ShouldRejectForOwnMemory(900, ownPressure));
    }

    [Fact]
    public void V1UnlimitedSentinel_IsIgnoredAndAncestorLimitIsHonored()
    {
        var files = Fixture("/unused");
        files["/proc/self/cgroup"] = "5:memory:/pool/api\n";
        files["/sys/fs/cgroup/memory/pool/api/memory.usage_in_bytes"] = (512 * MiB).ToString();
        files["/sys/fs/cgroup/memory/pool/api/memory.limit_in_bytes"] = "9223372036854771712";
        files["/sys/fs/cgroup/memory/pool/memory.usage_in_bytes"] = (1 * GiB).ToString();
        files["/sys/fs/cgroup/memory/pool/memory.limit_in_bytes"] = (3 * GiB).ToString();
        var value = Read(files);
        Assert.Equal(3 * GiB, value.EffectiveMemoryBytes);
        Assert.Equal("CgroupV1AncestorMemoryLimit", value.EffectiveMemorySource);
        Assert.Null(value.Cgroups[0].LimitBytes);
    }

    [Fact]
    public void InvalidPsiAndOverflowedNumbers_DoNotBecomePressureSignals()
    {
        var files = Fixture("/");
        files["/proc/meminfo"] = "MemTotal: 9223372036854775807 kB\nMemAvailable: unavailable\n";
        files["/proc/pressure/memory"] = "some avg10=NaN\nfull avg10=Infinity\n";
        var value = Read(files);
        Assert.Null(value.HostTotalBytes);
        Assert.Null(value.HostMemorySomeAvg10);
        Assert.Null(value.HostMemoryFullAvg10);
        Assert.Equal("", value.AdmissionPressureReason());
    }

    private static ProcessMemoryEnvironmentSnapshot Read(Dictionary<string, string> files) =>
        ProcessMemoryEnvironment.ReadLinux(path => files.GetValueOrDefault(path));
    private static Dictionary<string, string> Fixture(string member) => new()
    {
        ["/proc/meminfo"] = "MemTotal: 16777216 kB\nMemAvailable: 10485760 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n",
        ["/proc/self/cgroup"] = "0::" + member + "\n",
        ["/proc/self/mountinfo"] = "31 23 0:26 / /sys/fs/cgroup rw - cgroup2 cgroup rw\n"
    };
    private static void Group(Dictionary<string, string> files, string path, long current, string max, long inactiveFile = 0)
    {
        var prefix = "/sys/fs/cgroup" + path;
        files[prefix + "/memory.current"] = current.ToString();
        files[prefix + "/memory.max"] = max;
        files[prefix + "/memory.stat"] = "anon " + current + "\ninactive_file " + inactiveFile + "\n";
        files[prefix + "/memory.events"] = "oom 0\noom_kill 0\n";
    }
}
