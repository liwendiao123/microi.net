using Microi.net;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Quartz;
using Quartz.Impl;
using System.Collections.Specialized;
using System.Reflection;
using Newtonsoft.Json.Linq;
using System.Collections.Concurrent;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public class MicroiJobRuntimeTests
{
    [Fact]
    public async Task QuartzLookup_AcceptsLegacyJobsWithoutParametersAndKeepsTenantScope()
    {
        var factory = new StdSchedulerFactory(new NameValueCollection
        {
            ["quartz.scheduler.instanceName"] = "LegacyJobLookup-" + Guid.NewGuid().ToString("N"),
            ["quartz.threadPool.threadCount"] = "1",
            ["quartz.jobStore.type"] = "Quartz.Simpl.RAMJobStore, Quartz"
        });
        var ct = TestContext.Current.CancellationToken;
        var scheduler = await factory.GetScheduler(ct);
        var service = new MicroiQuartzScheduledTask(factory);
        try
        {
            var legacy = JobBuilder.Create<MicroiApiEngineJob>()
                .WithIdentity("legacy-job", "default_group")
                .StoreDurably()
                .UsingJobData("OsClient", "tenantA")
                .Build();
            await scheduler.AddJob(legacy, false, ct);

            // 重现旧读取器对合法空参数任务的实际 Quartz 异常。
            Assert.Throws<KeyNotFoundException>(() => legacy.JobDataMap.GetString("JobParam"));
            var saved = await service.AddJob(new MicroiAddJobModel
            {
                OsClient = "tenantA", JobName = "modern-job", JobType = "1", ApiEngineKey = "unused",
                CronExpression = "0 0 0 1 1 ? 2099", JobParam = """{"filter":"保持原值"}"""
            });
            Assert.Equal(1, saved.Code);

            var detail = await service.GetJobDetail(new MicroiSearchJobModel { OsClient = "tenantA", Name = "legacy-job" });
            Assert.Equal(1, detail.Code);
            var projected = Assert.IsType<MicroiJobModel>(detail.Data);
            Assert.Equal("", projected.JobParam);
            Assert.Equal("legacy-job", projected.Id);
            Assert.Equal("1", projected.JobType);
            Assert.Equal("未调度", projected.Status);

            var byName = await service.GetJobByName(["legacy-job", "modern-job"], "tenantA");
            Assert.Equal(1, byName.Code);
            var jobs = Assert.IsType<List<MicroiJobModel>>(byName.Data);
            Assert.Equal("", jobs[0].JobParam);
            Assert.Equal("""{"filter":"保持原值"}""", jobs[1].JobParam);
            var all = await service.GetAllJob(new MicroiSearchJobModel { OsClient = "tenantA", _PageIndex = 1, _PageSize = 10 });
            Assert.Equal(1, all.Code);
            Assert.Equal(2, all.DataCount);
            Assert.Equal(0, (await service.GetJobByName(["legacy-job", "modern-job"], "tenantB")).DataCount);
            Assert.Equal(0, (await service.GetJobDetail(new MicroiSearchJobModel { OsClient = "tenantB", Name = "legacy-job" })).Code);
        }
        finally
        {
            await scheduler.Shutdown(false, ct);
        }
    }

    [Fact]
    public void ProductionRegistration_UsesDistinctClusterNodeIds()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        // 仅解析注册选项，不启动 Scheduler，也不连接示例数据库。
        services.AddMicroiJob("Server=localhost;Database=unused;User Id=unused;Password=unused", "MySql");
        using var provider = services.BuildServiceProvider();
        var options = provider.GetRequiredService<IOptions<QuartzOptions>>().Value;
        Assert.Equal("AUTO", options["quartz.scheduler.instanceId"]);
        Assert.Equal("1000", options["quartz.scheduler.idleWaitTime"]);
        Assert.Equal("true", options["quartz.jobStore.clustered"]);
        Assert.Equal("microi_job_", options["quartz.jobStore.tablePrefix"]);
        Assert.Contains(nameof(MicroiTenantMySqlDelegate), options["quartz.jobStore.driverDelegateType"]);
    }

    [Fact]
    public void AcquisitionAndMisfireSql_OnlySelectLoadedTenantsBeforeApplyingRowLimit()
    {
        var previous = OsClientExtend.ClientList;
        OsClientExtend.ClientList = new ConcurrentDictionary<string, OsClientSecret>();
        try
        {
            OsClientExtend.ClientList["tenantA"] = new OsClientSecret();
            var delegates = new Func<string[]>[] { () => new MySqlProbe().Queries(), () => new SqlServerProbe().Queries() };
            foreach (var querySet in delegates)
            {
                foreach (var sql in querySet())
                {
                    Assert.Contains("default_group.tenanta.", sql);
                    Assert.DoesNotContain("default_group.tenantb.", sql);
                    var predicate = sql.IndexOf("JOB_GROUP IN", StringComparison.Ordinal);
                    Assert.True(predicate >= 0);
                    var order = sql.IndexOf("ORDER BY", StringComparison.OrdinalIgnoreCase);
                    Assert.True(order < 0 || predicate < order);
                    var limit = sql.IndexOf(" LIMIT ", StringComparison.OrdinalIgnoreCase);
                    Assert.True(limit < 0 || predicate < limit);
                }
            }
            // 新租户热加载后下次抢占立即可见，不必重启调度器或依赖另一份租户白名单。
            OsClientExtend.ClientList["tenantB"] = new OsClientSecret();
            Assert.All(new MySqlProbe().Queries(), sql => Assert.Contains("default_group.tenantb.", sql));
        }
        finally { OsClientExtend.ClientList = previous; }
    }

    private sealed class MySqlProbe : MicroiTenantMySqlDelegate
    {
        public string[] Queries() => new[] { GetSelectNextTriggerToAcquireSql(3), GetSelectNextTriggerToAcquireWithExecutionGroupSql(3), GetSelectNextTriggerToAcquireWithPreferredNodeSql(3), GetSelectNextTriggerToAcquireWithPreferredNodeOnlySql(3), GetSelectNextMisfiredTriggersInStateToAcquireSql(3), GetCountMisfiredTriggersInStateSql() };
    }
    private sealed class SqlServerProbe : MicroiTenantSqlServerDelegate
    {
        public string[] Queries() => new[] { GetSelectNextTriggerToAcquireSql(3), GetSelectNextTriggerToAcquireWithExecutionGroupSql(3), GetSelectNextTriggerToAcquireWithPreferredNodeSql(3), GetSelectNextTriggerToAcquireWithPreferredNodeOnlySql(3), GetSelectNextMisfiredTriggersInStateToAcquireSql(3), GetCountMisfiredTriggersInStateSql() };
    }

    [Fact]
    public async Task JobCompletion_PersistsActualFireTimeAndKeepsTheCurrentCronAfterManualExecution()
    {
        var factory = new StdSchedulerFactory(new NameValueCollection
        {
            ["quartz.scheduler.instanceName"] = "JobCompletion-" + Guid.NewGuid().ToString("N"),
            ["quartz.threadPool.threadCount"] = "1",
            ["quartz.jobStore.type"] = "Quartz.Simpl.RAMJobStore, Quartz"
        });
        var ct = TestContext.Current.CancellationToken;
        var scheduler = await factory.GetScheduler(ct);
        try
        {
            var job = JobBuilder.Create<MicroiApiEngineJob>()
                .WithIdentity("tenant-job", MicroiQuartzScheduledTask.GetTenantGroup("tenantA"))
                .StoreDurably().UsingJobData("OsClient", "tenantA").Build();
            await scheduler.AddJob(job, false, ct);
            var schedule = TriggerBuilder.Create().ForJob(job)
                .WithIdentity(job.Key.Name, job.Key.Group)
                .WithCronSchedule("0 0 1 1 1 ? 2099", builder => builder.InTimeZone(TimeZoneInfo.Utc))
                .Build();
            await scheduler.ScheduleJob(schedule, ct);
            var manual = TriggerBuilder.Create().ForJob(job)
                .WithIdentity("MT-test", job.Key.Group)
                .WithSimpleSchedule(builder => builder.WithRepeatCount(0)).Build();
            var context = DispatchProxy.Create<IJobExecutionContext, RuntimeExecutionContext>();
            var fixture = (RuntimeExecutionContext)context;
            fixture.Job = job;
            fixture.JobScheduler = scheduler;
            fixture.JobTrigger = manual;
            var observed = new JObject { ["Id"] = "row", ["JobName"] = job.Key.Name,
                ["NextTime"] = "2099-01-01 09:00:00" };
            var writes = new List<(string Last, string Next)>();
            var reads = 0;
            var listener = new MicroiJobListener((tenant, name) =>
            {
                Assert.Equal("tenantA", tenant);
                Assert.Equal(job.Key.Name, name);
                reads++;
                return Task.FromResult(observed);
            }, (tenant, row, lastTime, nextTime) =>
            {
                Assert.Equal("tenantA", tenant);
                Assert.Same(observed, row);
                writes.Add((lastTime, nextTime));
                row["LastTime"] = lastTime;
                if (nextTime != null) row["NextTime"] = nextTime;
                return Task.FromResult(1);
            });

            // 即时重试在最终完成前不投影。本次不能从瞬时触发器读取空的下次时间。
            await listener.JobWasExecuted(context, new JobExecutionException { RefireImmediately = true }, ct);
            Assert.Equal(0, reads);
            await listener.JobWasExecuted(context, null, ct);
            Assert.Equal(("2026-12-07 15:06:31", "2099-01-01 09:00:00"), Assert.Single(writes));

            // 同一回调或延迟的较早回调保持零写入，不会覆盖已经记录的执行时间。
            await listener.JobWasExecuted(context, null, ct);
            fixture.FireTime = fixture.FireTime.AddMinutes(-1);
            await listener.JobWasExecuted(context, null, ct);
            Assert.Single(writes);
        }
        finally
        {
            await scheduler.Shutdown(false, ct);
        }
    }

    public class RuntimeExecutionContext : DispatchProxy
    {
        public IJobDetail? Job { get; set; }
        public IScheduler? JobScheduler { get; set; }
        public ITrigger? JobTrigger { get; set; }
        public DateTimeOffset FireTime { get; set; } = new(2026, 12, 7, 7, 6, 31, TimeSpan.Zero);
        public DateTimeOffset? ScheduledTime { get; set; }
        public DateTimeOffset? NextTime { get; set; }

        protected override object? Invoke(MethodInfo? method, object?[]? args) => method?.Name switch
        {
            "get_JobDetail" => Job,
            "get_Scheduler" => JobScheduler,
            "get_Trigger" => JobTrigger,
            "get_FireTimeUtc" => FireTime,
            "get_Recovering" => false,
            "get_ScheduledFireTimeUtc" => ScheduledTime,
            "get_NextFireTimeUtc" => NextTime,
            _ => throw new InvalidOperationException("不允许读取 " + method?.Name)
        };
    }

    [Fact]
    public async Task RegularCompletion_UsesQuartzContextWithoutReadingTriggerOrMetadataSeparately()
    {
        var context = DispatchProxy.Create<IJobExecutionContext, RuntimeExecutionContext>();
        var fixture = (RuntimeExecutionContext)context;
        fixture.Job = JobBuilder.Create<MicroiApiEngineJob>()
            .WithIdentity("cron", MicroiQuartzScheduledTask.GetTenantGroup("tenantA"))
            .UsingJobData("OsClient", "tenantA").Build();
        fixture.JobTrigger = TriggerBuilder.Create().ForJob(fixture.Job)
            .WithIdentity(fixture.Job.Key.Name, fixture.Job.Key.Group)
            .WithCronSchedule("0 * * * * ?").Build();
        fixture.ScheduledTime = fixture.FireTime.AddSeconds(-31);
        fixture.NextTime = fixture.ScheduledTime.Value.AddMinutes(1);
        var regularCalls = new List<string[]>();
        var singleCalls = 0;
        var listener = new MicroiJobListener((_, _) =>
        {
            singleCalls++;
            return Task.FromResult<JObject>(null!);
        }, (_, _, _, _) => throw new InvalidOperationException("常规执行不单条写入"),
            (tenant, observation) =>
            {
                regularCalls.Add([tenant, observation.JobName, observation.LastTime, observation.ScheduledTime,
                    observation.NextTime, observation.CronExpression]);
                return Task.CompletedTask;
            });
        await listener.JobWasExecuted(context, null, TestContext.Current.CancellationToken);
        Assert.Equal(0, singleCalls);
        Assert.Equal(new[] { "tenantA", "cron", "2026-12-07 15:06:31", "2026-12-07 15:06:00", "2026-12-07 15:07:00", "0 * * * * ?" },
            Assert.Single(regularCalls));
    }

    [Fact]
    public async Task BackgroundTimeSync_ReadsAndWritesTheSameTenantForIdenticalJobNames()
    {
        var factory = new StdSchedulerFactory(new NameValueCollection
        {
            ["quartz.scheduler.instanceName"] = "TenantTimeSync-" + Guid.NewGuid().ToString("N"),
            ["quartz.threadPool.threadCount"] = "1",
            ["quartz.jobStore.type"] = "Quartz.Simpl.RAMJobStore, Quartz"
        });
        var scheduler = await factory.GetScheduler(TestContext.Current.CancellationToken);
        var runtimeWrites = new List<JObject>();
        var readTenants = new List<string>();
        var service = new MicroiQuartzScheduledTask(factory, (tenant, row, lastTime, nextTime) =>
        {
            runtimeWrites.Add(new JObject { ["OsClient"] = tenant, ["Id"] = row["Id"],
                ["LastTime"] = lastTime, ["NextTime"] = nextTime });
            return Task.FromResult(1);
        }, readActiveRuntimeRows: tenant =>
        {
            readTenants.Add(tenant);
            return Task.FromResult(ScheduleRows(tenant, "sameName"));
        });
        try
        {
            // 使用真实 Quartz 存储两条同名、不同周期任务；不启动调度器，不执行接口或连接数据库。
            foreach (var (tenant, day) in new[] { ("tenantA", 1), ("tenantB", 2) })
            {
                var added = await service.AddJob(new MicroiAddJobModel
                {
                    OsClient = tenant, JobName = "sameName", JobType = "1", ApiEngineKey = "unusedEngine",
                    CronExpression = $"0 0 0 {day} 1 ? 2099"
                });
                Assert.Equal(1, added.Code);
                var sync = typeof(MicroiQuartzScheduledTask).GetMethod("SyncTenantTaskTime", BindingFlags.Instance | BindingFlags.NonPublic)!;
                await (Task)sync.Invoke(service, new object[] { tenant })!;
            }
            Assert.Equal(new[] { "tenantA", "tenantB" }, readTenants);
            Assert.Equal(2, runtimeWrites.Count);
            Assert.Equal("tenantA", runtimeWrites[0]["OsClient"]?.ToString());
            Assert.Equal("tenantB", runtimeWrites[1]["OsClient"]?.ToString());
            Assert.Equal("tenantA-row", runtimeWrites[0]["Id"]?.ToString());
            Assert.Equal("tenantB-row", runtimeWrites[1]["Id"]?.ToString());
            Assert.Contains("2099-01-01", runtimeWrites[0]["NextTime"]?.ToString());
            Assert.Contains("2099-01-02", runtimeWrites[1]["NextTime"]?.ToString());
        }
        finally
        {
            await scheduler.Shutdown(false, TestContext.Current.CancellationToken);
        }
    }

    [Fact]
    public async Task BackgroundTimeSync_UpdatesHealthyTriggerAndThrottlesRepeatedWarnings()
    {
        var factory = new StdSchedulerFactory(new NameValueCollection
        {
            ["quartz.scheduler.instanceName"] = "MissingJobTimeSync-" + Guid.NewGuid().ToString("N"),
            ["quartz.threadPool.threadCount"] = "1",
            ["quartz.jobStore.type"] = "Quartz.Simpl.RAMJobStore, Quartz"
        });
        var ct = TestContext.Current.CancellationToken;
        var scheduler = await factory.GetScheduler(ct);
        var writes = new List<string>();
        var clock = new ScheduleTimeProvider(new DateTimeOffset(2026, 12, 2, 10, 0, 0, TimeSpan.Zero));
        var jobNames = Enumerable.Range(0, 60).Select(index => $"missing{index}").Append("healthy").ToArray();
        Task<JObject[]> ReadRows(string tenant) => Task.FromResult(ScheduleRows(tenant, jobNames));
        var service = new MicroiQuartzScheduledTask(factory, (tenant, row, _, _) =>
        {
            Assert.Equal("tenantA", tenant);
            writes.Add(row.Value<string>("JobName")!);
            return Task.FromResult(1);
        }, clock, ReadRows);
        var logQueue = new ScheduleLogQueue();
        using var provider = new ServiceCollection().AddSingleton<ISysLogQueue>(logQueue).BuildServiceProvider();
        var locator = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.Static | BindingFlags.NonPublic)!;
        var previous = locator.GetValue(null);
        locator.SetValue(null, provider);
        try
        {
            var added = await service.AddJob(new MicroiAddJobModel
            {
                OsClient = "tenantA", JobName = "healthy", JobType = "1", ApiEngineKey = "unused",
                CronExpression = "0 0 0 1 1 ? 2099"
            });
            Assert.Equal(1, added.Code);
            var sync = typeof(MicroiQuartzScheduledTask).GetMethod("SyncTenantTaskTime", BindingFlags.Instance | BindingFlags.NonPublic)!;
            Task Refresh(MicroiQuartzScheduledTask runtime, string tenant = "tenantA") =>
                (Task)sync.Invoke(runtime, new object[] { tenant })!;

            await Refresh(service);
            clock.UtcNow = clock.UtcNow.AddMinutes(1);
            await Refresh(service);

            // 重复故障摘要应被合并，但不能因此跳过正常任务的时间同步。
            Assert.Equal(new[] { "healthy", "healthy" }, writes);
            var log = Assert.Single(logQueue.Records);
            Assert.Equal("tenantA", log.OsClient);
            Assert.Equal("System", log.Category);
            Assert.Equal("ScheduleTimeSyncIncomplete", log.Action);
            Assert.Contains("无运行触发器 60 个", log.Content);
            Assert.Contains("读取或写回失败 0 个", log.Content);

            // 独立实例共享调度数据时，同一个时间窗口里的记录使用相同的 MongoDB 主键。
            var anotherNode = new MicroiQuartzScheduledTask(factory, (_, _, _, _) => Task.FromResult(1), clock, ReadRows);
            await Refresh(anotherNode);
            Assert.Equal(2, logQueue.Records.Count);
            Assert.Equal(log.EventId, logQueue.Records[1].EventId);
            Assert.True(Guid.TryParse(log.EventId, out _));

            jobNames = ["healthy"];
            await Refresh(service);
            Assert.Equal(2, logQueue.Records.Count);

            jobNames = ["new-missing"];
            await Refresh(service);
            var changed = logQueue.Records[2];
            Assert.Contains("无运行触发器 1 个", changed.Content);
            Assert.NotEqual(log.EventId, changed.EventId);

            // 另一个租户的同类故障可独立记录，拒绝入队时下一轮可以补记。
            await Refresh(service, "tenantB");
            var otherTenant = logQueue.Records[3];
            Assert.Equal("tenantB", otherTenant.OsClient);
            Assert.Equal(changed.Content, otherTenant.Content);
            Assert.NotEqual(changed.EventId, otherTenant.EventId);

            clock.UtcNow = clock.UtcNow.AddMinutes(15);
            logQueue.AcceptLogs = false;
            await Refresh(service);
            Assert.Equal(4, logQueue.Records.Count);
            logQueue.AcceptLogs = true;
            await Refresh(service);
            var repeated = logQueue.Records[4];
            Assert.Equal(changed.Content, repeated.Content);
            Assert.NotEqual(changed.EventId, repeated.EventId);
        }
        finally
        {
            locator.SetValue(null, previous);
            await scheduler.Shutdown(false, ct);
        }
    }

    private sealed class ScheduleTimeProvider(DateTimeOffset initial) : TimeProvider
    {
        public DateTimeOffset UtcNow { get; set; } = initial;
        public override DateTimeOffset GetUtcNow() => UtcNow;
    }

    private sealed class ScheduleLogQueue : ISysLogQueue
    {
        public List<SysLogParam> Records { get; } = new();
        public bool AcceptLogs { get; set; } = true;

        public bool Enqueue(SysLogParam log)
        {
            if (!AcceptLogs) return false;
            Records.Add(log);
            return true;
        }

        public SysLogQueueHealth GetHealth() => new();
        public Task FlushAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;
    }

    private static JObject[] ScheduleRows(string tenant, params string[] jobNames) =>
        jobNames.Select(jobName => new JObject { ["Id"] = tenant + "-row", ["JobName"] = jobName }).ToArray();
}
