using System.Collections.Concurrent;
using System.Collections.Specialized;
using System.Reflection;
using Microi.net;
using MySql.Data.MySqlClient;
using Quartz;
using Quartz.Impl;
using Quartz.Impl.AdoJobStore;
using Quartz.Impl.AdoJobStore.Common;
using Quartz.Simpl;
using Quartz.Spi;
using Quartz.Util;

namespace Microi.Tests.Common;

/// <summary>两个真实 ADO JobStore 共享一次性 MySQL；不连接用户租户，不启动生产调度。</summary>
[Collection("TenantContextGlobal")]
[Trait("Category", "FullStack")]
public class MicroiTaskSchedulingSharedStoreTests
{
    [Fact]
    public async Task CronCompletionSharesCommitAndLateRetryCannotReleaseAnotherNodesExecution()
    {
        var cancellation = TestContext.Current.CancellationToken;
        var connection = Environment.GetEnvironmentVariable("MICROI_TEST_SCHEDULE_MYSQL");
        Assert.False(string.IsNullOrWhiteSpace(connection), "批量完成回归需要本任务独立的 MySQL 调度夹具。");
        await ScheduleFixtureGuard.VerifyMySqlOwnerAsync(new MySqlConnectionStringBuilder(connection));

        var scheduler = "schedule-completion-" + Guid.NewGuid().ToString("N");
        var modern = new GateStore { States = new() { ["running"] = false } };
        var old = new JobStoreTX();
        var previous = OsClientExtend.ClientList;
        OsClientExtend.ClientList = new ConcurrentDictionary<string, OsClientSecret>() { ["running"] = new() };
        try
        {
            var signals = await Initialize(modern, connection!, scheduler, "current", typeof(MicroiTenantMySqlDelegate));
            await Initialize(old, connection!, scheduler, "previous", typeof(MySQLDelegate));
            var start = DateTimeOffset.UtcNow.AddSeconds(-2);
            var group = MicroiQuartzScheduledTask.GetTenantGroup("running");
            for (var i = 0; i < 8; i++)
                await Add(modern, "running", group, start, typeof(MicroiApiEngineJob));

            var acquired = await modern.AcquireNextTriggers(DateTimeOffset.UtcNow, 8, TimeSpan.Zero, cancellation);
            Assert.Equal(8, acquired.Count);
            var fired = (await modern.TriggersFired(acquired, cancellation))
                .Select(result => Assert.IsType<TriggerFiredBundle>(result.TriggerFiredBundle)).ToArray();
            Assert.Equal(8, fired.Length);
            Assert.Empty(await old.AcquireNextTriggers(DateTimeOffset.UtcNow.AddSeconds(5), 8, TimeSpan.Zero, cancellation));

            var beforeCompletion = signals.SchedulingChanges;
            // Quartz 的实际 JobRunShell 使用不可取消的完成通知。业务执行本身由此测试跳过。
            await Task.WhenAll(fired.Select(bundle =>
                modern.TriggeredJobComplete(bundle.Trigger, bundle.JobDetail, SchedulerInstruction.NoInstruction)));
            Assert.InRange(signals.SchedulingChanges - beforeCompletion, 1, 3);
            foreach (var bundle in fired)
                Assert.Equal(TriggerState.Normal, await old.GetTriggerState(bundle.Trigger.Key, cancellation));

            var next = Assert.Single(await old.AcquireNextTriggers(DateTimeOffset.UtcNow.AddSeconds(5), 1, TimeSpan.Zero, cancellation));
            var oldNode = Assert.IsType<TriggerFiredBundle>(
                Assert.Single(await old.TriggersFired(new[] { next }, cancellation)).TriggerFiredBundle);
            var previousRun = Assert.Single(fired, bundle => bundle.Trigger.Key.Equals(next.Key));
            Assert.NotEqual(previousRun.Trigger.FireInstanceId, oldNode.Trigger.FireInstanceId);
            await modern.TriggeredJobComplete(previousRun.Trigger, previousRun.JobDetail, SchedulerInstruction.NoInstruction);
            Assert.Equal(TriggerState.Blocked, await old.GetTriggerState(next.Key, cancellation));
            await old.TriggeredJobComplete(oldNode.Trigger, oldNode.JobDetail, SchedulerInstruction.NoInstruction, cancellation);
            Assert.Equal(TriggerState.Normal, await modern.GetTriggerState(next.Key, cancellation));
        }
        finally
        {
            await modern.ClearAllSchedulingData(cancellation);
            await modern.Shutdown(cancellation);
            await old.Shutdown(cancellation);
            OsClientExtend.ClientList = previous;
        }
    }

