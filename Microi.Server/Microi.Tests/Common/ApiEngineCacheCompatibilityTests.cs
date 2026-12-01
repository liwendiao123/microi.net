using System.Reflection;
using Jint;
using Microi.net;
using Microi.net.Api;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Dos.Common.Tests;

public class ApiEngineCacheCompatibilityTests
{
    private static readonly Type UpgradeCacheCompatibilityType =
        typeof(MicroiUpgrade).Assembly.GetType(
            "Microi.net.ApiEngineCacheCompatibility",
            throwOnError: true)!;

    private static readonly MethodInfo AuthoritativeReadPolicyMethod =
        typeof(ApiEngine).GetMethod(
            "RequireAuthoritativeApiEngineModel",
            BindingFlags.NonPublic | BindingFlags.Static)
        ?? throw new InvalidOperationException("后台接口引擎权威读取策略不存在。");

    private static readonly MethodInfo RouteCacheAliasMethod =
        typeof(DynamicRoute).GetMethod(
            "GetRouteCacheAliases",
            BindingFlags.NonPublic | BindingFlags.Static)
        ?? throw new InvalidOperationException("接口引擎动态路由缓存别名方法不存在。");

    private static readonly MethodInfo CanonicalRouteKeyMethod =
        typeof(DynamicRoute).GetMethod(
            "ResolveCanonicalApiEngineKey",
            BindingFlags.NonPublic | BindingFlags.Static)
        ?? throw new InvalidOperationException("接口引擎规范 Key 路由解析方法不存在。");

    private static readonly MethodInfo NormalizeRouteAddressMethod =
        typeof(DynamicRoute).GetMethod(
            "NormalizeApiEngineRouteAddress",
            BindingFlags.NonPublic | BindingFlags.Static)
        ?? throw new InvalidOperationException("接口引擎完整地址规范化方法不存在。");

    private static readonly MethodInfo UpgradeEventMethod =
        UpgradeCacheCompatibilityType.GetMethod(
            "TryUpgradeEvent",
            BindingFlags.NonPublic | BindingFlags.Static)
        ?? throw new InvalidOperationException("接口引擎表事件兼容方法不存在。");

    private static readonly FieldInfo CompatibleEventField =
        UpgradeCacheCompatibilityType.GetField(
            "SubmitAfterServerV8",
            BindingFlags.NonPublic | BindingFlags.Static)
        ?? throw new InvalidOperationException("接口引擎兼容表事件不存在。");

    private static readonly MethodInfo UpgradeValidationEventMethod =
        UpgradeCacheCompatibilityType.GetMethod(
            "TryUpgradeValidationEvent",
            BindingFlags.NonPublic | BindingFlags.Static)
        ?? throw new InvalidOperationException("接口引擎多路由校验事件兼容方法不存在。");

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void StandardAndDoubleEncodedJsonBecomeDynamicObjects(bool doubleEncoded)
    {
        var json = CompleteSnapshot.ToString(Formatting.None);
        var cachedValue = doubleEncoded ? JsonConvert.SerializeObject(json) : json;
        Assert.True(ApiEngineRouteCache.TryReadSnapshot(cachedValue, out var model));
        Assert.True(JToken.DeepEquals(CompleteSnapshot, model));
    }

    [Fact]
    public void HistoricalSystemTypeNameIsRejectedForDatabaseFallback()
    {
        Assert.False(ApiEngineRouteCache.TryReadSnapshot("System.Dynamic.ExpandoObject", out var model));
        Assert.Null(model);
    }

    [Fact]
    public void ExistingJObjectKeepsItsObjectShape()
    {
        var cachedValue = CompleteSnapshot;
        Assert.True(ApiEngineRouteCache.TryReadSnapshot(cachedValue, out var model));
        Assert.Same(cachedValue, model);
    }

    private static JObject CompleteSnapshot => JObject.Parse("""
        {"Id":"engine-id","ApiEngineKey":"example","ApiAddress":"/api/example",
         "ApiRole":null,"ApiV8Code":"return {Code:1};","IsEnable":1,"IsDeleted":false,
         "StopHttp":null,"AllowAnonymous":1}
        """);

