using System.IO;
using Microi.net;

namespace Microi.Tests.Common;

public sealed class FrameworkResourceLinuxTests
{
    private const long MiB = 1024 * 1024;

    [Fact]
    public void V1CurrentMemoryAndCpuAreReadFromTheirMountedControllers()
    {
        var files = new Dictionary<string, string>
        {
            ["/proc/self/cgroup"] = "5:memory:/docker/api\n4:cpu,cpuacct:/docker/api\n",
            ["/proc/self/mountinfo"] = "31 23 0:26 / /sys/fs/cgroup/memory rw - cgroup cgroup rw,memory\n32 23 0:27 / /sys/fs/cgroup/cpu,cpuacct rw - cgroup cgroup rw,cpu,cpuacct\n",
            ["/sys/fs/cgroup/memory/docker/api/memory.usage_in_bytes"] = (64 * MiB).ToString(),
            ["/sys/fs/cgroup/memory/docker/api/memory.limit_in_bytes"] = (128 * MiB).ToString(),
            ["/sys/fs/cgroup/cpu,cpuacct/docker/api/cpuacct.usage"] = "1000000000",
            ["/sys/fs/cgroup/cpu,cpuacct/docker/api/cpu.cfs_quota_us"] = "200000",
            ["/sys/fs/cgroup/cpu,cpuacct/docker/api/cpu.cfs_period_us"] = "100000"
        };
        long tick = 1000000;
        var reader = Reader(files, () => tick, 8);
        var first = reader.ReadContainer();
        Assert.Equal(64 * MiB, first.MemoryUsedBytes);
        Assert.Equal(128 * MiB, first.MemoryTotalBytes);
        Assert.Null(first.CpuUsedPercent);
        tick += 1000000;
        files["/sys/fs/cgroup/cpu,cpuacct/docker/api/cpuacct.usage"] = "1200000000";
        Assert.Equal(10m, reader.ReadContainer().CpuUsedPercent);
    }

    [Fact]
    public void UnlimitedV2CpuUsesVisibleRuntimeProcessorCapacity()
    {
        var files = V2();
        files["/sys/fs/cgroup/cpu.max"] = "max 100000";
        long tick = 1000000;
        var reader = Reader(files, () => tick, 8);
        Assert.Null(reader.ReadContainer().CpuUsedPercent);
        tick += 1000000; files["/sys/fs/cgroup/cpu.stat"] = "usage_usec 800000\n";
        Assert.Equal(10m, reader.ReadContainer().CpuUsedPercent);
    }

    [Fact]
    public void NestedV2UsesCurrentGroupInsteadOfVisibleRootCounters()
    {
        var files = V2(); files["/proc/self/cgroup"] = "0::/tenant/api\n";
        foreach (var entry in V2().Where(x => x.Key.StartsWith("/sys/fs/cgroup/")))
            files[entry.Key.Replace("/sys/fs/cgroup/", "/sys/fs/cgroup/tenant/api/")] = entry.Value;
        files["/sys/fs/cgroup/memory.current"] = "1";
        var reading = Reader(files, () => 1, 8).ReadContainer();
        Assert.Equal(64 * MiB, reading.MemoryUsedBytes);
        Assert.Equal(128 * MiB, reading.MemoryTotalBytes);
    }

    [Fact]
    public void NamespaceMountRootIsNotAppendedTwice()
    {
        var files = V2();
        files["/proc/self/mountinfo"] = "31 23 0:26 /docker/api /sys/fs/cgroup rw - cgroup2 cgroup rw\n";
        Assert.Equal(64 * MiB, Reader(files, () => 1, 8).ReadContainer().MemoryUsedBytes);
        const string mount = "31 23 0:26 /pool /sys/fs/cgroup rw - cgroup2 cgroup rw\n";
        Assert.True(LinuxCgroupPaths.TryFind("0::/pool/api\n", mount, "memory", out var group));
        Assert.Equal("/sys/fs/cgroup/api", group.Leaf);
        Assert.False(LinuxCgroupPaths.TryFind("0::/pool-other/api\n", mount, "memory", out _));
    }

