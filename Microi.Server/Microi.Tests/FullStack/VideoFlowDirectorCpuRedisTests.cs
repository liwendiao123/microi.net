using Microi.net;
using StackExchange.Redis;
using Microi.Tests.Common;

namespace Microi.Tests.FullStack;

/// <summary>复用已授权真实 Redis，两个连接代表 API 节点；随机端点键且 finally 仅清自有键。</summary>
[Trait("Category", "FullStack")]
[Trait("Suite", "VideoFlowDirectorCpuPool")]
public sealed class VideoFlowDirectorCpuRedisTests
{
    [Fact]
    public async Task TwoNodesAdmitTwoEmployeesAndUnknownBlocksOnlyItsOwnSlot()
    {
        await WithRedis(async (first, second, tenant, endpoint, key, slots) =>
        {
            var attempts = Enumerable.Range(0, 24).Select(index =>
                VideoFlowDirectorCpuLease.Create(index % 2 == 0 ? first : second, tenant, endpoint, 2, Hash("request-" + index))).ToArray();
            var accepted = await Task.WhenAll(attempts.Select(lease => lease.AcquireAsync()));
            Assert.Equal(2, accepted.Count(value => value));
            var winners = attempts.Where((_, index) => accepted[index]).ToArray();
            await winners[0].MarkSubmittedAsync(); await winners[1].MarkSubmittedAsync();
            Assert.False(await winners[0].FinishAsync(false));
            Assert.True(await winners[1].FinishAsync(true));
            Assert.Equal(1, await first.HashLengthAsync(slots));
            var next = VideoFlowDirectorCpuLease.Create(second, tenant, endpoint, 2, Hash("another-employee"));
            Assert.True(await next.AcquireAsync());
            await next.MarkSubmittedAsync();
            Assert.False(await VideoFlowDirectorCpuLease.Create(first, tenant, endpoint, 2, Hash("full")).AcquireAsync());
            Assert.True(await next.FinishAsync(true));
            Assert.Equal(VideoFlowDirectorCpuPool.Fence, (await first.StringGetAsync(key)).ToString());
            Assert.Null(await first.KeyTimeToLiveAsync(key));
            Assert.Null(await first.KeyTimeToLiveAsync(slots));
        });
    }

    [Fact]
    public async Task ExistingUnknownV1LeaseIsCountedAndNeverDeletedOrReused()
    {
        await WithRedis(async (first, second, tenant, endpoint, key, slots) =>
        {
            var oldOwner = "cpu-director-" + Guid.NewGuid().ToString("N");
            Assert.True(await first.StringSetAsync(key, oldOwner, when: When.NotExists));
            var one = VideoFlowDirectorCpuLease.Create(second, tenant, endpoint, 2, Hash("one"));
            Assert.True(await one.AcquireAsync()); await one.MarkSubmittedAsync();
            Assert.False(await VideoFlowDirectorCpuLease.Create(first, tenant, endpoint, 2, Hash("two")).AcquireAsync());
            Assert.Equal(oldOwner, (await second.StringGetAsync(key)).ToString());
            Assert.True(await one.FinishAsync(true));
            Assert.Equal(oldOwner, (await first.StringGetAsync(key)).ToString());
            Assert.False(await VideoFlowDirectorCpuLease.Create(first, tenant, endpoint, 1, Hash("single")).AcquireAsync());
            // 仅模拟本用例旧实例的确认释放；生产 Unknown 不能被新准入逻辑删除。
            Assert.True(await first.KeyDeleteAsync(key));
            var upgraded = VideoFlowDirectorCpuLease.Create(first, tenant, endpoint, 2, Hash("upgraded"));
            Assert.True(await upgraded.AcquireAsync());
            Assert.Equal(VideoFlowDirectorCpuPool.Fence, (await second.StringGetAsync(key)).ToString());
            Assert.False(await second.StringSetAsync(key, "cpu-director-" + Guid.NewGuid().ToString("N"), when: When.NotExists));
            Assert.True(await upgraded.FinishAsync(false));
        });
    }

