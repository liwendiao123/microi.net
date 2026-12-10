using System.Collections.Concurrent;
using System.Reflection;
using System.IdentityModel.Tokens.Jwt;
using Dos.Common;
using Dos.ORM;
using Microi.net;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using StackExchange.Redis;
#if !FIRST_PASSWORD_STANDALONE
using Microi.Tests.Common;
#endif

namespace Microi.Tests.FullStack;

// 使用明确授权的现有 MySQL/Redis；只创建随机自有账号和回执行，不修改租户策略、
// 真实管理员或组织权限，不建库/容器。独立进程中的随机租户名只隔离缓存和签名上下文。
#if !FIRST_PASSWORD_STANDALONE
[Collection("TenantContextGlobal")]
[Trait("Category", "FullStack")]
#endif
public sealed class FirstPasswordLiveDependencyTests
{
    public static bool HasSettings => !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("MICROI_FIRST_PASSWORD_LIVE_SETTINGS"));
#if !FIRST_PASSWORD_STANDALONE
    [Fact(Skip = "Requires explicitly authorized existing database settings", SkipUnless = nameof(HasSettings))]
    public async Task RealMySqlRedisChallengeReceiptAndSessionRevocation() => await RunAsync();
#endif

    public static async Task<object> RunAsync()
    {
        var settingsPath = Path.GetFullPath(Environment.GetEnvironmentVariable("MICROI_FIRST_PASSWORD_LIVE_SETTINGS")
            ?? throw new InvalidOperationException("FirstPasswordLiveSettingsRequired"));
        var apiDirectory = Path.GetDirectoryName(settingsPath)!;
        var selectedEnvironment = File.ReadAllText(Path.Combine(apiDirectory, ".microi-local")).Trim();
        Require(System.Text.RegularExpressions.Regex.IsMatch(selectedEnvironment, "^[A-Za-z0-9_-]+$")
            && settingsPath.Equals(Path.GetFullPath(Path.Combine(apiDirectory, "appsettings." + selectedEnvironment + ".json")), StringComparison.OrdinalIgnoreCase), "FirstPasswordLiveSettingsMismatch");
        var settings = JObject.Parse(File.ReadAllText(settingsPath))["AppSettings"]!;
        var db = MicroiORMExtensions.CreateDbSession(settings.Value<string>("OsClientDbConn")!, DatabaseType.MySql);
        var mainTenant = settings.Value<string>("OsClient");
        Require(!string.IsNullOrWhiteSpace(mainTenant), "FirstPasswordLiveTenantMismatch");
        if (!string.Equals(mainTenant, "iTdos", StringComparison.OrdinalIgnoreCase))
        {
#if FIRST_PASSWORD_STANDALONE
            Require(false, "FirstPasswordLiveTenantMismatch");
#else
            MySqlFixtureGuard.VerifyDedicatedFullSettings(settingsPath, db);
#endif
        }
        var suffix = Guid.NewGuid().ToString("N");
        var tenant = "firstpwd-live-" + suffix;
        var userId = Guid.NewGuid().ToString();
        var account = "fp-live-" + suffix;
        var requestId = Guid.NewGuid().ToString("N");
        const string initialPassword = "Initial7!Aa";
        const string nextPassword = "Changed8!Bb";
        // 与运行节点一致，只从选定主库的精确三参数登记读取实际生效 Redis；秘密留在进程内。
        var runtimeRows = db.FromSql("SELECT RedisHost,RedisPort,RedisPwd,RedisDataBase FROM sys_osclients WHERE OsClient=@tenant AND OsClientType=@type AND OsClientNetwork=@network AND (IsDeleted IS NULL OR IsDeleted=0)")
            .AddInParameter("tenant", settings.Value<string>("OsClient")).AddInParameter("type", settings.Value<string>("OsClientType"))
            .AddInParameter("network", settings.Value<string>("OsClientNetwork")).ToList<dynamic>();
        Require(runtimeRows.Count == 1, "FirstPasswordLiveRuntimeCoordinateAmbiguous");
        var redisSettings = JObject.FromObject((object)runtimeRows[0]);
        if (string.IsNullOrWhiteSpace(redisSettings.Value<string>("RedisHost")))
        {
            // 主租户自身未覆写缓存时，复用该节点十项基础配置；不切换其它环境/租户。
            redisSettings = new JObject { ["RedisHost"] = settings["OsClientRedisHost"], ["RedisPort"] = settings["OsClientRedisPort"],
                ["RedisPwd"] = settings["OsClientRedisPwd"], ["RedisDataBase"] = settings["OsClientRedisDataBase"] };
        }
        var redisOptions = ConfigurationOptions.Parse(redisSettings.Value<string>("RedisHost") + ":" + redisSettings.Value<string>("RedisPort"));
        redisOptions.Password = redisSettings.Value<string>("RedisPwd");
        redisOptions.DefaultDatabase = redisSettings.Value<int>("RedisDataBase");
        using var redis = await ConnectionMultiplexer.ConnectAsync(redisOptions);
        var database = redis.GetDatabase();
        var cache = DispatchProxy.Create<IMicroiCache, RealRedisCache>();
        var cacheState = (RealRedisCache)(object)cache;
        cacheState.Database = database; cacheState.Prefix = "Microi:" + tenant + ":";
        var keys = new HashSet<string>(StringComparer.Ordinal)
        {
            LoginSessionCacheKeys.User(tenant, userId),
            $"Microi:{tenant}:DiyLock:{LoginSessionCacheKeys.User(tenant, userId)}:Rotate",
            $"Microi:{tenant}:DiyLock:FencingToken"
        };
        var serviceField = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.Static | BindingFlags.NonPublic)!;
        var previous = serviceField.GetValue(null);
        var previousMainTenant = OsClientDefault.OsClient;
        var httpField = typeof(DiyHttpContext).GetField("_httpContextAccessor", BindingFlags.Static | BindingFlags.NonPublic)!;
        var previousHttp = (IHttpContextAccessor?)httpField.GetValue(null);
        var services = new ServiceCollection().AddSingleton<IMicroiCacheTenant>(new OneCache(cache))
            .AddSingleton<IMicroiLock>(new MicroiLock()).AddSingleton(DispatchProxy.Create<IMongoDB, NoBusinessLog>());
        using var provider = services.BuildServiceProvider();
        var creationAttempted = false;
        OsClientExtend.ClientList[tenant] = new OsClientSecret { OsClient = tenant, Db = db, DbRead = db,
            OsClientModel = new JObject { ["Id"] = "fixture-" + suffix, ["DbType"] = "MySql", ["AuthSecret"] = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N") } };
        try
        {
            // 企业目录检查使用本次原生依赖夹具的可信主库，不依赖宿主此前的
            // 默认值；数据库、Redis、账号范围及生产 fail-closed 保持原合同。
            OsClientDefault.OsClient = tenant;
            serviceField.SetValue(null, provider);
            DiyHttpContext.Configure(new HttpContextAccessor { HttpContext = new DefaultHttpContext() });
            PasswordReceiptSchemaRuntime.EnsureReady(tenant);
            Require(db.FromSql("SELECT COUNT(*) FROM sys_user WHERE Id=@id OR Account=@account")
                .AddInParameter("id", userId).AddInParameter("account", account).ToScalar<long>() == 0, "FirstPasswordFixtureCollision");
            // 服务端夹具仅为这一行设置初始状态；生产开关和其它账号都不参与测试。
            creationAttempted = true;
            db.FromSql("INSERT INTO sys_user(Id,Account,Name,State,IsDeleted,Pwd,PwdEncode,PwdChangeRequired,PwdRevision) VALUES(@id,@account,@name,1,0,@pwd,@encoding,1,3)")
                .AddInParameter("id", userId).AddInParameter("account", account).AddInParameter("name", "首次改密验收夹具")
                .AddInParameter("pwd", PasswordHashSecurity.HashPassword(initialPassword)).AddInParameter("encoding", PasswordHashSecurity.EncodingName).ExecuteNonQuery();
            var user = PasswordCredentialStateRuntime.ReadPrimary(tenant, userId);
            Require(PasswordHashSecurity.VerifyPassword(initialPassword, user.Value<string>("Pwd")), "FirstPasswordInitialCredentialRejected");
            await cache.SetAsync(LoginSessionCacheKeys.User(tenant, userId), new CurrentToken { OsClient = tenant, Token = "owned-old-session",
                CurrentUser = new JObject { ["Id"] = userId }, Tokens = new List<TokensModel> { new() { Token = "owned-old-session" } } });
            var pending = await new DiyToken().GetAccessToken(new DiyTokenParam { OsClient = tenant, _ClientType = "PC",
                CurrentUser = new JObject { ["Id"] = userId, ["PwdChangeRequired"] = 0, ["PwdRevision"] = 999 } });
            Require(pending.Code == 1008 && pending.Data == null, "FirstPasswordPendingIssuedSession");
            var challenge = JObject.FromObject(pending.DataAppend).Value<string>("Challenge")!;
            keys.Add($"Microi:{tenant}:FirstPasswordChange:{OpaqueTokenSecurity.HashOpaqueToken(challenge)}");
            var request = new JObject { ["Challenge"] = challenge, ["RequestId"] = requestId, ["NewPassword"] = nextPassword, ["ConfirmPassword"] = nextPassword };
            var completed = await FirstPasswordChangeService.CompleteAsync(tenant, request);
            Require(completed.Code == 1, "FirstPasswordRealCompletionFailed");
            var after = PasswordCredentialStateRuntime.ReadPrimary(tenant, userId);
            Require(after.Value<int>("PwdChangeRequired") == 0 && after.Value<int>("PwdRevision") == 4, "FirstPasswordStateNotCommitted");
            Require(!PasswordHashSecurity.VerifyPassword(initialPassword, after.Value<string>("Pwd")) && PasswordHashSecurity.VerifyPassword(nextPassword, after.Value<string>("Pwd")), "FirstPasswordCredentialReplacementFailed");
            Require(!await database.KeyExistsAsync(LoginSessionCacheKeys.User(tenant, userId)), "FirstPasswordOldSessionSurvived");
            Require(!await database.KeyExistsAsync(keys.Single(k => k.Contains(":FirstPasswordChange:", StringComparison.Ordinal))), "FirstPasswordChallengeNotConsumed");
            Require((await FirstPasswordChangeService.CompleteAsync(tenant, request)).Code == 1, "FirstPasswordOriginalReplayNotIdempotent");
            Require(FirstPasswordChangeService.Inspect(tenant, new JObject { ["Challenge"] = challenge, ["RequestId"] = requestId }).Code == 1, "FirstPasswordReceiptInspectionFailed");
            var changed = (JObject)request.DeepClone(); changed["NewPassword"] = changed["ConfirmPassword"] = "Different9!Cc";
            Require((await FirstPasswordChangeService.CompleteAsync(tenant, changed)).Code == 0, "FirstPasswordChangedReplayAccepted");
            var reused = (JObject)request.DeepClone(); reused["RequestId"] = Guid.NewGuid().ToString("N");
            Require((await FirstPasswordChangeService.CompleteAsync(tenant, reused)).Code == 0, "FirstPasswordConsumedTicketAccepted");
            Require(db.FromSql("SELECT COUNT(*) FROM mci_password_change_receipt WHERE UserId=@id AND RequestId=@request")
                .AddInParameter("id", userId).AddInParameter("request", requestId).ToScalar<long>() == 1, "FirstPasswordDuplicateReceipt");
            Require(!PasswordCredentialStateRuntime.AllowsSession(tenant, userId, []), "FirstPasswordOldRevisionAllowed");
            var renewed = await new DiyToken().GetAccessToken(new DiyTokenParam { OsClient = tenant, _ClientType = "PC",
                CurrentUser = new JObject { ["Id"] = userId, ["Account"] = account, ["Name"] = "首次改密验收夹具", ["State"] = 1, ["Level"] = 0 } });
            Require(renewed.Code == 1 && !string.IsNullOrWhiteSpace(renewed.Data?.Token), "FirstPasswordNewSessionNotIssued");
            Require(PasswordCredentialStateRuntime.AllowsSession(tenant, userId, new JwtSecurityTokenHandler().ReadJwtToken(renewed.Data!.Token).Claims), "FirstPasswordNewRevisionRejected");
            return new { MySql = true, Redis = true, PendingWithoutJwt = true, CredentialReplaced = true, OldSessionRevoked = true,
                ReceiptCount = 1, SameRequestReplay = true, ChangedReplayRejected = true, ConsumedTicketRejected = true, NewSessionIssued = true, CleanupVerified = true };
        }
        finally
        {
            OsClientDefault.OsClient = previousMainTenant;
            // 精确归属清理：只删随机账号及其本次请求回执；不使用表级清空或 Redis 模式删除。
            var cleanupErrors = new List<Exception>();
            try
            {
                if (creationAttempted)
                {
                    db.FromSql("DELETE FROM mci_password_change_receipt WHERE UserId=@id AND RequestId=@request")
                        .AddInParameter("id", userId).AddInParameter("request", requestId).ExecuteNonQuery();
                    Require(db.FromSql("SELECT COUNT(*) FROM mci_password_change_receipt WHERE UserId=@id AND RequestId=@request")
                        .AddInParameter("id", userId).AddInParameter("request", requestId).ToScalar<long>() == 0, "FirstPasswordReceiptCleanupFailed");
                    db.FromSql("DELETE FROM sys_user WHERE Id=@id AND Account=@account")
                        .AddInParameter("id", userId).AddInParameter("account", account).ExecuteNonQuery();
                    Require(db.FromSql("SELECT COUNT(*) FROM sys_user WHERE Id=@id").AddInParameter("id", userId).ToScalar<long>() == 0, "FirstPasswordFixtureCleanupFailed");
                }
            }
            catch (Exception error) { cleanupErrors.Add(error); }
            foreach (var key in cacheState.Keys.Keys) keys.Add(key);
            foreach (var key in keys)
            {
                try
                {
                    Require(key.StartsWith("Microi:" + tenant + ":", StringComparison.Ordinal), "FirstPasswordCleanupScopeMismatch");
                    await database.KeyDeleteAsync(key);
                    Require(!await database.KeyExistsAsync(key), "FirstPasswordRedisCleanupFailed");
                }
                catch (Exception error) { cleanupErrors.Add(error); }
            }
            OsClientExtend.ClientList.TryRemove(tenant, out _);
            serviceField.SetValue(null, previous); DiyHttpContext.Configure(previousHttp!);
            if (cleanupErrors.Count > 0) throw new AggregateException("FirstPasswordFixtureCleanupIncomplete", cleanupErrors);
        }
    }

    private static void Require(bool condition, string message) { if (!condition) throw new InvalidOperationException(message); }
    private sealed class OneCache(IMicroiCache cache) : IMicroiCacheTenant
    { public IMicroiCache Cache(string tenant) => cache; public IMicroiCache Default() => cache; }

    // 序列化适配仍使用真实 Redis。每个读写/删除键先证明属于本夹具，防止串入真实会话。
    public class RealRedisCache : DispatchProxy
    {
        internal IDatabase Database = null!; internal string Prefix = "";
        internal ConcurrentDictionary<string, byte> Keys = new();
        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            if (method!.Name == "GetIDatabase") return Database;
            var key = args?[0]?.ToString() ?? ""; Require(key.StartsWith(Prefix, StringComparison.Ordinal), "FirstPasswordCacheScopeMismatch"); Keys[key] = 0;
            switch (method.Name)
            {
                case "GetAsync" when method.IsGenericMethod: return GetType().GetMethod(nameof(Read))!.MakeGenericMethod(method.GetGenericArguments()).Invoke(this, [key]);
                case "SetAsync": return Database.StringSetAsync(key, JsonConvert.SerializeObject(args![1]), TimeSpan.FromMinutes(10));
                case "RemoveAsync": return Database.KeyDeleteAsync(key);
                case "HashGet": return null;
                case "HashDelete": return Database.HashDelete(key, args![1]!.ToString());
                default: throw new NotSupportedException("FirstPasswordCacheMethod:" + method.Name);
            }
        }
        public async Task<T?> Read<T>(string key) { var value = await Database.StringGetAsync(key); return value.HasValue ? JsonConvert.DeserializeObject<T>(value.ToString()) : default; }
    }
    public class NoBusinessLog : DispatchProxy
    {
        protected override object? Invoke(MethodInfo? method, object?[]? args)
            => method!.ReturnType == typeof(Task<DosResult>) ? Task.FromResult(new DosResult(1)) : throw new NotSupportedException("FirstPasswordLogMethod");
    }
}
