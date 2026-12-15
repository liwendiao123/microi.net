using System.Reflection;
using Microi.Cache;
using Microi.Tests.Common;
using Newtonsoft.Json.Linq;
using StackExchange.Redis;

namespace Microi.Tests.FullStack;

/// <summary>
/// 优先复用已登记的隔离 Redis，使用随机短 TTL canary；不创建服务器或读取业务锁。
/// 两个独立连接执行实际固定脚本，验证旧持有者不能删除替代者及并发至多一次删除。
/// </summary>
[Trait("Category", "FullStack")]
[Trait("Suite", "RedisCompareDeleteString")]
public sealed class RedisCompareDeleteStringRedisTests
{
    [Fact]
    public async Task ActualRedisPreservesReplacementOwnersAndNonStringsAcrossTwoConnections()
    {
        var fixture = Environment.GetEnvironmentVariable("MICROI_TEST_SCHEDULE_REDIS");
        var options = new ConfigurationOptions {
            AbortOnConnectFail = true, ConnectTimeout = 10000, SyncTimeout = 10000, AsyncTimeout = 10000,
            ClientName = "Microi-CompareDelete-Regression",
        };
        var tenant = "fixture";
        if (string.IsNullOrWhiteSpace(fixture))
        {
            Assert.Equal("YES", Environment.GetEnvironmentVariable("MICROI_TEST_CACHE_COMPARE_WRITES"));
            var project = Path.Combine(FindRoot(), "Microi.Server", "Microi.net.Api");
            var environment = File.ReadAllText(Path.Combine(project, ".microi-local")).Trim();
            Assert.Matches("^[A-Za-z0-9_-]+$", environment);
            var settings = JObject.Parse(File.ReadAllText(Path.Combine(project, "appsettings." + environment + ".json")))["AppSettings"]!;
            tenant = settings["OsClient"]!.ToString();
            Assert.Matches("^[A-Za-z0-9_-]+$", tenant);
            options.Password = settings["OsClientRedisPwd"]?.ToString();
            options.DefaultDatabase = settings["OsClientRedisDataBase"]!.Value<int>();
            options.EndPoints.Add(settings["OsClientRedisHost"]!.ToString(), settings["OsClientRedisPort"]!.Value<int>());
        }
        else
        {
            // Full 已授权写入隔离夹具。连接后还会回读归属，核验通过才创建短期测试键。
            Assert.Equal("YES", Environment.GetEnvironmentVariable("MICROI_TEST_ALLOW_WRITES"));
            options.EndPoints.Add("127.0.0.1", ScheduleFixtureGuard.ValidateRedisEndpoint(fixture));
        }
        using var firstConnection = await ConnectionMultiplexer.ConnectAsync(options);
        using var secondConnection = await ConnectionMultiplexer.ConnectAsync(options);
        var first = firstConnection.GetDatabase(); var second = secondConnection.GetDatabase();
        if (!string.IsNullOrWhiteSpace(fixture))
            await ScheduleFixtureGuard.VerifyRedisOwnerAsync(fixture, first);
        var prefix = $"Microi:{tenant}:Regression:RedisCompareDelete:{Guid.NewGuid():N}:";
        var key = prefix + "lease"; var protectedKey = prefix + "protected";
        var owned = new RedisKey[] { key, protectedKey };
        async Task<JObject> Compare(IDatabase db, string expected)
        {
            // 通过实际产品方法反射调用，使旧源码缺少原子时能记录行为红测，而不是编译失败。
            var method = typeof(MicroiRedisManager).GetMethod("CompareDeleteStringOnDatabaseAsync", BindingFlags.Static | BindingFlags.NonPublic);
            Assert.NotNull(method);
            var task = Assert.IsAssignableFrom<Task>(method!.Invoke(null, new object[] { db, key, expected }));
            await task;
            return JObject.FromObject(task.GetType().GetProperty("Result")!.GetValue(task)!);
        }
        async Task Put(string value)
        {
            Assert.True(await first.StringSetAsync(key, value, TimeSpan.FromMinutes(3)));
        }
        try
        {
            await first.StringSetAsync(protectedKey, "must-remain", TimeSpan.FromMinutes(3));
            await Put("old-owner");
            var deleted = await Compare(second, "old-owner");
            Assert.Equal("RedisCompareDeleteString/1", deleted["Protocol"]?.ToString());
            Assert.Equal(1, deleted["Deleted"]!.Value<long>());
            Assert.Equal("Deleted", deleted["Outcome"]?.ToString());
            Assert.False(await first.KeyExistsAsync(key));
            Assert.Equal("Missing", (await Compare(first, "old-owner"))["Outcome"]?.ToString());

            await Put("replacement-owner");
            var mismatch = await Compare(second, "old-owner");
            Assert.Equal(0, mismatch["Deleted"]!.Value<long>());
            Assert.Equal("ValueMismatch", mismatch["Outcome"]?.ToString());
            Assert.Equal("replacement-owner", (await first.StringGetAsync(key)).ToString());
            Assert.True(await first.KeyTimeToLiveAsync(key) > TimeSpan.Zero);
            Assert.DoesNotContain("replacement-owner", mismatch.ToString());
            Assert.DoesNotContain("old-owner", mismatch.ToString());

            foreach (var value in new[] { "", "原持有者-é-👩", "'; redis.call('del',KEYS[2]); --" })
            {
                await Put(value);
                Assert.Equal(1, (await Compare(second, value))["Deleted"]!.Value<long>());
                Assert.Equal("must-remain", (await first.StringGetAsync(protectedKey)).ToString());
            }

            await first.HashSetAsync(key, "owner", "hash-preserved");
            await first.KeyExpireAsync(key, TimeSpan.FromMinutes(3));
            var wrongType = await Compare(second, "hash-preserved");
            Assert.Equal("NotString", wrongType["Outcome"]?.ToString());
            Assert.Equal(0, wrongType["Deleted"]!.Value<long>());
            Assert.Equal("hash-preserved", (await first.HashGetAsync(key, "owner")).ToString());
            await first.KeyDeleteAsync(key);

            await Put("race-owner");
            var race = await Task.WhenAll(Enumerable.Range(0, 24).Select(index => Compare(index % 2 == 0 ? first : second, "race-owner")));
            Assert.Equal(1, race.Sum(result => result["Deleted"]!.Value<long>()));
            await Put("new-owner-after-race");
            var stale = await Task.WhenAll(Enumerable.Range(0, 24).Select(index => Compare(index % 2 == 0 ? first : second, "race-owner")));
            Assert.All(stale, result => Assert.Equal(0, result["Deleted"]!.Value<long>()));
            Assert.Equal("new-owner-after-race", (await second.StringGetAsync(key)).ToString());
            Assert.Equal("must-remain", (await second.StringGetAsync(protectedKey)).ToString());
        }
        finally
        {
            // 清理仅限本次随机前缀登记的两个 canary；不触碰实际租约、缓存前缀或数据库。
            await first.KeyDeleteAsync(owned);
            Assert.False(await second.KeyExistsAsync(key));
            Assert.False(await second.KeyExistsAsync(protectedKey));
        }
    }

    private static string FindRoot()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory != null; directory = directory.Parent)
            if (File.Exists(Path.Combine(directory.FullName, "Microi.Server", "Microi.net.Api", ".microi-local"))) return directory.FullName;
        throw new InvalidOperationException("未找到已配置项目；不创建替代 Redis。");
    }
}