    [Theory]
    [InlineData("AllowAnonymous")]
    [InlineData("IsEnable")]
    [InlineData("StopHttp")]
    [InlineData("IsDeleted")]
    [InlineData("ApiRole")]
    [InlineData("ApiV8Code")]
    public void AProjectedCacheRowCannotSupplyRuntimeDefaults(string missingField)
    {
        var projected = CompleteSnapshot;
        Assert.True(projected.Remove(missingField));
        Assert.False(ApiEngineRouteCache.TryReadSnapshot(projected, out _));
    }

    [Fact]
    public void ClosedAndNullableAnonymousFlagsStayClosed()
    {
        foreach (var closed in new JToken[] { JValue.CreateNull(), new JValue(false), new JValue(0), new JValue("0") })
        {
            var row = CompleteSnapshot;
            row["AllowAnonymous"] = closed;
            Assert.True(ApiEngineRouteCache.TryReadSnapshot(row, out var model));
            Assert.False(Dos.Common.DynamicHelper.GetDynamicBoolValue(model, "AllowAnonymous"));
        }
        var invalid = CompleteSnapshot;
        invalid["StopHttp"] = "malformed";
        Assert.False(ApiEngineRouteCache.TryReadSnapshot(invalid, out _));
    }

    // zhy 2026-08-21：回归数据库冷缓存回源时的强类型别名提取，防止再次出现空响应 404。
    [Fact]
    public void DatabaseFallbackRouteAliasesAreStrongTypedAndNormalized()
    {
        var fallbackModel = JObject.Parse(
            "{\"ApiEngineKey\":\"Wx-Login\",\"ApiAddress\":\"/ApiEngine/Wx-Login\"}");

        var aliases = Assert.IsType<(string ApiEngineKey, string ApiAddress)>(
            RouteCacheAliasMethod.Invoke(null, new object?[] { fallbackModel }));

        Assert.Equal("wx-login", aliases.ApiEngineKey);
        Assert.Equal("/apiengine/wx-login", aliases.ApiAddress);
    }

    [Fact]
    public void CachedEngine_MustMatchTheRequestedKeyIdOrExactRoute()
    {
        var row = new JObject { ["Id"] = "engine-id", ["ApiEngineKey"] = "platform-ai-runtime",
            ["ApiAddress"] = "/api/ai/chat", ["ApiRoutes"] = "/api/ai/recognize;/api/ai/title" };
        Assert.False(ApiEngineAuthoritativeStore.MatchesLookup(row,
            new ApiEngineParam { ApiEngineKey = "import-microi-store-package" }));
        Assert.False(ApiEngineAuthoritativeStore.MatchesLookup(row,
            new ApiEngineParam { Id = "different-id" }));
        Assert.False(ApiEngineAuthoritativeStore.MatchesLookup(row,
            new ApiEngineParam { ApiAddress = "/api/ai/rec" }));
        Assert.False(ApiEngineAuthoritativeStore.MatchesLookup(row, new ApiEngineParam()));
        Assert.True(ApiEngineAuthoritativeStore.MatchesLookup(row,
            new ApiEngineParam { ApiEngineKey = "PLATFORM-AI-RUNTIME" }));
        Assert.True(ApiEngineAuthoritativeStore.MatchesLookup(row,
            new ApiEngineParam { Id = "engine-id" }));
        Assert.True(ApiEngineAuthoritativeStore.MatchesLookup(row,
            new ApiEngineParam { ApiAddress = "/API/AI/TITLE" }));
        Assert.False(ApiEngineAuthoritativeStore.MatchesLookup(row,
            new ApiEngineParam { ApiEngineKey = "other", ApiAddress = "/api/ai/chat" }));
    }

