using System.Collections.Concurrent;
using Microi.net;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Newtonsoft.Json.Linq;
using Quartz;
using Quartz.Impl.AdoJobStore;
using Quartz.Spi;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public class MicroiTaskSchedulingTests
{
    [Theory]
    [InlineData(null, false)]
    [InlineData("", false)]
    [InlineData("0", false)]
    [InlineData("false", false)]
    [InlineData("1", true)]
    [InlineData(" TRUE ", true)]
    public void MissingOrDisabledSwitch_IsBackwardsCompatible(string? value, bool expected)
        => Assert.Equal(expected, MicroiTaskSchedulingPolicy.ParseDisabled(value == null ? null! : new JValue(value)));

    [Fact]
    public void InvalidConfiguration_FailsClosed()
    {
        Assert.Throws<InvalidOperationException>(() => MicroiTaskSchedulingPolicy.ParseDisabled(new JValue("bad")));
        Assert.False(MicroiTaskSchedulingPolicy.ParseDisabled(JValue.CreateNull()));
        Assert.True(MicroiTaskSchedulingPolicy.ParseDisabled(new JValue(true)));
    }

    [Fact]
    public async Task TenantFailure_DoesNotStopHealthyTenant_AndEveryReadSeesChanges()
    {
        var previous = OsClientExtend.ClientList;
        OsClientExtend.ClientList = new ConcurrentDictionary<string, OsClientSecret>();
        try
        {
            OsClientExtend.ClientList["one"] = new OsClientSecret();
            OsClientExtend.ClientList["two"] = new OsClientSecret();
            var disabled = false;
            Task<bool> Read(string tenant) => tenant == "one" ? Task.FromException<bool>(new InvalidOperationException("test fault")) : Task.FromResult(disabled);
            var first = await MicroiTaskSchedulingPolicy.ReadTenantsAsync(Read);
            Assert.True(first["one"]);
            Assert.False(first["two"]);
            disabled = true;
            Assert.True((await MicroiTaskSchedulingPolicy.ReadTenantsAsync(Read))["two"]);
            disabled = false;
            Assert.False((await MicroiTaskSchedulingPolicy.ReadTenantsAsync(Read))["two"]);
        }
        finally { OsClientExtend.ClientList = previous; }
    }

    [Fact]
    public void Registration_UsesGateAndReadOnlyObserver()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddMicroiJob("Server=localhost;Database=unused;User Id=unused;Password=unused", "MySql");
        using var provider = services.BuildServiceProvider();
        var options = provider.GetRequiredService<IOptions<QuartzOptions>>().Value;
        Assert.Contains(nameof(MicroiTaskSchedulingJobStore), options["quartz.jobStore.type"]);
        Assert.Equal("8", options["quartz.scheduler.batchTriggerAcquisitionMaxCount"]);
        Assert.Equal("0", options["quartz.scheduler.batchTriggerAcquisitionFireAheadTimeWindow"]);
        Assert.Equal("true", options["quartz.jobStore.acquireTriggersWithinLock"]);
        Assert.Contains(options, entry => entry.Key.EndsWith(".provider", StringComparison.Ordinal)
            && string.Equals(entry.Value, "MySqlConnector", StringComparison.OrdinalIgnoreCase));
        Assert.Contains(services, x => x.ServiceType == typeof(IHostedService) && x.ImplementationType == typeof(MicroiDisabledScheduleObserver));
    }

    [Fact]
    public async Task ObserverReadsOnlyConfirmedDisabledTenantsAndFaultsStayClosedForAcquisition()
    {
        var previous = OsClientExtend.ClientList;
        var fault = Guid.NewGuid().ToString("N");
        var unhealthyReads = 0;
        var disabled = true;
        OsClientExtend.ClientList = new ConcurrentDictionary<string, OsClientSecret>();
        try
        {
            foreach (var key in new[] { fault, "enabled", "disabled" }) OsClientExtend.ClientList[key] = new OsClientSecret();
            Task<bool> Read(string tenant)
            {
                if (tenant != fault) return Task.FromResult(tenant == "disabled" && disabled);
                Interlocked.Increment(ref unhealthyReads);
                return Task.FromException<bool>(new IOException("settings read failed"));
            }
            Assert.Equal(new[] { "disabled" }, (await MicroiTaskSchedulingPolicy.ReadTenantsAsync(Read, true)).Keys);
            Assert.True((await MicroiTaskSchedulingPolicy.ReadTenantsAsync(Read))[fault]);
            disabled = false;
            Assert.Empty(await MicroiTaskSchedulingPolicy.ReadTenantsAsync(Read, true));
            Assert.Equal(1, unhealthyReads);
        }
        finally { OsClientExtend.ClientList = previous; }
    }

    [Fact]
    public async Task HungTenant_IsBounded_DoesNotStarveHealthyTenant_AndDoesNotAccumulateReads()
    {
        var previous = OsClientExtend.ClientList;
        var tenant = "hung-" + Guid.NewGuid().ToString("N");
        var healthy = "healthy-" + Guid.NewGuid().ToString("N");
        OsClientExtend.ClientList = new ConcurrentDictionary<string, OsClientSecret>();
        OsClientExtend.ClientList[tenant] = new OsClientSecret();
        OsClientExtend.ClientList[healthy] = new OsClientSecret();
        var release = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var calls = 0;
        Task<bool> Read(string name)
        {
            if (name != tenant) return Task.FromResult(false);
            Interlocked.Increment(ref calls);
            return release.Task;
        }
        try
        {
            var results = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => MicroiTaskSchedulingPolicy.ReadTenantsAsync(Read)))
                .WaitAsync(TimeSpan.FromSeconds(3), TestContext.Current.CancellationToken);
            Assert.All(results, result => { Assert.True(result[tenant]); Assert.False(result[healthy]); });
            var next = await MicroiTaskSchedulingPolicy.ReadTenantsAsync(Read);
            Assert.True(next[tenant]);
            Assert.False(next[healthy]);
            Assert.Equal(1, calls);
        }
        finally { release.TrySetResult(false); OsClientExtend.ClientList = previous; }
    }

    [Fact]
    public async Task SynchronousCacheInitialization_IsAlsoBounded()
    {
        var previous = OsClientExtend.ClientList;
        var tenant = "sync-hung-" + Guid.NewGuid().ToString("N");
        using var unblock = new ManualResetEventSlim(false);
        using var finished = new ManualResetEventSlim(false);
        OsClientExtend.ClientList = new ConcurrentDictionary<string, OsClientSecret>();
        OsClientExtend.ClientList[tenant] = new OsClientSecret();
        try
        {
            Task<bool> Read(string _) { unblock.Wait(); finished.Set(); return Task.FromResult(false); }
            var result = await Task.Run(() => MicroiTaskSchedulingPolicy.ReadTenantsAsync(Read))
                .WaitAsync(TimeSpan.FromSeconds(3), TestContext.Current.CancellationToken);
            Assert.True(result[tenant]);
            Assert.Contains("1 秒", MicroiTaskSchedulingPolicy.ReadFailure(tenant));
        }
        finally { unblock.Set(); Assert.True(finished.Wait(3000)); OsClientExtend.ClientList = previous; }
    }

    [Fact]
    public void AllAcquisitionAndMisfireVariants_FilterBeforeLimit_AndScopeIsRestored()
    {
        var selection = new MicroiTaskSchedulingSelection(new Dictionary<string, bool> { ["off"] = true, ["on"] = false }, new[] { "legacy'allowed" });
        using (MicroiTaskSchedulingPolicy.Enter(selection))
        {
            foreach (var sql in new MySqlProbe().Queries().Concat(new SqlServerProbe().Queries()))
            {
                Assert.DoesNotContain(MicroiQuartzScheduledTask.GetTenantGroup("off"), sql);
                Assert.Contains(MicroiQuartzScheduledTask.GetTenantGroup("on"), sql);
                Assert.Contains("legacy''allowed", sql);
                var filter = sql.IndexOf("JOB_GROUP IN", StringComparison.Ordinal);
                var order = sql.IndexOf("ORDER BY", StringComparison.OrdinalIgnoreCase);
                var limit = sql.IndexOf(" LIMIT ", StringComparison.OrdinalIgnoreCase);
                Assert.True(filter >= 0 && (order < 0 || filter < order) && (limit < 0 || filter < limit));
            }
            using (MicroiTaskSchedulingPolicy.Enter(new MicroiTaskSchedulingSelection(new Dictionary<string, bool> { ["off"] = true }, [])))
                Assert.All(new MySqlProbe().Queries(), sql => Assert.Contains("AND (1 = 0)", sql));
            Assert.Same(selection, MicroiTaskSchedulingPolicy.Current.Value);
        }
        Assert.Null(MicroiTaskSchedulingPolicy.Current.Value);
        Assert.Throws<InvalidOperationException>(() => MicroiTaskSchedulingSelection.SqlLiteral("unsafe\\name"));
    }

    [Fact]
    public void IdleOfficialCdnSweepDoesNotExcludeManualRunsRulesOrOtherTenantJobs()
    {
        var group = MicroiQuartzScheduledTask.GetTenantGroup("ready");
        var custom = MicroiQuartzScheduledTask.GetTenantGroup("custom");
        IJobDetail Create(string name, string jobGroup, string apiEngineKey, string? parameters)
        {
            var job = JobBuilder.Create<MicroiApiEngineJob>().WithIdentity(name, jobGroup)
                .UsingJobData(MicroiJobConst.OsClient, "ready").UsingJobData(MicroiJobConst.ApiEngineKey, apiEngineKey);
            if (parameters != null) job.UsingJobData(MicroiJobConst.JobParam, parameters);
            return job.Build();
        }
        Assert.True(MicroiOfficialScheduleProbe.Matches(Create("mci-cdn-security-tick", group, "mci-cdn-worker", null), "ready"));
        Assert.True(MicroiOfficialScheduleProbe.Matches(Create("mci-cdn-security-tick", group, "mci-cdn-worker", "{}"), "ready"));
        Assert.False(MicroiOfficialScheduleProbe.Matches(Create("mci-cdn-security-tick", group, "mci-cdn-worker", """{"RuleId":"rule"}"""), "ready"));
        Assert.False(MicroiOfficialScheduleProbe.Matches(Create("mci-cdn-security-tick", group, "tenant-worker", null), "ready"));
        Assert.False(MicroiOfficialScheduleProbe.Matches(Create("mci-cdn-security-tick", "default_group", "mci-cdn-worker", null), "ready"));
        Assert.False(MicroiOfficialScheduleProbe.Matches(Create("mci-cdn-security-tick", custom, "mci-cdn-worker", null), "ready"));

        var selection = new MicroiTaskSchedulingSelection(new() { ["ready"] = false, ["custom"] = false },
            new[] { "legacy-custom" }, new[] { new JobKey("mci-cdn-security-tick", group) });
        using (MicroiTaskSchedulingPolicy.Enter(selection))
        {
            foreach (var sql in new MySqlProbe().Queries())
            {
                Assert.Contains("NOT (", sql);
                Assert.Contains($"JOB_GROUP IN ('{group}')", sql);
                Assert.Contains("JOB_NAME='mci-cdn-security-tick'", sql);
                Assert.Contains(custom, sql);
                Assert.Contains("legacy-custom", sql);
                // 手动触发与崩溃恢复的触发器名不同，继续由 Quartz 处理。
                Assert.Contains("TRIGGER_NAME='mci-cdn-security-tick'", sql);
            }
        }
    }

    [Fact]
    public void OfficialReminderAndCdnEligibilityUseIndependentTenantAndTriggerKeys()
    {
        const string reminderName = MicroiOfficialScheduleProbe.ReminderJobName;
        const string cdnName = MicroiOfficialScheduleProbe.CdnJobName;
        var reminderGroup = MicroiQuartzScheduledTask.GetTenantGroup("reminders");
        var cdnGroup = MicroiQuartzScheduledTask.GetTenantGroup("cdn");

        IJobDetail BuildReminder(string name, string group, string key, string parameters) =>
            JobBuilder.Create<MicroiApiEngineJob>().WithIdentity(name, group)
                .UsingJobData(MicroiJobConst.OsClient, "reminders")
                .UsingJobData(MicroiJobConst.ApiEngineKey, key)
                .UsingJobData(MicroiJobConst.JobParam, parameters).Build();

        Assert.True(MicroiOfficialScheduleProbe.Matches(BuildReminder(reminderName, reminderGroup, reminderName, "{}"), "reminders"));
        Assert.False(MicroiOfficialScheduleProbe.Matches(BuildReminder(reminderName, cdnGroup, reminderName, "{}"), "reminders"));
        Assert.False(MicroiOfficialScheduleProbe.Matches(BuildReminder(reminderName, reminderGroup, cdnName, "{}"), "reminders"));
        Assert.False(MicroiOfficialScheduleProbe.Matches(BuildReminder(reminderName, reminderGroup, reminderName, """{"UserId":"u"}"""), "reminders"));

        var selection = new MicroiTaskSchedulingSelection(new() { ["reminders"] = false, ["cdn"] = false }, [],
            [new JobKey(reminderName, reminderGroup), new JobKey(cdnName, cdnGroup)]);
        using (MicroiTaskSchedulingPolicy.Enter(selection))
        {
            Assert.All(new MySqlProbe().Queries(), sql =>
            {
                Assert.Matches($"JOB_NAME='{reminderName}' AND .*TRIGGER_NAME='{reminderName}' AND .*JOB_GROUP IN \\('{reminderGroup}'\\)", sql);
                Assert.Matches($"JOB_NAME='{cdnName}' AND .*TRIGGER_NAME='{cdnName}' AND .*JOB_GROUP IN \\('{cdnGroup}'\\)", sql);
                Assert.DoesNotContain($"JOB_GROUP IN ('{cdnGroup}','{reminderGroup}')", sql);
            });
        }
    }

    [Theory]
    [InlineData("child", "main", true)]
    [InlineData("iTdos", "ITDOS", false)]
    [InlineData("child", "", false)]
    [InlineData("", "main", false)]
    public void ReminderBatchScopeFilteringRequiresKnownChildTenant(string tenant, string main, bool expected)
    {
        Assert.Equal(expected, MicroiOfficialScheduleProbe.IsReminderChildTenant(tenant, main));
    }

    [Theory]
    [InlineData(MicroiOfficialScheduleProbe.CdnJobName, "mci-cdn-worker")]
    [InlineData(MicroiOfficialScheduleProbe.ReminderJobName, MicroiOfficialScheduleProbe.ReminderJobName)]
    public async Task OfficialCatalogKeyRecreatedByQuartzCanReachTheTenantProbe(string jobName, string engineKey)
    {
        const string tenant = "ready";
        var group = MicroiQuartzScheduledTask.GetTenantGroup(tenant);
        var listed = new JobKey(jobName, group);
        var restored = JobBuilder.Create<MicroiApiEngineJob>().WithIdentity(jobName, group)
            .UsingJobData(MicroiJobConst.OsClient, tenant)
            .UsingJobData(MicroiJobConst.ApiEngineKey, engineKey).Build();
        Assert.NotSame(listed, restored.Key);
        Assert.Equal(listed, restored.Key);

        var calls = new List<(string JobName, string Tenant)>();
        var probe = new MicroiOfficialScheduleProbe((_, name, owner, _, _) =>
        {
            calls.Add((name, owner));
            return Task.FromResult(true);
        });
        var now = DateTimeOffset.UtcNow;
        var cancellation = TestContext.Current.CancellationToken;
        Assert.True(await probe.IsIdleAsync(listed, restored, null!, tenant, now, cancellation));
        Assert.False(await probe.IsIdleAsync(new JobKey(jobName, "other"), restored, null!, tenant, now, cancellation));
        Assert.Equal((jobName, tenant), Assert.Single(calls));
    }

    [Fact]
    public void SkipObservation_DoesNotAdvanceTrigger_AndDeduplicatesAcrossNodes()
    {
        var from = new DateTimeOffset(2026, 9, 8, 1, 0, 0, TimeSpan.Zero);
        var trigger = TriggerBuilder.Create().WithIdentity("trigger", "group").ForJob("job", "group")
            .StartAt(from).WithCronSchedule("0/10 * * * * ?", x => x.InTimeZone(TimeZoneInfo.Utc)).Build();
        var before = trigger.GetNextFireTimeUtc();
        var times = MicroiDisabledScheduleObserver.DueTimes(trigger, from, from.AddSeconds(30));
        Assert.Equal(new[] { from.AddSeconds(10), from.AddSeconds(20), from.AddSeconds(30) }, times);
        Assert.Equal(before, trigger.GetNextFireTimeUtc());
        var id = MicroiDisabledScheduleObserver.LogId("tenant", trigger.JobKey, trigger.Key, times[0]);
        Assert.Equal(id, MicroiDisabledScheduleObserver.LogId("TENANT", trigger.JobKey, trigger.Key, times[0].ToOffset(TimeSpan.FromHours(8))));
        Assert.NotEqual(id, MicroiDisabledScheduleObserver.LogId("other", trigger.JobKey, trigger.Key, times[0]));
        Assert.NotEqual(id, MicroiDisabledScheduleObserver.LogId("tenant", trigger.JobKey, trigger.Key, times[1]));
    }

    [Fact]
    public void AnEnabledLocalTenantCannotClaimEveryLegacyJobInTheSharedStore()
    {
        var selection = new MicroiTaskSchedulingSelection(
            new Dictionary<string, bool> { ["local"] = false },
            new[] { "legacy-local" });

        using (MicroiTaskSchedulingPolicy.Enter(selection))
        {
            Assert.All(new MySqlProbe().Queries().Concat(new SqlServerProbe().Queries()), sql =>
            {
                Assert.Contains(MicroiQuartzScheduledTask.GetTenantGroup("local"), sql);
                Assert.Contains("JOB_GROUP = 'default_group' AND ", sql);
                Assert.Contains("JOB_NAME IN ('legacy-local')", sql);
            });
        }
    }

    [Fact]
    public async Task TriggerRejectedAtFireTimeDoesNotPerformAnExtraRelease()
    {
        var previous = OsClientExtend.ClientList;
        var job = JobBuilder.Create<MicroiTaskSchedulingSharedStoreTests.NeverRunBusiness>()
            .WithIdentity("job", "group").UsingJobData(MicroiJobConst.OsClient, "local").Build();
        var trigger = (IOperableTrigger)TriggerBuilder.Create().WithIdentity("trigger", "group")
            .ForJob(job).StartAt(DateTimeOffset.UtcNow).Build();
        var nextFire = trigger.ComputeFirstFireTimeUtc(null);
        var store = new RejectedTriggerStore(job);
        OsClientExtend.ClientList = new ConcurrentDictionary<string, OsClientSecret>
        {
            ["local"] = new OsClientSecret()
        };
        try
        {
            Assert.Null(await store.TryFire(trigger));
            Assert.Equal(0, store.Releases);
            Assert.Equal(1, store.SkipLogs);
            Assert.Equal(nextFire, trigger.GetNextFireTimeUtc());
        }
        finally
        {
            OsClientExtend.ClientList = previous;
        }
    }

    private sealed class RejectedTriggerStore(IJobDetail job) : MicroiTaskSchedulingJobStore
    {
        public int Releases { get; private set; }
        public int SkipLogs { get; private set; }

        public Task<TriggerFiredBundle> TryFire(IOperableTrigger trigger)
            => TriggerFired(null!, trigger, TestContext.Current.CancellationToken);

        protected override Task<IJobDetail?> RetrieveJob(ConnectionAndTransactionHolder conn,
            JobKey key, CancellationToken cancellationToken = default) => Task.FromResult<IJobDetail?>(job);

        protected override Task<bool> IsSchedulingDisabled(string tenant) => Task.FromResult(true);

        protected override Task WriteSchedulingSkip(string tenant, IOperableTrigger trigger)
        {
            SkipLogs++;
            return Task.CompletedTask;
        }

        protected override Task ReleaseAcquiredTrigger(ConnectionAndTransactionHolder conn,
            IOperableTrigger trigger, CancellationToken cancellationToken = default)
        {
            Releases++;
            return Task.CompletedTask;
        }
    }

    private sealed class MySqlProbe : MicroiTenantMySqlDelegate
    {
        public string[] Queries() => [GetSelectNextTriggerToAcquireSql(3), GetSelectNextTriggerToAcquireWithExecutionGroupSql(3), GetSelectNextTriggerToAcquireWithPreferredNodeSql(3), GetSelectNextTriggerToAcquireWithPreferredNodeOnlySql(3), GetSelectNextMisfiredTriggersInStateToAcquireSql(3), GetCountMisfiredTriggersInStateSql()];
    }
    private sealed class SqlServerProbe : MicroiTenantSqlServerDelegate
    {
        public string[] Queries() => [GetSelectNextTriggerToAcquireSql(3), GetSelectNextTriggerToAcquireWithExecutionGroupSql(3), GetSelectNextTriggerToAcquireWithPreferredNodeSql(3), GetSelectNextTriggerToAcquireWithPreferredNodeOnlySql(3), GetSelectNextMisfiredTriggersInStateToAcquireSql(3), GetCountMisfiredTriggersInStateSql()];
    }
}