    [Fact]
    public void SeparateV1ControllersAndLargeNanosecondCounterKeepTheirOwnMemberships()
    {
        var files = new Dictionary<string, string>
        {
            ["/proc/self/cgroup"] = "5:memory:/mem/api\n4:cpu:/quota/api\n3:cpuacct:/counter/api\n2:cpuset:/set/api\n",
            ["/proc/self/mountinfo"] = "31 23 0:26 / /sys/fs/cgroup/memory rw - cgroup cgroup rw,memory\n32 23 0:27 / /sys/fs/cgroup/cpu rw - cgroup cgroup rw,cpu\n33 23 0:28 / /sys/fs/cgroup/cpuacct rw - cgroup cgroup rw,cpuacct\n34 23 0:29 / /sys/fs/cgroup/cpuset rw - cgroup cgroup rw,cpuset\n",
            ["/sys/fs/cgroup/memory/mem/api/memory.usage_in_bytes"] = (64 * MiB).ToString(),
            ["/sys/fs/cgroup/memory/mem/api/memory.limit_in_bytes"] = "9223372036854771712",
            ["/sys/fs/cgroup/cpuacct/counter/api/cpuacct.usage"] = "10000000000000000",
            ["/sys/fs/cgroup/cpu/quota/api/cpu.cfs_quota_us"] = "400000",
            ["/sys/fs/cgroup/cpu/quota/api/cpu.cfs_period_us"] = "100000",
            ["/sys/fs/cgroup/cpuset/set/api/cpuset.effective_cpus"] = "2-3"
        };
        long tick = 1;
        var reader = Reader(files, () => tick, 8);
        var first = reader.ReadContainer();
        Assert.Equal(64 * MiB, first.MemoryUsedBytes);
        Assert.Null(first.MemoryTotalBytes);
        tick += 1000000;
        files["/sys/fs/cgroup/cpuacct/counter/api/cpuacct.usage"] = "10000000200000000";
        Assert.Equal(10m, reader.ReadContainer().CpuUsedPercent);
    }

    [Fact]
    public void FractionalQuotaIsNotRoundedUpToOneCpu()
    {
        var files = V2(); files["/sys/fs/cgroup/cpu.max"] = "50000 100000";
        long tick = 1; var reader = Reader(files, () => tick, 8);
        reader.ReadContainer(); tick += 1000000; files["/sys/fs/cgroup/cpu.stat"] = "usage_usec 250000\n";
        Assert.Equal(50m, reader.ReadContainer().CpuUsedPercent);
    }

    [Fact]
    public void VisibleAncestorQuotaConstrainsUnlimitedLeafWithoutReadingAncestorUsage()
    {
        var files = V2(); files["/proc/self/cgroup"] = "0::/pool/api\n";
        files["/sys/fs/cgroup/pool/api/cpu.stat"] = "usage_usec 0\n";
        files["/sys/fs/cgroup/pool/api/cpu.max"] = "max 100000";
        files["/sys/fs/cgroup/pool/cpu.max"] = "50000 100000";
        files["/sys/fs/cgroup/pool/cpu.stat"] = "usage_usec 999999999999999\n";
        long tick = 1; var reader = Reader(files, () => tick, 8);
        reader.ReadContainer(); tick += 1000000; files["/sys/fs/cgroup/pool/api/cpu.stat"] = "usage_usec 250000\n";
        Assert.Equal(50m, reader.ReadContainer().CpuUsedPercent);
    }

    [Fact]
    public void CpuSetConstrainsUnlimitedQuotaWithoutExpandingRanges()
    {
        var files = V2(); files["/sys/fs/cgroup/cpu.max"] = "max 100000";
        files["/sys/fs/cgroup/cpuset.cpus.effective"] = "2-3";
        long tick = 1; var reader = Reader(files, () => tick, 8);
        reader.ReadContainer(); tick += 1000000; files["/sys/fs/cgroup/cpu.stat"] = "usage_usec 200000\n";
        Assert.Equal(10m, reader.ReadContainer().CpuUsedPercent);
    }

    [Fact]
    public void UnlimitedMemoryKeepsKnownUsageWithoutBorrowingHostCapacity()
    {
        var files = V2(); files["/sys/fs/cgroup/memory.max"] = "max";
        files["/proc/meminfo"] = "MemTotal: 16777216 kB\nMemAvailable: 8388608 kB\n";
        var value = Reader(files, () => 1, 8).ReadContainer();
        Assert.Equal(64 * MiB, value.MemoryUsedBytes);
        Assert.Null(value.MemoryTotalBytes);
    }

