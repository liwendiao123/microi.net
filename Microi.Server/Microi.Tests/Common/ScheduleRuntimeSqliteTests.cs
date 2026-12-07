using System.Collections.Specialized;
using System.Data;
using System.Data.Common;
using System.Threading.Channels;
using Dos.ORM;
using Microsoft.Data.Sqlite;
using Microi.net;
using Newtonsoft.Json.Linq;
using Quartz;
using Quartz.Impl;
using Quartz.Listener;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public class ScheduleRuntimeSqliteTests
{
    [Fact]
    public async Task CompletionPersistsOnlyRuntimeTimesAndPreservesNewerState()
    {
        const string job = "daily-check";
        const string cron = "0 0/5 * * * ?";
        const string firstScheduled = "2026-12-07 14:00:00";
        const string firstActual = "2026-12-07 14:00:02";
        const string nextScheduled = "2026-12-07 14:05:00";
        const string manualActual = "2026-12-07 14:02:00";
        const string lateWrite = "2026-12-07 14:03:00";
        const string wrongNext = "2026-12-07 14:10:00";
        // Use the existing SQLite adapter, which materializes native results before disposing its command.
        using var fixture = new PasswordSqliteFixture();
        var database = fixture.Db;
        var key = fixture.Tenant;
        await database.FromSql("""
            CREATE TABLE diy_schedule_job (
                Id TEXT PRIMARY KEY, JobName TEXT, Status TEXT, IsDeleted INTEGER,
                LastTime TEXT, NextTime TEXT, CronExpression TEXT, UpdateTime TEXT, ApiEngineKey TEXT
            )
            """).ExecuteNonQueryAsync();
        await database.FromSql("""
            INSERT INTO diy_schedule_job
            VALUES ('row',@job,'正常',0,NULL,@planned,@cron,'config-saved','original-engine')
            """)
            .AddInParameter("job", job).AddInParameter("planned", firstScheduled).AddInParameter("cron", cron)
            .ExecuteNonQueryAsync();
        await ScheduleRuntimeTimeWriter.RecordRegularCompletionAsync(key, job, firstActual, firstScheduled, nextScheduled, cron);
        var regular = Assert.IsType<JObject>(await ScheduleRuntimeTimeWriter.ReadCompletedJobAsync(key, job));
        Assert.Equal(firstActual, regular.Value<string>("LastTime"));
        Assert.Equal(nextScheduled, regular.Value<string>("NextTime"));

        Assert.Equal(1, await ScheduleRuntimeTimeWriter.WriteAsync(database, regular, manualActual, null));
        // A stale read must lose even when the proposed timestamp would otherwise count as new.
        Assert.Equal(0, await ScheduleRuntimeTimeWriter.WriteAsync(database, regular, lateWrite, wrongNext));
        // A late regular completion must preserve the current plan and the last actual execution.
        await ScheduleRuntimeTimeWriter.RecordRegularCompletionAsync(key, job, firstActual, firstScheduled, wrongNext, cron);
        var manual = Assert.IsType<JObject>(await ScheduleRuntimeTimeWriter.ReadCompletedJobAsync(key, job));
        Assert.Equal(manualActual, manual.Value<string>("LastTime"));
        Assert.Equal(nextScheduled, manual.Value<string>("NextTime"));

        fixture.Run("UPDATE diy_schedule_job SET CronExpression='changed-cron' WHERE Id='row'");
        Assert.Equal(0, await ScheduleRuntimeTimeWriter.WriteAsync(database, manual, lateWrite, wrongNext));
        var rescheduled = Assert.IsType<JObject>(await ScheduleRuntimeTimeWriter.ReadCompletedJobAsync(key, job));
        fixture.Run("UPDATE diy_schedule_job SET Status='暂停' WHERE Id='row'");
        Assert.Equal(0, await ScheduleRuntimeTimeWriter.WriteAsync(database, rescheduled, lateWrite, wrongNext));
        Assert.Null(await ScheduleRuntimeTimeWriter.ReadCompletedJobAsync(key, job));
        fixture.Run("UPDATE diy_schedule_job SET Status='正常',IsDeleted=1 WHERE Id='row'");
        Assert.Equal(0, await ScheduleRuntimeTimeWriter.WriteAsync(database, rescheduled, lateWrite, wrongNext));
        Assert.Null(await ScheduleRuntimeTimeWriter.ReadCompletedJobAsync(key, job));

        var row = Assert.Single(fixture.Run("SELECT * FROM diy_schedule_job WHERE Id='row'").Rows.Cast<DataRow>());
        Assert.Equal(job, row.Field<string>("JobName"));
        Assert.Equal("正常", row.Field<string>("Status"));
        Assert.Equal(1L, row.Field<long>("IsDeleted"));
        Assert.Equal(manualActual, row.Field<string>("LastTime"));
        Assert.Equal(nextScheduled, row.Field<string>("NextTime"));
        Assert.Equal("changed-cron", row.Field<string>("CronExpression"));
        Assert.Equal("config-saved", row.Field<string>("UpdateTime"));
        Assert.Equal("original-engine", row.Field<string>("ApiEngineKey"));
    }

    [Fact]
    public async Task CompletionReadsReplacementTriggerWhenSnapshotIsOldAndContinuesAfterReadFailure()
    {
        const string job = "daily";
        const string firstActual = "2026-12-07 14:00:02";
        const string firstScheduled = "2026-12-07 14:00:00";
        const string nextFromOldContext = "2026-12-07 14:05:00";
        const string nextFromCurrentTrigger = "2026-12-07 15:05:00";
        using var fixture = new PasswordSqliteFixture();
        var tenant = fixture.Tenant;
        fixture.Run("""
            CREATE TABLE diy_schedule_job (
                Id TEXT PRIMARY KEY, JobName TEXT, Status TEXT, IsDeleted INTEGER,
                LastTime TEXT, NextTime TEXT, CronExpression TEXT
            )
            """);
        fixture.Run("INSERT INTO diy_schedule_job VALUES ('job','daily','正常',0,NULL,NULL,'original')");
        var reads = 0;
        await ScheduleRuntimeTimeWriter.RecordRegularCompletionAsync(tenant, new(job,
            firstActual, firstScheduled, nextFromOldContext, "original", () =>
            {
                reads++;
                return Task.FromResult(nextFromCurrentTrigger);
            }));
        var row = await ScheduleRuntimeTimeWriter.ReadCompletedJobAsync(tenant, job);
        Assert.Equal(1, reads);
        Assert.Equal(firstActual, row.Value<string>("LastTime"));
        Assert.Equal(nextFromCurrentTrigger, row.Value<string>("NextTime"));

        const string retryActual = "2026-12-07 14:07:00";
        await ScheduleRuntimeTimeWriter.RecordRegularCompletionAsync(tenant, new(job,
            retryActual, firstScheduled, nextFromOldContext, "old-changed", () => throw new TimeoutException()));
        row = await ScheduleRuntimeTimeWriter.ReadCompletedJobAsync(tenant, job);
        Assert.Equal(retryActual, row.Value<string>("LastTime"));
        Assert.Equal(nextFromCurrentTrigger, row.Value<string>("NextTime"));
    }

    [Fact]
    public async Task QuartzCronCompletesTwiceAndPersistsBothTimesThroughNativeReaders()
    {
        const string cron = "0/2 * * * * ?";
        var tenant = "schedule-clock-" + Guid.NewGuid().ToString("N");
        var connectionString = $"Data Source={tenant};Mode=Memory;Cache=Shared;Pooling=False";
        using var keeper = new SqliteConnection(connectionString);
        await keeper.OpenAsync(TestContext.Current.CancellationToken);
        var database = new DbSession(new Database(new NativeSqliteProvider(connectionString)));
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        deadline.CancelAfter(TimeSpan.FromSeconds(20));
        var ct = deadline.Token;
        var factory = new StdSchedulerFactory(new NameValueCollection
        {
            ["quartz.scheduler.instanceName"] = tenant,
            ["quartz.threadPool.threadCount"] = "1",
            ["quartz.jobStore.type"] = "Quartz.Simpl.RAMJobStore, Quartz"
        });
        var scheduler = await factory.GetScheduler(ct);
        try
        {
            Assert.True(OsClientExtend.ClientList.TryAdd(tenant, new OsClientSecret { OsClient = tenant, Db = database }));
            var capture = new CompletionCapture(keeper);
            scheduler.ListenerManager.AddJobListener(new MicroiJobListener());
            scheduler.ListenerManager.AddTriggerListener(capture);
            var job = JobBuilder.Create<ClockOnlyJob>().WithIdentity("clock", tenant)
                .UsingJobData("OsClient", tenant).Build();
            var trigger = TriggerBuilder.Create().WithIdentity(job.Key.Name, job.Key.Group)
                .ForJob(job.Key).StartAt(DateTimeOffset.UtcNow.AddSeconds(1))
                .WithCronSchedule(cron, builder => builder.InTimeZone(TimeZoneInfo.Utc).WithMisfireHandlingInstructionDoNothing())
                .Build();
            var firstScheduled = await scheduler.ScheduleJob(job, trigger, ct);
            await database.FromSql("""
                CREATE TABLE diy_schedule_job (
                    Id TEXT PRIMARY KEY, JobName TEXT, Status TEXT, IsDeleted INTEGER,
                    LastTime TEXT, NextTime TEXT, CronExpression TEXT
                )
                """).ExecuteNonQueryAsync();
            await database.FromSql("""
                INSERT INTO diy_schedule_job VALUES ('row','clock','正常',0,NULL,@scheduled,@cron)
                """)
                .AddInParameter("scheduled", ScheduleRuntimeTimeWriter.FormatFireTime(firstScheduled))
                .AddInParameter("cron", cron).ExecuteNonQueryAsync();
            using (var seed = keeper.CreateCommand())
            {
                seed.CommandText = "SELECT JobName, CronExpression, NextTime FROM diy_schedule_job WHERE Id='row'";
                using var row = seed.ExecuteReader();
                Assert.True(row.Read());
                Assert.Equal(job.Key.Name, row.GetString(0));
                Assert.Equal(cron, row.GetString(1));
                Assert.Equal(ScheduleRuntimeTimeWriter.FormatFireTime(firstScheduled), row.GetString(2));
            }

            var seeded = Assert.IsType<JObject>(await ScheduleRuntimeTimeWriter.ReadCompletedJobAsync(tenant, job.Key.Name));
            Assert.Null(ScheduleRuntimeTimeWriter.ReadTime(seeded["LastTime"]));
            var preflightTime = ScheduleRuntimeTimeWriter.FormatFireTime(firstScheduled.AddMinutes(-1));
            Assert.Equal(1, await ScheduleRuntimeTimeWriter.WriteAsync(database, seeded, preflightTime, null));
            await database.FromSql("UPDATE diy_schedule_job SET LastTime=NULL WHERE Id='row'").ExecuteNonQueryAsync();

            database.Db.OnLog += capture.ObserveCommand;
            await scheduler.Start(ct);
            CompletedClockTick? previous = null;
            for (var run = 1; run <= 2; run++)
            {
                var execution = await capture.ReadAsync(ct);
                Assert.Equal("clock-executed", Assert.IsType<string>(execution.Result));
                Assert.Equal(execution.ActualFireTime, execution.PersistedLastTime);
                Assert.Equal(execution.NextFireTime, execution.PersistedNextTime);
                Assert.Equal(run, execution.Selects);
                Assert.Equal(run, execution.Updates);
                if (previous != null)
                {
                    Assert.True(string.CompareOrdinal(execution.PersistedLastTime, previous.PersistedLastTime) > 0);
                    Assert.True(string.CompareOrdinal(execution.PersistedNextTime, previous.PersistedNextTime) > 0);
                }
                previous = execution;
            }
        }
        finally
        {
            try { await scheduler.Shutdown(waitForJobsToComplete: true); }
            finally { OsClientExtend.ClientList.TryRemove(tenant, out _); }
        }
    }

    // Re-implement the job body to avoid outbound services while exercising the usual API job completion listener.
    public sealed class ClockOnlyJob : MicroiApiEngineJob, IJob
    {
        Task IJob.Execute(IJobExecutionContext context)
        {
            context.Result = "clock-executed";
            return Task.CompletedTask;
        }
    }

    private sealed record CompletedClockTick(object? Result, string ActualFireTime, string NextFireTime,
        string? PersistedLastTime, string? PersistedNextTime, int Selects, int Updates);

    private sealed class CompletionCapture(SqliteConnection keeper) : TriggerListenerSupport
    {
        private readonly Channel<CompletedClockTick> _executions = Channel.CreateUnbounded<CompletedClockTick>();
        private int _selects;
        private int _updates;
        public override string Name => nameof(CompletionCapture);

        internal ValueTask<CompletedClockTick> ReadAsync(CancellationToken ct) => _executions.Reader.ReadAsync(ct);

        internal void ObserveCommand(string log)
        {
            if (log.StartsWith("Text:\tSELECT ", StringComparison.OrdinalIgnoreCase)) Interlocked.Increment(ref _selects);
            if (log.StartsWith("Text:\tUPDATE ", StringComparison.OrdinalIgnoreCase)) Interlocked.Increment(ref _updates);
        }

        // Quartz invokes this after its job completion listeners and before the next job starts.
        public override Task TriggerComplete(ITrigger trigger, IJobExecutionContext context,
            SchedulerInstruction triggerInstructionCode, CancellationToken cancellationToken = default)
        {
            try
            {
                using var command = keeper.CreateCommand();
                command.CommandText = "SELECT LastTime, NextTime FROM diy_schedule_job WHERE Id='row'";
                using var row = command.ExecuteReader();
                if (!row.Read()) throw new InvalidOperationException("The scheduled job row disappeared.");
                _executions.Writer.TryWrite(new CompletedClockTick(context.Result,
                    ScheduleRuntimeTimeWriter.FormatFireTime(context.FireTimeUtc),
                    ScheduleRuntimeTimeWriter.FormatFireTime(context.NextFireTimeUtc),
                    row.IsDBNull(0) ? null : row.GetString(0), row.IsDBNull(1) ? null : row.GetString(1),
                    Volatile.Read(ref _selects), Volatile.Read(ref _updates)));
            }
            catch (Exception exception) { _executions.Writer.TryComplete(exception); }
            return Task.CompletedTask;
        }
    }

    private sealed class NativeSqliteProvider : DbProvider
    {
        internal NativeSqliteProvider(string connectionString)
            : base(connectionString, SqliteFactory.Instance, '[', ']', '@')
        {
            DatabaseType = DatabaseType.Sqlite3;
        }

        public override string RowAutoID => "SELECT last_insert_rowid()";
        public override bool SupportBatch => false;

        public override void PrepareCommand(DbCommand command)
        {
            base.PrepareCommand(command);
            // DOS.ORM uses zero for an unspecified size. SQLite treats zero as a zero-length limit.
            foreach (DbParameter parameter in command.Parameters)
                if (parameter.Size == 0) parameter.Size = -1;
        }
    }
}
