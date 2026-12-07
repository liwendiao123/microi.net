using System.Collections.Concurrent;
using System.Globalization;
using System.Reflection;
using Microi.net;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Bson;
using MongoDB.Bson.Serialization;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Quartz;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public class ScheduleExecutionLogTests
{
    [Fact]
    public void MongoJobLog_UsesAnExplicitTimePointWithoutChangingStorageOrLegacyFields()
    {
        var time = new DateTime(2026, 12, 31, 18, 30, 4, 123, DateTimeKind.Utc);
        var row = new SysLog { TargetType = ScheduleExecutionLog.TargetType, CreateTime = time.ToLocalTime() };
        var bson = row.ToBsonDocument();
        Assert.False(bson.Contains("CreateTimeUtc"));
        var loaded = BsonSerializer.Deserialize<SysLog>(bson);

        // 使用生产全局 JSON 设置验证可选时间字段不会再次丢掉 UTC 标记或毫秒。
        using var reader = new JsonTextReader(new StringReader(Dos.Common.JsonHelper.Serialize(loaded)))
        {
            DateParseHandling = DateParseHandling.None
        };
        var wire = JObject.Load(reader);
        Assert.Equal("2026-12-31T18:30:04.1230000Z", wire.Value<string>("CreateTimeUtc"));
        Assert.Equal("2026-12-31 18:30:04", wire.Value<string>("CreateTime"));
        loaded.TargetType = "MqttEvent";
        Assert.Null(JObject.Parse(Dos.Common.JsonHelper.Serialize(loaded))["CreateTimeUtc"]);
    }

    [Theory]
    [InlineData("2026-12-31 18:30:04.123Z", 123)]
    [InlineData("2026-12-31T18:30:04.123Z", 123)]
    [InlineData("2027-01-01T02:30:04.123+08:00", 123)]
    [InlineData("2026-12-31 18:30:04", 0)]
    public void MongoLogCursor_RoundTripsThroughTheHttpJsonBinder(string text, int milliseconds)
    {
        var request = JObject.Parse($$"""{"BeforeLogTime":"{{text}}","BeforeLogId":"event-2"}""");
        Assert.True(V8Method.TryReadScheduleLogCursor(request["BeforeLogTime"], request.Value<string>("BeforeLogId"), out var cursor));
        Assert.Equal(new DateTime(2026, 12, 31, 18, 30, 4, milliseconds, DateTimeKind.Utc),
            ScheduleExecutionLog.AsMongoUtc(cursor!.Value));
        Assert.Equal(milliseconds, cursor.Value.Millisecond);
        Assert.Equal($"2026-12-31 18:30:04.{milliseconds.ToString("000", CultureInfo.InvariantCulture)}Z",
            ScheduleExecutionLog.FormatMongoCursor(cursor.Value));
    }

    [Fact]
    public void LogCursor_PreservesLegacySqlWallTimeAndRejectsIncompleteInput()
    {
        var time = new JValue("2026-12-31 18:30:04");
        Assert.True(V8Method.TryReadScheduleLogCursor(time, "row-id", out var cursor));
        Assert.Equal(DateTimeKind.Unspecified, cursor!.Value.Kind);
        Assert.False(V8Method.TryReadScheduleLogCursor(time, "", out _));
        Assert.False(V8Method.TryReadScheduleLogCursor(null, "orphan", out _));
        Assert.False(V8Method.TryReadScheduleLogCursor(new JValue("not-a-date"), "row-id", out _));
        Assert.False(V8Method.TryReadScheduleLogCursor(time, new string('a', 101), out _));
    }

    [Fact]
    public void JobLogEndpoint_RoundTripsTheMongoCursorAndRejectsCrossStorePagination()
    {
        const string tenant = "job-log-read-test";
        const string job = "minute";
        var firstTime = new DateTime(2026, 12, 31, 18, 30, 4, 987, DateTimeKind.Utc);
        var calls = new List<SysLogParam>();
        var mongo = DispatchProxy.Create<IMongoDB, MongoProxy>();
        ((MongoProxy)mongo).GetLogs = request =>
        {
            calls.Add(request);
            if (calls.Count == 3) return new Dos.Common.DosResultList<SysLog>(0, null, "MongoDB unavailable");
            var row = new SysLog
            {
                TargetType = ScheduleExecutionLog.TargetType,
                EventId = calls.Count == 1 ? "event-2" : "event-1",
                CreateTime = calls.Count == 1 ? firstTime : firstTime.AddMilliseconds(-1)
            };
            return new Dos.Common.DosResultList<SysLog>(1, new List<SysLog> { row })
            {
                DataAppend = new { HasMore = calls.Count == 1, BeforeLogTime = row.CreateTime, BeforeLogId = row.EventId }
            };
        };
        using var provider = new ServiceCollection().AddSingleton(mongo).BuildServiceProvider();
        using var tenantScope = V8TenantContext.Enter(tenant);
        using var identity = V8TrustedExecutionContext.Enter(new JObject { ["Id"] = "admin", ["Level"] = DiyCommon.MaxRoleLevel });
        var locator = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        var previous = locator.GetValue(null);
        locator.SetValue(null, provider);
        try
        {
            var method = new V8Method();
            var request = new JObject { ["Action"] = "Logs", ["JobName"] = job, ["SearchMonth"] = "202612", ["PageSize"] = 1 };
            var first = method.ManageScheduleJob(request);
            Assert.Equal(1, first.Code);
            var wire = JObject.Parse(Dos.Common.JsonHelper.Serialize(first));
            Assert.Equal("MongoDB", wire["DataAppend"]!.Value<string>("Source"));
            var before = wire["DataAppend"]!.Value<string>("BeforeLogTime");
            Assert.Equal("2026-12-31 18:30:04.987Z", before);
            Assert.Equal(firstTime, wire["Data"]![0]!.Value<DateTime>("CreateTimeUtc"));

            request["BeforeLogTime"] = before;
            request["BeforeLogId"] = wire["DataAppend"]!.Value<string>("BeforeLogId");
            var next = method.ManageScheduleJob(Dos.Common.JsonHelper.Serialize(request));
            Assert.Equal(1, next.Code);
            Assert.Equal("event-1", Assert.Single(Assert.IsType<List<SysLog>>((object)next.Data)).EventId);
            var received = calls[1];
            Assert.Equal(tenant, received.OsClient);
            Assert.Equal(job, received.TargetId);
            Assert.Equal("202612", received._SearchMonth);
            Assert.Equal(firstTime, received.BeforeLogTime);
            Assert.Equal(DateTimeKind.Utc, received.BeforeLogTime!.Value.Kind);
            Assert.Equal("event-2", received.BeforeLogId);

            var unavailable = method.ManageScheduleJob(request);
            Assert.Equal(0, unavailable.Code);
            Assert.Contains("请刷新后重新查询", unavailable.Msg);
        }
        finally { locator.SetValue(null, previous); }
    }

    [Fact]
    public async Task SchedulerStorageError_IsObservableAndRedacted_EvenWhenQueueFails()
    {
        var queue = new QueueRecorder { Throws = true };
        using var provider = new ServiceCollection().AddSingleton<ISysLogQueue>(queue).BuildServiceProvider();
        var locator = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        var previous = locator.GetValue(null);
        locator.SetValue(null, provider);
        try
        {
            var cause = new SchedulerException("Couldn't acquire next trigger; {\"Password\":\"secret one\"}", new IOException("MongoDB mongodb://user:secret@db:27017; Bearer token.value"));
            await new MicroiSchedulerListener().SchedulerError("scheduler failed", cause, TestContext.Current.CancellationToken);
            var record = Assert.Single(queue.Records);
            Assert.Equal("SchedulerError", record.Action);
            Assert.Contains("Couldn't acquire next trigger", record.Content);
            foreach (var secret in new[] { "secret one", "user:secret", "token.value" }) Assert.DoesNotContain(secret, record.Content);
            var diagnostic = JObject.FromObject(MicroiSchedulingDiagnostics.Read("tenant"));
            Assert.NotNull(diagnostic["LastSchedulerErrorAt"]);
            Assert.Contains("IOException", diagnostic["LastSchedulerError"]!.ToString());
        }
        finally { locator.SetValue(null, previous); }
    }

    [Theory]
    [InlineData(1, false)]
    [InlineData(1, true)]
    [InlineData(0, false)]
    public async Task JobOutcome_PrefersAcknowledgedMongo_AndUsesSqlOnlyOnFailure(int code, bool queueThrows)
    {
        var engine = DispatchProxy.Create<IApiEngine, EngineProxy>();
        ((EngineProxy)engine).ResultCode = code;
        var mongo = DispatchProxy.Create<IMongoDB, MongoProxy>();
        ((MongoProxy)mongo).Fails = queueThrows;
        var forms = DispatchProxy.Create<IFormEngine, FormProxy>();
        using var provider = new ServiceCollection().AddSingleton(engine).AddSingleton(mongo)
            .AddSingleton(forms).BuildServiceProvider();
        var locator = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        var previous = locator.GetValue(null);
        locator.SetValue(null, provider);
        try
        {
            var context = DispatchProxy.Create<IJobExecutionContext, ContextProxy>();
            await new MicroiApiEngineJob().Execute(context);
            Assert.Equal(1, ((EngineProxy)engine).Runs);
            var record = Assert.Single(((MongoProxy)mongo).Records);
            Assert.Equal("job-log-test", record.OsClient);
            Assert.Equal("minute", record.TargetId);
            Assert.Equal(ScheduleExecutionLog.TargetType, record.TargetType);
            Assert.Equal(code == 1, record.Success);
            Assert.Equal(code == 1 ? "Completed" : "Failed", record.Action);
            Assert.NotEmpty(record.EventId);
            Assert.NotNull(record.OccurredAt);
            Assert.Equal(queueThrows ? 1 : 0, ((FormProxy)forms).Writes);
        }
        finally { locator.SetValue(null, previous); }
    }

    public class MongoProxy : DispatchProxy
    {
        public bool Fails;
        public string? FailingTenant;
        public Func<SysLogParam, Dos.Common.DosResultList<SysLog>>? GetLogs;
        public readonly ConcurrentQueue<SysLogParam[]> Batches = new();
        public List<SysLogParam> Records = [];
        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            if (method!.Name == nameof(IMongoDB.GetSysLog) && GetLogs != null)
                return Task.FromResult(GetLogs((SysLogParam)args![0]!));
            if (method.Name != nameof(IMongoDB.AddSysLogs)) throw new InvalidOperationException(method.Name);
            var batch = ((IReadOnlyCollection<SysLogParam>)args![0]!).ToArray();
            Batches.Enqueue(batch);
            lock (Records) Records.AddRange(batch);
            return Task.FromResult(new Dos.Common.DosResult(Fails || batch.Any(x => x.OsClient == FailingTenant) ? 0 : 1));
        }
    }

    [Fact]
    public async Task BusyJobLogsReuseAcknowledgedWritesWithoutMixingTenantsOrMonths()
    {
        var mongo = DispatchProxy.Create<IMongoDB, MongoProxy>();
        var store = (MongoProxy)mongo;
        store.FailingTenant = "offline";
        var forms = DispatchProxy.Create<IFormEngine, FormProxy>();
        using var provider = new ServiceCollection().AddSingleton(mongo).AddSingleton(forms).BuildServiceProvider();
        var locator = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        var previous = locator.GetValue(null);
        locator.SetValue(null, provider);
        try
        {
            var previousMonth = new DateTime(2026, 11, 30, 23, 59, 59);
            var nextMonth = previousMonth.AddSeconds(1);
            await ScheduleExecutionLog.WriteAsync("online", "warmup", "warmup", "Completed", "ready", true, 1, nextMonth);
            store.Batches.Clear();
            var requests = Enumerable.Range(0, 256)
                .Select(i => ScheduleExecutionLog.WriteAsync(i == 255 ? "offline" : "online", "minute",
                    $"event-{i}", "Completed", "ready", true, 1, i < 128 ? previousMonth : nextMonth))
                .ToArray();
            Assert.All(await Task.WhenAll(requests), saved => Assert.True(saved));

            var batches = store.Batches.ToArray();
            Assert.InRange(batches.Length, 5, 32);
            Assert.All(batches, batch =>
            {
                Assert.InRange(batch.Length, 1, 64);
                Assert.Single(batch.Select(x => (x.OsClient, x.OccurredAt!.Value.Month)).Distinct());
            });
            Assert.Equal(256, batches.SelectMany(x => x).Select(x => x.EventId).Distinct().Count());
            var form = (FormProxy)forms;
            Assert.Equal(1, form.Writes);
            Assert.Equal("event-255", form.LastPayload!.Value<string>("Id"));
            Assert.Equal("offline", form.LastPayload!.Value<string>("OsClient"));
        }
        finally { locator.SetValue(null, previous); }
    }

    [Fact]
    public async Task OperationalLogStorage_ReportsFailureWhenBothStoresReject()
    {
        var mongo = DispatchProxy.Create<IMongoDB, MongoProxy>();
        ((MongoProxy)mongo).Fails = true;
        using var provider = new ServiceCollection().AddSingleton(mongo).BuildServiceProvider();
        var locator = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        var previous = locator.GetValue(null);
        locator.SetValue(null, provider);
        try
        {
            var fallbacks = 0;
            var saved = await OperationalLogStorage.WriteAsync(
                new SysLogParam { OsClient = "tenant", TargetType = "MqttEvent" },
                () => { fallbacks++; return Task.FromResult(new Dos.Common.DosResult(0)); });
            Assert.False(saved);
            Assert.Equal(1, fallbacks);
            Assert.Single(((MongoProxy)mongo).Records);
        }
        finally { locator.SetValue(null, previous); }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task LargeJobResult_StopsEnumerationAndRecordsOutcomeInTheAvailableStore(bool mongoFails)
    {
        var mongo = DispatchProxy.Create<IMongoDB, MongoProxy>();
        ((MongoProxy)mongo).Fails = mongoFails;
        var forms = DispatchProxy.Create<IFormEngine, FormProxy>();
        using var provider = new ServiceCollection().AddSingleton(mongo).AddSingleton(forms).BuildServiceProvider();
        var locator = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        var previous = locator.GetValue(null);
        locator.SetValue(null, provider);
        try
        {
            var observedItems = 0;
            IEnumerable<string> Rows()
            {
                var row = new string('x', 512);
                for (var i = 0; i < 10000; i++)
                {
                    observedItems++;
                    yield return row;
                }
            }
            var result = new { Code = 1, Msg = "执行完成", Data = Rows() };
            Assert.True(ScheduleExecutionLog.Success(result));
            Assert.Equal(0, observedItems);

            Assert.True(await ScheduleExecutionLog.WriteAsync(
                "tenant", "large-job", "known-event-id", "Completed", result, true, 42, DateTime.Now));
            Assert.InRange(observedItems, 1, 40);
            var record = Assert.Single(((MongoProxy)mongo).Records);
            Assert.Equal("known-event-id", record.EventId);
            Assert.True(record.Success);
            Assert.Equal("ResultBudgetExceeded", JObject.Parse(record.Content).Value<string>("Reason"));
            var form = (FormProxy)forms;
            Assert.Equal(mongoFails ? 1 : 0, form.Writes);
            if (mongoFails) Assert.Equal(record.EventId, form.LastPayload!.Value<string>("Id"));
        }
        finally { locator.SetValue(null, previous); }
    }

    [Fact]
    public async Task JobExecutionException_RecordsOneRedactedResult_AndDoesNotRefire()
    {
        var engine = DispatchProxy.Create<IApiEngine, EngineProxy>();
        ((EngineProxy)engine).Failure = new InvalidOperationException("数据库连接失败 Password=\"test-secret\"");
        var mongo = DispatchProxy.Create<IMongoDB, MongoProxy>();
        var queue = new QueueRecorder();
        using var provider = new ServiceCollection().AddSingleton(engine).AddSingleton(mongo)
            .AddSingleton<ISysLogQueue>(queue).BuildServiceProvider();
        var locator = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        var previous = locator.GetValue(null);
        locator.SetValue(null, provider);
        try
        {
            var context = DispatchProxy.Create<IJobExecutionContext, ContextProxy>();
            var error = await Assert.ThrowsAsync<JobExecutionException>(() => new MicroiApiEngineJob().Execute(context));
            Assert.False(error.RefireImmediately);
            Assert.Null(error.InnerException);
            Assert.DoesNotContain("test-secret", error.Message);
            Assert.Empty(queue.Records);
            var record = Assert.Single(((MongoProxy)mongo).Records);
            Assert.Equal("Failed", record.Action);
            Assert.DoesNotContain("test-secret", record.Content);
        }
        finally { locator.SetValue(null, previous); }
    }

    [Theory]
    [InlineData(false, false, false)]
    [InlineData(false, true, true)]
    [InlineData(true, false, false)]
    public async Task Listener_LogsNativeJobsWithoutDuplicatingInterfaceEngineLogs(bool apiJob, bool fails, bool mongoFails)
    {
        var mongo = DispatchProxy.Create<IMongoDB, MongoProxy>();
        ((MongoProxy)mongo).Fails = mongoFails;
        var forms = DispatchProxy.Create<IFormEngine, FormProxy>();
        using var provider = new ServiceCollection().AddSingleton(mongo).AddSingleton(forms).BuildServiceProvider();
        var locator = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        var previous = locator.GetValue(null);
        locator.SetValue(null, provider);
        try
        {
            var context = DispatchProxy.Create<IJobExecutionContext, ContextProxy>();
            var fixture = (ContextProxy)context;
            if (!apiJob)
            {
                fixture.Job = JobBuilder.Create<MicroiMyJob>().WithIdentity("native", "group")
                    .UsingJobData("OsClient", "job-log-test").Build();
            }
            var error = fails ? new JobExecutionException("数据库失败 Password=\"test-secret\"") : null;
            await new MicroiJobListener().JobWasExecuted(context, error, TestContext.Current.CancellationToken);
            var records = ((MongoProxy)mongo).Records;
            Assert.Equal(mongoFails ? 1 : 0, ((FormProxy)forms).Writes);
            if (apiJob)
            {
                Assert.Empty(records);
                return;
            }

            var record = Assert.Single(records);
            Assert.Equal(ScheduleExecutionLog.TargetType, record.TargetType);
            Assert.Equal("native", record.TargetId);
            Assert.Equal("job-log-test", record.OsClient);
            Assert.Equal(!fails, record.Success);
            Assert.Equal(fixture.FireTime.LocalDateTime, record.OccurredAt);
            Assert.Equal(15, record.DurationMs);
            Assert.DoesNotContain("test-secret", record.Content);
        }
        finally { locator.SetValue(null, previous); }
    }

    [Fact]
    public void OperationalLogStorage_RedactsSecretsAndBoundsLargePayloads()
    {
        var sanitized = OperationalLogStorage.SanitizeContent("{\"token\":\"secret-value\",\"data\":\"ok\"}");
        Assert.DoesNotContain("secret-value", sanitized);
        Assert.Contains("ok", sanitized);
        Assert.True(OperationalLogStorage.SanitizeContent(new string('x', 20000)).Length <= 16385);
    }

    public class FormProxy : DispatchProxy
    {
        public int Writes;
        public string ExpectedTable = "diy_schedule_job_log";
        public JObject? LastPayload;
        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            if (method!.Name != nameof(IFormEngine.AddFormDataAsync)) throw new InvalidOperationException(method.Name);
            Assert.Equal(ExpectedTable, args![0]);
            LastPayload = JObject.FromObject(args[1]!);
            Writes++;
            return Task.FromResult(new Dos.Common.DosResult(1));
        }
    }

    [Theory]
    [InlineData(false, 0)]
    [InlineData(true, 1)]
    public async Task MqttBusinessLog_WritesMongoFirst_AndFallsBackOnlyOnFailure(bool mongoFails, int sqlWrites)
    {
        var mongo = DispatchProxy.Create<IMongoDB, MongoProxy>();
        ((MongoProxy)mongo).Fails = mongoFails;
        var forms = DispatchProxy.Create<IFormEngine, FormProxy>();
        ((FormProxy)forms).ExpectedTable = "mci_mqtt_log";
        using var provider = new ServiceCollection().AddSingleton(mongo).AddSingleton(forms).BuildServiceProvider();
        var locator = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        var previous = locator.GetValue(null);
        locator.SetValue(null, provider);
        try
        {
            var method = typeof(MicroiMQTT).GetMethod("WriteMqttLogAsync", BindingFlags.NonPublic | BindingFlags.Static)!;
            await (Task)method.Invoke(null, new object?[] { "tenant", "Receive", "device-1", "tenant/tenant/a", "payload" })!;
            var record = Assert.Single(((MongoProxy)mongo).Records);
            Assert.Equal("MqttEvent", record.TargetType);
            Assert.Equal("device-1", record.TargetId);
            Assert.Equal("tenant/tenant/a", record.Api);
            Assert.Equal("payload", record.Content);
            Assert.Equal(sqlWrites, ((FormProxy)forms).Writes);
            if (mongoFails)
            {
                var sql = ((FormProxy)forms).LastPayload!;
                Assert.Equal(record.EventId, sql["Id"]?.ToString());
                Assert.Null(sql["Topic"]); // 该物理表没有 Topic 列。
            }
        }
        finally { locator.SetValue(null, previous); }
    }

    public class EngineProxy : DispatchProxy
    {
        public int ResultCode, Runs;
        public Exception? Failure;
        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            if (method!.Name != nameof(IApiEngine.RunAsync)) throw new InvalidOperationException(method.Name);
            Runs++;
            var param = (JObject)args![0]!;
            Assert.Equal("job-log-test", param["OsClient"]!.ToString());
            if (Failure != null) return Task.FromException<dynamic>(Failure);
            return Task.FromResult<dynamic>(new { Code = ResultCode, Msg = "business result" });
        }
    }
    public class ContextProxy : DispatchProxy
    {
        public IJobDetail Job = JobBuilder.Create<MicroiApiEngineJob>().WithIdentity("minute", "group")
            .UsingJobData("OsClient", "job-log-test").UsingJobData("ApiEngineKey", "test-engine").Build();
        public readonly DateTimeOffset FireTime = DateTimeOffset.UtcNow;
        protected override object? Invoke(MethodInfo? method, object?[]? args) => method!.Name switch
        {
            "get_JobDetail" => Job,
            "get_FireInstanceId" => "run-id",
            "get_ScheduledFireTimeUtc" => (DateTimeOffset?)FireTime,
            "get_FireTimeUtc" => FireTime,
            "get_JobRunTime" => TimeSpan.FromMilliseconds(15),
            "get_Result" => new { Code = 1, Msg = "native result" },
            _ => throw new InvalidOperationException(method.Name)
        };
    }
    private sealed class QueueRecorder : ISysLogQueue
    {
        public bool Throws;
        public List<SysLogParam> Records = [];
        public bool Enqueue(SysLogParam param)
        {
            Records.Add(param);
            if (Throws) throw new IOException("log store unavailable");
            return true;
        }
        public SysLogQueueHealth GetHealth() => new();
        public Task FlushAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;
    }
}