    [Theory]
    [InlineData("/apiengine/home_platform_stats", "home_platform_stats")]
    [InlineData("/apiengine/home_platform_stats--OsClient--iTdos--", "home_platform_stats")]
    [InlineData("/ApiEngine/Platform.Health-V2", "platform.health-v2")]
    [InlineData("/custom/home_platform_stats", "")]
    [InlineData("/apiengine/nested/path", "")]
    public void CanonicalApiEngineRouteExtractsCompatibilityFallbackKey(
        string apiPath,
        string expectedKey)
    {
        var actual = Assert.IsType<string>(
            CanonicalRouteKeyMethod.Invoke(null, new object?[] { apiPath }));

        Assert.Equal(expectedKey, actual);
    }

    [Theory]
    [InlineData(
        "/apiengine/get-microi-store-list",
        "/apiengine/get-microi-store-list")]
    [InlineData(
        "/apiengine/get-microi-store-list--OsClient--iTdos--",
        "/apiengine/get-microi-store-list")]
    [InlineData(
        "/ApiEngine/Get-Microi-Store-List--osclient--JUNCHI--",
        "/apiengine/get-microi-store-list")]
    public void CompleteApiAddressRemainsStableAcrossTenantSuffixes(
        string apiPath,
        string expectedAddress)
    {
        var actual = Assert.IsType<string>(
            NormalizeRouteAddressMethod.Invoke(null, new object?[] { apiPath }));

        Assert.Equal(expectedAddress, actual);
    }

    [Theory]
    [InlineData("/apiengine/get-microi-store-list")]
    [InlineData("/apiengine/get-microi-store-list--OsClient--junchi--")]
    public void CustomListAddressWinsBeforeDifferentCanonicalKey(string requestPath)
    {
        var model = JObject.Parse(
            "{\"Id\":\"store-list\",\"ApiEngineKey\":\"get-microi-store\","
            + "\"ApiAddress\":\"/apiengine/get-microi-store-list\"}");
        var normalizedAddress = Assert.IsType<string>(
            NormalizeRouteAddressMethod.Invoke(null, new object?[] { requestPath }));
        var canonicalKey = Assert.IsType<string>(
            CanonicalRouteKeyMethod.Invoke(null, new object?[] { requestPath }));
        var routeAliases = Assert.IsType<(string ApiEngineKey, string ApiAddress)>(
            RouteCacheAliasMethod.Invoke(null, new object?[] { model }));

        var aliases = ApiEngineRouteAliases.GetCacheAliases(model);

        Assert.True(ApiEngineRouteAliases.ContainsExactRoute(model, normalizedAddress));
        Assert.Equal("get-microi-store", routeAliases.ApiEngineKey);
        Assert.Equal("get-microi-store-list", canonicalKey);
        Assert.NotEqual(routeAliases.ApiEngineKey, canonicalKey);
        Assert.Contains("get-microi-store", aliases);
        Assert.Contains("/apiengine/get-microi-store-list", aliases);
        Assert.DoesNotContain("get-microi-store-list", aliases);
    }

