using System.Collections.Concurrent;
using System.Reflection;
using Dos.Common;
using Microi.net;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class PasswordResetSessionRevocationTests
{
    [Fact]
    public async Task Revocation_WaitsForAnInFlightRotation_ThenRemovesItsWriteback()
    {
        using var scope = new SessionScope();
        var key = LoginSessionCacheKeys.User(scope.Tenant, scope.UserId);
        var rotationRead = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseRotation = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var rotation = scope.Locks.ActionLockAsync(new MicroiLockParam
        {
            OsClient = scope.Tenant, Key = key + ":Rotate"
        }, async () =>
        {
            var stale = await scope.Cache.GetAsync<CurrentToken>(key);
            rotationRead.SetResult();
            await releaseRotation.Task;
            await scope.Cache.SetAsync(key, stale);
        });
        await rotationRead.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var revocation = OnlineTerminalService.RevokeUserSessionsFromTrustedHostAsync(scope.Tenant, scope.UserId);
        try
        {
            // 旧实现会直接完成删除；修复实现先到达同一把锁并等待正在写回的续签。
            await Task.WhenAny(scope.Locks.SecondRequest.Task, revocation).WaitAsync(TimeSpan.FromSeconds(5));
        }
        finally
        {
            releaseRotation.TrySetResult();
        }
        await rotation.WaitAsync(TimeSpan.FromSeconds(5));
        var result = await revocation.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal(1, result.Code);
        Assert.Null(await scope.Cache.GetAsync<CurrentToken>(key));
        Assert.Equal(new[] { key + ":Rotate", key + ":Rotate" }, scope.Locks.Keys);
    }

    [Fact]
    public async Task Revocation_WhenTheSessionLockIsUnavailable_DoesNotClaimSuccessOrDeleteState()
    {
        using var scope = new SessionScope();
        scope.Locks.Reject = true;
        var result = await OnlineTerminalService.RevokeUserSessionsFromTrustedHostAsync(scope.Tenant, scope.UserId);
        Assert.NotEqual(1, result.Code);
        Assert.NotNull(await scope.Cache.GetAsync<CurrentToken>(LoginSessionCacheKeys.User(scope.Tenant, scope.UserId)));
    }

    [Fact]
    public async Task StaleBrowserCleanup_PreservesCliSessionIssuedAfterItsAuthenticationSnapshot()
    {
        using var scope = new SessionScope();
        var key = LoginSessionCacheKeys.User(scope.Tenant, scope.UserId);
        var stale = await scope.Cache.GetAsync<CurrentToken>(key);
        stale!.Tokens[0].RetiredTime = DateTime.Now.Subtract(DiyToken.TokenRotationGracePeriod).AddSeconds(-1);
        var latest = JsonConvert.DeserializeObject<CurrentToken>(JsonConvert.SerializeObject(stale))!;
        latest.Tokens.Insert(0, new TokensModel
        {
            Token = "independent-cli-session", AuthVersion = DiyToken.CurrentAuthVersion,
            ClientType = "VSCode", Did = "CLI:fixture", CreateTime = DateTime.Now, UpdateTime = DateTime.Now
        });
        latest.Token = latest.Tokens[0].Token;
        await scope.Cache.SetAsync(key, latest);

        await OnlineTerminalService.PruneExpiredLoginTokensAsync(scope.Tenant, scope.UserId, stale, new OsClientSecret());

        var result = await scope.Cache.GetAsync<CurrentToken>(key);
        Assert.NotNull(result);
        Assert.Equal("independent-cli-session", Assert.Single(result.Tokens).Token);
        Assert.Equal(new[] { key + ":Rotate" }, scope.Locks.Keys);
    }

    [Fact]
    public async Task StaleBrowserCleanup_AfterRevocation_DoesNotResurrectAnySession()
    {
        using var scope = new SessionScope();
        var key = LoginSessionCacheKeys.User(scope.Tenant, scope.UserId);
        var stale = await scope.Cache.GetAsync<CurrentToken>(key);
        stale!.Tokens.Add(new TokensModel { Token = "retired", AuthVersion = DiyToken.CurrentAuthVersion,
            RetiredTime = DateTime.Now.Subtract(DiyToken.TokenRotationGracePeriod).AddSeconds(-1) });
        await scope.Cache.RemoveAsync(key);

        await OnlineTerminalService.PruneExpiredLoginTokensAsync(scope.Tenant, scope.UserId, stale, new OsClientSecret());

        Assert.Null(await scope.Cache.GetAsync<CurrentToken>(key));
    }

    [Fact]
    public async Task Cleanup_WhenTheSessionLockIsUnavailable_PreservesTheLatestSessionList()
    {
        using var scope = new SessionScope();
        var key = LoginSessionCacheKeys.User(scope.Tenant, scope.UserId);
        var stale = await scope.Cache.GetAsync<CurrentToken>(key);
        stale!.Tokens[0].RetiredTime = DateTime.Now.Subtract(DiyToken.TokenRotationGracePeriod).AddSeconds(-1);
        scope.Locks.Reject = true;

        await OnlineTerminalService.PruneExpiredLoginTokensAsync(scope.Tenant, scope.UserId, stale, new OsClientSecret());

        Assert.NotNull(await scope.Cache.GetAsync<CurrentToken>(key));
    }

    [Fact]
    public async Task BrowserLogout_PreservesCliSessionIssuedAfterItsAuthenticationSnapshot()
    {
        using var scope = new SessionScope();
        var key = LoginSessionCacheKeys.User(scope.Tenant, scope.UserId);
        var stale = await scope.Cache.GetAsync<CurrentToken>(key);
        var latest = JsonConvert.DeserializeObject<CurrentToken>(JsonConvert.SerializeObject(stale))!;
        latest.Tokens.Add(new TokensModel { Token = "independent-cli-session", AuthVersion = DiyToken.CurrentAuthVersion });
        await scope.Cache.SetAsync(key, latest);

        var result = await OnlineTerminalService.LogoutCurrentTokenAsync(stale!, stale!.Token);

        Assert.Equal(1, result.Code);
        var remaining = await scope.Cache.GetAsync<CurrentToken>(key);
        Assert.Equal("independent-cli-session", Assert.Single(remaining!.Tokens).Token);
        Assert.Equal(new[] { key + ":Rotate" }, scope.Locks.Keys);
    }

    [Fact]
    public async Task HistoricalProjectionCleanup_DoesNotWriteItsOldSessionSnapshotBack()
    {
        using var scope = new SessionScope();
        var key = LoginSessionCacheKeys.User(scope.Tenant, scope.UserId);
        var sourceToken = new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler().WriteToken(
            new System.IdentityModel.Tokens.Jwt.JwtSecurityToken(claims:
            [
                new System.Security.Claims.Claim("UserId", scope.UserId),
                new System.Security.Claims.Claim("OsClient", scope.Tenant),
                new System.Security.Claims.Claim(DiyToken.AuthVersionClaimType, DiyToken.CurrentAuthVersion)
            ], expires: DateTime.UtcNow.AddHours(1)));
        var source = await scope.Cache.GetAsync<CurrentToken>(key);
        source!.Token = source.Tokens[0].Token = sourceToken;
        source.CurrentUser["Pwd"] = "historical-fixture-hash";
        await scope.Cache.SetAsync(key, source);
        var memory = (MemoryCache)scope.Cache;
        memory.AfterRead = readKey =>
        {
            if (readKey != key) return;
            memory.AfterRead = null;
            var latest = JsonConvert.DeserializeObject<CurrentToken>(memory.Values[key])!;
            latest.Tokens.Add(new TokensModel { Token = "independent-cli-session", AuthVersion = DiyToken.CurrentAuthVersion });
            memory.Values[key] = JsonConvert.SerializeObject(latest);
        };

        // 本测试仍执行真实主库凭据检查；只补活动旧账号，不绕过 revision/待改密限制。
        using var primary = new LegacySessionCredentialFixture(scope.Tenant, scope.UserId);
        var previousMainTenant = OsClientDefault.OsClient;
        try
        {
            // 企业目录授权同样读取可信主库；只为本测试使用已登记的原生 SQLite
            // 宿主，不把缺少主库时的 fail-closed 放宽为“未安装目录”。
            OsClientDefault.OsClient = scope.Tenant;
            var authenticated = await DiyToken.GetCurrentToken(sourceToken, scope.Tenant);

            Assert.NotNull(authenticated?.CurrentUser);
            Assert.Null(authenticated.CurrentUser["Pwd"]);
            var committed = await scope.Cache.GetAsync<CurrentToken>(key);
            Assert.Contains(committed!.Tokens, item => item.Token == "independent-cli-session");
        }
        finally
        {
            OsClientDefault.OsClient = previousMainTenant;
        }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task LegacyTopLevelTokenLogout_RemovesSessionAndReportsSuccess(bool missingTokenList)
    {
        using var scope = new SessionScope();
        var key = LoginSessionCacheKeys.User(scope.Tenant, scope.UserId);
        var legacy = await scope.Cache.GetAsync<CurrentToken>(key);
        legacy!.Tokens = missingTokenList ? null! : [];
        await scope.Cache.SetAsync(key, legacy);

        var result = await OnlineTerminalService.LogoutCurrentTokenAsync(legacy, legacy.Token);

        Assert.Equal(1, result.Code);
        Assert.Null(await scope.Cache.GetAsync<CurrentToken>(key));
    }

    [Fact]
    public async Task Activity_CoalescesHttpRequestsAcrossNodesAndRetainsTheNewestHeartbeatOnRead()
    {
        using var scope = new SessionScope(registerTenant: true);
        var clock = new ActivityClock();
        using var nodeOne = new OnlineTerminalService.ActivityWindow(clock);
        using var nodeTwo = new OnlineTerminalService.ActivityWindow(clock);
        var key = LoginSessionCacheKeys.User(scope.Tenant, scope.UserId);
        var model = (await scope.Cache.GetAsync<CurrentToken>(key))!;
        model.Tokens[0].UpdateTime = DateTime.Now.AddMinutes(-1);
        await scope.Cache.SetAsync(key, model);
        var cache = (MemoryCache)scope.Cache;
        var context = new DefaultHttpContext();
        context.Request.Headers["User-Agent"] = "fixture-browser";
        Task Track(OnlineTerminalService.ActivityWindow node) =>
            OnlineTerminalService.TrackTokenActivityAsync(scope.Tenant, model, context, null, model.Token, node);

        await Task.WhenAll(Enumerable.Range(0, 256).Select(i => Task.Run(() => Track(i % 2 == 0 ? nodeOne : nodeTwo))));
        Assert.Equal(2, cache.ProjectionWrites);
        Assert.Equal(2, scope.Locks.Keys.Count);
        var initial = cache.ProjectionBytes;
        Assert.True(initial > 0);

        var detail = JObject.FromObject(OnlineTerminalService.GetUserTerminals(scope.Tenant, scope.UserId));
        var terminal = Assert.Single((JArray)detail["Terminals"]!);
        Assert.Equal("fixture-browser", terminal["UserAgent"]!.Value<string>());
        Assert.Equal(clock.GetLocalNow().LocalDateTime, terminal["LastActiveTime"]!.Value<DateTime>());
        Assert.Single(OnlineTerminalService.ListOnlineUsers(scope.Tenant));
        Assert.Equal(initial, cache.ProjectionBytes);
        Assert.Equal(2, scope.Locks.Keys.Count);

        clock.Advance(OnlineTerminalService.ActivityRefreshInterval);
        await Track(nodeTwo);
        await Track(nodeOne);
        Assert.Equal(4, cache.ProjectionWrites);
        Assert.InRange(cache.ProjectionBytes, 2 * initial - 64, 2 * initial + 64);
    }

    [Fact]
    public async Task Activity_BacksOffOnLockFailureAndDoesNotProjectARevokedSession()
    {
        using var scope = new SessionScope(registerTenant: true);
        var clock = new ActivityClock();
        using var window = new OnlineTerminalService.ActivityWindow(clock);
        var key = LoginSessionCacheKeys.User(scope.Tenant, scope.UserId);
        var model = (await scope.Cache.GetAsync<CurrentToken>(key))!;
        var cache = (MemoryCache)scope.Cache;
        Task Track() => OnlineTerminalService.TrackTokenActivityAsync(scope.Tenant, model, null, null, model.Token, window);

        scope.Locks.Reject = true;
        await Track();
        await Track();
        Assert.Single(scope.Locks.Keys);
        Assert.Equal(0, cache.ProjectionWrites);

        clock.Advance(TimeSpan.FromSeconds(5));
        scope.Locks.Reject = false;
        await Track();
        Assert.Equal(2, cache.ProjectionWrites);
        Assert.Equal(1, (await OnlineTerminalService.RevokeUserSessionsFromTrustedHostAsync(scope.Tenant, scope.UserId)).Code);

        clock.Advance(OnlineTerminalService.ActivityRefreshInterval);
        await Track();
        Assert.Null(await scope.Cache.GetAsync<CurrentToken>(key));
        Assert.Equal(2, cache.ProjectionWrites);
        Assert.Empty((JArray)JObject.FromObject(OnlineTerminalService.GetUserTerminals(scope.Tenant, scope.UserId))["Terminals"]!);
    }

    [Fact]
    public async Task Activity_FirstRequestOnSecondTerminalAddsItsOwnActivityWithoutMovingTheFirstBack()
    {
        using var scope = new SessionScope(registerTenant: true);
        var clock = new ActivityClock();
        using var window = new OnlineTerminalService.ActivityWindow(clock);
        var key = LoginSessionCacheKeys.User(scope.Tenant, scope.UserId);
        var model = (await scope.Cache.GetAsync<CurrentToken>(key))!;
        model.Tokens[0].UpdateTime = DateTime.Now.AddMinutes(-5);
        model.Tokens.Add(new TokensModel
        {
            Token = "second-device-token", AuthVersion = DiyToken.CurrentAuthVersion, ClientType = "VSCode",
            Did = "fixture-cli", CreateTime = DateTime.Now, UpdateTime = DateTime.Now
        });
        await scope.Cache.SetAsync(key, model);
        var firstSample = clock.GetLocalNow().LocalDateTime;

        await OnlineTerminalService.TrackTokenActivityAsync(scope.Tenant, model, null, null, model.Token, window);
        clock.Advance(TimeSpan.FromSeconds(1));
        var secondContext = new DefaultHttpContext();
        secondContext.Request.Headers["User-Agent"] = "fixture-cli-client";
        await OnlineTerminalService.TrackTokenActivityAsync(scope.Tenant, model, secondContext, null, model.Tokens[1].Token, window);

        var detail = JObject.FromObject(OnlineTerminalService.GetUserTerminals(scope.Tenant, scope.UserId));
        var terminals = (JArray)detail["Terminals"]!;
        Assert.Equal(2, terminals.Count);
        Assert.Equal("fixture-cli-client", terminals[0]["UserAgent"]!.Value<string>());
        Assert.Equal(firstSample, terminals[1]["LastActiveTime"]!.Value<DateTime>());
    }

    [Fact]
    public async Task TokenOnlyTerminal_CanBeListedAndKickedBeforeTheFirstHeartbeat()
    {
        using var scope = new SessionScope(registerTenant: true);
        var key = LoginSessionCacheKeys.User(scope.Tenant, scope.UserId);
        var model = (await scope.Cache.GetAsync<CurrentToken>(key))!;
        var cache = (MemoryCache)scope.Cache;

        var detail = JObject.FromObject(OnlineTerminalService.GetUserTerminals(scope.Tenant, scope.UserId));
        var connectionId = Assert.Single((JArray)detail["Terminals"]!)["ConnectionId"]!.Value<string>();
        Assert.Equal(0, cache.ProjectionWrites);
        Assert.Empty(scope.Locks.Keys);

        var result = await OnlineTerminalService.KickTerminalAsync(scope.Tenant, model.CurrentUser, scope.UserId, connectionId);
        Assert.Equal(1, result.Code);
        Assert.Null(await scope.Cache.GetAsync<CurrentToken>(key));
        Assert.Equal(0, cache.ProjectionWrites);
    }

    private sealed class ActivityClock : TimeProvider
    {
        private DateTimeOffset now = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => now;
        public override long GetTimestamp() => now.UtcTicks;
        public override long TimestampFrequency => TimeSpan.TicksPerSecond;
        public void Advance(TimeSpan duration) => now += duration;
    }

    private sealed class SessionScope : IDisposable
    {
        private readonly FieldInfo providerField = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        private readonly object? previousProvider;
        private readonly ServiceProvider provider;
        private readonly LegacySessionCredentialFixture? tenantConfig;
        internal string Tenant { get; } = "session-revoke-fixture";
        internal string UserId { get; } = "fixture-user";
        internal IMicroiCache Cache { get; } = DispatchProxy.Create<IMicroiCache, MemoryCache>();
        internal BarrierLock Locks { get; } = new();

        internal SessionScope(bool registerTenant = false)
        {
            if (registerTenant) tenantConfig = new LegacySessionCredentialFixture(Tenant, UserId);
            ((MemoryCache)Cache).Values[LoginSessionCacheKeys.User(Tenant, UserId)] = JsonConvert.SerializeObject(new CurrentToken
            {
                OsClient = Tenant, Token = "fixture-token", AuthVersion = DiyToken.CurrentAuthVersion,
                CurrentUser = new JObject { ["Id"] = UserId },
                Tokens = [new TokensModel { Token = "fixture-token", AuthVersion = DiyToken.CurrentAuthVersion }]
            });
            previousProvider = providerField.GetValue(null);
            provider = new ServiceCollection().AddSingleton<IMicroiCacheTenant>(new CacheTenant(Cache))
                .AddSingleton<IMicroiLock>(Locks).BuildServiceProvider();
            providerField.SetValue(null, provider);
        }

        public void Dispose()
        {
            providerField.SetValue(null, previousProvider);
            provider.Dispose();
            tenantConfig?.Dispose();
        }
    }

    private sealed class CacheTenant(IMicroiCache cache) : IMicroiCacheTenant
    {
        public IMicroiCache Cache(string osClient) => cache;
        public IMicroiCache Default() => cache;
    }

    private sealed class BarrierLock : IMicroiLock
    {
        private readonly ConcurrentDictionary<string, SemaphoreSlim> locks = new();
        internal ConcurrentQueue<string> Keys { get; } = new();
        internal TaskCompletionSource SecondRequest { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        internal bool Reject { get; set; }

        public async Task<DosResult> ActionLockAsync(MicroiLockParam param, Func<Task> action)
        {
            Keys.Enqueue(param.Key);
            if (Keys.Count == 2) SecondRequest.TrySetResult();
            if (Reject) return new DosResult(0, null, "fixture lock unavailable");
            var gate = locks.GetOrAdd(param.OsClient + ":" + param.Key, _ => new SemaphoreSlim(1, 1));
            await gate.WaitAsync();
            try { await action(); return new DosResult(1); }
            finally { gate.Release(); }
        }

        public Task<DosResult> ActionLockAsync(MicroiLockParam param, Func<IMicroiLockLease, Task> action) =>
            throw new NotSupportedException("The short session lock does not request a lease.");
    }

    public class MemoryCache : DispatchProxy
    {
        public ConcurrentDictionary<string, string> Values { get; } = new();
        private readonly ConcurrentDictionary<(string Key, string Field), string> hashes = new();
        private int projectionWrites;
        private long projectionBytes;
        public int ProjectionWrites => Volatile.Read(ref projectionWrites);
        public long ProjectionBytes => Interlocked.Read(ref projectionBytes);
        public Action<string>? AfterRead { get; set; }
        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            switch (method!.Name)
            {
                case "GetAsync" when method.IsGenericMethod:
                    return GetType().GetMethod(nameof(Read))!.MakeGenericMethod(method.GetGenericArguments()).Invoke(this, [args![0]]);
                case "Get" when method.IsGenericMethod:
                    return GetType().GetMethod(nameof(ReadSync))!.MakeGenericMethod(method.GetGenericArguments()).Invoke(this, [args![0]]);
                case "SetAsync":
                    Save((string)args![0]!, args[1]);
                    return Task.FromResult(true);
                case "Set":
                    Save((string)args![0]!, args[1]);
                    return true;
                case "RemoveAsync":
                    return Task.FromResult(Values.TryRemove((string)args![0]!, out _));
                case "Remove": return Values.TryRemove((string)args![0]!, out _);
                case "GetIDatabase": return null;
                case "HashGet":
                    return hashes.TryGetValue(((string)args![0]!, (string)args[1]!), out var raw)
                        ? JsonConvert.DeserializeObject<ClientInfo>(raw) : null;
                case "HashSet":
                    var serialized = JsonConvert.SerializeObject(args![2]);
                    RecordProjection(serialized);
                    hashes[((string)args[0]!, (string)args[1]!)] = serialized;
                    return true;
                case "HashDelete": return hashes.TryRemove(((string)args![0]!, (string)args[1]!), out _);
                case "HashGetAllValues":
                    return hashes.Where(d => d.Key.Key == (string)args![0]!)
                        .Select(d => JsonConvert.DeserializeObject<ClientInfo>(d.Value)).ToList();
                default: throw new NotSupportedException(method.Name);
            }
        }
        private void Save(string key, object? value)
        {
            var serialized = JsonConvert.SerializeObject(value);
            if (value is ClientInfo) RecordProjection(serialized);
            Values[key] = serialized;
        }

        private void RecordProjection(string serialized)
        {
            Interlocked.Increment(ref projectionWrites);
            Interlocked.Add(ref projectionBytes, System.Text.Encoding.UTF8.GetByteCount(serialized));
        }

        public Task<T?> Read<T>(string key)
        {
            var snapshot = ReadSync<T>(key);
            AfterRead?.Invoke(key);
            return Task.FromResult(snapshot);
        }
        public T? ReadSync<T>(string key) => Values.TryGetValue(key, out var raw) ? JsonConvert.DeserializeObject<T>(raw) : default;
    }
}