    [Fact]
    public void CpuResetAndCgroupIdentityChangeEachStartWithUnknownWindow()
    {
        var files = V2(); files["/sys/fs/cgroup/cpu.stat"] = "usage_usec 1000000\n";
        long tick = 1; var reader = Reader(files, () => tick, 8);
        Assert.Null(reader.ReadContainer().CpuUsedPercent);
        tick += 1000000; files["/sys/fs/cgroup/cpu.stat"] = "usage_usec 500000\n";
        Assert.Null(reader.ReadContainer().CpuUsedPercent);
        tick += 1000000; files["/sys/fs/cgroup/cpu.stat"] = "usage_usec 600000\n";
        Assert.Equal(5m, reader.ReadContainer().CpuUsedPercent); // 0.1 CPU秒 / 1秒 / fixture中2核配额。
        tick += 1000000; files["/proc/self/cgroup"] = "0::/new\n";
        files["/sys/fs/cgroup/new/cpu.stat"] = "usage_usec 900000\n";
        Assert.Null(reader.ReadContainer().CpuUsedPercent);
    }

    [Fact]
    public void MissingMembershipCannotGuessFromHostOrSiblingFiles()
    {
        var files = V2(); files.Remove("/proc/self/cgroup");
        var value = Reader(files, () => 1, 8).ReadContainer();
        Assert.Null(value.MemoryUsedBytes); Assert.Null(value.MemoryTotalBytes); Assert.Null(value.CpuUsedPercent);
        Assert.False(LinuxCgroupPaths.TryFind("0::/api\n", "", "memory", out _));
    }

    [Fact]
    public void HybridHierarchyPrefersTheControllerExplicitlyAssignedToV1()
    {
        var files = V2();
        files["/proc/self/cgroup"] = "0::/\n5:memory:/api\n";
        files["/proc/self/mountinfo"] += "32 23 0:27 / /sys/fs/cgroup/memory rw - cgroup cgroup rw,memory\n";
        files["/sys/fs/cgroup/memory.current"] = "1";
        files["/sys/fs/cgroup/memory/api/memory.usage_in_bytes"] = (32 * MiB).ToString();
        files["/sys/fs/cgroup/memory/api/memory.limit_in_bytes"] = (128 * MiB).ToString();
        var value = Reader(files, () => 1, 8).ReadContainer();
        Assert.Equal(32 * MiB, value.MemoryUsedBytes); Assert.Equal(128 * MiB, value.MemoryTotalBytes);
    }

    [Theory]
    [InlineData("/../host")]
    [InlineData("/./api")]
    [InlineData("/api\tbad")]
    public void InvalidMembershipDoesNotSelectArbitraryFiles(string membership)
    {
        Assert.False(LinuxCgroupPaths.TryFind("0::" + membership + "\n", "", "memory", out _));
    }

    [Theory]
    [InlineData("")]
    [InlineData("2-1")]
    [InlineData("0,,1")]
    [InlineData("0-foo")]
    [InlineData("1-2-3")]
    [InlineData("0-2147483647")]
    public void MalformedOrUnboundedCpuSetStaysUnknown(string value)
        => Assert.Null(FrameworkResourceLinuxReader.CpuSetCount(value));

    [Fact]
    public void CpuSetRangesMergeOverlapsAndDuplicates()
        => Assert.Equal(7, FrameworkResourceLinuxReader.CpuSetCount("0-3,2-5,7,7"));

    [Theory]
    [InlineData(DriveType.Fixed, "ext4", false)]
    [InlineData(DriveType.Fixed, "tmpfs", true)]
    [InlineData(DriveType.Fixed, "proc", true)]
    [InlineData(DriveType.Fixed, "cgroup2", true)]
    public void FileBindAndPseudoMountsAreNotFixedDirectoryVolumes(DriveType type, string format, bool directoryExists)
        => Assert.False(FrameworkResourceLinuxReader.IsDirectoryVolume(type, format, directoryExists));

    [Theory]
    [InlineData("ext4")]
    [InlineData("xfs")]
    [InlineData("overlay")]
    public void RealFixedDirectoryRemainsVisibleWithItsContainerScope(string format)
        => Assert.True(FrameworkResourceLinuxReader.IsDirectoryVolume(DriveType.Fixed, format, true));

    internal static Dictionary<string, string> V2() => new()
    {
        ["/proc/self/cgroup"] = "0::/\n",
        ["/proc/self/mountinfo"] = "31 23 0:26 / /sys/fs/cgroup rw - cgroup2 cgroup rw\n",
        ["/sys/fs/cgroup/memory.current"] = (64 * MiB).ToString(),
        ["/sys/fs/cgroup/memory.max"] = (128 * MiB).ToString(),
        ["/sys/fs/cgroup/cpu.stat"] = "usage_usec 0\n",
        ["/sys/fs/cgroup/cpu.max"] = "200000 100000"
    };
    private static FrameworkResourceLinuxReader Reader(Dictionary<string, string> files, Func<long> timestamp, int processors)
        => new((path, _) => files.GetValueOrDefault(path), timestamp, 1000000, processors);
}