    [Theory]
    [InlineData("/apiengine/savesalesckinfoV2")]
    [InlineData("/apiengine/savesalesckinfoV2--OsClient--myzsl--")]
    public void ExplicitSalesAddressDoesNotBecomeItsDifferentEngineKey(string requestPath)
    {
        var model = JObject.Parse(
            "{\"Id\":\"sales-route\","
            + "\"ApiEngineKey\":\"cjt_productReceive_to_ERP_V2\","
            + "\"ApiAddress\":\"/apiengine/savesalesckinfoV2\"}");
        var normalizedAddress = Assert.IsType<string>(
            NormalizeRouteAddressMethod.Invoke(null, new object?[] { requestPath }));
        var canonicalKey = Assert.IsType<string>(
            CanonicalRouteKeyMethod.Invoke(null, new object?[] { requestPath }));
        var routeAliases = Assert.IsType<(string ApiEngineKey, string ApiAddress)>(
            RouteCacheAliasMethod.Invoke(null, new object?[] { model }));

        Assert.True(ApiEngineRouteAliases.ContainsExactRoute(model, normalizedAddress));
        Assert.Equal("cjt_productreceive_to_erp_v2", routeAliases.ApiEngineKey);
        Assert.Equal("savesalesckinfov2", canonicalKey);
        Assert.NotEqual(routeAliases.ApiEngineKey, canonicalKey);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public void DurableBackgroundExecutionRequiresAuthoritativeDatabaseRead(
        bool preserveTrustedCurrentUser,
        bool expected)
    {
        var actual = Assert.IsType<bool>(
            AuthoritativeReadPolicyMethod.Invoke(null, new object?[] { preserveTrustedCurrentUser }));

        Assert.Equal(expected, actual);
    }

    [Fact]
    public void RouteColdMissAndStartupCacheUseAuthoritativePrimaryDatabase()
    {
        var serverRoot = Path.Combine(FindRepositoryRoot(), "Microi.Server");
        var apiEngineSource = File.ReadAllText(Path.Combine(
            serverRoot, "Microi.net", "ApiEngine", "ApiEngine.cs"));
        var dynamicRouteSource = File.ReadAllText(Path.Combine(
            serverRoot, "Microi.net.Api", "Handler", "DynamicApiEngine.cs"));
        var apiControllerSource = File.ReadAllText(Path.Combine(
            serverRoot, "Microi.net.Api", "Controllers", "ApiEngineController.cs"));
        var initializerSource = File.ReadAllText(Path.Combine(
            serverRoot, "Microi.Core", "ApiEngine", "ApiEngineRouteCacheInitializer.cs"));
        var storeSource = File.ReadAllText(Path.Combine(
            serverRoot, "Microi.Core", "ApiEngine", "ApiEngineAuthoritativeStore.cs"));

        // 冷路由必须从主库读取全部已配置资源，显式停用仍占位，不能被当作缺失后回落。
        Assert.Contains("ApiEngineAuthoritativeStore.GetConfiguredModel(client, addressParam)", dynamicRouteSource);
        Assert.Contains("ApiEngineAuthoritativeStore.GetConfiguredByMultiRoute(client, apiAddress)", dynamicRouteSource);
        Assert.Matches(
            @"fallbackResult\s*=\s*ApiEngineAuthoritativeStore\.GetConfiguredModel\(\s*OsClientExtend\.GetClient\(osClient\),\s*keyParam\);",
            dynamicRouteSource);
        var addressAuthorityIndex = dynamicRouteSource.IndexOf(
            "var fallbackResult = GetAuthoritativeRouteByAddress",
            StringComparison.Ordinal);
        var keyAuthorityIndex = dynamicRouteSource.IndexOf(
            "ApiEngineKey = canonicalApiEngineKey",
            StringComparison.Ordinal);
        Assert.True(addressAuthorityIndex >= 0, "动态路由必须先按完整 ApiAddress 回源。");
        Assert.True(keyAuthorityIndex > addressAuthorityIndex,
            "只有完整 ApiAddress 明确未配置后才能回退 canonical Key。");
        Assert.Contains("fallbackResult.Code == 1", dynamicRouteSource);
        Assert.Contains("fallbackResult.Data == null", dynamicRouteSource);
        var routeOccupancyIndex = dynamicRouteSource.IndexOf(
            ".HasConfiguredRoute(OsClientExtend.GetClient(osClient), apiPathLower)",
            StringComparison.Ordinal);
        Assert.True(routeOccupancyIndex > addressAuthorityIndex,
            "完整地址未命中后必须再次确认停用地址占用状态。");
        Assert.True(keyAuthorityIndex > routeOccupancyIndex,
            "只有地址从未配置时才能回退 canonical Key。");
        // 配置存在但停用时明确拒绝，不能执行脚本，也不能进入编译 Controller 兜底。
        Assert.Matches(
            @"if\s*\(!isEnable\)\s*\{\s*values\[""controller""\]\s*=\s*""ApiEngine"";\s*values\[""action""\]\s*=\s*""NotEnable"";\s*return values;\s*\}",
            dynamicRouteSource);
        var disabledRouteIndex = dynamicRouteSource.IndexOf("if (!isEnable)", StringComparison.Ordinal);
        var engineExecutionIndex = dynamicRouteSource.IndexOf("DetermineApiAction(httpContext, apiModel)", StringComparison.Ordinal);
        var controllerFallbackIndex = dynamicRouteSource.IndexOf("if (TryMapFormEngineRoute(apiPathLower, values))", StringComparison.Ordinal);
        Assert.True(disabledRouteIndex >= 0 && engineExecutionIndex > disabledRouteIndex,
            "接口启用检查必须先于脚本执行路由。");
        Assert.True(controllerFallbackIndex > engineExecutionIndex,
            "编译 Controller 兜底必须位于已配置接口的拒绝或执行分支之后。");
        Assert.Contains(
            "DynamicRoute.NormalizeApiEngineRouteAddress(requestPath)",
            apiControllerSource);
        Assert.Contains("if (!resolvedApiEngineKey.DosIsNullOrWhiteSpace())", apiControllerSource);
        Assert.Contains("param[\"ApiEngineKey\"] = resolvedApiEngineKey", apiControllerSource);
        Assert.Contains("param[\"ApiAddress\"] = normalizedApiAddress", apiControllerSource);
        Assert.DoesNotContain(
            "DynamicRoute.ResolveCanonicalApiEngineKey(requestPath)",
            apiControllerSource);
        Assert.DoesNotContain(
            @"^/apiengine/([A-Za-z0-9_.:-]+)(?:--OsClient--.*--)?$",
            apiControllerSource);
        Assert.DoesNotContain(
            "fallbackResult = await MicroiEngine.ApiEngine.GetApiEngineModel(new ApiEngineParam",
            dynamicRouteSource);
        Assert.Contains("ApiEngineAuthoritativeStore.GetConfiguredModel", apiEngineSource);
        Assert.Contains("ApiEngineAuthoritativeStore.GetConfiguredByMultiRoute", apiEngineSource);
        Assert.Contains("ApiEngineRouteCache.TryReadSnapshot", apiEngineSource);
        Assert.Contains("ApiEngineRouteCache.TryReadSnapshot", dynamicRouteSource);
        Assert.Contains("ApiEngineAuthoritativeStore.GetAllEnabled(client)", initializerSource);
        Assert.DoesNotContain("MicroiEngine.FormEngine.GetTableDataAsync", initializerSource);
        Assert.Contains("RemoveParentAsync", initializerSource);
        Assert.Contains("client.Db.FromSql(sql)", storeSource);
        Assert.Matches(
            @"GetConfiguredModel\(\s*OsClientSecret client,\s*ApiEngineParam param\)\s*=>\s*GetModel\(client, param, false\);",
            storeSource);
        Assert.Matches(
            @"GetConfiguredByMultiRoute\(\s*OsClientSecret client,\s*string apiAddress\)\s*=>\s*GetByMultiRoute\(client, apiAddress, false\);",
            storeSource);
        Assert.Contains("public static DosResult<bool> HasConfiguredRoute", storeSource);
        Assert.Contains("bool enabledOnly = true", storeSource);
        Assert.DoesNotContain("client.DbRead", storeSource);
    }

    private static string FindRepositoryRoot()
    {
        foreach (var startPath in new[]
                 {
                     Environment.GetEnvironmentVariable("MICROI_TEST_REPOSITORY_ROOT"),
                     Directory.GetCurrentDirectory(),
                     AppContext.BaseDirectory
                 }.Where(path => !string.IsNullOrWhiteSpace(path)))
        {
            var directory = new DirectoryInfo(startPath);
            while (directory != null && !Directory.Exists(Path.Combine(directory.FullName, "Microi.Server")))
                directory = directory.Parent;
            if (directory != null) return directory.FullName;
        }
        throw new DirectoryNotFoundException("Repository root not found.");
    }

    [Fact]
    public void UpgradeEventInvalidatesAliasesWithoutPublishingTheFormPatch()
    {
        var script = Assert.IsType<string>(CompatibleEventField.GetRawConstantValue());

        Assert.Contains("MICROI_APIENGINE_CACHE_INVALIDATE_V3", script);
        Assert.Contains("var formModel = V8.Form || {};", script);
        Assert.Contains("ApiRoutes", script);
        Assert.Contains("split(';')", script);
        Assert.Contains("V8.Cache.Remove", script);
        Assert.DoesNotContain("V8.Cache.Set", script);
    }

    [Fact]
    public void HistoricalSavePublishesPartialRowsAndOnlyTheStockEventIsUpgraded()
    {
        var legacy = File.ReadAllText(Path.Combine(FindRepositoryRoot(), "Microi.Server", "Microi.Tests",
            "Fixtures", "RetiredUpgrade", "sys-apiengine-submit-after-v2.js"));
        var latest = Assert.IsType<string>(CompatibleEventField.GetRawConstantValue());
        var written = new Dictionary<string, string>();
        var removed = new HashSet<string>();
        var engine = new Engine()
            .SetValue("writeCache", new Action<string, string>((key, value) => written[key] = value))
            .SetValue("removeCache", new Action<string>(key => removed.Add(key)));
        engine.Execute("""
            var V8 = {
                OsClient: 'fixture-tenant',
                Form: { Id: 'engine-id', ApiEngineKey: 'example', ApiAddress: '/api/example', ApiRoutes: '/api/new', ApiV8Code: 'return 1;' },
                OldForm: { Id: 'engine-id', ApiEngineKey: 'example', ApiAddress: '/api/example', ApiRoutes: '/api/old', AllowAnonymous: 1 },
                Cache: { Set: writeCache, Remove: removeCache }
            };
            """);
        engine.Execute(legacy);
        Assert.Equal(4, written.Count);
        foreach (var cached in written.Values)
        {
            Assert.Null(JObject.Parse(cached).Property("AllowAnonymous"));
            Assert.False(ApiEngineRouteCache.TryReadSnapshot(cached, out _));
        }

        written.Clear();
        removed.Clear();
        engine.Execute(latest);
        Assert.Empty(written);
        foreach (var alias in new[] { "engine-id", "example", "/api/example", "/api/old", "/api/new", "/apiengine/example" })
            Assert.Contains(ApiEngineRouteCache.Key("fixture-tenant", alias), removed);

        var args = new object?[] { legacy, null };
        Assert.True(Assert.IsType<bool>(UpgradeEventMethod.Invoke(null, args)));
        Assert.Equal(latest, args[1]);
        args = new object?[] { latest, null };
        Assert.False(Assert.IsType<bool>(UpgradeEventMethod.Invoke(null, args)));
        var custom = legacy + "\nconsole.log('custom-handler');";
        args = new object?[] { custom, null };
        Assert.False(Assert.IsType<bool>(UpgradeEventMethod.Invoke(null, args)));
        Assert.Equal(custom, args[1]);
    }

    [Theory]
    [InlineData("OfficialApplications", "app.microi.saas-engine.json")]
    [InlineData("Microi.Upgrade", "app.microi.bootstrap.json")]
    public void PackagedApiEnginePostSaveUsesTheSameStockEvent(string packageDirectory, string packageName)
    {
        var path = Path.Combine(FindRepositoryRoot(), "Microi.Server", packageDirectory, "Resource", packageName);
        var package = JObject.Parse(File.ReadAllText(path));
        var table = Assert.Single(package["DiyTables"]!, row => row.Value<string>("Name") == "sys_apiengine");
        var expected = Assert.IsType<string>(CompatibleEventField.GetRawConstantValue()).ReplaceLineEndings("\n");
        Assert.Equal(expected, table.Value<string>("SubmitAfterServerV8")?.ReplaceLineEndings("\n"));
    }

    [Fact]
    public void HistoricalRawObjectAssignmentIsRepairedWithoutLosingCustomerCode()
    {
        const string customerCode = "console.log('customer-code-kept');";
        var oldScript = "var cacheKey = `Microi:${V8.OsClient}:FormData:sys_apiengine:${V8.Form.ApiEngineKey}`;\n"
            + "var formModel   =   V8.Form ;\n"
            + "V8.Cache.Set(cacheKey, formModel);\n"
            + customerCode;
        var arguments = new object?[] { oldScript, null };

        var changed = Assert.IsType<bool>(UpgradeEventMethod.Invoke(null, arguments));

        Assert.True(changed);
        var upgraded = Assert.IsType<string>(arguments[1]);
        Assert.Contains("MICROI_APIENGINE_CACHE_MULTI_ROUTE_V2", upgraded);
        Assert.Contains("JSON.stringify(formModel)", upgraded);
        Assert.Contains(customerCode, upgraded);
        Assert.Contains("var formModel   =   V8.Form ;", upgraded);
        Assert.DoesNotContain(", formModel);", upgraded);
    }

    [Fact]
    public void EnhancedPartialSaveEventKeepsObjectLogicAndSerializesOnlyCacheWrites()
    {
        var oldScript = "var formModel = V8.Form || {};\n"
            + "var apiEngineKey = formModel.ApiEngineKey;\n"
            + "formModel.ApiAddress = '/apiengine/test';\n"
            + "V8.Cache.Set(`Microi:${V8.OsClient}:FormData:sys_apiengine:${apiEngineKey}`, formModel);";
        var arguments = new object?[] { oldScript, null };

        var changed = Assert.IsType<bool>(UpgradeEventMethod.Invoke(null, arguments));

        Assert.True(changed);
        var upgraded = Assert.IsType<string>(arguments[1]);
        Assert.Contains("var formModel = V8.Form || {};", upgraded);
        Assert.Contains("formModel.ApiAddress = '/apiengine/test';", upgraded);
        Assert.Contains(", JSON.stringify(formModel));", upgraded);
    }

    [Fact]
    public void HistoricalJsonVariableIsNotDoubleEncoded()
    {
        var oldScript = "var cacheKey = `Microi:${V8.OsClient}:FormData:sys_apiengine:test`;\n"
            + "var formModel = JSON.stringify(V8.Form);\n"
            + "V8.Cache.Set(cacheKey, formModel);";
        var arguments = new object?[] { oldScript, null };

        var changed = Assert.IsType<bool>(UpgradeEventMethod.Invoke(null, arguments));

        Assert.True(changed);
        var upgraded = Assert.IsType<string>(arguments[1]);
        Assert.Contains("V8.Cache.Set(cacheKey, formModel);", upgraded);
        Assert.DoesNotContain("JSON.stringify(formModel)", upgraded);
    }

    [Fact]
    public void UnrelatedCustomerTableEventIsNotModified()
    {
        const string script = "var formModel = V8.Form;\nconsole.log(formModel);";
        var arguments = new object?[] { script, null };

        var changed = Assert.IsType<bool>(UpgradeEventMethod.Invoke(null, arguments));

        Assert.False(changed);
        Assert.Equal(script, Assert.IsType<string>(arguments[1]));
    }

    [Fact]
    public void ValidationEventIsPrependedWithoutLosingCustomerValidation()
    {
        const string customerCode = "if(V8.Form.ApiName == 'blocked') return {Code:0,Msg:'blocked'};";
        var arguments = new object?[] { customerCode, null };

        var changed = Assert.IsType<bool>(UpgradeValidationEventMethod.Invoke(null, arguments));

        Assert.True(changed);
        var upgraded = Assert.IsType<string>(arguments[1]);
        Assert.Contains("MICROI_APIENGINE_MULTI_ROUTE_VALIDATE_V1", upgraded);
        Assert.Contains("ApiRoutes", upgraded);
        Assert.EndsWith(customerCode, upgraded.TrimEnd());
    }

    [Fact]
    public void MultiRoutesProvideAllCacheAliasesAndRejectMalformedRoutes()
    {
        var model = JObject.Parse("""
            {
              "Id":"engine-id",
              "ApiEngineKey":"platform-user",
              "ApiAddress":"/apiengine/platform-user",
              "ApiRoutes":"/api/SysUser/GetCurrentUser; /api/SysUser/TokenLogin"
            }
            """);

        var aliases = ApiEngineRouteAliases.GetCacheAliases(model);

        Assert.Equal(5, aliases.Count);
        Assert.Contains("/api/sysuser/getcurrentuser", aliases);
        Assert.Contains("/api/sysuser/tokenlogin", aliases);
        Assert.True(ApiEngineRouteAliases.TryValidate(
            "/apiengine/platform-user",
            "/api/SysUser/GetCurrentUser;/api/SysUser/TokenLogin",
            out _));
        Assert.False(ApiEngineRouteAliases.TryValidate(
            "/apiengine/platform-user",
            "/api/test?unsafe=1",
            out var error));
        Assert.Contains("不能包含", error);
    }

    [Fact]
    public void ExplicitCompatibilityKeyDeterministicallyOverridesAnotherEngineIdAlias()
    {
        var original = JObject.Parse("""
            {
              "Id":"legacy-runtime-id",
              "ApiEngineKey":"current-runtime-key",
              "ApiAddress":"/apiengine/current-runtime-key"
            }
            """);
        var gateway = JObject.Parse("""
            {
              "Id":"gateway-row-id",
              "ApiEngineKey":"legacy-runtime-id",
              "ApiAddress":"/apiengine/legacy-runtime-id"
            }
            """);

        Assert.Equal(100, ApiEngineRouteAliases.GetCacheAliasPriority(original, "legacy-runtime-id"));
        Assert.Equal(300, ApiEngineRouteAliases.GetCacheAliasPriority(gateway, "legacy-runtime-id"));
        Assert.Equal(200, ApiEngineRouteAliases.GetCacheAliasPriority(
            gateway,
            "/apiengine/legacy-runtime-id"));
    }

    [Fact]
    public void DuplicateHighestPriorityAliasIsQuarantinedWithoutDroppingUniqueRoutes()
    {
        var first = JObject.Parse("""
            {
              "Id":"engine-a",
              "ApiEngineKey":"duplicate-key",
              "ApiAddress":"/api/engine-a"
            }
            """);
        var second = JObject.Parse("""
            {
              "Id":"engine-b",
              "ApiEngineKey":"duplicate-key",
              "ApiAddress":"/api/engine-b"
            }
            """);

        var forward = ApiEngineRouteAliases.ResolveCacheAliases(new object[] { first, second });
        var reverse = ApiEngineRouteAliases.ResolveCacheAliases(new object[] { second, first });

        Assert.DoesNotContain("duplicate-key", forward.Aliases.Keys);
        Assert.DoesNotContain("duplicate-key", reverse.Aliases.Keys);
        Assert.Contains("engine-a", forward.Aliases.Keys);
        Assert.Contains("engine-b", forward.Aliases.Keys);
        Assert.Contains("/api/engine-a", forward.Aliases.Keys);
        Assert.Contains("/api/engine-b", forward.Aliases.Keys);
        Assert.Equal(forward.Aliases.Keys.OrderBy(x => x), reverse.Aliases.Keys.OrderBy(x => x));
        Assert.Equal("duplicate-key", Assert.Single(forward.Conflicts).Alias);
    }

    [Fact]
    public void UniqueHigherPriorityKeyWinsOverMultipleLowerPriorityIdClaims()
    {
        var explicitGateway = JObject.Parse("""
            {
              "Id":"gateway-id",
              "ApiEngineKey":"legacy-alias",
              "ApiAddress":"/api/gateway"
            }
            """);
        var legacyA = JObject.Parse("""
            {
              "Id":"legacy-alias",
              "ApiEngineKey":"legacy-a",
              "ApiAddress":"/api/legacy-a"
            }
            """);
        var legacyB = JObject.Parse("""
            {
              "Id":"legacy-alias",
              "ApiEngineKey":"legacy-b",
              "ApiAddress":"/api/legacy-b"
            }
            """);

        var resolution = ApiEngineRouteAliases.ResolveCacheAliases(
            new object[] { legacyA, legacyB, explicitGateway });

        Assert.Equal(
            "gateway-id",
            resolution.Aliases["legacy-alias"].EngineId);
        Assert.DoesNotContain(
            resolution.Conflicts,
            conflict => string.Equals(conflict.Alias, "legacy-alias", StringComparison.OrdinalIgnoreCase));
    }
}
