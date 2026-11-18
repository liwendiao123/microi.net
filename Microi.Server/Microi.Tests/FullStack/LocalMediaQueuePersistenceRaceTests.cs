using System.Net;
using System.Text;
using Dos.Common;
using Dos.ORM;
using Microi.net;
using Microi.Tests.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.FullStack;

[Collection("TenantContextGlobal")]
[Trait("Category", "FullStack")]
public sealed class LocalMediaQueuePersistenceRaceTests
{
    public static bool HasSettings => LocalMediaExclusivePoolMySqlTests.HasSettings;

    [Theory(Skip = "Requires explicitly selected existing API dependencies", SkipUnless = nameof(HasSettings))]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ARealQueuePausedAtReadinessCannotPersistItsOldRouteAfterControlPlaneTransition(bool strictV2)
        => await VerifyPausedReadinessTransition(strictV2, false);

    [Fact(Skip = "Requires explicitly selected existing API dependencies", SkipUnless = nameof(HasSettings))]
    public async Task HybridExclusiveQueuePausedAtReadinessCannotPersistAnOldPoolAfterLimitsSave()
        => await VerifyPausedReadinessTransition(true, true);

    private static async Task VerifyPausedReadinessTransition(bool strictV2, bool poolLimits)
    {
        var settingsPath = Path.GetFullPath(Environment.GetEnvironmentVariable("MICROI_EXCLUSIVE_POOL_TEST_SETTINGS")!);
        var api = Path.GetDirectoryName(settingsPath)!;
        var environment = File.ReadAllText(Path.Combine(api, ".microi-local")).Trim();
        Assert.Matches(@"\A[A-Za-z0-9_-]+\z", environment);
        Assert.Equal(Path.GetFullPath(Path.Combine(api, "appsettings." + environment + ".json")), settingsPath, ignoreCase: true);
        var settings = JObject.Parse(File.ReadAllText(settingsPath))["AppSettings"]!;
        using var isolatedConnections = Database.BeginIsolatedConnections();
        var db = MicroiORMExtensions.CreateDbSession(settings.Value<string>("OsClientDbConn")!, DatabaseType.MySql);
        foreach (var (table, fields) in new[]
        {
            ("mci_ai_gpu_slot", new[] { "Id", "ResourceId", "State", "TaskKey", "Fence", "PromptId", "ResultJson", "IsDeleted" }),
            ("mci_background_task", new[] { "Id", "OsClient", "ApiEngineKey", "Status", "CancelRequested",
                "RuntimeOsClientType", "RuntimeOsClientNetwork", "IsDeleted" })
        })
        {
            var names = db.FromSql("SELECT COLUMN_NAME AS Name FROM information_schema.COLUMNS "
                + "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=@table").AddInParameter("table", table).ToList<dynamic>()
                .Select(row => JObject.FromObject((object)row).Value<string>("Name")).ToHashSet(StringComparer.OrdinalIgnoreCase);
            Assert.All(fields, field => Assert.True(names.Contains(field), table + "." + field));
        }
        // 仅本测试进程的临时客户端别名，共用已授权实际DbSession；不创建SaaS租户/库/元数据。
        var tenant = "queue-fence-" + Guid.NewGuid().ToString("N");
        Assert.False(OsClientExtend.ClientList.ContainsKey(tenant));
        OsClientExtend.ClientList[tenant] = new OsClientSecret
        { OsClient = tenant, Db = db, DbRead = db, OsClientModel = new JObject { ["DbType"] = "MySql" } };
        var resource = "queue-fence-fixture-" + Guid.NewGuid().ToString("N");
        var slotId = Guid.NewGuid().ToString("N");
        var taskId = Guid.NewGuid().ToString("N");
        var graphRoot = Path.Combine(Path.GetTempPath(), "microi-queue-fence-" + Guid.NewGuid().ToString("N"));
        var graph = JObject.Parse("""
            {"1":{"class_type":"CheckpointLoaderSimple","inputs":{"ckpt_name":"fixture.safetensors"}},
             "2":{"class_type":"CLIPTextEncode","inputs":{"text":""}},
             "7":{"class_type":"SaveImage","inputs":{"images":["1",0]}}}
            """);
        var bytes = Encoding.UTF8.GetBytes(graph.ToString(Formatting.None));
        var profile = new LocalMediaProfile
        {
            Key = "image-fixture", Name = "Queue fence fixture", Kind = "image", Enabled = true, Version = "1",
            GraphFile = "graph.json", GraphSha256 = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes)).ToLowerInvariant(),
            Width = 1024, Height = 1024, Frames = 1, MinimumFreeVramMiB = 8192, OutputNode = "7", OutputKey = "images",
            Bindings = [new() { Node = "2", Input = "text", Value = "Prompt" }]
        };
        var policy = LocalMediaPoolPolicyTests.Policy();
        policy.Approvals[0].GraphSha256 = profile.GraphSha256;
        if (poolLimits)
        {
            policy.ImageConcurrency = 1;
            policy.Approvals.RemoveAll(item => item.ProfileKey == profile.Key);
        }
        var snapshot = new AiLocalMediaConfiguration
        {
            SchemaVersion = strictV2 ? 2 : 1, Enabled = true, OsClient = tenant, CoordinatorTenant = tenant,
            ResourceId = resource, Endpoint = "http://fixed-main.test/", WorkflowRoot = graphRoot, AdmissionApiEngine = "fixture-hook",
            Profiles = [profile], Pool = strictV2 ? policy : null,
            RoutingPolicy = poolLimits ? AiLocalMediaRouting.HybridPolicy : null
        };
        // 在 QueueAsync 冻结执行模式前保留管理面正文；不把仅执行期字段放进配置补丁。
        var managedBefore = JObject.FromObject(snapshot);
        if (poolLimits)
        {
            // 该实测未批准图片仍走独占；另外的已测视频档使现有控制面能完整验证 Pool。
            var approvedVideo = SaasLocalMediaProfileConfigurationTests.Profile("video-fixture", true);
            approvedVideo["Kind"] = "video";
            managedBefore["Profiles"] = new JArray(JObject.FromObject(profile), approvedVideo);
        }
        var current = snapshot;
        using var handler = new PausedReadiness();
        using var http = new HttpClient(handler);
        var writes = 0;
        var ownsSlot = false;
        Task<DosResult>? pending = null;
        Directory.CreateDirectory(graphRoot);
        await File.WriteAllBytesAsync(Path.Combine(graphRoot, "graph.json"), bytes);
        try
        {
            Assert.Equal(0, db.FromSql("SELECT COUNT(*) FROM mci_ai_gpu_slot WHERE ResourceId=@r OR Id=@id")
                .AddInParameter("r", resource).AddInParameter("id", slotId).ToScalar<long>());
            Assert.Equal(0, db.FromSql("SELECT COUNT(*) FROM mci_background_task WHERE Id=@id").AddInParameter("id", taskId).ToScalar<long>());
            ownsSlot = true;
            db.FromSql("INSERT INTO mci_ai_gpu_slot(Id,ResourceId,State,TaskKey,Fence,ResultJson,IsDeleted) VALUES(@id,@r,@state,@key,1,@policy,0)")
                .AddInParameter("id", slotId).AddInParameter("r", resource).AddInParameter("state", strictV2 ? "PoolV2" : "Idle")
                .AddInParameter("key", strictV2 ? AiLocalMediaPoolStore.GateKey(resource) : null)
                .AddInParameter("policy", strictV2 ? JObject.FromObject(policy).ToString(Formatting.None) : null).ExecuteNonQuery();
            var request = JObject.FromObject(new LocalMediaRequest
            { WorkflowKey = profile.Key, Prompt = "isolated", Width = 1024, Height = 1024, Frames = 1 });
            var runtime = new AiLocalMediaTaskRuntime(http, (_, _) => snapshot,
                config => AiLocalMediaRouting.IsExclusive(config) ? new AiLocalMediaExclusivePoolStore(config, db)
                    : strictV2 ? new AiLocalMediaPoolStore(config, db) : new AiLocalMediaGpuStore(config, db), (_, _) => false,
                (_, action, _, _, business, _, _, _, _, _) => Task.FromResult(new DosResult(1, new JObject
                { ["BusinessId"] = business, ["RequestHash"] = new string('a', 64), ["Request"] = request })),
                queuePersistence: (config, _, _, _, _, _, _, _) => AiLocalMediaQueuePersistenceFence.Execute(config, transaction =>
                {
                    writes++;
                    transaction.FromSql("INSERT INTO mci_background_task(Id,OsClient,ApiEngineKey,Status,CancelRequested,RuntimeOsClientType,RuntimeOsClientNetwork,IsDeleted) "
                        + "VALUES(@id,@tenant,@worker,'Pending',0,@type,'TestOnly',0)")
                        .AddInParameter("id", taskId).AddInParameter("tenant", tenant)
                        .AddInParameter("worker", AiLocalMediaBackgroundTaskService.WorkerApiEngineKey)
                        .AddInParameter("type", "queue-fence-" + Guid.NewGuid().ToString("N")).ExecuteNonQuery();
                    return new DosResult(2, new { TaskId = taskId });
                }, db, transaction =>
                {
                    LockSaas(transaction, settings);
                    return current;
                }));
            pending = runtime.QueueAsync(tenant, new JObject { ["Id"] = "fixture-owner" }, "fixture-business");
            await handler.Entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
            using (var transition = db.BeginTransaction())
            {
                LockSaas(transition, settings);
                transition.FromSql("SELECT ResourceId FROM mci_ai_gpu_slot WHERE ResourceId=@r FOR UPDATE")
                    .AddInParameter("r", resource).ToScalar<string>();
                if (poolLimits)
                {
                    var changed = V8McpLogic.ApplyLocalMediaPatch(new JObject
                        { ["AiLocalMediaRuntime"] = managedBefore.ToString(Formatting.None) },
                        new JObject { ["poolLimits"] = new JObject { ["ImageConcurrency"] = 2, ["VideoConcurrency"] = 2 } }, tenant);
                    var next = JObject.Parse(changed.Value<string>("AiLocalMediaRuntime")!);
                    V8McpLogic.ValidateLocalMediaPoolTransition(managedBefore, next, new JObject
                    {
                        ["ActiveClaims"] = 0, ["PoolPendingOrRunning"] = 0, ["LegacyPendingOrRunning"] = 0,
                        ["ExclusiveIntent"] = 0, ["ClaimSchemaReady"] = true
                    });
                    current = AiLocalMediaConfiguration.ParseConfiguration(next.ToString(Formatting.None), tenant, true);
                    Assert.NotEqual(snapshot.Pool.PolicyRevision, current.Pool.PolicyRevision);
                    Assert.Equal(2, current.Pool.ImageConcurrency);
                    Assert.Equal(AiLocalMediaRouting.ExclusiveMode, snapshot.ExecutionMode);
                }
                else
                {
                    current = JObject.FromObject(snapshot).ToObject<AiLocalMediaConfiguration>()!;
                    current.SchemaVersion = 2; current.RoutingPolicy = AiLocalMediaRouting.HybridPolicy; current.Pool = policy;
                    current.Worker = null; current.Approval = null; current.ExecutionMode = null;
                    current.Endpoint = "http://fixed-main.test/";
                }
                transition.FromSql("UPDATE mci_ai_gpu_slot SET State='PoolV2',TaskKey=@key,PromptId=NULL,ResultJson=@policy WHERE ResourceId=@r")
                    .AddInParameter("key", AiLocalMediaPoolStore.GateKey(resource)).AddInParameter("r", resource)
                    .AddInParameter("policy", JObject.FromObject(current.Pool).ToString(Formatting.None)).ExecuteNonQuery();
                transition.Commit();
            }
            handler.Resume.TrySetResult();
            var result = await pending;
            Assert.Equal(0, result.Code);
            Assert.Equal(0, writes);
            Assert.Equal(0, db.FromSql("SELECT COUNT(*) FROM mci_background_task WHERE Id=@id").AddInParameter("id", taskId).ToScalar<long>());
        }
        finally
        {
            handler.Resume.TrySetResult();
            if (pending != null)
            {
                try { await pending.WaitAsync(TimeSpan.FromSeconds(15)); }
                catch { Assert.True(pending.IsCompleted, "fixture writer must finish before exact cleanup"); }
            }
            db.FromSql("DELETE FROM mci_background_task WHERE Id=@id AND OsClient=@tenant")
                .AddInParameter("id", taskId).AddInParameter("tenant", tenant).ExecuteNonQuery();
            if (ownsSlot) db.FromSql("DELETE FROM mci_ai_gpu_slot WHERE Id=@id AND ResourceId=@r")
                .AddInParameter("id", slotId).AddInParameter("r", resource).ExecuteNonQuery();
            Assert.Equal(0, db.FromSql("SELECT COUNT(*) FROM mci_ai_gpu_slot WHERE Id=@id").AddInParameter("id", slotId).ToScalar<long>());
            Assert.Equal(0, db.FromSql("SELECT COUNT(*) FROM mci_background_task WHERE Id=@id").AddInParameter("id", taskId).ToScalar<long>());
            Directory.Delete(graphRoot, true);
            OsClientExtend.ClientList.TryRemove(tenant, out _);
        }
    }

    [Theory(Skip = "Requires explicitly selected existing API dependencies", SkipUnless = nameof(HasSettings))]
    [InlineData(false)]
    [InlineData(true)]
    public async Task QueueWinnerCommitsNativeOutboxBeforeControlCanObserveTheSameTwoLocks(bool exclusive)
    {
        var settingsPath = Path.GetFullPath(Environment.GetEnvironmentVariable("MICROI_EXCLUSIVE_POOL_TEST_SETTINGS")!);
        var environment = File.ReadAllText(Path.Combine(Path.GetDirectoryName(settingsPath)!, ".microi-local")).Trim();
        Assert.Matches(@"\A[A-Za-z0-9_-]+\z", environment);
        Assert.Equal(Path.GetFullPath(Path.Combine(Path.GetDirectoryName(settingsPath)!, "appsettings." + environment + ".json")),
            settingsPath, ignoreCase: true);
        var settings = JObject.Parse(File.ReadAllText(settingsPath))["AppSettings"]!;
        using var isolatedConnections = Database.BeginIsolatedConnections();
        var db = MicroiORMExtensions.CreateDbSession(settings.Value<string>("OsClientDbConn")!, DatabaseType.MySql);
        var tenant = "queue-winner-" + Guid.NewGuid().ToString("N");
        var resource = "queue-winner-fixture-" + Guid.NewGuid().ToString("N");
        var slot = Guid.NewGuid().ToString("N");
        var user = new JObject { ["Id"] = Guid.NewGuid().ToString("N"), ["Name"] = "Queue fence fixture" };
        var business = Guid.NewGuid().ToString("N");
        var idempotency = "ai-local:" + AiLocalMediaBackgroundTaskService.Hash(tenant + "\n" + user.Value<string>("Id") + "\n" + business);
        var profile = SaasLocalMediaProfileConfigurationTests.Profile("image-fixture", true).ToObject<LocalMediaProfile>()!;
        var config = new AiLocalMediaConfiguration
        {
            Enabled = true, OsClient = tenant, CoordinatorTenant = tenant, ResourceId = resource,
            Endpoint = "http://unused-fixture.invalid/", WorkflowRoot = Path.GetFullPath(Path.GetTempPath()),
            AdmissionApiEngine = "fixture-hook", Profiles = [profile], ExecutionProfileKey = profile.Key,
            ExecutionProfileHash = AiLocalMediaBackgroundTaskService.Hash(JObject.FromObject(profile).ToString(Formatting.None))
        };
        var managedBefore = JObject.FromObject(config);
        if (exclusive)
        {
            config.SchemaVersion = 2;
            config.RoutingPolicy = AiLocalMediaRouting.HybridPolicy;
            config.Pool = LocalMediaPoolPolicyTests.Policy();
            config.Pool.ImageConcurrency = 1;
            config.Pool.Approvals.RemoveAll(item => item.ProfileKey == profile.Key);
            managedBefore = JObject.FromObject(config);
            var approvedVideo = SaasLocalMediaProfileConfigurationTests.Profile("video-fixture", true);
            approvedVideo["Kind"] = "video";
            managedBefore["Profiles"] = new JArray(JObject.FromObject(profile), approvedVideo);
            config.ExecutionMode = AiLocalMediaRouting.ExclusiveMode;
        }
        Assert.False(OsClientExtend.ClientList.ContainsKey(tenant));
        OsClientExtend.ClientList[tenant] = new OsClientSecret
        { OsClient = tenant, Db = db, DbRead = db, OsClientModel = new JObject { ["DbType"] = "MySql" } };
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var controlAttempted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var controlLocked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var resume = new ManualResetEventSlim(false);
        var taskId = "";
        var afterCommit = 0;
        var ownsSlot = false;
        Task<DosResult>? writer = null;
        Task? control = null;
        try
        {
            Assert.Equal(0, db.FromSql("SELECT COUNT(*) FROM mci_ai_gpu_slot WHERE ResourceId=@r OR Id=@id")
                .AddInParameter("r", resource).AddInParameter("id", slot).ToScalar<long>());
            Assert.Equal(0, db.FromSql("SELECT COUNT(*) FROM mci_background_task WHERE OsClient=@t AND IdempotencyKey=@k")
                .AddInParameter("t", tenant).AddInParameter("k", idempotency).ToScalar<long>());
            ownsSlot = true;
            db.FromSql("INSERT INTO mci_ai_gpu_slot(Id,ResourceId,State,TaskKey,ResultJson,IsDeleted) VALUES(@id,@r,@state,@key,@policy,0)")
                .AddInParameter("id", slot).AddInParameter("r", resource)
                .AddInParameter("state", exclusive ? "PoolV2" : "Idle")
                .AddInParameter("key", exclusive ? AiLocalMediaPoolStore.GateKey(resource) : null)
                .AddInParameter("policy", exclusive ? JObject.FromObject(config.Pool).ToString(Formatting.None) : null)
                .ExecuteNonQuery();
            writer = Task.Run(() => AiLocalMediaQueuePersistenceFence.Execute(config, transaction =>
            {
                var result = AiLocalMediaBackgroundTaskService.Queue(tenant, user, business, new string('a', 64),
                    JObject.FromObject(new LocalMediaRequest { WorkflowKey = profile.Key, Prompt = "isolated",
                        Width = profile.Width, Height = profile.Height, Frames = profile.Frames }),
                    JObject.FromObject(profile), AiLocalMediaTaskRuntime.FreezeRuntime(config), transaction);
                Assert.Equal(2, result.Code);
                taskId = JObject.FromObject(result.Data).Value<string>("TaskId")!;
                // 与生产完全相同的原生入库路径，仅在提交前把本夹具行绑定不可调度的运行范围。
                transaction.FromSql("UPDATE mci_background_task SET RuntimeOsClientType=@type,RuntimeOsClientNetwork='TestOnly' "
                    + "WHERE Id=@id AND OsClient=@tenant")
                    .AddInParameter("type", "queue-winner-" + Guid.NewGuid().ToString("N"))
                    .AddInParameter("id", taskId).AddInParameter("tenant", tenant).ExecuteNonQuery();
                transaction.RegisterAfterCommit(() => Interlocked.Increment(ref afterCommit));
                entered.TrySetResult();
                Assert.True(resume.Wait(TimeSpan.FromSeconds(15)));
                return result;
            }, db, transaction => { LockSaas(transaction, settings); return config; }));
            await entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
            Assert.Equal(0, afterCommit);
            Assert.True(db.FromSql("SELECT COUNT(*) FROM mci_background_task WHERE Id=@id")
                .AddInParameter("id", taskId).ToScalar<long>() == 0, "another connection cannot see the uncommitted native outbox");
            control = Task.Run(() =>
            {
                using var transaction = db.BeginTransaction();
                controlAttempted.TrySetResult();
                LockSaas(transaction, settings);
                transaction.FromSql("SELECT ResourceId FROM mci_ai_gpu_slot WHERE ResourceId=@r FOR UPDATE")
                    .AddInParameter("r", resource).ToScalar<string>();
                controlLocked.TrySetResult();
                var count = transaction.FromSql("SELECT COUNT(*) FROM mci_background_task WHERE Id=@id AND Status='Pending'")
                    .AddInParameter("id", taskId).ToScalar<long>();
                Assert.Equal(1, count);
                var next = JObject.FromObject(config);
                if (exclusive)
                {
                    var changed = V8McpLogic.ApplyLocalMediaPatch(new JObject
                        { ["AiLocalMediaRuntime"] = managedBefore.ToString(Formatting.None) },
                        new JObject { ["poolLimits"] = new JObject { ["ImageConcurrency"] = 2, ["VideoConcurrency"] = 2 } }, tenant);
                    next = JObject.Parse(changed.Value<string>("AiLocalMediaRuntime")!);
                    Assert.NotEqual(config.Pool.PolicyRevision, next["Pool"]!.Value<string>("PolicyRevision"));
                }
                else
                {
                    next["SchemaVersion"] = 2; next["RoutingPolicy"] = AiLocalMediaRouting.HybridPolicy;
                }
                Assert.Throws<InvalidOperationException>(() => V8McpLogic.ValidateLocalMediaPoolTransition(
                    JObject.FromObject(config), next, new JObject { ["ActiveClaims"] = 0,
                        ["PoolPendingOrRunning"] = 0, ["LegacyPendingOrRunning"] = count, ["ClaimSchemaReady"] = true }));
                transaction.Rollback(); // 只读锁配置行，绝不修改实际SaaS配置。
            });
            await controlAttempted.Task.WaitAsync(TimeSpan.FromSeconds(10));
            await Assert.ThrowsAsync<TimeoutException>(() => controlLocked.Task.WaitAsync(TimeSpan.FromMilliseconds(200)));
            resume.Set();
            Assert.Equal(2, (await writer).Code);
            await control;
            Assert.Equal(1, afterCommit);
        }
        finally
        {
            resume.Set();
            if (writer != null) { try { await writer.WaitAsync(TimeSpan.FromSeconds(15)); } catch { Assert.True(writer.IsCompleted); } }
            if (control != null) { try { await control.WaitAsync(TimeSpan.FromSeconds(15)); } catch { Assert.True(control.IsCompleted); } }
            db.FromSql("DELETE FROM mci_background_task WHERE OsClient=@t AND IdempotencyKey=@k")
                .AddInParameter("t", tenant).AddInParameter("k", idempotency).ExecuteNonQuery();
            if (ownsSlot) db.FromSql("DELETE FROM mci_ai_gpu_slot WHERE Id=@id AND ResourceId=@r")
                .AddInParameter("id", slot).AddInParameter("r", resource).ExecuteNonQuery();
            Assert.Equal(0, db.FromSql("SELECT COUNT(*) FROM mci_background_task WHERE OsClient=@t AND IdempotencyKey=@k")
                .AddInParameter("t", tenant).AddInParameter("k", idempotency).ToScalar<long>());
            Assert.Equal(0, db.FromSql("SELECT COUNT(*) FROM mci_ai_gpu_slot WHERE Id=@id").AddInParameter("id", slot).ToScalar<long>());
            OsClientExtend.ClientList.TryRemove(tenant, out _);
        }
    }

    private static void LockSaas(DbTrans transaction, JToken settings)
    {
        // 授权只读锁真实精确主配置行，绝不修改它；模式漂移由受控读取夹具表达。
        var rows = transaction.FromSql("SELECT Id FROM sys_osclients WHERE OsClient=@tenant AND OsClientType=@type "
            + "AND OsClientNetwork=@network AND IsEnable=1 AND (IsDeleted=0 OR IsDeleted IS NULL) LIMIT 2 FOR UPDATE")
            .AddInParameter("tenant", settings.Value<string>("OsClient"))
            .AddInParameter("type", settings.Value<string>("OsClientType"))
            .AddInParameter("network", settings.Value<string>("OsClientNetwork")).ToList<dynamic>();
        Assert.Single(rows);
    }

    private sealed class PausedReadiness : HttpMessageHandler
    {
        internal readonly TaskCompletionSource Entered = new(TaskCreationOptions.RunContinuationsAsynchronously);
        internal readonly TaskCompletionSource Resume = new(TaskCreationOptions.RunContinuationsAsynchronously);
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.EndsWith("/object_info/CheckpointLoaderSimple", request.RequestUri!.AbsolutePath);
            Entered.TrySetResult();
            await Resume.Task.WaitAsync(cancellationToken);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("""
                {"CheckpointLoaderSimple":{"input":{"required":{"ckpt_name":[["fixture.safetensors"]]}}}}
                """, Encoding.UTF8, "application/json") };
        }
    }
}
