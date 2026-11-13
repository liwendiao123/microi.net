using System.Runtime.InteropServices;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

public sealed class FrameworkStatusWindowsTests
{
    [Fact]
    public async Task AdministratorWindowsSampleReadsActualPhysicalMemoryAndSystemVolume()
    {
        if (!RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) return;
        var sample = await new FrameworkStatusNodeProvider().ReadAsync(true, CancellationToken.None);
        Assert.Equal("host", sample["resource"]!["sourceScope"]!.Value<string>());
        var metrics = ((JArray)sample["metrics"]!).ToDictionary(row => row["id"]!.Value<string>()!);
        var usedMemory = metrics["memory.usedBytes"];
        Assert.True(usedMemory["total"]!.Value<decimal>() > 0);
        Assert.InRange(usedMemory["value"]!.Value<decimal>(), 0, usedMemory["total"]!.Value<decimal>());
        Assert.InRange(metrics["memory.usedPercent"]["value"]!.Value<decimal>(), 0, 100);
        Assert.True(metrics["disk.availableBytes"]["total"]!.Value<decimal>() > 0);
        Assert.InRange(metrics["disk.availablePercent"]["value"]!.Value<decimal>(), 0, 100);
        Assert.Equal(Path.GetPathRoot(Environment.SystemDirectory), metrics["disk.availableBytes"]["mountPoint"]!.Value<string>());
        Assert.All(metrics.Values, metric => Assert.Equal("host", metric["sourceScope"]!.Value<string>()));
        FrameworkStatusProtocol.ValidateSnapshot(sample);
    }

    [Fact]
    public async Task AdministratorHostCacheNeverLeaksToOrdinaryWindowsSession()
    {
        if (!RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) return;
        var provider = new FrameworkStatusNodeProvider();
        var admin = await provider.ReadAsync(true, CancellationToken.None);
        var ordinary = await provider.ReadAsync(false, CancellationToken.None);
        Assert.Equal("host", admin["resource"]!["sourceScope"]!.Value<string>());
        Assert.Equal("service", ordinary["resource"]!["sourceScope"]!.Value<string>());
        Assert.All((JArray)ordinary["metrics"]!, metric => Assert.Equal("service", metric["sourceScope"]!.Value<string>()));
        Assert.All(((JArray)ordinary["metrics"]!).Where(metric => metric["id"]!.Value<string>() != "cpu.usedPercent"),
            metric => Assert.Equal(JTokenType.Null, metric["value"]!.Type));
    }

    [Fact]
    public async Task WindowsCpuUsesAnActualSystemCounterWindow()
    {
        if (!RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) return;
        var collector = new FrameworkStatusWindowsCollector();
        await Task.Delay(150, TestContext.Current.CancellationToken);
        var sample = collector.Read();
        Assert.True(sample.CpuUsedPercent.HasValue);
        Assert.InRange(sample.CpuUsedPercent!.Value, 0, 100);
    }

    [Fact]
    public void CpuIdleIsDeductedOnceAndInvalidWindowsNeverInventHealthyZero()
    {
        var start = new FrameworkStatusWindowsCollector.CpuCounters(100, 200, 300);
        Assert.Equal(60m, FrameworkStatusWindowsCollector.CpuUsedPercent(start, new(140, 250, 350)));
        Assert.Equal(0m, FrameworkStatusWindowsCollector.CpuUsedPercent(start, new(200, 300, 300)));
        Assert.Equal(100m, FrameworkStatusWindowsCollector.CpuUsedPercent(start, new(100, 250, 350)));
        Assert.Null(FrameworkStatusWindowsCollector.CpuUsedPercent(start, start));
        Assert.Null(FrameworkStatusWindowsCollector.CpuUsedPercent(start, new(99, 250, 350)));
        Assert.Null(FrameworkStatusWindowsCollector.CpuUsedPercent(start, new(140, 199, 350)));
        Assert.Null(FrameworkStatusWindowsCollector.CpuUsedPercent(start, new(140, 250, 299)));
        Assert.Null(FrameworkStatusWindowsCollector.CpuUsedPercent(start, new(201, 250, 350)));
    }

    [Theory]
    [InlineData(0UL, 0UL, false)]
    [InlineData(16UL, 17UL, false)]
    [InlineData(9007199254740992UL, 1UL, false)]
    [InlineData(16UL, 0UL, true)]
    [InlineData(16UL, 16UL, true)]
    public void PhysicalMemoryRejectsMissingOrImpossibleValuesButKeepsActualZero(ulong total, ulong available, bool valid)
        => Assert.Equal(valid, FrameworkStatusWindowsCollector.ValidPhysicalMemory(total, available));

    [Fact]
    public void BuiltInTopRotatesMemoryCpuAndDiskAndPreservesExplicitLayouts()
    {
        var inherited = FrameworkStatusProtocol.ReadEnvelope(null, new[] { "platform.node" }, FrameworkStatusNodeProvider.RegisteredMetrics);
        Assert.Equal(new[] { "memory.usedPercent", "cpu.usedPercent", "gpu.0.usedPercent", "gpu.0.memory.usedPercent", "disk.usedPercent", "disk.1.usedPercent", "disk.2.usedPercent", "disk.3.usedPercent" }, inherited["config"]!["top"]!["metricIds"]!.Values<string>());
        foreach (var ids in new[] { Array.Empty<string>(), new[] { "cpu.usedPercent" }, new[] { "memory.usedPercent", "disk.availablePercent" } })
        {
            var config = FrameworkStatusProtocol.DefaultConfig();
            config["top"]!["metricIds"] = new JArray(ids);
            var raw = new JObject { ["revision"] = 1, ["config"] = config }.ToString();
            var actual = FrameworkStatusProtocol.ReadEnvelope(raw, new[] { "platform.node" }, FrameworkStatusNodeProvider.RegisteredMetrics);
            Assert.Equal(ids, actual["config"]!["top"]!["metricIds"]!.Values<string>());
        }
    }

    [Fact]
    public void TopAcceptsEightRegisteredMetricsButRejectsNineAndDuplicates()
    {
        var allowed = FrameworkStatusNodeProvider.RegisteredMetrics;
        var config = FrameworkStatusProtocol.DefaultConfig();
        config["top"]!["metricIds"] = new JArray(allowed.Take(8));
        FrameworkStatusProtocol.ValidateConfig(config, new[] { "platform.node" }, allowed);
        config["top"]!["metricIds"] = new JArray(allowed.Take(9));
        Assert.Throws<InvalidOperationException>(() => FrameworkStatusProtocol.ValidateConfig(config, new[] { "platform.node" }, allowed));
        config["top"]!["metricIds"] = new JArray("cpu.usedPercent", "cpu.usedPercent");
        Assert.Throws<InvalidOperationException>(() => FrameworkStatusProtocol.ValidateConfig(config, new[] { "platform.node" }, allowed));
    }
}
