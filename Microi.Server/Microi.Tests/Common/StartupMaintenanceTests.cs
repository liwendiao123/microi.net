using System.Collections.Concurrent;
using System.Reflection;
using Microi.net;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class StartupMaintenanceTests
{
    [Fact]
    public async Task SharedRedisSubscribesOnceAndResetsLocalSnapshotsOnRecovery()
    {
        var endpoint = Guid.NewGuid().ToString("N");
        var group = RedisInvalidationGroup.ForEndpoint(endpoint);
        var registrations = 0;
        await Task.WhenAll(Enumerable.Range(0, 120).Select(_ => Task.Run(() =>
            RedisInvalidationGroup.ForEndpoint(endpoint).EnsureSubscribed(
                () => Interlocked.Increment(ref registrations)), TestContext.Current.CancellationToken)));
        Assert.Equal(1, registrations);
        Assert.True(group.Available);
        Assert.Same(group, RedisInvalidationGroup.ForEndpoint(endpoint));
        Assert.NotSame(group, RedisInvalidationGroup.ForEndpoint(endpoint + "-other"));
        var before = group.Epoch;
        group.Suspended();
        Assert.False(group.Available);
        group.Restored();
        Assert.True(group.Available);
        Assert.NotSame(before, group.Epoch);
    }

    [Fact]
    public void SubscriptionFailureDoesNotPoisonOtherConnectionsOrMarkTheCacheReady()
    {
        var group = new RedisInvalidationGroup();
        Assert.Throws<IOException>(() => group.EnsureSubscribed(() => throw new IOException()));
        Assert.False(group.Available);
        group.EnsureSubscribed(() => { });
        Assert.True(group.Available);
        Assert.False(new RedisInvalidationGroup().Available);
    }

    [Theory]
    [InlineData(1, 0, 0)]
    [InlineData(8, 5, 0)]
    [InlineData(120, 0, 500)]
    [InlineData(120, 14, 500)]
    [InlineData(120, 15, 125)]
    [InlineData(120, 44, 125)]
    [InlineData(120, 45, 0)]
    public void StartupClaimsGraduallyReturnToNormal(int tenants, int seconds, int expected)
    {
        Assert.Equal(expected, MicroiTaskSchedulingJobStore.StartupClaimInterval(tenants, TimeSpan.FromSeconds(seconds)));
    }

    [Fact]
    public async Task MultipleSchedulerLoopsBoundColdReadsAndRetainEveryDecision()
    {
        var original = OsClientExtend.ClientList;
        var clients = new ConcurrentDictionary<string, OsClientSecret>();
        for (var index = 0; index < 120; index++) clients[$"startup-{index}"] = new OsClientSecret();
        var gauge = new ConcurrencyGauge();
        async Task<bool> Read(string name)
        {
            gauge.Enter();
            try
            {
                await Task.Delay(8, TestContext.Current.CancellationToken);
                return name.EndsWith('7');
            }
            finally { gauge.Leave(); }
        }

        try
        {
            OsClientExtend.ClientList = clients;
            var decisions = await Task.WhenAll(Enumerable.Range(0, 3)
                .Select(_ => MicroiTaskSchedulingPolicy.ReadTenantsAsync(Read)))
                .WaitAsync(TimeSpan.FromSeconds(10), TestContext.Current.CancellationToken);
            Assert.InRange(gauge.Peak, 2, MicroiTaskSchedulingPolicy.MaxConcurrentReads);
            foreach (var decision in decisions)
            {
                Assert.Equal(clients.Count, decision.Count);
                foreach (var tenant in clients.Keys) Assert.Equal(tenant.EndsWith('7'), decision[tenant]);
            }
        }
        finally { OsClientExtend.ClientList = original; }
    }

    [Fact]
    public async Task BusySamplesYieldOnlyWhileFreshAndStopIsCancellable()
    {
        var now = DateTime.UtcNow;
        var sample = new RuntimeLatencySample { EndedAtUtc = now, WindowMs = 1000, ProcessCpuPercentRaw = 600 };
        Assert.True(StartupMaintenance.IsBusy(sample, now, 8, 0));
        Assert.False(StartupMaintenance.IsBusy(sample, now.AddSeconds(4), 8, 0));
        sample.ProcessCpuPercentRaw = 15;
        Assert.False(StartupMaintenance.IsBusy(sample, now, 8, 0));
        sample.HostCpu = new HostCpuInterval { BusyPercent = 96 };
        Assert.True(StartupMaintenance.IsBusy(sample, now, 8, 0));
        sample.HostCpu = null;
        sample.GcPauseMs = 240;
        Assert.True(StartupMaintenance.IsBusy(sample, now, 8, 0));
        Assert.True(StartupMaintenance.IsBusy(null, now, 8, 345));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            StartupMaintenance.WaitForHeadroomAsync(new CancellationToken(true)));
    }

    private static ApiEngineCacheAliasResolution Aliases(int count)
    {
        var owner = new ApiEngineCacheAliasOwner(new { Name = "fixture" }, "id", "key", 1);
        return new ApiEngineCacheAliasResolution(
            Enumerable.Range(0, count).ToDictionary(index => $"route-{index}", _ => owner),
            Array.Empty<ApiEngineCacheAliasConflict>());
    }

    [Fact]
    public async Task AliasRefreshBoundsWritesAndBroadcastsOncePerTenant()
    {
        var cache = DispatchProxy.Create<IMicroiCache, RouteProxy>();
        var probe = (RouteProxy)(object)cache;
        await ApiEngineRouteCacheInitializer.RefreshAsync(cache, "one", Aliases(513), TestContext.Current.CancellationToken);
        Assert.InRange(probe.Gauge.Peak, 2, ApiEngineRouteCacheInitializer.WriteBatchSize);
        Assert.Equal(513, probe.Values.Count);
        Assert.All(probe.Values.Keys, key => Assert.StartsWith("Microi:one:FormData:sys_apiengine:route-", key));
        var snapshot = probe.Values.Values.First();
        Assert.All(probe.Values.Values, payload => Assert.Same(snapshot, payload));
        Assert.Equal("Microi:one:FormData:sys_apiengine:*", Assert.Single(probe.Removed));
        Assert.Equal(Assert.Single(probe.Removed), Assert.Single(probe.Invalidated));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task FailedAndCancelledBatchesStillInvalidateAndDoNotStartAnotherBatch(bool cancel)
    {
        using var stop = new CancellationTokenSource();
        var cache = DispatchProxy.Create<IMicroiCache, RouteProxy>();
        var probe = (RouteProxy)(object)cache;
        probe.Stop = cancel ? stop : null;
        probe.Reject = !cancel;
        Task Refresh() => ApiEngineRouteCacheInitializer.RefreshAsync(cache, "two", Aliases(33), stop.Token);
        if (cancel) await Assert.ThrowsAnyAsync<OperationCanceledException>(Refresh);
        else await Assert.ThrowsAsync<InvalidOperationException>(Refresh);
        Assert.Equal(ApiEngineRouteCacheInitializer.WriteBatchSize, probe.Values.Count);
        Assert.Equal("Microi:two:FormData:sys_apiengine:*", Assert.Single(probe.Invalidated));
        Assert.Equal(0, probe.Gauge.Active);
    }

    public class RouteProxy : DispatchProxy, IRouteCacheRefresh
    {
        public readonly ConcurrencyGauge Gauge = new();
        public readonly ConcurrentDictionary<string, string> Values = new();
        public readonly List<string> Removed = new();
        public readonly List<string> Invalidated = new();
        public CancellationTokenSource? Stop;
        public bool Reject;

        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            if (method?.Name != nameof(IMicroiCache.RemoveParentAsync)) throw new NotSupportedException(method?.Name);
            Removed.Add((string)args![0]!);
            return Task.FromResult(0L);
        }

        public async Task<bool> WriteAsync(string key, string value)
        {
            Gauge.Enter();
            try
            {
                Values.TryAdd(key, value);
                await Task.Delay(2, TestContext.Current.CancellationToken);
                Stop?.Cancel();
                return !Reject;
            }
            finally { Gauge.Leave(); }
        }

        public Task InvalidateAsync(string pattern)
        {
            Invalidated.Add(pattern);
            return Task.CompletedTask;
        }
    }

    public sealed class ConcurrencyGauge
    {
        public int Active;
        public int Peak;

        public void Enter()
        {
            lock (this) Peak = Math.Max(Peak, ++Active);
        }

        public void Leave()
        {
            lock (this) Active--;
        }
    }
}