    [Fact]
    public async Task IdleQuartzPollReadsNoTenantSettingsAndNewDueWorkIsClaimedOnTheNextPoll()
    {
        var cancellation = TestContext.Current.CancellationToken;
        var connection = Environment.GetEnvironmentVariable("MICROI_TEST_SCHEDULE_MYSQL");
        Assert.False(string.IsNullOrWhiteSpace(connection), "空闲领取回归需要本任务独立的 MySQL 调度夹具。");
        await ScheduleFixtureGuard.VerifyMySqlOwnerAsync(new MySqlConnectionStringBuilder(connection));

        var scheduler = "schedule-idle-" + Guid.NewGuid().ToString("N");
        var modern = new GateStore { States = new() { ["running"] = false } };
        var legacy = new JobStoreTX();
        try
        {
            await Initialize(modern, connection!, scheduler, "new", typeof(MicroiTenantMySqlDelegate));
            await Initialize(legacy, connection!, scheduler, "old", typeof(MySQLDelegate));
            var time = DateTimeOffset.UtcNow;
            var group = MicroiQuartzScheduledTask.GetTenantGroup("running");
            await Add(legacy, "running", group, time.AddMinutes(5));

            for (var i = 0; i < 3; i++)
                Assert.Empty(await modern.AcquireNextTriggers(time, 8, TimeSpan.Zero, cancellation));
            Assert.Equal(0, modern.SettingsReads);

            // 模拟其它节点插入一个到期作业且没有发送本地 Signal。
            var due = await Add(legacy, "running", group, time.AddSeconds(-2));
            var claim = Assert.Single(await modern.AcquireNextTriggers(time, 8, TimeSpan.Zero, cancellation));
            Assert.Equal(due, claim.Key);
            Assert.Equal(1, modern.SettingsReads);
            Assert.Empty(await legacy.AcquireNextTriggers(time, 8, TimeSpan.Zero, cancellation));

            var simultaneous = new HashSet<TriggerKey>();
            for (var i = 0; i < 24; i++)
                simultaneous.Add(await Add(legacy, "running", group, time.AddSeconds(-2)));
            for (var i = 0; i < 3; i++)
            {
                var batch = await modern.AcquireNextTriggers(time, 8, TimeSpan.Zero, cancellation);
                Assert.Equal(8, batch.Count);
                Assert.All(batch, trigger => Assert.True(simultaneous.Remove(trigger.Key)));
            }
            Assert.Empty(simultaneous);
            Assert.Empty(await legacy.AcquireNextTriggers(time, 8, TimeSpan.Zero, cancellation));
        }
        finally
        {
            await modern.ClearAllSchedulingData(cancellation);
            await modern.Shutdown(cancellation);
            await legacy.Shutdown(cancellation);
        }
    }

    [Fact]
    public async Task SharedQuartz_BatchesDueTriggersWithoutDuplicateClaimsOrEarlyFiring()
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        var connection = Environment.GetEnvironmentVariable("MICROI_TEST_SCHEDULE_MYSQL");
        Assert.False(string.IsNullOrWhiteSpace(connection), "批量领取回归需要本任务独立的 MySQL 调度夹具。");
        await ScheduleFixtureGuard.VerifyMySqlOwnerAsync(new MySqlConnectionStringBuilder(connection));