    [Fact]
    public async Task ShrinkingConcurrencyCountsHighSlotsAndCompletionCannotReleaseReplacementOwner()
    {
        await WithRedis(async (first, second, tenant, endpoint, key, slots) =>
        {
            var leases = Enumerable.Range(0, 4).Select(index =>
                VideoFlowDirectorCpuLease.Create(first, tenant, endpoint, 4, Hash("four-" + index))).ToArray();
            foreach (var lease in leases) { Assert.True(await lease.AcquireAsync()); await lease.MarkSubmittedAsync(); }
            Assert.True(await leases[0].FinishAsync(true)); Assert.True(await leases[1].FinishAsync(true));
            Assert.False(await VideoFlowDirectorCpuLease.Create(second, tenant, endpoint, 2, Hash("shrink")).AcquireAsync());
            Assert.True(await leases[2].FinishAsync(true));
            var next = VideoFlowDirectorCpuLease.Create(second, tenant, endpoint, 2, Hash("available"));
            Assert.True(await next.AcquireAsync());
            // 替换占用只发生在自有测试键，用以证明过期清理不能删除另一请求。
            await second.HashSetAsync(slots, "1", "cpu-director-v2:" + Hash("replacement") + ":" + Guid.NewGuid().ToString("N"));
            await Assert.ThrowsAsync<InvalidOperationException>(() => next.MarkSubmittedAsync());
            Assert.False(await next.FinishAsync(false));
            Assert.True(await second.HashExistsAsync(slots, "1"));
        });
    }

    [Fact]
    public async Task WrongTypesTemporaryKeysOrCorruptedClaimsDoNotGrantAdmission()
    {
        await WithRedis(async (first, second, tenant, endpoint, key, slots) =>
        {
            await first.StringSetAsync(key, "unrecognized-owner");
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                VideoFlowDirectorCpuLease.Create(second, tenant, endpoint, 2, Hash("invalid")).AcquireAsync());
            Assert.False(await first.KeyExistsAsync(slots));
            await first.KeyDeleteAsync(key);
            await first.StringSetAsync(key, VideoFlowDirectorCpuPool.Fence, TimeSpan.FromMinutes(10));
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                VideoFlowDirectorCpuLease.Create(second, tenant, endpoint, 2, Hash("ttl")).AcquireAsync());
            await first.KeyDeleteAsync(key);
            await first.HashSetAsync(slots, "9", "invalid");
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                VideoFlowDirectorCpuLease.Create(second, tenant, endpoint, 2, Hash("bad-slot")).AcquireAsync());
            Assert.False(await first.KeyExistsAsync(key));
        });
    }

    private static string Hash(string value) => AiLocalMediaBackgroundTaskService.Hash(value);
    private static async Task WithRedis(Func<IDatabase, IDatabase, string, string, string, string, Task> body)
    {
        var address = Environment.GetEnvironmentVariable("MICROI_TEST_SCHEDULE_REDIS");
        Assert.False(string.IsNullOrWhiteSpace(address), "Requires the registered existing Redis fixture; no new server is created.");
        ScheduleFixtureGuard.ValidateRedisEndpoint(address!);
        using var first = await ConnectionMultiplexer.ConnectAsync(address!);
        using var second = await ConnectionMultiplexer.ConnectAsync(address!);
        var firstDb = first.GetDatabase(); var secondDb = second.GetDatabase();
        await ScheduleFixtureGuard.VerifyRedisOwnerAsync(address!, firstDb);
        var tenant = "cpu-pool-" + Guid.NewGuid().ToString("N");
        const string endpoint = "http://fixture-cpu:11434/v1";
        var key = VideoFlowDirectorCpuLease.Key(tenant, endpoint);
        var slots = VideoFlowDirectorCpuPool.SlotsKey(key);
        try { await body(firstDb, secondDb, tenant, endpoint, key, slots); }
        finally
        {
            await firstDb.KeyDeleteAsync(new RedisKey[] { key, slots });
            Assert.False(await secondDb.KeyExistsAsync(key));
            Assert.False(await secondDb.KeyExistsAsync(slots));
        }
    }
}
