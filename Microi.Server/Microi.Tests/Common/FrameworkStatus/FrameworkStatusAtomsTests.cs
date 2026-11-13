using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

public sealed class FrameworkStatusAtomsTests
{
    private static JObject Sample(decimal? value = 42m) => new JObject
    {
        ["schemaVersion"] = 1, ["resource"] = new JObject { ["id"] = "api-test", ["sourceScope"] = "container", ["label"] = "API容器" },
        ["observedAtUtc"] = "2026-11-12T15:00:00.000Z", ["staleAfterMs"] = 30000, ["transport"] = "http",
        ["metrics"] = new JArray(FrameworkStatusNodeProvider.Metric("memory.usedPercent", "容器内存", "percent", value, 100, "container", null, "2026-11-12T15:00:00.000Z")),
        ["sections"] = new JArray(new JObject { ["id"] = "resources", ["label"] = "资源", ["metricIds"] = new JArray("memory.usedPercent") })
    };
    private static JObject Config() => FrameworkStatusProtocol.DefaultConfig();
    [Fact] public void DefaultsAreDetachedAndMatchTheBoundedContract()
    {
        var c = Config(); FrameworkStatusProtocol.ValidateConfig(c, new[] { "platform.node" }, FrameworkStatusNodeProvider.RegisteredMetrics);
        c["enabled"] = false; Assert.True((bool)Config()["enabled"]);
    }
    [Fact] public void RealJintNumericBridgeAcceptsIntegralDoubleButNeverFractionNaNOrInfinity()
    {
        var c=Config();c["schemaVersion"]=new JValue(1d);c["top"]["collapseAtPx"]=new JValue(840d);
        FrameworkStatusProtocol.ValidateConfig(c,new[]{"platform.node"},FrameworkStatusNodeProvider.RegisteredMetrics);
        foreach(var value in new[]{1.5d,double.NaN,double.PositiveInfinity,double.NegativeInfinity}){var bad=Config();bad["schemaVersion"]=new JValue(value);Assert.ThrowsAny<Exception>(()=>FrameworkStatusProtocol.ValidateConfig(bad,new[]{"platform.node"},FrameworkStatusNodeProvider.RegisteredMetrics));}
    }
    [Fact] public void ExplicitEmptyWidgetsRemainHiddenInsteadOfFallingBack()
    {
        var c = Config(); c["widgets"] = new JArray();
        var row = FrameworkStatusProtocol.ReadEnvelope(new JObject { ["revision"] = 7, ["config"] = c }.ToString(), new[] { "platform.node" }, FrameworkStatusNodeProvider.RegisteredMetrics);
        Assert.Empty((JArray)row["config"]["widgets"]); Assert.Equal(7, (int)row["revision"]); Assert.Equal("tenant", (string)row["source"]);
    }
    [Fact] public void NullInheritsButMalformedAndEmptyTextNeverOverwriteWithDefaults()
    {
        Assert.Equal("builtin", (string)FrameworkStatusProtocol.ReadEnvelope(null, new[] { "platform.node" }, FrameworkStatusNodeProvider.RegisteredMetrics)["source"]);
        foreach (var raw in new[] { "", "[]", "{", "null", "{\"revision\":1,\"revision\":2}" }) Assert.ThrowsAny<Exception>(() => FrameworkStatusProtocol.ReadEnvelope(raw, new[] { "platform.node" }, FrameworkStatusNodeProvider.RegisteredMetrics));
    }
    [Theory] [InlineData("url")] [InlineData("html")] [InlineData("sql")] [InlineData("script")] [InlineData("userId")] [InlineData("tenant")]
    public void FrontendConfigurationCannotInjectExecutionOrIdentity(string key)
    {
        var c = Config(); c[key] = "untrusted"; Assert.ThrowsAny<Exception>(() => FrameworkStatusProtocol.ValidateConfig(c, new[] { "platform.node" }, FrameworkStatusNodeProvider.RegisteredMetrics));
    }
    [Fact] public void UnknownProviderMetricAndDuplicateIdsAreRejected()
    {
        var c = Config(); c["widgets"][0]["providerId"] = "arbitrary-api"; Assert.ThrowsAny<Exception>(() => FrameworkStatusProtocol.ValidateConfig(c, new[] { "platform.node" }, FrameworkStatusNodeProvider.RegisteredMetrics));
        c = Config(); ((JArray)c["top"]["metricIds"]).Add("unregistered"); Assert.ThrowsAny<Exception>(() => FrameworkStatusProtocol.ValidateConfig(c, new[] { "platform.node" }, FrameworkStatusNodeProvider.RegisteredMetrics));
        c = Config(); ((JArray)c["widgets"]).Add(c["widgets"][0].DeepClone()); Assert.ThrowsAny<Exception>(() => FrameworkStatusProtocol.ValidateConfig(c, new[] { "platform.node" }, FrameworkStatusNodeProvider.RegisteredMetrics));
    }
    [Fact] public void SnapshotRejectsSecretsUnknownPropertiesAndImpossiblePercent()
    {
        var s = Sample(); s["token"] = "not-a-real-token"; Assert.ThrowsAny<Exception>(() => FrameworkStatusProtocol.ValidateSnapshot(s));
        s = Sample(101); Assert.ThrowsAny<Exception>(() => FrameworkStatusProtocol.ValidateSnapshot(s));
        s = Sample(); s["metrics"][0]["sourceScope"] = "unknown"; Assert.ThrowsAny<Exception>(() => FrameworkStatusProtocol.ValidateSnapshot(s));
    }
    [Theory] [InlineData(48, true)] [InlineData(49, false)]
    public void LargerCatalogDoesNotExpandTheSingleSnapshotBudget(int count, bool valid)
    {
        var sample = Sample();
        var metrics = (JArray)sample["metrics"];
        for (var i = 1; i < count; i++) metrics.Add(FrameworkStatusNodeProvider.Metric("metric." + i, "有界指标", "count", 1, null, "service", null, "2026-11-12T15:00:00.000Z"));
        if (valid) FrameworkStatusProtocol.ValidateSnapshot(sample);
        else Assert.ThrowsAny<Exception>(() => FrameworkStatusProtocol.ValidateSnapshot(sample));
    }
    [Fact] public void NativeRegistryIdentifierValidationRetainsFiniteUniqueBoundaries()
    {
        var method = typeof(V8Method).GetMethod("Identifiers", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static);
        Assert.NotNull(method);
        var names = new JArray(Enumerable.Range(0, 128).Select(i => "metric." + i));
        Assert.Equal(128, ((string[])method.Invoke(null, new object[] { names, 128 })).Length);
        names.Add("metric.128");
        Assert.Throws<System.Reflection.TargetInvocationException>(() => method.Invoke(null, new object[] { names, 128 }));
        names.RemoveAt(128); names[127] = "metric.0";
        Assert.Throws<System.Reflection.TargetInvocationException>(() => method.Invoke(null, new object[] { names, 128 }));
    }
    [Fact] public void MissingIsNullButActualZeroRemainsValid()
    {
        Assert.Equal("unavailable", (string)FrameworkStatusProtocol.ValidateSnapshot(Sample(null))["metrics"][0]["status"]);
        Assert.Equal(0, (decimal)FrameworkStatusProtocol.ValidateSnapshot(Sample(0))["metrics"][0]["value"]);
        var s = Sample(0); s["metrics"][0]["status"] = "unavailable"; Assert.ThrowsAny<Exception>(() => FrameworkStatusProtocol.ValidateSnapshot(s));
    }
    [Fact] public void DifferentExecutionLayersNeverInferOneAnother()
    {
        var s = Sample(); var m = (JArray)s["metrics"];
        m.Add(FrameworkStatusNodeProvider.Metric("native.pending", "原生调度Pending", "count", 1, null, "service", null, "2026-11-12T15:00:00.000Z"));
        m.Add(FrameworkStatusNodeProvider.Metric("comfy.running", "Comfy实际运行", "count", 1, null, "service", null, "2026-11-12T15:00:00.000Z"));
        m.Add(FrameworkStatusNodeProvider.Metric("gpu.usedPercent", "GPU利用率", "percent", 100, null, "host", null, "2026-11-12T15:00:00.000Z"));
        var actual = FrameworkStatusProtocol.ValidateSnapshot(s); Assert.Equal(100, (int)actual["metrics"][3]["value"]); Assert.Equal(1, (int)actual["metrics"][1]["value"]);
    }
    [Fact] public async Task FiftyConcurrentReadersShareOneActualCollectorAndDetachedResults()
    {
        long now = 0; int calls = 0; var gate = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
        var sampler = new FrameworkStatusSampler(() => now);
        Task<JObject> Collect(CancellationToken ct) { Interlocked.Increment(ref calls); return gate.Task; }
        var readers = Enumerable.Range(0, 50).Select(_ => sampler.ReadAsync("registered-resource", Collect, CancellationToken.None)).ToArray();
        await Task.Delay(30); Assert.Equal(1, calls); gate.SetResult(Sample()); var all = await Task.WhenAll(readers);
        all[0]["metrics"][0]["value"] = 7; Assert.Equal(42, (int)all[1]["metrics"][0]["value"]);
        await sampler.ReadAsync("registered-resource", Collect, CancellationToken.None); Assert.Equal(1, calls);
        now = 15000; await sampler.ReadAsync("registered-resource", Collect, CancellationToken.None); Assert.Equal(2, calls);
    }
    [Fact] public async Task CanceledWaiterDoesNotCancelAnotherUsersSharedCollection()
    {
        var sampler = new FrameworkStatusSampler(() => 0); var gate = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously); bool sharedCanceled = false;
        Task<JObject> Collect(CancellationToken ct) { ct.Register(() => sharedCanceled = true); return gate.Task; }
        using var canceled = new CancellationTokenSource(); var first = sampler.ReadAsync("resource", Collect, canceled.Token); var second = sampler.ReadAsync("resource", Collect, CancellationToken.None);
        canceled.Cancel(); await Assert.ThrowsAnyAsync<OperationCanceledException>(() => first); Assert.False(sharedCanceled); gate.SetResult(Sample()); Assert.NotNull(await second);
    }
    [Fact] public async Task FailurePreservesOriginalObservationAndDoesNotInventZeroOrCurrentTime()
    {
        long now = 0; var sampler = new FrameworkStatusSampler(() => now); await sampler.ReadAsync("resource", _ => Task.FromResult(Sample()), CancellationToken.None);
        now = 15001; var s = await sampler.ReadAsync("resource", _ => throw new IOException(), CancellationToken.None);
        Assert.Equal(42, (int)s["metrics"][0]["value"]); Assert.Equal("stale", (string)s["metrics"][0]["status"]); Assert.Equal("2026-11-12T15:00:00.000Z", (string)s["observedAtUtc"]);
    }
    [Fact] public async Task HungCollectorCannotTriggerParallelRetryStorm()
    {
        long now = 0; var sampler = new FrameworkStatusSampler(() => now, collectorTimeoutMilliseconds:50); var gate = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously); int calls = 0;
        Task<JObject> Collect(CancellationToken _) { calls++; return gate.Task; }
        await Assert.ThrowsAnyAsync<Exception>(() => sampler.ReadAsync("resource", Collect, CancellationToken.None)); now = 100000;
        await Assert.ThrowsAsync<InvalidOperationException>(() => sampler.ReadAsync("resource", Collect, CancellationToken.None)); Assert.Equal(1, calls); gate.SetResult(Sample());
    }
    [Fact] public async Task RegistryCapacityRemainsBoundedUnderDifferentKeyConcurrency()
    {
        var sampler = new FrameworkStatusSampler(() => 0, maximumRegisteredResources:1);
        await sampler.ReadAsync("registered", _ => Task.FromResult(Sample()), CancellationToken.None);
        await Assert.ThrowsAsync<InvalidOperationException>(() => sampler.ReadAsync("unregistered-extra", _ => Task.FromResult(Sample()), CancellationToken.None));
    }
    [Theory] [InlineData("max")] [InlineData("")] [InlineData("-1")] [InlineData("9223372036854771712")]
    public void UnlimitedOrInvalidCgroupsAreNotHostRam(string input) => Assert.Null(FrameworkStatusNodeProvider.ParseCounter(input));
    [Fact] public async Task ActualNodeSampleHasHonestSourceAndNoSecretDiagnostics()
    {
        var s = await new FrameworkStatusNodeProvider().ReadAsync(false, CancellationToken.None); FrameworkStatusProtocol.ValidateSnapshot(s);
        Assert.Contains((string)s["resource"]["sourceScope"], new[] { "service", "container" });
        Assert.DoesNotContain("password", s.ToString(), StringComparison.OrdinalIgnoreCase); Assert.DoesNotContain("host", (string)s["resource"]["sourceScope"]);
    }
    [Fact] public void UnknownCannotClaimOkAndKnownZeroNeedsObservation()
    {var value=Sample();value["metrics"][0]["value"]=JValue.CreateNull();Assert.Throws<InvalidOperationException>(()=>FrameworkStatusProtocol.ValidateSnapshot(value));value=Sample();value["metrics"][0]["value"]=0;value["metrics"][0]["observedAtUtc"]=JValue.CreateNull();Assert.Throws<InvalidOperationException>(()=>FrameworkStatusProtocol.ValidateSnapshot(value));}
    [Theory] [InlineData("count")] [InlineData("bytes")]
    public void CountersAndByteTotalsMustBeIntegral(string unit)
    {var value=Sample();value["metrics"][0]["unit"]=unit;value["metrics"][0]["value"]=0.5;Assert.Throws<InvalidOperationException>(()=>FrameworkStatusProtocol.ValidateSnapshot(value));value["metrics"][0]["value"]=0;value["metrics"][0]["total"]=0.5;Assert.Throws<InvalidOperationException>(()=>FrameworkStatusProtocol.ValidateSnapshot(value));}
    [Fact] public void ValidShapeCannotStoreAnEnvelopeLargerThanTheReadBudget()
    {var c=FrameworkStatusProtocol.DefaultConfig();var ids=Enumerable.Range(0,24).Select(i=>"metric"+i.ToString("D2")+new string('x',90)).ToArray();var widgets=new JArray();var sections=new JArray();for(var i=0;i<8;i++){widgets.Add(new JObject{["id"]="widget"+i,["providerId"]="platform.node",["metricIds"]=new JArray(ids)});sections.Add(new JObject{["id"]="section"+i,["label"]="指标",["metricIds"]=new JArray(ids)});}c["widgets"]=widgets;c["sections"]=sections;var allowed=FrameworkStatusNodeProvider.RegisteredMetrics.Concat(ids).ToArray();Assert.Throws<InvalidOperationException>(()=>FrameworkStatusProtocol.ValidateConfig(c,new[]{"platform.node"},allowed));}
}
