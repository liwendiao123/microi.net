using System.Globalization;
using System.Reflection;
using System.Runtime.InteropServices;
using Jint;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Xunit;

public sealed class FrameworkResourceTelemetryTests
{
    [Theory]
    [InlineData("iTdos", "iTdos", true, true)]
    [InlineData("itdos", "iTdos", true, true)]
    [InlineData("child", "iTdos", true, false)]
    [InlineData("iTdos", "iTdos", false, false)]
    [InlineData("iTdos", "", true, false)]
    public void OnlyConfiguredPrimaryTenantAdministratorCanReadHost(string tenant, string primary, bool admin, bool allowed)
        => Assert.Equal(allowed, FrameworkResourceTelemetry.CanReadHost(tenant, primary, admin));

    [Fact]
    public void HistoryRejectsTimeZoneAmbiguityFutureLongRangeAndUnboundedRows()
    {
        var now = DateTime.UtcNow;
        FrameworkResourceTelemetry.ValidateHistory(now.AddHours(-1), now, 720, now);
        foreach (var text in new[] { "2026-11-14 09:00:00", "2026-11-14T09:00:00+08:00", "garbage" })
            Assert.Throws<ArgumentException>(() => FrameworkResourceTelemetry.ParseUtc(text));
        Assert.Throws<ArgumentException>(() => FrameworkResourceTelemetry.ValidateHistory(now.AddDays(-31), now, 10, now));
        Assert.Throws<ArgumentException>(() => FrameworkResourceTelemetry.ValidateHistory(now.AddHours(-1), now.AddMinutes(1), 10, now));
        Assert.Throws<ArgumentException>(() => FrameworkResourceTelemetry.ValidateHistory(now, now, 10, now));
        Assert.Throws<ArgumentException>(() => FrameworkResourceTelemetry.ValidateHistory(now.AddHours(-1), now, 721, now));
        Assert.Throws<ArgumentException>(() => FrameworkResourceTelemetry.ValidateHistory(now.AddHours(-1), now, 0, now));
    }

    [Fact]
    public void HistoryTakeAcceptsRealJintIntegralDoubleAndNeverTruncatesOrCoerces()
    {
        Assert.Equal(120, FrameworkResourceTelemetry.HistoryTake(new JValue(120d)));
        Assert.Equal(720, FrameworkResourceTelemetry.HistoryTake(new JValue(720L)));
        foreach (var token in new JToken[] { new JValue(120.5d), new JValue(double.NaN), new JValue(double.PositiveInfinity), new JValue(double.NegativeInfinity), new JValue("120"), new JValue(true), new JValue(0), new JValue(721), JValue.CreateNull() })
            Assert.Throws<ArgumentException>(() => FrameworkResourceTelemetry.HistoryTake(token));
    }

    [Fact]
    public void HistoryTakeUsesTheActualJintClrJsonBridge()
    {
        var bridge = new TakeBridge(); var engine = new Jint.Engine().SetValue("Bridge", bridge);
        Assert.Equal(120d, engine.Evaluate("Bridge.Read({ Take:120, FromUtc:'2026-11-14T00:00:00.000Z' })").AsNumber());
        Assert.Contains(bridge.NumberType, new[] { JTokenType.Integer, JTokenType.Float });
        foreach (var literal in new[] { "120.5", "NaN", "Infinity", "-Infinity", "'120'", "true", "721" })
            Assert.ThrowsAny<Exception>(() => engine.Evaluate("Bridge.Read({Take:" + literal + ",FromUtc:'2026-11-14T00:00:00.000Z'})"));
    }

    public sealed class TakeBridge
    {
        public JTokenType NumberType { get; private set; }
        public int Read(dynamic input)
        {
            var value = Dos.Common.JsonHelper.ToJObject(input);
            NumberType = ((JToken)value["Take"]).Type;
            FrameworkResourceTelemetry.ParseUtc((string)value["FromUtc"]);
            return FrameworkResourceTelemetry.HistoryTake((JToken)value["Take"]);
        }
    }

