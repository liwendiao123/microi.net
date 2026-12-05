using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using Microi.net;
using Microi.net.Api;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class IncidentDurabilityTests
{
    [Fact]
    public void CheckpointWritesAreCoalescedButAnIncidentBoundaryWritesImmediately()
    {
        long? previousAttempt = null;
        var writtenAt = new List<int>();
        for (var second = 0; second <= 62; second += 2)
        {
            var now = second * Stopwatch.Frequency;
            var incidentBoundary = second is 4 or 22;
            if (!MemoryDiagnosticsService.IsCheckpointDue(previousAttempt, now, incidentBoundary)) continue;
            writtenAt.Add(second);
            previousAttempt = now;
        }

        Assert.Equal(new[] { 0, 4, 14, 22, 32, 42, 52, 62 }, writtenAt);
    }

    [Fact]
    public void RecurringMinuteSpikesShareOneIncidentAndNewCriticalSignalsStillPersistImmediately()
    {
        var timeline = new MemoryDiagnosticIncidentTimeline();
        var origin = DateTime.UtcNow;
        var allocation = new[] { "HighAllocationRate" };

        Assert.Equal((true, false, true), timeline.Observe(origin, allocation));
        for (var second = 2; second <= 240; second += 2)
        {
            var signals = second % 60 == 0 ? allocation : Array.Empty<string>();
            Assert.Equal((false, false, false), timeline.Observe(origin.AddSeconds(second), signals));
        }
        Assert.Equal((false, false, true), timeline.Observe(origin.AddSeconds(242), ["CgroupOomKillObserved"]));
        Assert.Equal((false, false, false), timeline.Observe(origin.AddSeconds(244), ["CgroupOomKillObserved"]));
        Assert.Equal((false, false, false), timeline.Observe(origin.AddSeconds(334), []));
        Assert.Equal((false, true, true), timeline.Observe(origin.AddSeconds(336), []));
        Assert.Equal((true, false, true), timeline.Observe(origin.AddSeconds(338), allocation));
    }

    [Fact]
    public void SustainedIncidentRemainsBoundedEvenWhenTheSameSignalNeverClears()
    {
        var timeline = new MemoryDiagnosticIncidentTimeline();
        var origin = DateTime.UtcNow;
        var signals = new[] { "SharedCgroupMemoryPressure" };

        Assert.Equal((true, false, true), timeline.Observe(origin, signals));
        for (var minute = 1; minute < 15; minute++)
            Assert.Equal((false, false, false), timeline.Observe(origin.AddMinutes(minute), signals));
        Assert.Equal((false, true, true), timeline.Observe(origin.AddMinutes(15), signals));
        Assert.Equal((true, false, true), timeline.Observe(origin.AddMinutes(15).AddSeconds(2), signals));
    }

    [Fact]
    public void IncidentTimeLimitCannotDiscardASingleOomSignal()
    {
        var timeline = new MemoryDiagnosticIncidentTimeline();
        var origin = DateTime.UtcNow;
        timeline.Observe(origin, ["SharedCgroupMemoryPressure"]);
        for (var minute = 1; minute < 15; minute++)
            timeline.Observe(origin.AddMinutes(minute), ["SharedCgroupMemoryPressure"]);

        Assert.Equal((false, false, true), timeline.Observe(origin.AddMinutes(15), ["CgroupOomKillObserved"]));
        Assert.Equal((false, true, true), timeline.Observe(origin.AddMinutes(15).AddSeconds(2), []));
    }

    [Fact]
    public void ANewSignalAfterTheQuietWindowClosesTheOldIncidentAndStartsItsOwn()
    {
        var timeline = new MemoryDiagnosticIncidentTimeline();
        var origin = DateTime.UtcNow;
        timeline.Observe(origin, ["HighAllocationRate"]);

        Assert.Equal((true, true, true), timeline.Observe(origin.AddSeconds(120), ["CgroupOomKillObserved"]));
        Assert.Equal((false, false, false), timeline.Observe(origin.AddSeconds(122), ["CgroupOomKillObserved"]));
    }

    [Fact]
    public void CapturingWritesHaveABoundedCadenceAndIncidentBoundariesDoNotWaitForDiskPressure()
    {
        var origin = DateTime.UtcNow;
        Assert.False(MemoryDiagnosticIncidentTimeline.ShouldPersistCapture(origin, origin.AddSeconds(28), false, false));
        Assert.True(MemoryDiagnosticIncidentTimeline.ShouldPersistCapture(origin, origin.AddSeconds(30), false, false));
        Assert.False(MemoryDiagnosticIncidentTimeline.ShouldPersistCapture(origin, origin.AddSeconds(30), false, true));
        Assert.True(MemoryDiagnosticIncidentTimeline.ShouldPersistCapture(origin, origin.AddSeconds(60), false, true));
        Assert.True(MemoryDiagnosticIncidentTimeline.ShouldPersistCapture(origin, origin.AddSeconds(2), true, true));
    }

    [Fact]
    public void DiagnosticCheckpointCountsUtf8BytesAndPreservesLastCommitOnOverflow()
    {
        var directory = Directory.CreateTempSubdirectory("microi-checkpoint-budget-");
        try
        {
            var store = new MemoryDiagnosticsStore(directory.FullName);
            var file = Path.Combine(directory.FullName, "checkpoint.json");
            var expected = new JObject { ["Active"] = false, ["中文"] = new string('界', 8192), ["Optional"] = null };
            store.Write(file, expected);
            var bytes = File.ReadAllBytes(file);
            Assert.Equal(System.Text.Encoding.UTF8.GetBytes(expected.ToString(Newtonsoft.Json.Formatting.None)), bytes);
            Assert.Throws<InvalidOperationException>(() => store.Write(file, new JObject {
                ["Text"] = new string('界', MemoryDiagnosticsStore.MaximumJsonBytes / 3 + 1)
            }));
            Assert.Equal(bytes, File.ReadAllBytes(file));
            Assert.Single(directory.GetFiles());
        }
        finally { directory.Delete(true); }
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("stale")]
    [InlineData("corrupt")]
    public void LocalIncidentSummaryRecoversFromTheAuthoritativeTenantFile(string summaryState)
    {
        var directory = Directory.CreateTempSubdirectory("microi-incident-summary-");
        try
        {
            var store = new MemoryDiagnosticsStore(directory.FullName);
            var incident = Incident("summary-tenant");
            var boot = Guid.NewGuid().ToString("N");
            var id = incident.Value<string>("Id")!;
            incident["BootId"] = boot;
            incident["Status"] = "Recorded";
            incident["Executions"] = new JArray(new JObject { ["Key"] = "detail-only" });
            var body = store.SaveIncident(boot, incident);
            var summary = body + ".summary.json";
            if (summaryState == "missing")
                File.Delete(summary);
            else if (summaryState == "stale")
            {
                var stale = MemoryDiagnosticsStore.Summary(incident);
                stale["Status"] = "Capturing";
                File.WriteAllText(summary, stale.ToString());
                File.SetLastWriteTimeUtc(summary, File.GetLastWriteTimeUtc(body).AddMinutes(-1));
            }
            else
                File.WriteAllText(summary, "{{");

            var reopened = new MemoryDiagnosticsStore(directory.FullName);
            var row = Assert.Single(reopened.LocalIncidents("summary-tenant"));
            Assert.Equal(id, row.Value<string>("Id"));
            Assert.Equal("Recorded", row.Value<string>("Status"));
            Assert.Null(row["Executions"]);
            Assert.Equal("detail-only", Assert.Single(reopened.LocalIncidents("summary-tenant", id))["Executions"]![0]!.Value<string>("Key"));
            Assert.Equal("summary-tenant", Assert.Single(reopened.SavedTenants(boot, id)));
            Assert.Empty(reopened.LocalIncidents("other-tenant"));
        }
        finally { directory.Delete(true); }
    }

    [Fact]
    public async Task MongoIncidentIndexesAreInitializedOncePerEndpointAndDatabase()
    {
        var method = typeof(V8MongoDB).GetMethod("EnsureMemoryIncidentIndexesAsync",
            System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic);
        Assert.NotNull(method);
        var prefix = Guid.NewGuid().ToString("N");
        Task Ensure(string key, Func<CancellationToken, Task> initializer, CancellationToken token = default)
            => (Task)method.Invoke(null, [prefix + key, initializer, token])!;

        var calls = 0;
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        async Task Prepare(CancellationToken token)
        {
            Interlocked.Increment(ref calls);
            started.TrySetResult();
            await release.Task.WaitAsync(token);
        }
        var owner = Ensure("first", Prepare);
        await started.Task.WaitAsync(TestContext.Current.CancellationToken);
        using var canceled = new CancellationTokenSource();
        var canceledWaiter = Ensure("first", Prepare, canceled.Token);
        var subsequent = Enumerable.Range(0, 10).Select(_ => Ensure("first", Prepare)).ToArray();
        canceled.Cancel();
        try { await Assert.ThrowsAnyAsync<OperationCanceledException>(() => canceledWaiter); }
        finally { release.TrySetResult(); }
        await Task.WhenAll(subsequent.Append(owner));
        Assert.Equal(1, calls);
        await Ensure("other-endpoint", Prepare);
        Assert.Equal(2, calls);
        await Assert.ThrowsAsync<IOException>(() => Ensure("retry", _ => Task.FromException(new IOException())));
        await Ensure("retry", Prepare);
        Assert.Equal(3, calls);
    }

    [Fact]
    public void UpdatingOneIncidentDoesNotRewriteEveryTenantEveryTenSeconds()
    {
        var scratch = Directory.CreateTempSubdirectory("microi-incident-fanout-");
        try
        {
            var store = new MemoryDiagnosticsStore(scratch.FullName);
            using var writer = new CriticalIncidentWriter((_, _) => { });
            var runtime = (MemoryDiagnosticsService)System.Runtime.CompilerServices.RuntimeHelpers.GetUninitializedObject(typeof(MemoryDiagnosticsService));
            const System.Reflection.BindingFlags flags = System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance;
            typeof(MemoryDiagnosticsService).GetField("_store", flags)!.SetValue(runtime, store);
            typeof(MemoryDiagnosticsService).GetField("_critical", flags)!.SetValue(runtime, writer);
            var persist = typeof(MemoryDiagnosticsService).GetMethod("PersistTenants", flags)!;
            var start = DateTime.UtcNow;
            var incident = Incident("t0");
            var id = incident.Value<string>("Id")!;
            incident["BootId"] = Guid.NewGuid().ToString("N");
            incident["DefaultTenant"] = "t0";
            incident["Executions"] = new JArray(Enumerable.Range(0, 80).Select(i => new JObject { ["OsClient"] = $"t{i}", ["Key"] = $"private-{i}" }));
            JObject Read(string tenant) => store.LocalIncidents(tenant, id).Single();
            void Save(int seconds, string status = "Capturing")
            {
                incident["UpdatedAtUtc"] = start.AddSeconds(seconds);
                incident["Status"] = status;
                persist.Invoke(runtime, [incident]);
            }
            Save(0);
            Assert.Equal(80, store.IncidentFiles().Count());
            Save(10);
            Assert.Single(store.IncidentFiles().Where(p => MemoryDiagnosticsStore.Read(p)!.Value<DateTime>("UpdatedAtUtc") == start.AddSeconds(10)));
            Assert.Equal(start.AddSeconds(10), Read("t0").Value<DateTime>("UpdatedAtUtc"));
            Assert.Equal(start, Read("t1").Value<DateTime>("UpdatedAtUtc"));
            ((JArray)incident["Executions"]!).Add(new JObject { ["OsClient"] = "new", ["Key"] = "new-private" });
            Save(20);
            Assert.Equal(start.AddSeconds(20), Read("new").Value<DateTime>("UpdatedAtUtc"));
            Save(70);
            var updated = store.IncidentFiles().Count(p => MemoryDiagnosticsStore.Read(p)!.Value<DateTime>("UpdatedAtUtc") == start.AddSeconds(70));
            Assert.Equal(9, updated);
            ((JArray)incident["Executions"]!).RemoveAt(1); // 最终全节点前 200 名可能已不含某个曾参与的租户。
            Save(80, "Recorded");
            foreach (var file in store.IncidentFiles())
            {
                var saved = MemoryDiagnosticsStore.Read(file)!;
                Assert.Equal("Recorded", saved.Value<string>("Status"));
                Assert.False(saved.ContainsKey(MemoryDiagnosticsStore.TenantAttemptsField));
                Assert.All((JArray)saved["Executions"]!, row => Assert.Equal(saved.Value<string>("Tenant"), row.Value<string>("OsClient")));
            }
            Assert.Equal("private-1", Read("t1")["Executions"]![0]!.Value<string>("Key"));
            incident.Remove(MemoryDiagnosticsStore.TenantAttemptsField); // 回放旧版、没有参与者清单的文件。
            Save(90, "RecoveredAfterUncleanExit");
            Assert.Equal("RecoveredAfterUncleanExit", Read("t1").Value<string>("Status"));
            Assert.Equal("private-1", Read("t1")["Executions"]![0]!.Value<string>("Key"));
        }
        finally { scratch.Delete(true); }
    }

    [Fact]
    public void TenantProjectionAllocationsDoNotGrowWithForeignEvidenceTrees()
    {
        var row = new JObject { ["OsClient"] = "a", ["Key"] = "owned" };
        var baseline = Incident("a");
        baseline["Executions"] = new JArray(row);
        var crowded = (JObject)baseline.DeepClone();
        var foreign = new JObject { ["OsClient"] = "b", ["Execution"] = new JObject { ["OsClient"] = "b" },
            ["Details"] = new JArray(Enumerable.Range(0, 50).Select(i => new JObject { ["Property"] = i })) };
        var others = new JArray(Enumerable.Range(0, 180).Select(_ => foreign.DeepClone()));
        crowded["Executions"] = new JArray(others.Concat(new[] { row }));
        crowded["RequestWaits"] = new JObject { ["Groups"] = others.DeepClone(), ["Samples"] = others.DeepClone() };
        crowded["WaitEvidence"] = crowded["RequestWaits"]!.DeepClone();
        crowded["AllocationTop"] = others.DeepClone();
        crowded["Stacks"] = new JObject { ["Top"] = others.DeepClone() };
        _ = MemoryDiagnosticsStore.ForTenant(crowded, "a");
        var before = GC.GetAllocatedBytesForCurrentThread();
        var projection = MemoryDiagnosticsStore.ForTenant(crowded, "a");
        var bytes = GC.GetAllocatedBytesForCurrentThread() - before;
        Assert.InRange(bytes, 0, 128 * 1024);
        Assert.Single((JArray)projection["Executions"]!);
        Assert.DoesNotContain("Details", projection.ToString());
        projection["Executions"]![0]!["Key"] = "isolated";
        Assert.Equal("owned", crowded["Executions"]!.Last!.Value<string>("Key"));
    }

    [Fact]
    public void Incident_RetainsBlockedRequestEvidenceAfterRecovery()
    {
        // 只调用合并逻辑，不启动宿主/采样线程；防止事故结束后空快照覆盖真正的阻塞现场。
        var service = (MemoryDiagnosticsService)System.Runtime.CompilerServices.RuntimeHelpers.GetUninitializedObject(typeof(MemoryDiagnosticsService));
        typeof(MemoryDiagnosticsService).GetField("_store", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!
            .SetValue(service, new MemoryDiagnosticsStore(Path.GetTempPath()));
        var merge = typeof(MemoryDiagnosticsService).GetMethod("MergeIncident", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!;
        var incident = Incident("retention-a"); incident["BootId"] = Guid.NewGuid().ToString("N");
        var blocked = new JObject { ["UpdatedAtUtc"] = DateTime.UtcNow, ["Current"] = new JObject { ["ThreadPoolAvailableWorkers"] = 0 },
            ["RequestWaits"] = new JObject { ["Groups"] = new JArray(new JObject { ["OsClient"] = "retention-a", ["Kind"] = "Admission", ["Stage"] = "Gate:V8Tenant", ["Count"] = 9, ["LongestMs"] = 20000 }),
                ["Samples"] = new JArray(new JObject { ["OsClient"] = "retention-a", ["Id"] = "request-id", ["ElapsedMs"] = 20000 }) } };
        var recovered = new JObject { ["UpdatedAtUtc"] = DateTime.UtcNow.AddMinutes(3), ["Current"] = new JObject { ["ThreadPoolAvailableWorkers"] = 100 },
            ["RequestWaits"] = new JObject { ["Groups"] = new JArray(), ["Samples"] = new JArray() } };
        merge.Invoke(service, [incident, recovered]); // 后续更差现场必须替换最初的健康状态。
        merge.Invoke(service, [incident, blocked]);
        merge.Invoke(service, [incident, recovered]);
        var evidence = CriticalIncidentWriter.Project(MemoryDiagnosticsStore.ForTenant(incident, "retention-a"));
        Assert.Equal(9, evidence["WaitEvidence"]?["Groups"]?[0]?.Value<int>("Count"));
        Assert.Equal("request-id", evidence["WaitEvidence"]?["Samples"]?[0]?.Value<string>("Id"));
        Assert.Equal(0, evidence["WaitEvidence"]?["WorstThreadPoolFrame"]?.Value<int>("ThreadPoolAvailableWorkers"));
    }

    [Fact]
    public async Task PendingHttp_IsAttributedBeforeCompletion_WithoutCredentials()
    {
        using var socket = new TcpListener(IPAddress.Loopback, 0); socket.Start();
        var port = ((IPEndPoint)socket.LocalEndpoint).Port;
        using var accept = awaitableServer(socket);
        using var execution = ExecutionObservation.Enter("ApiEngine", "slow-device", "diagnostic-test");
        var http = new DiyHttp();
        var result = http.GetResponseAsync(new DiyHttpParam { Url = $"http://127.0.0.1:{port}/private-secret?token=hidden", Timeout = 10 });
        await accept.Ready.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var snapshot = RequestWaitObservation.Snapshot("diagnostic-test");
        var row = Assert.Single(((JArray)snapshot["Samples"]!).OfType<JObject>().Where(x => x.Value<string>("Kind") == "Http"));
        Assert.Equal("slow-device", row.Value<string>("ApiEngineKey"));
        Assert.Equal("AwaitingHttpCompletion:GET", row.Value<string>("Stage"));
        Assert.Equal(10, row.Value<int>("TimeoutSeconds"));
        Assert.Contains(":" + port, row.Value<string>("Target"));
        Assert.DoesNotContain("private-secret", snapshot.ToString()); Assert.DoesNotContain("hidden", snapshot.ToString());
        accept.Release.SetResult(); await result.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal(0, RequestWaitObservation.Snapshot("diagnostic-test").Value<int>("ActiveCount"));
    }

    [Fact]
    public async Task TenantQueueEvidence_IsExact_AndOtherTenantStillEnters()
    {
        var a = "wait-a-" + Guid.NewGuid().ToString("N"); var b = "wait-b-" + Guid.NewGuid().ToString("N");
        var options = new RequestPressureGuardOptions();
        var registry = (System.Collections.Concurrent.ConcurrentDictionary<string, SemaphoreSlim>)typeof(RequestPressureGuardService)
            .GetField("Gates", System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic)!.GetValue(null)!;
        var own = new List<string>();
        // 高基数攻击回归会刻意填满全局注册表；此用例验证正常配额排队，使用独立预登记槽，退出仅移除自己的键。
        void Seed(string key, int limit, bool owned = true) { if (registry.TryAdd(key + ":limit:" + limit, new SemaphoreSlim(limit, limit)) && owned) own.Add(key + ":limit:" + limit); }
        Seed("global", options.GlobalMaxConcurrentRequests, false); Seed("v8:global", options.V8GlobalMaxConcurrentRequests, false);
        foreach (var t in new[] { a, b }) {
            Seed("v8:tenant:" + t, 1); Seed("tenant:" + t, options.TenantMaxConcurrentRequests);
            foreach (var api in new[] { "device-a", "device-b" }) Seed("apiengine:" + t + ":" + api, options.ApiEngineMaxConcurrentRequests);
        }
        foreach (var api in new[] { "device-a", "device-b" }) Seed("route:apiengine/" + api, options.RouteMaxConcurrentRequests);
        foreach (var t in new[] { a, b }) OsClientExtend.ClientList[t] = new OsClientSecret { OsClient = t, OsClientModel = new JObject { ["PressV8ReqMax"] = 1 } };
        try
        {
            using var active = await RequestPressureGuardService.TryEnterAsync("/apiengine/device-a", a, options, default);
            using var cancel = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            var waiting = RequestPressureGuardService.TryEnterAsync("/apiengine/device-b", a, options, cancel.Token);
            Assert.False(waiting.IsCompleted);
            var groups = (JArray)RequestWaitObservation.Snapshot(a)["Groups"]!;
            Assert.Contains(groups, x => x.Value<string>("Stage") == "Gate:V8Tenant" && x.Value<int>("Count") == 1);
            using var other = await RequestPressureGuardService.TryEnterAsync("/apiengine/device-b", b, options, cancel.Token);
            Assert.True(other.IsEntered); cancel.Cancel(); using var rejected = await waiting;
            Assert.False(rejected.IsEntered);
            Assert.DoesNotContain((JArray)RequestWaitObservation.Snapshot(b)["Samples"]!, x => x.Value<string>("OsClient") == a);
        }
        finally { foreach (var key in own) registry.TryRemove(key, out _); OsClientExtend.ClientList.TryRemove(a, out _); OsClientExtend.ClientList.TryRemove(b, out _); }
    }

    [Fact]
    public void Projection_IsTenantScoped_AndExplicitlyBounded()
    {
        using var a = RequestWaitObservation.Enter("Http", "projection-a", "api-a");
        using var b = RequestWaitObservation.Enter("Http", "projection-b", "api-b");
        var incident = Incident("projection-a"); incident["RequestWaits"] = RequestWaitObservation.Snapshot();
        incident["Executions"] = new JArray(Enumerable.Range(0, 300).Select(i => new JObject { ["OsClient"] = "projection-a", ["Key"] = new string('a', 5000) }));
        var result = CriticalIncidentWriter.Project(MemoryDiagnosticsStore.ForTenant(incident, "projection-a"));
        Assert.DoesNotContain("projection-b", result.ToString());
        Assert.True(result.Value<bool>("EvidenceTruncated"));
        Assert.False(result.Value<bool>("RawStacksStoredHere"));
        Assert.True(System.Text.Encoding.UTF8.GetByteCount(result.ToString(Newtonsoft.Json.Formatting.None)) <= RelationalIncidentRepository.MaximumPayloadBytes);
    }

    [Fact]
    public void Writer_DoesNotAcknowledgeExpiredEvidence()
    {
        using var writer = new CriticalIncidentWriter((_, _) => throw new Exception("Expired evidence must not reach storage"));
        var incident = Incident("expired"); incident["OccurredAtUtc"] = DateTime.UtcNow.AddDays(-15); writer.Enqueue(incident);
        Assert.Equal(0, writer.Health().Value<long>("AcknowledgedWrites"));
        Assert.Equal(1, writer.Health().Value<long>("DroppedSnapshots"));
        Assert.Equal(0, writer.Health().Value<int>("Pending"));
    }

    [Fact]
    public void Writer_DoesNotClaimAcknowledgementWhileDatabaseFails()
    {
        using var attempted = new ManualResetEventSlim();
        using var writer = new CriticalIncidentWriter((_, _) => { attempted.Set(); throw new IOException("sensitive-password"); });
        writer.Enqueue(Incident("writer-a")); Assert.True(attempted.Wait(TimeSpan.FromSeconds(3)));
        Assert.True(SpinWait.SpinUntil(() => writer.Health().Value<string>("Error") == nameof(IOException), 1000));
        var health = writer.Health(); Assert.Equal(0, health.Value<int>("AcknowledgedWrites"));
        Assert.Equal(1, health.Value<int>("Pending")); Assert.DoesNotContain("sensitive-password", health.ToString());
    }

    [Fact]
    public void Writer_CoalescesNewerVersionWhileWriteIsInFlight()
    {
        using var started = new ManualResetEventSlim(); using var release = new ManualResetEventSlim();
        var versions = new List<DateTime>();
        using var writer = new CriticalIncidentWriter((_, value) => { lock (versions) versions.Add(value.Value<DateTime>("UpdatedAtUtc")); started.Set(); release.Wait(TimeSpan.FromSeconds(3)); });
        var first = Incident("writer-a"); writer.Enqueue(first); Assert.True(started.Wait(1000));
        var second = (JObject)first.DeepClone(); second["UpdatedAtUtc"] = first.Value<DateTime>("UpdatedAtUtc").AddSeconds(1); writer.Enqueue(second);
        release.Set(); Assert.True(SpinWait.SpinUntil(() => writer.Health().Value<long>("AcknowledgedWrites") == 2, 3000));
        Assert.Equal(0, writer.Health().Value<int>("Pending")); Assert.Equal(2, versions.Count);
    }

    [Fact]
    public void Writer_FailedTenantCannotFillQueueAndExcludeAnotherTenant()
    {
        using var started = new ManualResetEventSlim(); using var release = new ManualResetEventSlim(); using var saved = new ManualResetEventSlim();
        using var writer = new CriticalIncidentWriter((tenant, _) =>
        {
            if (tenant == "healthy") { saved.Set(); return; }
            started.Set(); release.Wait(TimeSpan.FromSeconds(4)); throw new IOException("Unavailable tenant database");
        });
        writer.Enqueue(Incident("failed")); Assert.True(started.Wait(1000));
        try
        {
            // 固定首个写入，确定性地复现一个故障租户把全局 64 个槽占满的旧行为。
            for (var i = 0; i < 63; i++) writer.Enqueue(Incident("failed"));
            writer.Enqueue(Incident("healthy"));
        }
        finally { release.Set(); }
        Assert.True(saved.Wait(3000), "A failed tenant must not exclude another tenant's critical evidence.");
        Assert.True(SpinWait.SpinUntil(() => writer.Health().Value<long>("AcknowledgedWrites") >= 1, 1000));
        Assert.True(writer.Health().Value<int>("Pending") <= 8);
        Assert.Equal("CurrentNodeAllLoadedTenants", writer.Health().Value<string>("Scope"));
    }

    [Fact]
    public void Writer_FailedDatabaseBackoffAppliesToWholeTenant()
    {
        using var started = new ManualResetEventSlim(); using var release = new ManualResetEventSlim(); using var saved = new ManualResetEventSlim();
        var attempts = 0;
        using var writer = new CriticalIncidentWriter((tenant, _) =>
        {
            if (tenant == "healthy") { saved.Set(); return; }
            Interlocked.Increment(ref attempts); started.Set(); release.Wait(TimeSpan.FromSeconds(4)); throw new IOException("Unavailable");
        });
        writer.Enqueue(Incident("failed")); Assert.True(started.Wait(1000));
        try { for (var i = 0; i < 3; i++) writer.Enqueue(Incident("failed")); writer.Enqueue(Incident("healthy")); }
        finally { release.Set(); }
        Assert.True(saved.Wait(3000));
        Assert.Equal(1, Volatile.Read(ref attempts));
    }

    [Fact]
    public void Writer_NewTenantCanEnterWhenManyFailedTenantsFillGlobalQueue()
    {
        using var started = new ManualResetEventSlim(); using var release = new ManualResetEventSlim(); using var saved = new ManualResetEventSlim();
        using var writer = new CriticalIncidentWriter((tenant, _) =>
        {
            if (tenant == "healthy") { saved.Set(); return; }
            started.Set(); release.Wait(TimeSpan.FromSeconds(4)); throw new IOException("Unavailable");
        });
        writer.Enqueue(Incident("failed-0")); Assert.True(started.Wait(1000));
        try
        {
            for (var tenant = 0; tenant < 8; tenant++)
                for (var i = tenant == 0 ? 1 : 0; i < 8; i++) writer.Enqueue(Incident("failed-" + tenant));
            Assert.Equal(64, writer.Health().Value<int>("Pending")); writer.Enqueue(Incident("healthy"));
            Assert.True(writer.Health().Value<int>("Pending") <= 64);
        }
        finally { release.Set(); }
        Assert.True(saved.Wait(3000)); Assert.True(writer.Health().Value<long>("DroppedSnapshots") > 0);
    }

    [Fact]
    public void Writer_ReplaysPersistedEvidenceAfterRestart_RegardlessOfMongoAcknowledgement()
    {
        var directory = Path.Combine(Path.GetTempPath(), "microi-incident-replay-" + Guid.NewGuid().ToString("N"));
        try
        {
            var store = new MemoryDiagnosticsStore(directory); var incident = Incident("replay-tenant");
            var file = store.SaveIncident(Guid.NewGuid().ToString("N"), incident);
            File.WriteAllText(file + ".ack", "Mongo acknowledgement does not confirm MySQL");
            CriticalIncidentWriter Start(Action<string, JObject> save) =>
                typeof(CriticalIncidentWriter).GetConstructor([typeof(Action<string, JObject>), typeof(MemoryDiagnosticsStore)]) is { } constructor
                ? (CriticalIncidentWriter)constructor.Invoke([save, store]) : new CriticalIncidentWriter(save);
            using (var unavailable = Start((_, _) => throw new IOException("database unavailable")))
                Assert.True(SpinWait.SpinUntil(() => unavailable.Health().Value<string>("Error") == nameof(IOException), 3000));
            Assert.False(File.Exists(file + ".mysql-ack.json"));
            using (var recovered = Start((tenant, value) => { Assert.Equal("replay-tenant", tenant); Assert.Equal(incident.Value<string>("Id"), value.Value<string>("Id")); }))
            {
                Assert.True(SpinWait.SpinUntil(() => recovered.Health().Value<long>("AcknowledgedWrites") == 1, 3000));
                Assert.Equal(incident.Value<DateTime>("UpdatedAtUtc").Ticks, MemoryDiagnosticsStore.Read(file + ".mysql-ack.json")!.Value<long>("UpdatedVersion"));
            }
            using var noDuplicate = Start((_, _) => throw new Exception("Acknowledged version must not replay"));
            Thread.Sleep(600); Assert.Equal(0, noDuplicate.Health().Value<long>("AcknowledgedWrites"));
            Assert.Equal("NotYetWritten", noDuplicate.Health().Value<string>("Error"));
        }
        finally { if (Directory.Exists(directory)) Directory.Delete(directory, true); }
    }

    private static JObject Incident(string tenant) => new() { ["Id"] = Guid.NewGuid().ToString("N"), ["Tenant"] = tenant,
        ["OccurredAtUtc"] = DateTime.UtcNow, ["UpdatedAtUtc"] = DateTime.UtcNow, ["Trigger"] = "Test", ["Executions"] = new JArray() };
    private static Server awaitableServer(TcpListener listener) => new(listener);
    private sealed class Server : IDisposable
    {
        public TaskCompletionSource Ready = new(TaskCreationOptions.RunContinuationsAsynchronously), Release = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly Task _task;
        public Server(TcpListener listener) { _task = Run(listener); }
        private async Task Run(TcpListener listener)
        {
            using var client = await listener.AcceptTcpClientAsync(); using var stream = client.GetStream();
            var buffer = new byte[4096]; await stream.ReadAsync(buffer); Ready.SetResult();
            await Release.Task; await stream.WriteAsync("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok"u8.ToArray());
        }
        public void Dispose() { Release.TrySetResult(); _task.Wait(TimeSpan.FromSeconds(3)); }
    }
}
