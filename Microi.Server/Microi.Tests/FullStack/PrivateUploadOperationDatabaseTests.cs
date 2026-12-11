using System.Diagnostics;
using System.Reflection;
using Dos.Common;
using Dos.ORM;
using Jint;
using Microi.net;
using Microi.Tests.Common;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using StackExchange.Redis;

namespace Microi.Tests.FullStack;

// 只在明确授权的本机设置路径下运行；真实业务库仅新增本次随机租户作用域的任务行。
// 不建库、表或接口，不加载原片；API 引擎/Jint/事务/任务存储均使用生产实现。
[Collection("TenantContextGlobal")]
[Trait("Category", "FullStack")]
public sealed class PrivateUploadOperationDatabaseTests
{
    public static bool HasSettings => !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("MICROI_PRIVATE_UPLOAD_LIVE_SETTINGS"));

    [Fact(Skip = "Requires explicitly authorized existing database settings", SkipUnless = nameof(HasSettings))]
    public async Task Real_api_engine_Code0_rolls_back_outer_write_but_proof_queue_survives_and_fences_recovery()
    {
        var settingsPath = Path.GetFullPath(Environment.GetEnvironmentVariable("MICROI_PRIVATE_UPLOAD_LIVE_SETTINGS")!);
        var expectedPath = Path.GetFullPath(Path.Combine(TestProjectPaths.ServerRoot(), "Microi.net.Api", "appsettings.iTdos.json"));
        var settings = JObject.Parse(File.ReadAllText(settingsPath))["AppSettings"]!;
        var db = MicroiORMExtensions.CreateDbSession(settings.Value<string>("OsClientDbConn")!, DatabaseType.MySql);
        var account = "admin";
        if (string.Equals(expectedPath, settingsPath, StringComparison.OrdinalIgnoreCase))
            Assert.Equal("iTdos", settings.Value<string>("OsClient"), ignoreCase: true);
        else
        {
            MySqlFixtureGuard.VerifyDedicatedFullSettings(settingsPath, db);
            // 独占夹具使用本轮已核验账号作为任务所有者，保持正式库入口使用既有管理员。
            account = Environment.GetEnvironmentVariable("MICROI_TEST_ACCOUNT") ?? "";
            Assert.False(string.IsNullOrWhiteSpace(account));
        }
        var tenant = "fileop-test-" + Guid.NewGuid().ToString("N");
        var owner = db.FromSql("SELECT Id,Level FROM sys_user WHERE Account=@account AND State=1 AND (IsDeleted=0 OR IsDeleted IS NULL)")
            .AddInParameter("account", account).ToFirst<SysUser>();
        Assert.NotNull(owner);
        var user = new JObject { ["Id"] = owner.Id, ["Level"] = owner.Level };
        var model = new JObject { ["DbType"] = "MySql", ["HDFS"] = "Aliyun", ["AuthSecret"] = "fixture-only-never-network",
            ["MinIOPrivateBucketName"] = "private", ["MinIOPublicBucketName"] = "public", ["MinIOExplicitPublicBucketName"] = "fixture-imports",
            ["MinIOEndPointInternet"] = "https://backup.example.test", ["MinIOEndPoint"] = "https://internal.example.test" };
        var client = new OsClientSecret { OsClient = tenant, Db = db, DbRead = db, OsClientModel = model };
        var system = new JObject { ["FileServerBak"] = "https://backup.example.test" };
        var key = "fixture-private-upload-rollback";
        var marker = new BackgroundTaskRecord { Id = Guid.NewGuid().ToString("N"), OsClient = tenant, UserKey = owner.Id,
            Title = "before", ApiEngineKey = "fixture-marker", CreateTime = DateTime.Now, IdempotencyKey = Guid.NewGuid().ToString("N"),
            MaxAttempts = 1, ParamJson = "{}", TrustedUserJson = "{}", RuntimeOsClientType = OsClientDefault.OsClientType, RuntimeOsClientNetwork = OsClientDefault.OsClientNetwork };
        var session = "fup1-" + Guid.NewGuid().ToString("N") + "12345678";
        string? taskId = null;
        // 模拟由主库写入的完整路由快照。授权列缺失时，真实入口会回主库重新取数据。
        var apiModel = new JObject { ["Id"] = Guid.NewGuid().ToString("N"), ["ApiEngineKey"] = key, ["ApiName"] = "夹具事务",
            ["ApiAddress"] = "", ["ApiRole"] = "[]", ["StopHttp"] = 0,
            ["ApiV8Code"] = V8Base64.StringToBase64("return {Code:0};"), ["IsEnable"] = 1, ["IsDeleted"] = 0,
            ["AllowAnonymous"] = 1, ["EnableLog"] = 0, ["V8Limit"] = 1, ["Timeout"] = 15 };
        var serviceField = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.Static | BindingFlags.NonPublic)!;
        var previous = serviceField.GetValue(null);
        var redisOptions = ConfigurationOptions.Parse(settings.Value<string>("OsClientRedisHost") + ":" + settings.Value<string>("OsClientRedisPort"));
        redisOptions.Password = settings.Value<string>("OsClientRedisPwd");
        redisOptions.DefaultDatabase = settings.Value<int>("OsClientRedisDataBase");
        using var redis = await ConnectionMultiplexer.ConnectAsync(redisOptions);
        var native = new ControlledNativeRuntime();
        var ownedIds = new List<string> { marker.Id };
        var services = new ServiceCollection(); services.AddMicroi(); services.AddMicroiORM(); services.AddMicroiMcp();
        services.AddSingleton<IMicroiCacheTenant>(new LocalCache(apiModel, redis.GetDatabase()));
        services.AddSingleton<IPrivateUploadTaskRuntime>(native);
        var form = DispatchProxy.Create<IFormEngine, LocalProxy>();
        ((LocalProxy)(object)form).Handle = (method, args) => method.Name == "GetSysConfig" ? Task.FromResult(new DosResult<dynamic>(1, system)) : LocalProxy.Empty(method.ReturnType);
        services.AddSingleton(form);
        services.AddSingleton(DispatchProxy.Create<IMongoDB, LocalProxy>());
        var body = new TransactionBody(() => {
            var result = new CompletedPublicUploadProofProvider().ReadAsync(tenant, user, session, default).GetAwaiter().GetResult();
            Assert.Equal(2, result.Code); taskId = ((JObject)result.Data).Value<string>("TaskId"); return result;
        }, marker.Id);
        services.AddSingleton<IV8Engine>(body);
        using var provider = services.BuildServiceProvider();
        using var stopping = new CancellationTokenSource();
        Task? activeExecution = null;
        OsClientExtend.ClientList[tenant] = client; MicroiEngine.Init(provider);
        try
        {
            Assert.True(BackgroundTaskStore.IsAvailable(tenant));
            BackgroundTaskStore.Insert(marker, owner.Id, "测试夹具");
            var timer = Stopwatch.StartNew();
            var raw = await new ApiEngine().RunAsync(new JObject { ["OsClient"] = tenant, ["ApiEngineKey"] = key, ["_InvokeType"] = "Server" });
            var result = JObject.FromObject((object)raw);
            Assert.Equal(0, result.Value<int>("Code"));
            var message = result.Value<string>("Msg") ?? "";
            var diagnostic = System.Text.RegularExpressions.Regex.Replace(message,
                @"(?i)\b(password|pwd|token|secret|connectionstring|authorization)\s*[:=]\s*(?:(?:Bearer|Basic)\s+)?[^;\s]+",
                "$1=[redacted]");
            Assert.True(message == "expected-rollback",
                $"Actual API did not reach the expected rollback body. Response: {diagnostic.Split('\n')[0]}");
            Assert.True(timer.Elapsed < TimeSpan.FromSeconds(30)); Assert.NotNull(taskId);
            ownedIds.Add(taskId!);
            Assert.Equal("before", db.FromSql("SELECT Title FROM mci_background_task WHERE Id=@id").AddInParameter("id", marker.Id).ToScalar<string>());
            var persisted = BackgroundTaskStore.GetForUser(tenant, owner.Id, taskId!);
            Assert.NotNull(persisted); Assert.Equal("Pending", persisted.Status);
            Assert.Equal(owner.Id, JObject.Parse(persisted.TrustedUserJson).Value<string>("Id"));
            Assert.Single(JObject.Parse(persisted.TrustedUserJson).Properties());
            Assert.DoesNotContain("Token", persisted.ParamJson, StringComparison.OrdinalIgnoreCase);

            // 用真实持久 CAS 模拟进程退出后旧租约已过期；新持有者获得更高栅栏，旧结果不能覆盖。
            var first = BackgroundTaskStore.TryClaimTenant(tenant, "fixture-old", requiredApiEngineKey: PrivateUploadBackgroundTaskService.WorkerApiEngineKey, runMaintenance: false);
            Assert.NotNull(first);
            db.FromSql("UPDATE mci_background_task SET LeaseExpiresAt=@past WHERE Id=@id AND OsClient=@tenant")
                .AddInParameter("past", DateTime.Now.AddSeconds(-5).ToString("yyyy-MM-dd HH:mm:ss")).AddInParameter("id", taskId).AddInParameter("tenant", tenant).ExecuteNonQuery();
            var next = BackgroundTaskStore.TryClaimTenant(tenant, "fixture-new", requiredApiEngineKey: PrivateUploadBackgroundTaskService.WorkerApiEngineKey);
            Assert.NotNull(next); Assert.True(next.FencingToken > first.FencingToken);
            Assert.False(BackgroundTaskStore.Complete(first, "Succeeded", "过期结果", new JObject { ["Code"] = 1 }, ""));
            Assert.True(BackgroundTaskStore.Complete(next, "Failed", "受控失败", new JObject { ["Code"] = 0, ["Msg"] = "PrivateUploadPublicationProofUnavailable" }, "受控失败"));
            db.FromSql("UPDATE mci_background_task SET EndTime=@past WHERE Id=@id AND OsClient=@tenant")
                .AddInParameter("past", DateTime.Now.AddSeconds(-20).ToString("yyyy-MM-dd HH:mm:ss")).AddInParameter("id", taskId).AddInParameter("tenant", tenant).ExecuteNonQuery();
            var failed = BackgroundTaskStore.GetForUser(tenant, owner.Id, taskId!);
            var fingerprint = JObject.Parse(failed.ParamJson).Value<string>("Fingerprint")!;
            Assert.True(BackgroundTaskStore.RefreshExpiredPrivateUploadProof(failed, fingerprint, DateTime.Now.AddSeconds(-15)));
            Assert.False(BackgroundTaskStore.RefreshExpiredPrivateUploadProof(failed, fingerprint, DateTime.Now.AddSeconds(-15)));
            var retry = BackgroundTaskStore.TryClaimTenant(tenant, "fixture-proof-retry", requiredApiEngineKey: PrivateUploadBackgroundTaskService.WorkerApiEngineKey, runMaintenance: false);
            Assert.NotNull(retry); Assert.True(retry.FencingToken > next.FencingToken);
            Assert.Contains("ProofRefresh Failed", BackgroundTaskStore.GetForUser(tenant, owner.Id, taskId!).Log);
            Assert.True(BackgroundTaskStore.Complete(retry, "Succeeded", "已验证", new JObject { ["Code"] = 1, ["Data"] = new JObject { ["Fixture"] = true } }, ""));

            // 真实 MySQL/Redis 租约及原生执行器分派：超过20秒续租后宿主停止，再认领同一任务。
            var request = new JObject { ["Operation"] = "Verify", ["RequestId"] = "restart_" + Guid.NewGuid().ToString("N"),
                ["Target"] = "BackupPrivate", ["SessionId"] = session, ["StorageBindingHash"] = new string('a', 64) };
            var queued = PrivateUploadBackgroundTaskService.Queue(tenant, user, request, new string('b', 64));
            Assert.Equal(2, queued.Code); var recoveryId = ((JObject)queued.Data).Value<string>("TaskId")!; ownedIds.Add(recoveryId);
            var execution = typeof(BackgroundTaskService).GetMethod("ProcessClaimedAsync", BindingFlags.Static | BindingFlags.NonPublic)!;
            var work = BackgroundTaskStore.TryClaimTenant(tenant, "fixture-graceful-stop", requiredApiEngineKey: PrivateUploadBackgroundTaskService.WorkerApiEngineKey, runMaintenance: false);
            Assert.Equal(recoveryId, work.Id);
            activeExecution = (Task)execution.Invoke(null, new object[] { work, stopping.Token })!;
            await native.Entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
            await Task.Delay(TimeSpan.FromSeconds(22));
            var renewed = BackgroundTaskStore.GetForUser(tenant, owner.Id, recoveryId);
            Assert.Equal("Running", renewed.Status); Assert.True(renewed.LeaseExpiresAt > work.LeaseExpiresAt);
            stopping.Cancel(); await activeExecution.WaitAsync(TimeSpan.FromSeconds(15));
            var afterStop = BackgroundTaskStore.GetForUser(tenant, owner.Id, recoveryId);
            Assert.Contains(afterStop.Status, new[] { "Pending", "Retrying" });
            Assert.False(BackgroundTaskStore.Complete(work, "Succeeded", "迟到", new JObject { ["Code"] = 1 }, ""));
            native.CompleteImmediately = true;
            BackgroundTaskRecord? resumed = null;
            for (var attempt = 0; attempt < 15 && resumed == null; attempt++) {
                resumed = BackgroundTaskStore.TryClaimTenant(tenant, "fixture-restarted", requiredApiEngineKey: PrivateUploadBackgroundTaskService.WorkerApiEngineKey, runMaintenance: false);
                if (resumed == null) await Task.Delay(1000);
            }
            Assert.NotNull(resumed); Assert.Equal(recoveryId, resumed.Id); Assert.True(resumed.FencingToken > work.FencingToken);
            await ((Task)execution.Invoke(null, new object[] { resumed, CancellationToken.None })!).WaitAsync(TimeSpan.FromSeconds(15));
            Assert.Equal("Succeeded", BackgroundTaskStore.GetForUser(tenant, owner.Id, recoveryId).Status);
            Assert.Equal(2, native.Calls);
        }
        finally
        {
            // 断言失败也先排空本夹具原生任务，不能边清理数据库边留下后台写入者。
            stopping.Cancel();
            if (activeExecution != null) await activeExecution.WaitAsync(TimeSpan.FromSeconds(15));
            // 精确随机 tenant + 已登记 Id，绝不删除其它任务，也不修改真实租户配置。
            if (taskId != null && !ownedIds.Contains(taskId)) ownedIds.Add(taskId);
            foreach (var id in ownedIds)
                db.FromSql("DELETE FROM mci_background_task WHERE Id=@id AND OsClient=@tenant AND UserKey=@owner")
                    .AddInParameter("id", id).AddInParameter("tenant", tenant).AddInParameter("owner", owner.Id).ExecuteNonQuery();
            Assert.Equal(0, db.FromSql("SELECT COUNT(*) FROM mci_background_task WHERE OsClient=@tenant").AddInParameter("tenant", tenant).ToScalar<int>());
            OsClientExtend.ClientList.TryRemove(tenant, out _); serviceField.SetValue(null, previous);
        }
    }

    private sealed class TransactionBody(Func<DosResult> queue, string marker) : IV8Engine
    {
        private readonly V8Engine real = new();
        public Engine CreateEngine(CreateV8EngineParam p = null!) => real.CreateEngine(p);
        public void ReturnEngine(Engine engine) => real.ReturnEngine(engine);
        public Task<DosResult<V8EngineParam>> Run(V8EngineParam p)
        {
            // 仅替换本进程的测试脚本体；真实 API 引擎仍负责创建事务、按 Code0 回滚和归还 Jint。
            p.Engine.SetValue("queueOwnedProof", queue);
            p.V8Code = "V8.DbTrans.FromSql('UPDATE mci_background_task SET Title=@title WHERE Id=@id').AddInParameter('@title','uncommitted').AddInParameter('@id','" + marker + "').ExecuteNonQuery();var queued=queueOwnedProof();return {Code:0,Msg:'expected-rollback'};";
            p.Engine.SetValue("V8", new { DbTrans = p.DbTrans });
            p.Result = p.Engine.Evaluate("(function(){" + p.V8Code + "})()").ToObject();
            return Task.FromResult(new DosResult<V8EngineParam>(1, p));
        }
    }
    public class LocalProxy : DispatchProxy
    {
        public Func<MethodInfo, object?[]?, object?>? Handle;
        protected override object? Invoke(MethodInfo? method, object?[]? args) => Handle?.Invoke(method!, args) ?? Empty(method!.ReturnType);
        internal static object? Empty(Type type)
        {
            if (type == typeof(Task)) return Task.CompletedTask;
            if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(Task<>)) {
                var valueType = type.GenericTypeArguments[0];
                return typeof(Task).GetMethod(nameof(Task.FromResult))!.MakeGenericMethod(valueType).Invoke(null, new[] { valueType.IsValueType ? Activator.CreateInstance(valueType) : null });
            }
            return type.IsValueType ? Activator.CreateInstance(type) : null;
        }
    }
    private sealed class ControlledNativeRuntime : IPrivateUploadTaskRuntime
    {
        public TaskCompletionSource<bool> Entered = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool CompleteImmediately; public int Calls;
        public async Task<DosResult> RunAsync(string id, long fence, string tenant, JObject owner, JObject parameter, CancellationToken token)
        {
            Assert.True(BackgroundTaskService.TryGetCurrentExecutionContext(id, fence, PrivateUploadBackgroundTaskService.WorkerApiEngineKey, out var context));
            Assert.Equal(tenant, context.OwnerOsClient); Assert.Equal(owner.Value<string>("Id"), context.TrustedCurrentUser.Value<string>("Id"));
            Calls++; Entered.TrySetResult(true);
            if (!CompleteImmediately) await Task.Delay(Timeout.Infinite, token);
            return new DosResult(1, new JObject { ["Fixture"] = true });
        }
    }
    private sealed class LocalCache(JObject model, IDatabase redis) : IMicroiCacheTenant
    {
        public IMicroiCache Default() => Cache("");
        public IMicroiCache Cache(string tenant)
        {
            var proxy = DispatchProxy.Create<IMicroiCache, LocalProxy>();
            ((LocalProxy)(object)proxy).Handle = (method, args) => {
                if (method.Name == "GetIDatabase") return redis;
                if (method.Name == "GetAsync" && args?[0]?.ToString()?.Contains("FormData:sys_apiengine:") == true)
                    return Task.FromResult<dynamic>(model);
                return LocalProxy.Empty(method.ReturnType);
            }; return proxy;
        }
    }
}