    [Fact]
    public void RawJsonPreservesUtcAndMissingValuesWithoutCultureConversion()
    {
        var source = Sample(); source["cpu"]!["temperatureCelsius"] = JValue.CreateNull();
        var read = FrameworkResourceTelemetry.ParseSample(source.ToString(Formatting.None));
        Assert.Equal(JTokenType.String, read["observedAtUtc"]!.Type);
        Assert.Equal(JTokenType.Null, read["cpu"]!["temperatureCelsius"]!.Type);
        Assert.Equal(source, read);
        Assert.ThrowsAny<Exception>(() => FrameworkResourceTelemetry.ParseSample(source.ToString(Formatting.None) + " {}"));
        source["nodeId"] = "other-node";
        Assert.Throws<ArgumentException>(() => FrameworkResourceTelemetry.ValidateSample(source));
    }

    [Fact]
    public void FullHardwareRawSampleProjectsWithinEveryBudgetAndRetainsActualObservationTimes()
    {
        var sample = Sample(); var slowAt = DateTime.UtcNow.AddSeconds(-25).ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
        sample["cpu"]!["temperatureCelsius"] = -2m; sample["cpu"]!["temperatureObservedAtUtc"] = slowAt;
        for (var i = 0; i < 8; i++) ((JArray)sample["gpus"]!).Add(new JObject { ["index"] = i, ["usedPercent"] = i * 10, ["memoryUsedPercent"] = 50, ["memoryUsedBytes"] = 500, ["memoryTotalBytes"] = 1000, ["temperatureCelsius"] = 40, ["observedAtUtc"] = slowAt });
        for (var i = 0; i < 32; i++) ((JArray)sample["disks"]!).Add(new JObject { ["index"] = i, ["mountPoint"] = "disk" + i, ["system"] = i == 0, ["usedPercent"] = 25, ["availableBytes"] = 750, ["totalBytes"] = 1000, ["temperatureCelsius"] = 30, ["observedAtUtc"] = slowAt });
        var validated = FrameworkResourceTelemetry.ValidateSample(sample);
        Assert.Equal(32, ((JArray)validated["disks"]!).Count);
        var snapshot = FrameworkResourceTelemetry.ToStatusSnapshot(validated);
        var metrics = (JArray)snapshot["metrics"]!;
        Assert.Equal(48, metrics.Count);
        Assert.All((JArray)snapshot["sections"]!, section => Assert.InRange(((JArray)section["metricIds"]!).Count, 1, 24));
        Assert.All(metrics, metric => Assert.Contains(metric.Value<string>("id"), FrameworkStatusNodeProvider.RegisteredMetrics));
        Assert.Equal(25, metrics.Single(x => x.Value<string>("id") == "disk.usedPercent")["value"]!.Value<int>());
        Assert.Equal(75, metrics.Single(x => x.Value<string>("id") == "disk.availablePercent")["value"]!.Value<int>());
        Assert.All(metrics.Where(x => x.Value<string>("id")!.StartsWith("gpu.")), metric => Assert.Equal(slowAt, metric.Value<string>("observedAtUtc")));
    }

    [Fact]
    public void DefaultHardwareLayoutAndCatalogRespectSeparateLimitsWithoutChangingStoredLayouts()
    {
        var config = FrameworkStatusProtocol.DefaultConfig();
        Assert.Equal(8, ((JArray)config["top"]!["metricIds"]!).Count);
        Assert.Contains("gpu.0.usedPercent", config["top"]!["metricIds"]!.Values<string>());
        Assert.Contains("gpu.0.memory.usedPercent", config["top"]!["metricIds"]!.Values<string>());
        Assert.Contains("disk.1.usedPercent", config["top"]!["metricIds"]!.Values<string>());
        var resourceSection = config["sections"]!.Single(x => x.Value<string>("id") == "resources")["metricIds"]!.Values<string>().ToArray();
        Assert.DoesNotContain("disk.usedPercent", resourceSection);
        Assert.Contains("memory.usedBytes", resourceSection);
        Assert.Contains("disk.usedPercent", config["widgets"]![0]!["metricIds"]!.Values<string>());
        Assert.Contains("memory.usedBytes", config["widgets"]![0]!["metricIds"]!.Values<string>());
        Assert.True(FrameworkStatusNodeProvider.RegisteredMetrics.Length + 4 + 18 <= 128);
        FrameworkStatusProtocol.ValidateConfig(config, new[] { "platform.node" }, FrameworkStatusNodeProvider.RegisteredMetrics);
        foreach (var widget in (JArray)config["widgets"]!) Assert.InRange(((JArray)widget["metricIds"]!).Count, 1, 24);
        config["top"]!["metricIds"] = new JArray("disk.availablePercent");
        config["widgets"] = new JArray();
        var stored = new JObject { ["revision"] = 3, ["config"] = config }.ToString();
        var read = FrameworkStatusProtocol.ReadEnvelope(stored, new[] { "platform.node" }, FrameworkStatusNodeProvider.RegisteredMetrics);
        Assert.Equal(new[] { "disk.availablePercent" }, read["config"]!["top"]!["metricIds"]!.Values<string>());
        Assert.Empty((JArray)read["config"]!["widgets"]!);
    }

