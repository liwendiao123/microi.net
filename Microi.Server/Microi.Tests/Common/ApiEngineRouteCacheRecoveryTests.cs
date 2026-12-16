using System.Reflection;
using Dos.Common;
using Microi.net;
using Microi.net.Api;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class ApiEngineRouteCacheRecoveryTests
{
    private const string EngineKey = "fixture-receive";
    private const string EngineId = "engine-id";
    private const string Address = "/apiengine/fixture-upload";
    private const string MultiRoute = "/api/fixture-upload-legacy";
    private const string InferredRoute = "/apiengine/" + EngineKey;

    [Fact]
    public async Task LargeTenantStartupValidatesOldCompleteSnapshotsOnFirstLookup()
    {
        using var fixture = new RouteFixture();
        var tenants = Enumerable.Range(1, 119).Select(index => $"startup-{index}").Append(fixture.Tenant);
        var direct = new ApiEngineParam { OsClient = fixture.Tenant, ApiEngineKey = EngineKey };
        var addressKey = ApiEngineRouteCache.Key(fixture.Tenant, Address);
        var directKey = ApiEngineRouteCache.Key(fixture.Tenant, EngineKey);
        try
        {
            Assert.Equal(1, (await new ApiEngine().GetApiEngineModel(direct)).Code);
            Assert.True(ApiEngineRouteCache.TryReadSnapshot(fixture.Cached(Address), out var stale));
            Assert.Equal(0, stale.Value<int>("StopHttp"));
            fixture.Database.Run("UPDATE sys_apiengine SET StopHttp=1, AllowAnonymous=0");
            ApiEngineRouteCache.ConfigureStartup(tenants, "startup-1");
            Assert.False(ApiEngineRouteCache.IsDeferred("startup-1"));
            Assert.True(ApiEngineRouteCache.IsDeferred(fixture.Tenant));
            Assert.False(ApiEngineRouteCache.CanReadCached(fixture.Tenant, addressKey));
            var context = new DefaultHttpContext();
            context.Request.Path = Address;
            context.Request.Method = "GET";
            context.Request.QueryString = new QueryString("?OsClient=" + fixture.Tenant);
            var values = await new DynamicRoute().TransformAsync(context, new RouteValueDictionary());
            Assert.Equal("StopHttp", values["action"]);
            Assert.True(ApiEngineRouteCache.CanReadCached(fixture.Tenant, addressKey));
            Assert.False(ApiEngineRouteCache.CanReadCached("startup-2", addressKey));
            Assert.False(ApiEngineRouteCache.CanReadCached(fixture.Tenant, directKey));
            fixture.Database.Run("UPDATE sys_apiengine SET IsEnable=0");
            var disabled = await new ApiEngine().GetApiEngineModel(direct);
            Assert.NotEqual(1, disabled.Code);
            Assert.False(ApiEngineRouteCache.CanReadCached(fixture.Tenant, directKey));
            fixture.Database.Run("UPDATE sys_apiengine SET IsEnable=1");
            Assert.Equal(1, (await new ApiEngine().GetApiEngineModel(direct)).Code);
            Assert.True(ApiEngineRouteCache.CanReadCached(fixture.Tenant, directKey));
            ApiEngineRouteCache.ConfigureStartup(tenants, "startup-1");
            Assert.False(ApiEngineRouteCache.CanReadCached(fixture.Tenant, directKey));
            ApiEngineRouteCache.ConfigureStartup(tenants.Take(8), "startup-1");
            Assert.False(ApiEngineRouteCache.IsDeferred("startup-2"));
        }
        finally { ApiEngineRouteCache.ConfigureStartup(Array.Empty<string>(), null); }
    }

    [Theory]
    [InlineData(1, 1, 0, "Run_Request_Get")]
    [InlineData(0, 1, 0, "Run_Request_Get")]
    [InlineData(1, 0, 0, "NotEnable")]
    [InlineData(1, 1, 1, "StopHttp")]
    public async Task PartialSaveCacheRebuildsFromPrimaryBeforeRouting(int allowAnonymous, int enabled, int stopHttp, string expectedAction)
    {
        using var fixture = new RouteFixture(allowAnonymous, enabled, stopHttp);
        fixture.SeedPartialCache();

        foreach (var address in new[] { Address, MultiRoute })
        {
            var context = new DefaultHttpContext();
            context.Request.Path = address;
            context.Request.Method = "GET";
            context.Request.QueryString = new QueryString("?OsClient=" + fixture.Tenant);
            var values = await new DynamicRoute().TransformAsync(context, new RouteValueDictionary());
            Assert.Equal(expectedAction, values["action"]);
            Assert.Equal(EngineKey, context.Items[DynamicRoute.ResolvedApiEngineKeyItem]);
        }

        foreach (var alias in new[] { EngineKey, EngineId, Address, MultiRoute })
        {
            Assert.True(ApiEngineRouteCache.TryReadSnapshot(fixture.Cached(alias), out var repaired));
            Assert.Equal(allowAnonymous, repaired.Value<int>("AllowAnonymous"));
            Assert.Equal(stopHttp, repaired.Value<int>("StopHttp"));
            Assert.Equal(enabled, repaired.Value<int>("IsEnable"));
            Assert.Equal("[\"fixture-role\"]", repaired.Value<string>("ApiRole"));
        }
    }

    [Fact]
    public async Task DirectRunLookupRepairsTheKeyEvenWithoutHttpRouteResolution()
    {
        using var fixture = new RouteFixture();
        fixture.SeedPartialCache();

        var lookup = await new ApiEngine().GetApiEngineModel(new ApiEngineParam
        {
            OsClient = fixture.Tenant,
            ApiEngineKey = EngineKey
        });

        Assert.Equal(1, lookup.Code);
        Assert.True(ApiEngineRouteCache.TryReadSnapshot((object)lookup.Data, out var restored));
        Assert.Equal(1, restored.Value<int>("AllowAnonymous"));
        Assert.True(ApiEngineRouteCache.TryReadSnapshot(fixture.Cached(Address), out _));
    }

    [Fact]
    public async Task McpRefreshWritesCompleteSnapshotsForNullableFlags()
    {
        using var fixture = new RouteFixture();
        fixture.Database.Run("UPDATE sys_apiengine SET StopHttp=NULL, ApiRole=NULL");
        var refresh = typeof(V8McpLogic).GetMethod("RefreshApiEngineRouteCache",
            BindingFlags.NonPublic | BindingFlags.Static)!;

        var result = await (Task<DosResult<object>>)refresh.Invoke(null, [fixture.Tenant, EngineKey, EngineId])!;

        Assert.Equal(1, result.Code);
        foreach (var alias in new[] { EngineKey, EngineId, Address, MultiRoute })
        {
            Assert.True(ApiEngineRouteCache.TryReadSnapshot(fixture.Cached(alias), out var cached));
            Assert.Equal(1, cached.Value<int>("AllowAnonymous"));
            Assert.Equal(JTokenType.Null, cached["StopHttp"]!.Type);
            Assert.Equal(JTokenType.Null, cached["ApiRole"]!.Type);
        }
    }

    [Fact]
    public async Task FormInvalidationRunsOnlyAfterCommitAndClearsOldAndNewAliases()
    {
        using var fixture = new RouteFixture();
        const string renamed = "/api/fixture-upload-renamed";
        const string other = "unrelated-engine";
        fixture.SeedPartialCache(renamed, other);
        var oldRow = new JObject
        {
            ["Id"] = EngineId,
            ["ApiEngineKey"] = EngineKey,
            ["ApiAddress"] = Address,
            ["ApiRoutes"] = MultiRoute
        };
        var formEngine = new FormEngineExtend();
        foreach (var commit in new[] { false, true })
        {
            using var transaction = fixture.Database.Db.BeginTransaction();
            transaction.FromSql("UPDATE sys_apiengine SET ApiAddress=@p0, ApiRoutes=NULL WHERE Id=@p1")
                .AddInParameter("@p0", renamed).AddInParameter("@p1", EngineId).ExecuteNonQuery();
            await formEngine.CacheClear(fixture.Tenant, "table-id", "sys_apiengine",
                FormEngineExtend.FormSubmitType.Upt, oldRow, transaction);
            Assert.NotNull(fixture.Cached(Address));
            Assert.NotNull(fixture.Cached(renamed));

            if (commit) transaction.Commit();
            else transaction.Rollback();

            foreach (var alias in new[] { EngineKey, EngineId, Address, MultiRoute, InferredRoute, renamed })
                Assert.Equal(!commit, fixture.Cached(alias) != null);
            Assert.NotNull(fixture.Cached(other));
        }
    }

    private sealed class RouteFixture : IDisposable
    {
        private static readonly FieldInfo ServiceProviderField = typeof(MicroiEngine)
            .GetField("_serviceProvider", BindingFlags.Static | BindingFlags.NonPublic)!;
        private readonly object? previous = ServiceProviderField.GetValue(null);
        private readonly ServiceProvider services;
        private readonly CacheTenant cache = new();
        public PasswordSqliteFixture Database { get; } = new();
        public string Tenant => Database.Tenant;

        public RouteFixture(int anonymous = 1, int enabled = 1, int stopHttp = 0)
        {
            Database.Run("""
                CREATE TABLE sys_apiengine (
                  Id TEXT PRIMARY KEY, ApiEngineKey TEXT, ApiAddress TEXT, ApiRoutes TEXT, ApiRole TEXT,
                  ApiV8Code TEXT, IsEnable INTEGER, IsDeleted INTEGER, StopHttp INTEGER, AllowAnonymous INTEGER
                )
                """);
            Database.Run("""
                INSERT INTO sys_apiengine VALUES
                 (@id, @key, @address, @routes, '["fixture-role"]', 'return {Code:1};', @enabled, 0, @stop, @anonymous)
                """, new()
            {
                ["id"] = EngineId, ["key"] = EngineKey, ["address"] = Address, ["routes"] = MultiRoute,
                ["enabled"] = enabled, ["stop"] = stopHttp, ["anonymous"] = anonymous
            });
            services = new ServiceCollection().AddSingleton<IMicroiCacheTenant>(cache).BuildServiceProvider();
            MicroiEngine.Init(services);
        }

        public void SeedPartialCache(params string[] additionalAliases)
        {
            // 与历史表单事件写入的部分提交同形，带正确身份及源码，但没有运行时权限列。
            var patch = new JObject
            {
                ["Id"] = EngineId, ["ApiEngineKey"] = EngineKey, ["ApiAddress"] = Address,
                ["ApiRoutes"] = MultiRoute, ["ApiV8Code"] = "return {Code:2};"
            };
            foreach (var alias in new[] { EngineKey, EngineId, Address, MultiRoute, InferredRoute }.Concat(additionalAliases))
                cache.Values[ApiEngineRouteCache.Key(Tenant, alias)] = patch.ToString();
        }

        public string? Cached(string alias) => cache.Values.GetValueOrDefault(ApiEngineRouteCache.Key(Tenant, alias));

        public void Dispose()
        {
            ServiceProviderField.SetValue(null, previous);
            services.Dispose();
            Database.Dispose();
        }
    }

    private sealed class CacheTenant : IMicroiCacheTenant
    {
        internal Dictionary<string, string> Values { get; } = new();
        public IMicroiCache Default() => Cache("");
        public IMicroiCache Cache(string osClient)
        {
            var proxy = DispatchProxy.Create<IMicroiCache, CacheProxy>();
            ((CacheProxy)(object)proxy).Values = Values;
            return proxy;
        }
    }

    public class CacheProxy : DispatchProxy
    {
        internal Dictionary<string, string> Values { get; set; } = null!;

        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            var key = (string)args![0]!;
            switch (method!.Name)
            {
                case "GetAsync": return Task.FromResult<object?>(Values.GetValueOrDefault(key));
                case "SetAsync":
                    Values[key] = (string)args[1]!;
                    return Task.FromResult(true);
                case "RemoveAsync": return Task.FromResult(Values.Remove(key));
                default: throw new NotSupportedException(method.Name);
            }
        }
    }
}
