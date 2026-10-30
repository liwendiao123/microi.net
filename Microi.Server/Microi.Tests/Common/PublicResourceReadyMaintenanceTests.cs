using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class PublicResourceReadyMaintenanceTests
{
    private static JObject Ready(long until = 0) => new() { ["State"] = "Ready", ["Enabled"] = true, ["HealthValidUntilUtc"] = until };

    [Fact]
    public async Task ExistingReplicasOfAllKindsRenewBeforeAnyCopyAndOldestDeadlineWins()
    {
        var calls = new List<string>();
        PublicResourceOffloadRuntime.ReadyMaintenanceWork Item(string key, string kind, JObject state) => new()
        { Key = key, Kind = kind, State = state, Renew = ct => { ct.ThrowIfCancellationRequested(); calls.Add(key); return Task.FromResult(new JObject { ["State"] = "Ready" }); } };
        var pendingCopy = Ready(); pendingCopy["State"] = "Copying";
        var disabled = Ready(); disabled["Enabled"] = false;
        var revoking = Ready(); revoking["RevocationPending"] = true;
        var changingArchive = Ready(); changingArchive["PendingSelection"] = new JObject();
        var changingApp = Ready(); changingApp["PendingSourceSelection"] = new JObject();
        var retrying = Ready(); retrying["RetryAtUtc"] = 101;
        var result = await PublicResourceOffloadRuntime.RunReadyMaintenanceBatchAsync(new[] {
            Item("app", "Application", Ready(20)), Item("object", "Object", Ready(0)), Item("archive", "Archive", Ready(10)),
            Item("copy", "Object", pendingCopy), Item("disabled", "Object", disabled), Item("revoking", "Object", revoking),
            Item("selection", "Archive", changingArchive), Item("source", "Application", changingApp),
            Item("fresh", "Object", Ready(161)), Item("retry", "Object", retrying) }, 100, CancellationToken.None);
        Assert.Equal(new[] { "object", "archive", "app" }, calls);
        Assert.Equal(3, result.Count);
    }

    [Fact]
    public async Task OneFailedRenewalDoesNotStarveOtherKindsAndCancellationStopsNextWork()
    {
        var calls = 0;
        var fail = new PublicResourceOffloadRuntime.ReadyMaintenanceWork { Key = "a", Kind = "Object", State = Ready(),
            Renew = _ => throw new InvalidOperationException("BackupCorsNotConfirmed") };
        var next = new PublicResourceOffloadRuntime.ReadyMaintenanceWork { Key = "b", Kind = "Application", State = Ready(),
            Renew = _ => { calls++; return Task.FromResult(new JObject { ["State"] = "Ready" }); } };
        var outcomes = await PublicResourceOffloadRuntime.RunReadyMaintenanceBatchAsync(new[] { next, fail }, 100, CancellationToken.None);
        Assert.Equal(1, calls); Assert.Equal("BackupCorsNotConfirmed", outcomes[0].Value<string>("LastErrorCode"));
        using var cancelled = new CancellationTokenSource(); cancelled.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => PublicResourceOffloadRuntime.RunReadyMaintenanceBatchAsync(new[] { next }, 100, cancelled.Token));
        Assert.Equal(1, calls);
    }

    [Fact]
    public async Task MetadataProbesUseBoundedConcurrencyAndWaitForAllFailuresToSettle()
    {
        var active = 0; var peak = 0; var finished = 0;
        var assets = Enumerable.Range(0, 24).Select(i => new JObject { ["Id"] = i }).ToArray();
        await Assert.ThrowsAsync<InvalidOperationException>(() => PublicResourceOffloadRuntime.ProbeHealthAssetsAsync(assets, async (a, token) => {
            var current = Interlocked.Increment(ref active);
            int prior; do { prior = peak; } while (current > prior && Interlocked.CompareExchange(ref peak, current, prior) != prior);
            try { await Task.Delay(10, token); if (a.Value<int>("Id") == 2) throw new InvalidOperationException("ProbeFailed"); }
            finally { Interlocked.Decrement(ref active); Interlocked.Increment(ref finished); }
        }, CancellationToken.None));
        Assert.InRange(peak, 2, 4); Assert.Equal(0, active); Assert.Equal(24, finished);
        // 失败路径释放共享槽，下一批仍能完整探测。
        await PublicResourceOffloadRuntime.ProbeHealthAssetsAsync(assets, (_, _) => Task.CompletedTask, CancellationToken.None);
    }
}
