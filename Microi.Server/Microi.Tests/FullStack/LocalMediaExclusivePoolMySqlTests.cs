using Dos.ORM;
using Microi.net;
using Microi.Tests.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.FullStack;

/// <summary>运行真正 Store 的 MySQL 行锁；仅使用既有依赖中随机自有资源行，不建库、不触发媒体。</summary>
[Collection("TenantContextGlobal")]
[Trait("Category", "FullStack")]
public sealed class LocalMediaExclusivePoolMySqlTests
{
    public static bool HasSettings => !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("MICROI_EXCLUSIVE_POOL_TEST_SETTINGS"));

    [Fact(Skip = "Requires explicitly selected existing local API dependencies", SkipUnless = nameof(HasSettings))]
    public async Task SamePhysicalGateEnforcesDrainFairnessUnknownTakeoverAndBidirectionalRaces()
    {
        var path = Path.GetFullPath(Environment.GetEnvironmentVariable("MICROI_EXCLUSIVE_POOL_TEST_SETTINGS")!);
        var api = Path.GetDirectoryName(path)!;
        var environment = File.ReadAllText(Path.Combine(api, ".microi-local")).Trim();
        Assert.Matches(@"\A[A-Za-z0-9_-]+\z", environment);
        Assert.Equal(Path.GetFullPath(Path.Combine(api, "appsettings." + environment + ".json")), path, ignoreCase: true);
        var settings = JObject.Parse(File.ReadAllText(path))["AppSettings"]!;
        var tenant = settings.Value<string>("OsClient")!;
        Assert.False(string.IsNullOrWhiteSpace(tenant));
        // 只改变本测试进程连接的池化选择；每个语句/事务物理关闭，不重置其它服务的共享连接池。
        using var isolatedConnections = Database.BeginIsolatedConnections();
        var database = MicroiORMExtensions.CreateDbSession(settings.Value<string>("OsClientDbConn")!, DatabaseType.MySql);
        foreach (var (table, fields) in new[]
        {
            ("mci_ai_gpu_slot", new[] { "Id", "ResourceId", "State", "TaskKey", "Fence", "PromptId", "ResultJson", "CreateTime", "UpdateTime", "IsDeleted" }),
            ("mci_ai_gpu_claim", new[] { "Id", "ResourceId", "WorkerId", "WorkerInstanceId", "TaskKey", "BackgroundTaskId", "Fence", "PromptId",
                "State", "Kind", "ProfileKey", "ReservedVramMiB", "ReservedRamBytes", "MeasuredImageConcurrency", "MeasuredVideoConcurrency",
                "RuntimeFingerprint", "ProfileHash", "PolicyRevision", "ResultJson", "CreateTime", "UpdateTime", "IsDeleted" }),
            ("mci_ai_local_media_receipt", new[] { "Id", "TaskKey", "ResultJson", "CreateTime" }),
            ("mci_background_task", new[] { "Id", "OsClient", "ApiEngineKey", "Status", "CancelRequested", "IsDeleted", "CreateTime",
                "RuntimeOsClientType", "RuntimeOsClientNetwork" })
        })
        {
            var columns = database.FromSql("SELECT COLUMN_NAME AS Name FROM information_schema.COLUMNS "
                + "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=@table").AddInParameter("table", table).ToList<dynamic>()
                .Select(row => JObject.FromObject((object)row).Value<string>("Name")).ToHashSet(StringComparer.OrdinalIgnoreCase);
            Assert.All(fields, field => Assert.True(columns.Contains(field), "Existing fixture table contract missing: " + table + "." + field));
        }
        Assert.True(database.FromSql("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() "
            + "AND TABLE_NAME='mci_ai_gpu_slot' AND COLUMN_NAME='ResourceId' AND NON_UNIQUE=0").ToScalar<long>() > 0);
        Assert.True(database.FromSql("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() "
            + "AND TABLE_NAME='mci_ai_gpu_claim' AND COLUMN_NAME='TaskKey' AND NON_UNIQUE=0").ToScalar<long>() > 0);
        var resource = "exclusive-fixture-" + Guid.NewGuid().ToString("N");
        var taskKeys = new HashSet<string>();
        var backgroundIds = new HashSet<string>();
        var policy = LocalMediaPoolPolicyTests.Policy();
        var poolConfig = new AiLocalMediaConfiguration
        {
            SchemaVersion = 2, RoutingPolicy = AiLocalMediaRouting.HybridPolicy,
            OsClient = tenant, CoordinatorTenant = tenant, ResourceId = resource, Endpoint = policy.Workers[0].Endpoint,
            AdmissionApiEngine = "fixture-hook", WorkflowRoot = Path.GetFullPath(Path.GetTempPath()),
            Pool = policy, Worker = policy.Workers[0], Approval = policy.Approvals[0],
            ExecutionProfileKey = policy.Approvals[0].ProfileKey, ExecutionProfileHash = new string('a', 64)
        };
        var exclusiveConfig = new AiLocalMediaConfiguration
        {
            SchemaVersion = 2, RoutingPolicy = AiLocalMediaRouting.HybridPolicy, ExecutionMode = AiLocalMediaRouting.ExclusiveMode,
            OsClient = tenant, CoordinatorTenant = tenant, ResourceId = resource, Endpoint = "http://legacy-fixture.invalid/",
            AdmissionApiEngine = "fixture-hook", WorkflowRoot = Path.GetFullPath(Path.GetTempPath()),
            Pool = policy, ExecutionProfileKey = "speech-original", ExecutionProfileHash = new string('c', 64)
        };
        var pool = new AiLocalMediaPoolStore(poolConfig, database);
        var exclusive = new AiLocalMediaExclusivePoolStore(exclusiveConfig, database);
        var slotId = Guid.NewGuid().ToString("N");
        var ownsResource = false;
        void Reset()
        {
            database.FromSql("DELETE FROM mci_ai_gpu_claim WHERE ResourceId=@r").AddInParameter("r", resource).ExecuteNonQuery();
            database.FromSql("UPDATE mci_ai_gpu_slot SET State='PoolV2',PromptId=NULL,Fence=1 WHERE ResourceId=@r")
                .AddInParameter("r", resource).ExecuteNonQuery();
            poolConfig.Observation = LocalMediaPoolPolicyTests.Observation(policy, DateTime.UtcNow);
        }
        (string Key, string Prompt) Identity()
        {
            var task = Guid.NewGuid().ToString("N");
            var key = AiLocalMediaBackgroundTaskService.Hash(resource + "\n" + task);
            taskKeys.Add(key); return (key, Guid.ParseExact(task, "N").ToString("D"));
        }
        string State(string key) => database.FromSql("SELECT State FROM mci_ai_gpu_claim WHERE TaskKey=@t")
            .AddInParameter("t", key).ToScalar<string>();
        void FinishPool(string key, long fence)
        {
            Assert.True(pool.Transition(key, fence, "Submitted", "Finalizing", "{}"));
            pool.SaveReceipt(key, "{}"); Assert.True(pool.Release(key, fence, "Finalizing"));
        }
        try
        {
            Assert.Equal(0, database.FromSql("SELECT COUNT(*) FROM mci_ai_gpu_slot WHERE ResourceId=@r")
                .AddInParameter("r", resource).ToScalar<long>());
            Assert.Equal(0, database.FromSql("SELECT COUNT(*) FROM mci_ai_gpu_claim WHERE ResourceId=@r")
                .AddInParameter("r", resource).ToScalar<long>());
            ownsResource = true; // 已确认随机身份无原行；未知INSERT结果也必须进入精确回读/清理。
            database.FromSql("INSERT INTO mci_ai_gpu_slot(Id,ResourceId,State,TaskKey,Fence,ResultJson,CreateTime,UpdateTime,IsDeleted) "
                + "VALUES(@id,@r,'PoolV2',@key,1,@policy,UTC_TIMESTAMP(),UTC_TIMESTAMP(),0)")
                .AddInParameter("id", slotId).AddInParameter("r", resource)
                .AddInParameter("key", AiLocalMediaPoolStore.GateKey(resource))
                .AddInParameter("policy", JObject.FromObject(policy).ToString(Formatting.None)).ExecuteNonQuery();
            Reset();

            // 实际 pool 原单已提交后，独占只登记意图。新的 pool 被挡住，原单仍能升 Fence 接管。
            var first = Identity(); var speech = Identity(); var next = Identity();
            Assert.NotNull(pool.Acquire(first.Key, first.Prompt, 1));
            Assert.True(pool.Transition(first.Key, 1, "Preparing", "Submitted"));
            Assert.Null(exclusive.Acquire(speech.Key, speech.Prompt, 1));
            Assert.Equal("DrainingMediaPool", exclusive.WaitReason);
            Assert.Null(new AiLocalMediaPoolStore(poolConfig, database).Acquire(next.Key, next.Prompt, 1));
            var lateStrict = JObject.FromObject(poolConfig).ToObject<AiLocalMediaConfiguration>()!;
            lateStrict.RoutingPolicy = null; lateStrict.Worker = policy.Workers[1];
            lateStrict.Endpoint = lateStrict.Worker.Endpoint;
            lateStrict.ExecutionProfileKey = poolConfig.ExecutionProfileKey;
            lateStrict.ExecutionProfileHash = poolConfig.ExecutionProfileHash;
            lateStrict.Observation = LocalMediaPoolPolicyTests.Observation(policy, DateTime.UtcNow);
            Assert.Null(new AiLocalMediaPoolStore(lateStrict, database).Acquire(next.Key, next.Prompt, 1));
            Assert.NotNull(pool.Acquire(first.Key, first.Prompt, 2));
            FinishPool(first.Key, 2);
            Assert.NotNull(exclusive.Acquire(speech.Key, speech.Prompt, 1));
            Assert.True(exclusive.ValidatePreparing(speech.Key, 1));

            // Unknown 不因时间、取消或另一个节点接管而释放；禁止新原生任务号重新投递。
            Assert.True(exclusive.Transition(speech.Key, 1, "Preparing", "Submitted"));
            Assert.True(exclusive.Transition(speech.Key, 1, "Submitted", "Unknown"));
            Assert.False(exclusive.Release(speech.Key, 1, "Unknown"));
            var recovered = new AiLocalMediaExclusivePoolStore(exclusiveConfig, database);
            Assert.Equal("Unknown", recovered.Acquire(speech.Key, speech.Prompt, 2)!.State);
            Assert.Null(new AiLocalMediaPoolStore(poolConfig, database).Acquire(next.Key, next.Prompt, 1));
            Assert.True(recovered.Transition(speech.Key, 2, "Unknown", "Finalizing", "{\"done\":true}"));
            Assert.False(recovered.Release(speech.Key, 2, "Finalizing"), "a missing permanent receipt cannot free the device");
            recovered.SaveReceipt(speech.Key, "{\"done\":true}");
            Assert.True(recovered.Release(speech.Key, 2, "Finalizing"));
            Assert.Equal("Released", State(speech.Key));

            // 一个独占完成后给已在等待的池任务领取机会；第一次成功领取清公平标记。
            var waitingTask = Guid.NewGuid().ToString("N");
            Assert.Equal(0, database.FromSql("SELECT COUNT(*) FROM mci_background_task WHERE Id=@id")
                .AddInParameter("id", waitingTask).ToScalar<long>());
            backgroundIds.Add(waitingTask);
            database.FromSql("INSERT INTO mci_background_task(Id,OsClient,ApiEngineKey,Status,CancelRequested,IsDeleted,CreateTime,RuntimeOsClientType,RuntimeOsClientNetwork) "
                + "VALUES(@id,@tenant,@worker,'Pending',0,0,UTC_TIMESTAMP(),@fixture,'TestOnly')")
                .AddInParameter("id", waitingTask).AddInParameter("tenant", tenant)
                .AddInParameter("fixture", "exclusive-" + Guid.NewGuid().ToString("N"))
                .AddInParameter("worker", AiLocalMediaBackgroundTaskService.ImageWorker1).ExecuteNonQuery();
            var secondSpeech = Identity();
            Assert.Null(new AiLocalMediaExclusivePoolStore(exclusiveConfig, database).Acquire(secondSpeech.Key, secondSpeech.Prompt, 1));
            poolConfig.Observation = LocalMediaPoolPolicyTests.Observation(policy, DateTime.UtcNow);
            Assert.NotNull(new AiLocalMediaPoolStore(poolConfig, database).Acquire(next.Key, next.Prompt, 1));
            Assert.Null(database.FromSql("SELECT PromptId FROM mci_ai_gpu_slot WHERE ResourceId=@r").AddInParameter("r", resource).ToScalar<string>());

            // 无真实占用的让路标记有界；即使池待单不可运行，也不能让后续配音永久饥饿。
            Reset();
            database.FromSql("UPDATE mci_ai_gpu_slot SET PromptId=@yield,UpdateTime=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 60 SECOND) WHERE ResourceId=@r")
                .AddInParameter("yield", AiLocalMediaExclusivePoolStore.YieldPromptId).AddInParameter("r", resource).ExecuteNonQuery();
            Assert.NotNull(new AiLocalMediaExclusivePoolStore(exclusiveConfig, database).Acquire(secondSpeech.Key, secondSpeech.Prompt, 1));

            // 真实双节点并发争同资源。每轮只可能一方领取；另一方无claim或仅留下排空意图。
            for (var iteration = 0; iteration < 8; iteration++)
            {
                Reset();
                var poolId = Identity(); var exclusiveId = Identity();
                var left = new AiLocalMediaPoolStore(poolConfig, database);
                var right = new AiLocalMediaExclusivePoolStore(exclusiveConfig, database);
                using var start = new ManualResetEventSlim(false);
                var one = Task.Run(() => { start.Wait(); return left.Acquire(poolId.Key, poolId.Prompt, 1); });
                var two = Task.Run(() => { start.Wait(); return right.Acquire(exclusiveId.Key, exclusiveId.Prompt, 1); });
                start.Set();
                var results = await Task.WhenAll(one, two);
                Assert.Single(results.Where(value => value != null));
                Assert.Equal(1, database.FromSql("SELECT COUNT(*) FROM mci_ai_gpu_claim WHERE ResourceId=@r AND "
                    + AiLocalMediaPoolStore.ActivePredicate).AddInParameter("r", resource).ToScalar<long>());
            }

            // 没有claim、明确取消的等待意图可以清理；不会凭超时回收原已提交任务。
            Reset();
            var canceled = Guid.NewGuid().ToString("N");
            Assert.Equal(0, database.FromSql("SELECT COUNT(*) FROM mci_background_task WHERE Id=@id")
                .AddInParameter("id", canceled).ToScalar<long>());
            backgroundIds.Add(canceled);
            database.FromSql("INSERT INTO mci_background_task(Id,OsClient,ApiEngineKey,Status,CancelRequested,IsDeleted,CreateTime) "
                + "VALUES(@id,@tenant,@worker,'Canceled',1,0,UTC_TIMESTAMP())")
                .AddInParameter("id", canceled).AddInParameter("tenant", tenant)
                .AddInParameter("worker", AiLocalMediaBackgroundTaskService.WorkerApiEngineKey).ExecuteNonQuery();
            database.FromSql("UPDATE mci_ai_gpu_slot SET PromptId=@p,Fence=1 WHERE ResourceId=@r")
                .AddInParameter("p", Guid.Parse(canceled).ToString("D")).AddInParameter("r", resource).ExecuteNonQuery();
            var afterCancel = Identity();
            Assert.NotNull(new AiLocalMediaPoolStore(poolConfig, database).Acquire(afterCancel.Key, afterCancel.Prompt, 1));
        }
        finally
        {
            // 每个键都在本夹具生成，既有共享表/租户/服务不属于本测试，禁止DROP或按广义前缀清理。
            if (ownsResource)
            {
                database.FromSql("DELETE FROM mci_ai_gpu_claim WHERE ResourceId=@r").AddInParameter("r", resource).ExecuteNonQuery();
                database.FromSql("DELETE FROM mci_ai_gpu_slot WHERE ResourceId=@r AND Id=@id")
                    .AddInParameter("r", resource).AddInParameter("id", slotId).ExecuteNonQuery();
            }
            foreach (var key in taskKeys)
                database.FromSql("DELETE FROM mci_ai_local_media_receipt WHERE TaskKey=@t").AddInParameter("t", key).ExecuteNonQuery();
            foreach (var id in backgroundIds)
                database.FromSql("DELETE FROM mci_background_task WHERE Id=@id AND OsClient=@tenant")
                    .AddInParameter("id", id).AddInParameter("tenant", tenant).ExecuteNonQuery();
            if (ownsResource)
            {
                var independent = MicroiORMExtensions.CreateDbSession(settings.Value<string>("OsClientDbConn")!, DatabaseType.MySql);
                Assert.Equal(0, independent.FromSql("SELECT COUNT(*) FROM mci_ai_gpu_slot WHERE ResourceId=@r")
                    .AddInParameter("r", resource).ToScalar<long>());
                Assert.Equal(0, independent.FromSql("SELECT COUNT(*) FROM mci_ai_gpu_claim WHERE ResourceId=@r")
                    .AddInParameter("r", resource).ToScalar<long>());
                foreach (var key in taskKeys)
                    Assert.Equal(0, independent.FromSql("SELECT COUNT(*) FROM mci_ai_local_media_receipt WHERE TaskKey=@key")
                        .AddInParameter("key", key).ToScalar<long>());
                foreach (var id in backgroundIds)
                    Assert.Equal(0, independent.FromSql("SELECT COUNT(*) FROM mci_background_task WHERE Id=@id AND OsClient=@tenant")
                        .AddInParameter("id", id).AddInParameter("tenant", tenant).ToScalar<long>());
            }
        }
    }
}