        var previousTenants = OsClientExtend.ClientList;
        OsClientExtend.ClientList = new ConcurrentDictionary<string, OsClientSecret>();
        OsClientExtend.ClientList["running"] = new OsClientSecret();
        var schedulerName = "schedule-production-batch-" + Guid.NewGuid().ToString("N");
        var probeId = Guid.NewGuid().ToString("N");
        var receipts = new ConcurrentQueue<CronReceipt>();
        Assert.True(CronProbe.Receipts.TryAdd(probeId, receipts));
        IScheduler? first = null;
        IScheduler? second = null;
        try
        {
            first = await CreateScheduler(connection!, schedulerName, "batch", cancellationToken, useBatching: true);
            second = await CreateScheduler(connection!, schedulerName, "legacy", cancellationToken);
            var fireAt = DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 7);
            var group = MicroiQuartzScheduledTask.GetTenantGroup("running");
            for (var index = 0; index < 16; index++)
            {
                var jobName = $"{probeId}-{index}";
                var job = JobBuilder.Create<CronProbe>().WithIdentity(jobName, group)
                    .UsingJobData(MicroiJobConst.OsClient, "running").UsingJobData("ProbeId", probeId).Build();
                var nextFireAt = index < 15 ? fireAt : fireAt.AddSeconds(2);
                var trigger = TriggerBuilder.Create().WithIdentity(jobName, group).ForJob(job)
                    .StartAt(nextFireAt).WithSimpleSchedule(schedule => schedule.WithRepeatCount(0)).Build();
                await first.ScheduleJob(job, trigger, cancellationToken);
            }
            await first.Start(cancellationToken);
            await second.Start(cancellationToken);
            await WaitForExecutionsAsync(receipts, 16, cancellationToken);
            // 保持旧、新调度器并存到后一个触发窗口，使重复领取也能被观察到。
            await Task.Delay(TimeSpan.FromSeconds(2), cancellationToken);
            Assert.Equal(16, receipts.Count);
            Assert.Equal(16, receipts.Select(receipt => receipt.JobName).Distinct().Count());
            Assert.All(receipts, receipt => Assert.True(receipt.ExecutedAt >= receipt.ScheduledAt));
            Assert.Equal(15, receipts.Count(receipt => receipt.ScheduledAt == fireAt));
            Assert.Single(receipts, receipt => receipt.ScheduledAt == fireAt.AddSeconds(2));
            Assert.InRange(CronGateStore.LargestClaim, 2, 8);
        }
        finally
        {
            foreach (var scheduler in new[] { second, first })
                if (scheduler is { IsShutdown: false })
                    await scheduler.Shutdown(waitForJobsToComplete: true);
            CronGateStore.ResetLargestClaim();
            CronProbe.Receipts.TryRemove(probeId, out _);
            OsClientExtend.ClientList = previousTenants;
        }
    }

    [Fact]
    public async Task SharedQuartz_CronExecutesOncePerSlotAndSurvivesSchedulerRestart()
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        var connection = Environment.GetEnvironmentVariable("MICROI_TEST_SCHEDULE_MYSQL");
        Assert.False(string.IsNullOrWhiteSpace(connection), "Cron 执行回归需要本任务独立的 MySQL 调度夹具。");
        await ScheduleFixtureGuard.VerifyMySqlOwnerAsync(new MySqlConnectionStringBuilder(connection));

        var previousTenants = OsClientExtend.ClientList;
        OsClientExtend.ClientList = new ConcurrentDictionary<string, OsClientSecret>();
        OsClientExtend.ClientList["running"] = new OsClientSecret();
        var schedulerName = "schedule-cron-restart-" + Guid.NewGuid().ToString("N");
        var probeId = Guid.NewGuid().ToString("N");
        var receipts = new ConcurrentQueue<CronReceipt>();
        Assert.True(CronProbe.Receipts.TryAdd(probeId, receipts));

        IScheduler? first = null;
        IScheduler? second = null;
        IScheduler? restarted = null;
        try
        {
            first = await CreateScheduler(connection!, schedulerName, "first", cancellationToken);
            second = await CreateScheduler(connection!, schedulerName, "second", cancellationToken);
            var group = MicroiQuartzScheduledTask.GetTenantGroup("running");
            var job = JobBuilder.Create<CronProbe>().WithIdentity(probeId, group)
                .UsingJobData(MicroiJobConst.OsClient, "running").UsingJobData("ProbeId", probeId).Build();
            var trigger = TriggerBuilder.Create().WithIdentity(probeId, group).ForJob(job)
                .StartAt(DateTimeOffset.UtcNow.AddSeconds(3))
                .WithCronSchedule("0/1 * * * * ?", schedule => schedule.WithMisfireHandlingInstructionDoNothing())
                .Build();
            await first.ScheduleJob(job, trigger, cancellationToken);
            await first.Start(cancellationToken);
            await second.Start(cancellationToken);
            await WaitForExecutionsAsync(receipts, 2, cancellationToken);

            var firstOwner = receipts.ToArray()[0].InstanceId;
            var stopped = firstOwner == first.SchedulerInstanceId ? first : second;
            var surviving = ReferenceEquals(stopped, first) ? second : first;
            await stopped.Shutdown(waitForJobsToComplete: true, cancellationToken);
            var afterShutdown = receipts.Count;
            await WaitForExecutionsAsync(receipts, afterShutdown + 2, cancellationToken);
            Assert.All(receipts.Skip(afterShutdown), receipt => Assert.Equal(surviving.SchedulerInstanceId, receipt.InstanceId));

            restarted = await CreateScheduler(connection!, schedulerName, stopped.SchedulerInstanceId, cancellationToken);
            await restarted.Start(cancellationToken);
            var afterRestart = receipts.Count;
            await WaitForExecutionsAsync(receipts, afterRestart + 2, cancellationToken);
            var savedTrigger = await restarted.GetTrigger(trigger.Key, cancellationToken);
            Assert.NotNull(savedTrigger);
            Assert.NotNull(savedTrigger.GetPreviousFireTimeUtc());
            Assert.True(savedTrigger.GetNextFireTimeUtc() > savedTrigger.GetPreviousFireTimeUtc());
            Assert.All(receipts.GroupBy(receipt => receipt.ScheduledAt), groupReceipts => Assert.Single(groupReceipts));
        }
        finally
        {
            var cleanupScheduler = new[] { restarted, second, first }.FirstOrDefault(candidate => candidate is { IsShutdown: false });
            if (cleanupScheduler != null)
                await cleanupScheduler.DeleteJob(new JobKey(probeId, MicroiQuartzScheduledTask.GetTenantGroup("running")));
            foreach (var scheduler in new[] { restarted, second, first })
                if (scheduler is { IsShutdown: false })
                    await scheduler.Shutdown(waitForJobsToComplete: true);
            CronProbe.Receipts.TryRemove(probeId, out _);
            OsClientExtend.ClientList = previousTenants;
        }
    }

    private static async Task<IScheduler> CreateScheduler(
        string connection, string schedulerName, string instanceId, CancellationToken cancellationToken, bool useBatching = false)
    {
        var source = "fixture-" + instanceId;
        SchedulerRepository.Instance.Remove(schedulerName);
        var options = new NameValueCollection
        {
            ["quartz.scheduler.instanceName"] = schedulerName,
            ["quartz.scheduler.instanceId"] = instanceId,
            ["quartz.scheduler.idleWaitTime"] = "1000",
            ["quartz.threadPool.threadCount"] = useBatching ? "8" : "1",
            ["quartz.jobStore.type"] = typeof(CronGateStore).AssemblyQualifiedName,
            ["quartz.jobStore.driverDelegateType"] = typeof(MicroiTenantMySqlDelegate).AssemblyQualifiedName,
            ["quartz.jobStore.dataSource"] = source,
            ["quartz.jobStore.tablePrefix"] = "QRTZ_",
            ["quartz.jobStore.clustered"] = "true",
            ["quartz.jobStore.acquireTriggersWithinLock"] = "true",
            ["quartz.serializer.type"] = "json",
            [$"quartz.dataSource.{source}.provider"] = "MySql",
            [$"quartz.dataSource.{source}.connectionString"] = connection
        };
        if (useBatching)
            MicroiJobExtension.ConfigureTriggerAcquisition((key, value) => options[key] = value);
        var factory = new StdSchedulerFactory(options);
        return await factory.GetScheduler(cancellationToken);
    }

    private static async Task WaitForExecutionsAsync(
        ConcurrentQueue<CronReceipt> receipts, int count, CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(25));
        while (receipts.Count < count)
            await Task.Delay(50, timeout.Token);
    }

    [Fact]
    public async Task SharedQuartz_DisabledNewNodeLeavesOldNodeScheduleUntouched_AndSwitchIsLive()
    {
        var connection = Environment.GetEnvironmentVariable("MICROI_TEST_SCHEDULE_MYSQL");
        // 依赖隔离数据库的场景不能归入 Quick，也不能在 Full 中静默跳过。
        Assert.False(string.IsNullOrWhiteSpace(connection), "需显式配置本任务的一次性 schedule_gate MySQL，禁止使用业务数据库。");
        var builder = new MySqlConnectionStringBuilder(connection);
        await ScheduleFixtureGuard.VerifyMySqlOwnerAsync(builder);
        var previous = OsClientExtend.ClientList;
        OsClientExtend.ClientList = new ConcurrentDictionary<string, OsClientSecret>();
        OsClientExtend.ClientList["stopped"] = new OsClientSecret();
        OsClientExtend.ClientList["running"] = new OsClientSecret();
        var schedulerName = "schedule-gate-test-" + Guid.NewGuid().ToString("N");
        var modern = new GateStore { States = new() { ["stopped"] = true, ["running"] = false } };
        var legacy = new JobStoreTX();
        try
        {
            await Initialize(modern, connection!, schedulerName, "new", typeof(MicroiTenantMySqlDelegate));
            await Initialize(legacy, connection!, schedulerName, "old", typeof(MySQLDelegate));
            var keys = new List<TriggerKey>();
            foreach (var tenant in new[] { "stopped", "running" })
            foreach (var group in new[] { "default_group", MicroiQuartzScheduledTask.GetTenantGroup(tenant) })
                keys.Add(await Add(legacy, tenant, group, DateTimeOffset.UtcNow.AddSeconds(-2)));
            var before = new Dictionary<TriggerKey, DateTimeOffset?>();
            foreach (var key in keys) before[key] = (await legacy.RetrieveTrigger(key))!.GetNextFireTimeUtc();

            var newClaims = await modern.AcquireNextTriggers(DateTimeOffset.UtcNow, 10, TimeSpan.Zero);
            Assert.Equal(2, newClaims.Count);
            Assert.All(newClaims, x => Assert.StartsWith("running-", x.JobKey.Name));
            foreach (var claim in newClaims) await modern.ReleaseAcquiredTrigger(claim);
            foreach (var key in keys) Assert.Equal(before[key], (await legacy.RetrieveTrigger(key))!.GetNextFireTimeUtc());

            var oldClaims = await legacy.AcquireNextTriggers(DateTimeOffset.UtcNow, 10, TimeSpan.Zero);
            Assert.Equal(4, oldClaims.Count);
            var stopped = oldClaims.First(x => x.JobKey.Name.StartsWith("stopped-", StringComparison.Ordinal));
            var oldFire = (await legacy.TriggersFired(new[] { stopped })).Single();
            Assert.NotNull(oldFire.TriggerFiredBundle);
            Assert.Null(oldFire.Exception);
            Assert.True((await legacy.RetrieveTrigger(stopped.Key))!.GetNextFireTimeUtc() > before[stopped.Key]);
            await using (var db = new MySqlConnection(connection))
            {
                await db.OpenAsync(TestContext.Current.CancellationToken);
                using var count = new MySqlCommand("SELECT COUNT(*) FROM QRTZ_FIRED_TRIGGERS WHERE SCHED_NAME=@name AND INSTANCE_NAME='old'", db);
                count.Parameters.AddWithValue("@name", schedulerName);
                var firedBefore = Convert.ToInt32(await count.ExecuteScalarAsync(TestContext.Current.CancellationToken));
                Assert.True(firedBefore > 0);
                await modern.RecoverClusterForTest("old");
                Assert.Equal(firedBefore, Convert.ToInt32(await count.ExecuteScalarAsync(TestContext.Current.CancellationToken)));
            }
            foreach (var claim in oldClaims.Where(x => x.Key != stopped.Key)) await legacy.ReleaseAcquiredTrigger(claim);

            // 已领取但尚未 Triggered 时才打开开关：必须归还，不推进 NextFireTime。
            await legacy.ClearAllSchedulingData();
            modern.States["stopped"] = false;
            var raceKey = await Add(legacy, "stopped", MicroiQuartzScheduledTask.GetTenantGroup("stopped"), DateTimeOffset.UtcNow.AddSeconds(-2));
            var acquired = (await modern.AcquireNextTriggers(DateTimeOffset.UtcNow, 1, TimeSpan.Zero)).Single();
            var scheduled = acquired.GetNextFireTimeUtc();
            modern.States["stopped"] = true;
            var releases = modern.ReleaseCalls;
            var rejected = (await modern.TriggersFired(new[] { acquired })).Single();
            Assert.Null(rejected.TriggerFiredBundle);
            Assert.Null(rejected.Exception);
            Assert.Equal(scheduled, (await legacy.RetrieveTrigger(raceKey))!.GetNextFireTimeUtc());
            // 模拟 QuartzSchedulerThread 对空触发结果的归还，两个阶段共计只写一次。
            await modern.ReleaseAcquiredTrigger(acquired);
            Assert.Equal(releases + 1, modern.ReleaseCalls);
            Assert.Equal(TriggerState.Normal, await legacy.GetTriggerState(raceKey));
            Assert.Equal(1, modern.SkipLogs);
            Assert.Single(await legacy.AcquireNextTriggers(DateTimeOffset.UtcNow, 1, TimeSpan.Zero));

            // 失火处理也不能替旧节点前移停用租户的 Cron；恢复开关后无需重建任务。
            await legacy.ClearAllSchedulingData();
            var overdue = await Add(legacy, "stopped", MicroiQuartzScheduledTask.GetTenantGroup("stopped"), DateTimeOffset.UtcNow.AddMinutes(-5));
            var overdueTime = (await legacy.RetrieveTrigger(overdue))!.GetNextFireTimeUtc();
            await modern.RecoverForTest();
            Assert.Equal(overdueTime, (await legacy.RetrieveTrigger(overdue))!.GetNextFireTimeUtc());
            modern.States["stopped"] = false;
            await modern.RecoverForTest();
            Assert.True((await legacy.RetrieveTrigger(overdue))!.GetNextFireTimeUtc() > overdueTime);

            await legacy.ClearAllSchedulingData();
            var resumed = await Add(legacy, "stopped", MicroiQuartzScheduledTask.GetTenantGroup("stopped"), DateTimeOffset.UtcNow.AddSeconds(-2));
            Assert.Single(await modern.AcquireNextTriggers(DateTimeOffset.UtcNow, 1, TimeSpan.Zero));

            // 本节点已加载的租户全部启用，依然可能与其它节点共享同一个历史任务组。
            await legacy.ClearAllSchedulingData();
            var ownLegacy = await Add(legacy, "running", "default_group", DateTimeOffset.UtcNow.AddSeconds(-2));
            var foreignLegacy = await Add(legacy, "foreign", "default_group", DateTimeOffset.UtcNow.AddSeconds(-2));
            var allLocalEnabled = new GateStore { States = modern.States };
            try
            {
                await Initialize(allLocalEnabled, connection!, schedulerName, "all-local-enabled", typeof(MicroiTenantMySqlDelegate));
                Assert.Equal(ownLegacy, Assert.Single(await allLocalEnabled.AcquireNextTriggers(
                    DateTimeOffset.UtcNow, 10, TimeSpan.Zero)).Key);
                Assert.Equal(foreignLegacy, Assert.Single(await legacy.AcquireNextTriggers(
                    DateTimeOffset.UtcNow, 10, TimeSpan.Zero)).Key);
            }
            finally
            {
                await allLocalEnabled.Shutdown();
            }
        }
        finally
        {
            await legacy.Shutdown();
            await modern.Shutdown();
            OsClientExtend.ClientList = previous;
        }
    }

    private static async Task<Signaler> Initialize(JobStoreTX store, string connection, string name, string node, Type driver)
    {
        var source = name + node;
        var provider = new DbProvider("MySql", connection);
        provider.Initialize();
        DBConnectionManager.Instance.AddConnectionProvider(source, provider);
        store.DataSource = source;
        store.InstanceName = name;
        store.InstanceId = node;
        store.TablePrefix = "QRTZ_";
        store.DriverDelegateType = driver.AssemblyQualifiedName!;
        store.Clustered = true;
        store.AcquireTriggersWithinLock = true;
        store.PerformSchemaValidation = true;
        store.ObjectSerializer = new JsonObjectSerializer();
        store.ObjectSerializer.Initialize();
        var loader = new SimpleTypeLoadHelper();
        loader.Initialize();
        var signaler = DispatchProxy.Create<ISchedulerSignaler, Signaler>();
        await store.Initialize(loader, signaler);
        return (Signaler)signaler;
    }

    private static async Task<TriggerKey> Add(JobStoreTX store, string tenant, string group, DateTimeOffset start, Type? jobType = null)
    {
        var key = tenant + "-" + Guid.NewGuid().ToString("N");
        var job = JobBuilder.Create(jobType ?? typeof(NeverRunBusiness)).WithIdentity(key, group)
            .UsingJobData(MicroiJobConst.OsClient, tenant).Build();
        var trigger = (IOperableTrigger)TriggerBuilder.Create().WithIdentity(key, group).ForJob(job)
            .StartAt(start).WithCronSchedule("0/1 * * * * ?", x => x.WithMisfireHandlingInstructionDoNothing()).Build();
        trigger.ComputeFirstFireTimeUtc(null);
        await store.StoreJobAndTrigger(job, trigger);
        return trigger.Key;
    }

    private sealed class GateStore : MicroiTaskSchedulingJobStore
    {
        public Dictionary<string, bool> States = new();
        public int SettingsReads;
        public int SkipLogs;
        public int ReleaseCalls;
        protected override Task<Dictionary<string, bool>> ReadSchedulingSettings()
        {
            SettingsReads++;
            return Task.FromResult(new Dictionary<string, bool>(States));
        }
        protected override Task<bool> IsSchedulingDisabled(string tenant) => Task.FromResult(States[tenant]);
        protected override Task WriteSchedulingSkip(string tenant, IOperableTrigger trigger) { SkipLogs++; return Task.CompletedTask; }
        protected override Task ReleaseAcquiredTrigger(ConnectionAndTransactionHolder conn,
            IOperableTrigger trigger, CancellationToken cancellationToken = default)
        {
            ReleaseCalls++;
            return base.ReleaseAcquiredTrigger(conn, trigger, cancellationToken);
        }
        public Task RecoverForTest() => ExecuteInNonManagedTXLock("TRIGGER_ACCESS", async conn => { await RecoverMisfiredJobs(conn, false, TestContext.Current.CancellationToken); }, TestContext.Current.CancellationToken);
        public Task RecoverClusterForTest(string instance) => ExecuteInNonManagedTXLock("TRIGGER_ACCESS", conn => ClusterRecover(conn,
            new[] { new SchedulerStateRecord { SchedulerInstanceId = instance } }, TestContext.Current.CancellationToken), TestContext.Current.CancellationToken);
    }

    public sealed class CronGateStore : MicroiTaskSchedulingJobStore
    {
        internal static int LargestClaim { get; private set; }

        internal static void ResetLargestClaim() => LargestClaim = 0;

        protected override Task<Dictionary<string, bool>> ReadSchedulingSettings()
            => Task.FromResult(new Dictionary<string, bool> { ["running"] = false });

        protected override Task<bool> IsSchedulingDisabled(string tenant) => Task.FromResult(tenant != "running");

        protected override async Task<IReadOnlyCollection<IOperableTrigger>> AcquireNextTrigger(
            ConnectionAndTransactionHolder conn, DateTimeOffset noLaterThan, int maxCount, TimeSpan timeWindow,
            Dictionary<string, int?> executionLimits, CancellationToken cancellationToken = default)
        {
            var claimed = await base.AcquireNextTrigger(conn, noLaterThan, maxCount, timeWindow, executionLimits, cancellationToken);
            if (InstanceId == "batch") LargestClaim = Math.Max(LargestClaim, claimed.Count);
            return claimed;
        }
    }

    internal sealed record CronReceipt(string InstanceId, string JobName, DateTimeOffset ScheduledAt, DateTimeOffset ExecutedAt);

    [DisallowConcurrentExecution]
    public sealed class CronProbe : IJob
    {
        internal static readonly ConcurrentDictionary<string, ConcurrentQueue<CronReceipt>> Receipts = new();

        public Task Execute(IJobExecutionContext context)
        {
            var id = context.MergedJobDataMap.GetString("ProbeId")!;
            Receipts[id].Enqueue(new CronReceipt(context.Scheduler.SchedulerInstanceId, context.JobDetail.Key.Name,
                context.ScheduledFireTimeUtc!.Value, DateTimeOffset.UtcNow));
            return Task.CompletedTask;
        }
    }

    public class Signaler : DispatchProxy
    {
        public int SchedulingChanges;

        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            if (method!.Name == nameof(ISchedulerSignaler.SignalSchedulingChange))
                Interlocked.Increment(ref SchedulingChanges);
            if (method!.ReturnType == typeof(Task)) return Task.CompletedTask;
            if (method.ReturnType == typeof(ValueTask)) return ValueTask.CompletedTask;
            return null;
        }
    }
    public class NeverRunBusiness : IJob
    {
        public Task Execute(IJobExecutionContext context) => throw new InvalidOperationException("测试只推进真实 Quartz 状态，不允许调用任何业务。");
    }
}