    [Fact]
    public async Task SlowOrBlockedReadNeverAmplifiesWithConcurrentCallersOrRetryTicks()
    {
        using var released = new ManualResetEventSlim(); var reads = 0;
        var collector = new FrameworkResourceCollector(() => { Interlocked.Increment(ref reads); released.Wait(); return Sample(); }, () => new JObject(), 10);
        try
        {
            await Task.WhenAll(Enumerable.Range(0, 40).Select(_ => collector.SampleAsync(CancellationToken.None)));
            await collector.SampleAsync(CancellationToken.None);
            Assert.Equal(1, Volatile.Read(ref reads));
        }
        finally { released.Set(); }
    }

    [Fact]
    public async Task ActualWindowsBackgroundSampleContainsPhysicalRamAndEveryFixedVolume()
    {
        if (!RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) return;
        var collector = new FrameworkResourceCollector();
        var sample = await collector.SampleAsync(TestContext.Current.CancellationToken);
        Assert.NotNull(sample); Assert.Equal("host", sample.Value<string>("sourceScope"));
        Assert.True(sample["memory"]!["totalBytes"]!.Value<decimal>() > 0);
        var expected = DriveInfo.GetDrives().Where(x => x.DriveType == DriveType.Fixed).OrderBy(x => x.Name, StringComparer.Ordinal).Take(32).Select(x => x.Name).ToArray();
        Assert.Equal(expected, sample["disks"]!.Select(x => x.Value<string>("mountPoint")));
        Assert.All(sample["disks"]!, disk => Assert.True(disk["totalBytes"]!.Value<decimal>() > 0));
        FrameworkResourceTelemetry.ToStatusSnapshot(sample);
        var restricted = FrameworkResourceTelemetry.RestrictedSnapshot(sample);
        Assert.DoesNotContain((JArray)restricted["metrics"]!, x => x.Value<string>("sourceScope") == "host");
    }

    [Fact]
    public void RestrictedProjectionRejectsMissingOrHostContaminatedDtoAndPreservesUnknown()
    {
        var sample = Sample();
        Assert.Throws<InvalidOperationException>(() => FrameworkResourceTelemetry.RestrictedSnapshot(sample));
        sample["restrictedSnapshot"] = FrameworkResourceTelemetry.ToStatusSnapshot(sample);
        Assert.Throws<InvalidOperationException>(() => FrameworkResourceTelemetry.RestrictedSnapshot(sample));
    }

    [Fact]
    public void StorageTemperatureDescriptorRejectsUnsupportedAndInvalidBuffers()
    {
        Assert.Null(FrameworkResourceDiskTemperature.ParseDescriptor(Array.Empty<byte>(), 0));
        var data = new byte[40]; BitConverter.GetBytes(40U).CopyTo(data, 4); BitConverter.GetBytes((ushort)1).CopyTo(data, 12);
        BitConverter.GetBytes((short)42).CopyTo(data, 26);
        Assert.Equal(42m, FrameworkResourceDiskTemperature.ParseDescriptor(data, 40));
        BitConverter.GetBytes(short.MinValue).CopyTo(data, 26);
        Assert.Null(FrameworkResourceDiskTemperature.ParseDescriptor(data, 40));
        BitConverter.GetBytes((ushort)40).CopyTo(data, 12);
        Assert.Null(FrameworkResourceDiskTemperature.ParseDescriptor(data, 40));
    }

    internal static JObject Sample() => new JObject
    {
        ["schemaVersion"] = 1, ["nodeId"] = FrameworkResourceTelemetry.NodeId, ["sourceScope"] = "host",
        ["observedAtUtc"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture),
        ["staleAfterMs"] = 15000, ["cpu"] = new JObject { ["usedPercent"] = 25 },
        ["memory"] = new JObject { ["usedPercent"] = 50, ["usedBytes"] = 500, ["totalBytes"] = 1000 },
        ["gpus"] = new JArray(), ["disks"] = new JArray(), ["capabilities"] = new JObject()
    };
}
