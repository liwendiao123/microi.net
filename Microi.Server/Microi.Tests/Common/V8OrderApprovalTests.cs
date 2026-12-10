using System.Diagnostics;
using System.Data.Common;
using System.Reflection;
using System.Text.Json;
using Dos.Common;
using Dos.ORM;
using Jint;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microi.net;
using MySqlConnector;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class V8OrderApprovalTests(ITestOutputHelper output)
{
    private const string ApprovalCode = """
        (async () => {
            const request = V8.Param;
            const order = await V8.Action.Load(request.Id);
            if (order === null || order.Version !== request.Version || order.Status !== 0) {
                return { Code: 0, Data: 0 };
            }
            const amount = order.Lines.map(line => line.Amount).reduce((sum, amount) => sum + amount, 0);
            const saved = await V8.Action.Save(request.Id, request.Version, amount);
            return { Code: saved ? 1 : 0, Data: saved ? amount : 0 };
        })()
        """;

    [Fact]
    public async Task NativeAndV8ApproveTheSameOrderAndRejectReplays()
    {
        using var runtime = new RuntimeFixture();
        using var database = new ApprovalDatabase();
        var cancellation = TestContext.Current.CancellationToken;
        await using var app = await StartHttpAsync(database, cancellation);
        using var client = new HttpClient { BaseAddress = GetAddress(app) };
        using var sameRequest = new StringContent("""{"Id":1,"Version":1}""", System.Text.Encoding.UTF8, "application/json");
        foreach (var route in new[] { "/native", "/apiengine/approve-order" })
        {
            database.Seed(1, 16);
            using var approved = await client.PostAsync(route, sameRequest, cancellation);
            var response = JObject.Parse(await approved.Content.ReadAsStringAsync(cancellation));
            Assert.Equal(1, response.Value<int>("Code"));
            Assert.Equal(136, response.Value<int>("Data"));
            using var replay = await client.PostAsync(route, sameRequest, cancellation);
            Assert.Equal(0, JObject.Parse(await replay.Content.ReadAsStringAsync(cancellation)).Value<int>("Code"));
            Assert.Equal((1, 1, 136L, 136L), database.ReadBack());
        }
    }

    [Theory]
    [InlineData(1)]
    [InlineData(0)]
    public void PlainNumericV8ResultKeepsTheSameCommitCode(int expected)
    {
        using var engine = new V8Engine().CreateEngine();
        var result = engine.Evaluate($"({{Code:{expected}, Data:42}})").ToObject();
        Assert.True(ApiEngineNumericResult.TryRead(result, out var code, out var data));
        var previous = JObject.FromObject(result).ToObject<DosResult>()!;
        Assert.Equal(previous.Code, code);
        Assert.Equal(42d, data);

        Assert.False(ApiEngineNumericResult.TryRead(engine.Evaluate("({Code:0, Data:{ nested: true }})").ToObject(), out _, out _));
        Assert.False(ApiEngineNumericResult.TryRead(engine.Evaluate("({code:1, Data:42})").ToObject(), out _, out _));
    }

    [Fact]
    public async Task ApprovalBenchmarkUsesIdenticalRequestsAndSqlWhenSelected()
    {
        // 性能试验必须指向既有 MySQL 验收库，并在写入前回读归属标记。
        if (Environment.GetEnvironmentVariable("MICROI_TEST_V8_APPROVAL_BENCHMARK") != "1") return;
        using var runtime = new RuntimeFixture();
        using var database = ApprovalDatabase.OpenMySqlFixture();
        var cancellation = TestContext.Current.CancellationToken;
        await database.VerifyAsyncOwnedTransaction(cancellation);
        // 同时保留生产默认配额对比与同配额对比。后者只限制 C# 对照入口，便于定位执行器开销。
        var matchNativeConcurrency = Environment.GetEnvironmentVariable("MICROI_TEST_V8_APPROVAL_MATCH_NATIVE_CAP") == "1";
        var singlePass = Environment.GetEnvironmentVariable("MICROI_TEST_V8_APPROVAL_SINGLE_PASS") == "1";
        var reuseSeededLines = Environment.GetEnvironmentVariable("MICROI_TEST_V8_APPROVAL_KEEP_LINES") == "1";
        // 保留原脚本作基线。单次遍历方案校验相同金额及写入结果，只减少中间数组。
        var approvalCode = singlePass
            ? ApprovalCode.Replace("order.Lines.map(line => line.Amount).reduce((sum, amount) => sum + amount, 0)",
                "order.Lines.reduce((sum, line) => sum + line.Amount, 0)")
            : ApprovalCode;
        var limits = V8ConcurrencyDefaults.Current;
        using var nativeGate = matchNativeConcurrency ? new SemaphoreSlim(limits.Key, limits.Key) : null;
        await using var app = await StartHttpAsync(database, cancellation, nativeGate, approvalCode);
        using var handler = new SocketsHttpHandler { MaxConnectionsPerServer = 64 };
        using var client = new HttpClient(handler) { BaseAddress = GetAddress(app) };
        var routes = new[] { "/native", "/apiengine/approve-order" };
        var version = typeof(Engine).Assembly.GetName().Version?.ToString();

        foreach (var (concurrency, rows, count) in new[] { (1, 16, 400), (16, 16, 2400), (64, 16, 4800), (16, 400, 960) })
        {
            int? fixtureCount = reuseSeededLines ? count : null;
            foreach (var route in routes)
                await RunWaveAsync(client, database, route, concurrency, rows, Math.Max(64, concurrency * 4), cancellation, fixtureCount);
            // 交替先跑两条路径，避免预热、数据库刷盘或同机负载只影响固定一方。
            for (var round = 0; round < 6; round++)
            {
                foreach (var route in round % 2 == 0 ? routes : routes.Reverse())
                {
                    var result = await RunWaveAsync(client, database, route, concurrency, rows, count, cancellation, fixtureCount);
                    output.WriteLine("V8_ORDER_APPROVAL " + JsonSerializer.Serialize(new
                    {
                        version, round, route, concurrency, rows, count, matchNativeConcurrency, singlePass, reuseSeededLines,
                        limits = new { limits.Key, limits.Tenant, limits.Global },
                        serverGc = System.Runtime.GCSettings.IsServerGC, result
                    }));
                }
            }
        }
    }

    [Fact]
    public async Task LongApprovalKeepsTheRequestEngineAliveWhenSelected()
    {
        if (Environment.GetEnvironmentVariable("MICROI_TEST_V8_WAIT_OVER_FIVE_MINUTES") != "1") return;
        using var runtime = new RuntimeFixture();
        await Task.WhenAll(VerifyAsync(true), VerifyAsync(false));

        async Task VerifyAsync(bool unlimited)
        {
            var timer = Stopwatch.StartNew();
            var options = new CreateV8EngineParam { UnlimitedRuntime = unlimited, Timeout = 600 };
            using var engine = new V8Engine().CreateEngine(options);
            var context = new V8EngineParam
            {
                Engine = engine,
                OsClient = RuntimeFixture.Tenant,
                ApiEngineKey = unlimited ? "long-approval" : null,
                EventName = unlimited ? null : "FormSubmitBefore",
                Timeout = options.Timeout,
                ExternalCancellationToken = TestContext.Current.CancellationToken,
                Limits = options.ToExecutionLimitInfo(),
                V8Code = """
                    V8.Param = { order: { detail: [40, 2] } };
                    setTimeout(() => {
                        V8.Result = { Code: 1, Data: V8.Param.order.detail.reduce((a, b) => a + b, 0) };
                    }, 305000);
                    """
            };
            var result = await new V8Engine().Run(context);
            Assert.True(result.Code == 1, result.Msg);
            Assert.Equal(42, JObject.FromObject((object)result.Data.Result).Value<int>("Data"));
            Assert.True(timer.Elapsed >= TimeSpan.FromMinutes(5));
            output.WriteLine($"V8_LONG_APPROVAL unlimited={unlimited} elapsedSeconds={timer.Elapsed.TotalSeconds:F2}");
        }
    }

    private static async Task<WebApplication> StartHttpAsync(ApprovalDatabase database, CancellationToken cancellation,
        SemaphoreSlim? nativeGate = null, string approvalCode = ApprovalCode)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Services.ConfigureHttpJsonOptions(options => options.SerializerOptions.PropertyNamingPolicy = null);
        var app = builder.Build();
        var pressureOptions = RequestPressureGuardOptions.FromConfiguration();
        app.Use(async (http, next) =>
        {
            using var requestLease = await RequestPressureGuardService.TryEnterAsync(
                http.Request.Path, RuntimeFixture.Tenant, pressureOptions, http.RequestAborted);
            if (requestLease.IsEntered) await next(http);
            else http.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        });
        app.MapPost("/native", async (ApprovalRequest request, HttpContext http) =>
        {
            if (nativeGate != null) await nativeGate.WaitAsync(http.RequestAborted);
            try
            {
                return await database.ExecuteAsync(request.Id,
                    transaction => RunNativeAsync(transaction, request, http.RequestAborted), http.RequestAborted);
            }
            finally { nativeGate?.Release(); }
        });
        app.MapPost("/apiengine/approve-order", async (ApprovalRequest request, HttpContext http) =>
        {
            var queuedAt = Stopwatch.GetTimestamp();
            using var admission = await V8Engine.TryAcquireV8ExecutionLease(
                RuntimeFixture.Tenant, "approve-order", null, http.RequestAborted);
            if (admission == null) throw new InvalidOperationException(V8Engine.ExecutionQueueUnavailable().Msg);
            var admissionWaitMs = Stopwatch.GetElapsedTime(queuedAt).TotalMilliseconds;
            return await database.ExecuteAsync(request.Id, async transaction =>
            {
                transaction.AdmissionWaitMs = admissionWaitMs;
                var context = new V8EngineParam
                {
                    OsClient = RuntimeFixture.Tenant,
                    ApiEngineKey = "approve-order",
                    ExternalCancellationToken = http.RequestAborted,
                    V8Code = approvalCode,
                    Param = new JObject { ["Id"] = request.Id, ["Version"] = request.Version },
                    Limits = new CreateV8EngineParam { UnlimitedRuntime = true }.ToExecutionLimitInfo(),
                    Action =
                    {
                        ["Load"] = new Func<int, Task<Order?>>(id => transaction.LoadAsync(id, http.RequestAborted)),
                        ["Save"] = new Func<int, int, int, Task<bool>>((id, version, amount) =>
                            transaction.SaveAsync(id, version, amount, http.RequestAborted))
                    }
                };
                var engineStarted = Stopwatch.GetTimestamp();
                using var engine = new V8Engine().CreateEngine(new CreateV8EngineParam { UnlimitedRuntime = true });
                transaction.EngineCreationMs = Stopwatch.GetElapsedTime(engineStarted).TotalMilliseconds;
                context.Engine = engine;
                var executionStarted = Stopwatch.GetTimestamp();
                var result = await new V8Engine().RunWithLease(context, admission);
                transaction.EngineRunMs = Stopwatch.GetElapsedTime(executionStarted).TotalMilliseconds;
                if (result.Code != 1) throw new InvalidOperationException(result.Msg);
                var response = ReadApprovalResult((object)result.Data.Result);
                if (response.Code == 1) await transaction.CommitAsync(http.RequestAborted);
                return response;
            }, http.RequestAborted);
        });
        try
        {
            await app.StartAsync(cancellation);
            return app;
        }
        catch
        {
            await app.DisposeAsync();
            throw;
        }
    }

    private static Uri GetAddress(WebApplication app) => new(
        app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single());

    private static ApprovalResult ReadApprovalResult(object result)
    {
        if (ApiEngineNumericResult.TryRead(result, out var code, out var amount))
            return new ApprovalResult(code, Convert.ToInt32(amount));
        var payload = JObject.FromObject(result);
        return new ApprovalResult(payload.Value<int>("Code"), payload.Value<int>("Data"));
    }

    private static async Task<ApprovalResult> RunNativeAsync(ApprovalTransaction transaction, ApprovalRequest request,
        CancellationToken cancellation)
    {
        var order = await transaction.LoadAsync(request.Id, cancellation);
        if (order is null || order.Version != request.Version || order.Status != 0) return new(0, 0);
        var amount = order.Lines.Sum(line => line.Amount);
        if (!await transaction.SaveAsync(request.Id, request.Version, amount, cancellation)) return new(0, 0);
        await transaction.CommitAsync(cancellation);
        return new(1, amount);
    }

    private static async Task<Wave> RunWaveAsync(HttpClient client, ApprovalDatabase database, string route,
        int concurrency, int rowCount, int count, CancellationToken cancellation, int? fixtureCount = null)
    {
        database.Seed(fixtureCount ?? count, rowCount, reuseLines: fixtureCount.HasValue);
        var serverSamples = database.Timings = new ServerTiming[count];
        var samples = new double[count];
        var expected = rowCount * (rowCount + 1) / 2;
        var next = 0;
        var active = 0;
        var maximum = 0;
        var failures = 0;
        using var process = Process.GetCurrentProcess();
        var cpuStart = process.TotalProcessorTime;
        var allocatedStart = GC.GetTotalAllocatedBytes(precise: true);
        var started = Stopwatch.StartNew();
        await Task.WhenAll(Enumerable.Range(0, concurrency).Select(async _ =>
        {
            while (true)
            {
                var id = Interlocked.Increment(ref next);
                if (id > count) return;
                var tick = Stopwatch.GetTimestamp();
                int current = Interlocked.Increment(ref active);
                int observed;
                while (current > (observed = Volatile.Read(ref maximum)) &&
                    Interlocked.CompareExchange(ref maximum, current, observed) != observed) { }
                try
                {
                    using var data = new StringContent($"{{\"Id\":{id},\"Version\":1}}", System.Text.Encoding.UTF8, "application/json");
                    using var response = await client.PostAsync(route, data, cancellation);
                    if (!response.IsSuccessStatusCode)
                    {
                        Interlocked.Increment(ref failures);
                        continue;
                    }
                    using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellation));
                    var body = document.RootElement;
                    if (body.GetProperty("Code").GetInt32() != 1 ||
                        body.GetProperty("Data").GetInt32() != expected) Interlocked.Increment(ref failures);
                }
                finally
                {
                    Interlocked.Decrement(ref active);
                    samples[id - 1] = Stopwatch.GetElapsedTime(tick).TotalMilliseconds;
                }
            }
        }));
        started.Stop();
        var allocated = GC.GetTotalAllocatedBytes(precise: true) - allocatedStart;
        var cpu = (process.TotalProcessorTime - cpuStart).TotalMilliseconds;
        Assert.Equal(0, failures);
        Assert.Equal((count, count, (long)count * expected, (long)count * expected), database.ReadBack());
        Assert.All(serverSamples, sample => Assert.True(sample.Elapsed > 0));
        var slowest = Array.IndexOf(samples, samples.Max());
        var stages = serverSamples[slowest];
        var tail = new TailTiming(samples[slowest], stages.Queue, stages.TransactionOpen, stages.Approval,
            Math.Max(0, samples[slowest] - stages.Elapsed));
        var slowestApproval = serverSamples.MaxBy(sample => sample.Approval);
        var meanServerTiming = new ServerTiming(
            serverSamples.Average(sample => sample.Elapsed), serverSamples.Average(sample => sample.Queue),
            serverSamples.Average(sample => sample.TransactionOpen), serverSamples.Average(sample => sample.Approval),
            serverSamples.Average(sample => sample.EngineCreation), serverSamples.Average(sample => sample.EngineRun),
            serverSamples.Average(sample => sample.Sql), serverSamples.Average(sample => sample.Commit));
        Array.Sort(samples);
        double Percentile(double value) => samples[(int)Math.Ceiling(samples.Length * value) - 1];
        return new((count - failures) / started.Elapsed.TotalSeconds, samples.Average(), Percentile(.50), Percentile(.95),
            Percentile(.99), maximum, failures, cpu, allocated / count, tail, slowestApproval, meanServerTiming);
    }

    private sealed record Wave(double Rps, double Mean, double P50, double P95, double P99, int MaxInFlight,
        int Failed, double CpuMs, long AllocatedBytesPerRequest, TailTiming SlowestRequest,
        ServerTiming SlowestApproval, ServerTiming MeanServerTiming);
    private sealed record TailTiming(double RequestMs, double QueueMs, double TransactionOpenMs,
        double ApprovalMs, double OutsideHandlerMs);
    private readonly record struct ServerTiming(double Elapsed, double Queue, double TransactionOpen, double Approval,
        double EngineCreation, double EngineRun, double Sql, double Commit);
    public sealed record ApprovalRequest(int Id, int Version);
    public sealed record ApprovalResult(int Code, int Data);
    public sealed record ApprovalLine(int Amount);
    public sealed record Order(int Version, int Status, ApprovalLine[] Lines);

    private sealed class ApprovalDatabase : IDisposable
    {
        private readonly string? _sqlitePath;
        private readonly string _connectionString;
        private readonly DbConnection _anchor;
        private int _seededOrderCount;
        private int _seededRowCount;
        private readonly SemaphoreSlim? _sqliteWriter;
        private readonly string _orders;
        private readonly string _lines;
        private readonly string _audit;
        internal ServerTiming[]? Timings { get; set; }

        internal ApprovalDatabase()
        {
            _sqlitePath = Path.Combine(Path.GetTempPath(), $"microi-approval-{Guid.NewGuid():N}.db");
            _sqliteWriter = new(1);
            _connectionString = new SqliteConnectionStringBuilder
            {
                DataSource = _sqlitePath, Pooling = false, DefaultTimeout = 20
            }.ToString();
            _orders = "orders";
            _lines = "line";
            _audit = "audit";
            _anchor = new SqliteConnection(_connectionString);
            _anchor.Open();
            using var command = _anchor.CreateCommand();
            command.CommandText = """
                PRAGMA journal_mode=WAL;
                CREATE TABLE orders (id INTEGER PRIMARY KEY, version INTEGER NOT NULL, status INTEGER NOT NULL, amount INTEGER NOT NULL);
                CREATE TABLE line (order_id INTEGER NOT NULL, amount INTEGER NOT NULL, PRIMARY KEY (order_id, amount));
                CREATE TABLE audit (order_id INTEGER PRIMARY KEY, amount INTEGER NOT NULL);
                """;
            command.ExecuteNonQuery();
        }

        private ApprovalDatabase(MySqlConnection anchor)
        {
            _anchor = anchor;
            _connectionString = anchor.ConnectionString;
            var prefix = "mci_approval_" + Guid.NewGuid().ToString("N");
            _orders = prefix + "_orders";
            _lines = prefix + "_lines";
            _audit = prefix + "_audit";
        }

        internal static ApprovalDatabase OpenMySqlFixture()
        {
            var connectionString = Environment.GetEnvironmentVariable("MICROI_TEST_V8_APPROVAL_MYSQL_CONNECTION");
            var owner = Environment.GetEnvironmentVariable("MICROI_TEST_V8_APPROVAL_MYSQL_OWNER");
            Assert.False(string.IsNullOrWhiteSpace(connectionString), "缺少已授权 MySQL 验收连接。");
            Assert.False(string.IsNullOrWhiteSpace(owner), "缺少 MySQL 验收库归属。");
            var options = new MySqlConnectionStringBuilder(connectionString)
            {
                Pooling = true,
                MaximumPoolSize = 65,
                PersistSecurityInfo = false
            };
            Assert.False(string.IsNullOrWhiteSpace(options.Database), "必须显式选择隔离 MySQL 库。");
            using var ownership = new MySqlConnection(options.ConnectionString);
            ownership.Open();
            using (var command = ownership.CreateCommand())
            {
                command.CommandText = "SELECT TaskId FROM _ui_full_owner LIMIT 2";
                using var rows = command.ExecuteReader();
                Assert.True(rows.Read(), "MySQL 验收库没有归属标记。");
                Assert.Equal(owner, rows.GetString(0));
                Assert.False(rows.Read(), "MySQL 验收库归属不唯一。");
            }
            var anchor = new MySqlConnection(options.ConnectionString);
            var fixture = new ApprovalDatabase(anchor);
            try
            {
                anchor.Open();
                fixture.CreateMySqlTables();
                return fixture;
            }
            catch
            {
                fixture.Dispose();
                throw;
            }
        }

        private void CreateMySqlTables()
        {
            using var command = _anchor.CreateCommand();
            command.CommandText = $"""
                CREATE TABLE {_orders} (id INT PRIMARY KEY, version INT NOT NULL, status INT NOT NULL, amount INT NOT NULL) ENGINE=InnoDB;
                CREATE TABLE {_lines} (order_id INT NOT NULL, amount INT NOT NULL, PRIMARY KEY (order_id, amount)) ENGINE=InnoDB;
                CREATE TABLE {_audit} (order_id INT PRIMARY KEY, amount INT NOT NULL) ENGINE=InnoDB;
                """;
            command.ExecuteNonQuery();
        }

        internal async Task VerifyAsyncOwnedTransaction(CancellationToken cancellationToken)
        {
            var session = Dos.ORM.MySql.MySqlProvider.CreatePlatformSession(_connectionString);
            using (var cancelled = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken))
            {
                await cancelled.CancelAsync();
                await Assert.ThrowsAnyAsync<OperationCanceledException>(() => session.BeginTransactionAsync(cancelled.Token));
            }

            var sql = $"INSERT INTO {_audit} (order_id, amount) VALUES (@id, @amount)";
            for (var commit = 0; commit < 2; commit++)
            {
                using var transaction = await session.BeginTransactionAsync(cancellationToken);
                Assert.Equal(1, await transaction.FromSql(sql).AddInParameter("@id", 1)
                    .AddInParameter("@amount", 7).ExecuteNonQueryAsync());
                if (commit == 0) transaction.Rollback();
                else await transaction.CommitFromHostAsync();
                Assert.Equal((0, commit, 0L, commit * 7L), ReadBack());
            }
        }

        private async Task<ApprovalTransaction> BeginAsync(CancellationToken cancellation)
        {
            DbConnection connection = _sqlitePath is null
                ? new MySqlConnection(_connectionString)
                : new SqliteConnection(_connectionString);
            try
            {
                await connection.OpenAsync(cancellation);
                var transaction = await connection.BeginTransactionAsync(cancellation);
                return new ApprovalTransaction(connection, transaction, _orders, _lines, _audit);
            }
            catch
            {
                await connection.DisposeAsync();
                throw;
            }
        }

        internal void Seed(int count, int rowCount, bool reuseLines = false)
        {
            using var transaction = _anchor.BeginTransaction();
            using var command = _anchor.CreateCommand();
            command.Transaction = transaction;
            if (reuseLines && _sqlitePath is null && _seededOrderCount == count && _seededRowCount == rowCount)
            {
                // 审批只修改订单和审计。保留明细可减少每轮之间的大批量刷盘，两个入口继续读取相同明细。
                command.CommandText = $"DELETE FROM {_audit}; UPDATE {_orders} SET version=1,status=0,amount=0 WHERE status<>0;";
                command.ExecuteNonQuery();
                transaction.Commit();
                return;
            }
            command.CommandText = _sqlitePath is not null ? """
                DELETE FROM audit; DELETE FROM line; DELETE FROM orders;
                WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM ids WHERE n < @count)
                INSERT INTO orders SELECT n, 1, 0, 0 FROM ids;
                WITH RECURSIVE amounts(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM amounts WHERE n < @rows)
                INSERT INTO line SELECT id, n FROM orders CROSS JOIN amounts;
                """ : $"""
                DELETE FROM {_audit}; DELETE FROM {_lines}; DELETE FROM {_orders};
                INSERT INTO {_orders} SELECT n, 1, 0, 0 FROM ({MySqlNumbers}) numbers WHERE n <= @count ORDER BY n;
                INSERT INTO {_lines}
                SELECT id, n FROM {_orders} CROSS JOIN ({MySqlNumbers}) numbers WHERE n <= @rows ORDER BY id, n;
                """;
            AddParameter(command, "@count", count);
            AddParameter(command, "@rows", rowCount);
            command.ExecuteNonQuery();
            transaction.Commit();
            _seededOrderCount = count;
            _seededRowCount = rowCount;
        }

        internal (int Orders, int Audit, long Amount, long AuditAmount) ReadBack()
        {
            using var command = _anchor.CreateCommand();
            command.CommandText = $"""
                SELECT count(*), (SELECT count(*) FROM {_audit}), coalesce(sum(amount),0),
                    (SELECT coalesce(sum(amount),0) FROM {_audit})
                FROM {_orders} WHERE status=1 AND version=2
                """;
            using var row = command.ExecuteReader();
            row.Read();
            return (row.GetInt32(0), row.GetInt32(1), row.GetInt64(2), row.GetInt64(3));
        }

        internal async Task<ApprovalResult> ExecuteAsync(int id, Func<ApprovalTransaction, Task<ApprovalResult>> action,
            CancellationToken cancellation)
        {
            var entered = Stopwatch.GetTimestamp();
            // 普通离线断言复用 SQLite。MySQL 性能场景由 InnoDB 和连接池处理真实并发。
            if (_sqliteWriter is not null) await _sqliteWriter.WaitAsync(cancellation);
            var acquired = Stopwatch.GetTimestamp();
            try
            {
                await using var transaction = await BeginAsync(cancellation);
                var opened = Stopwatch.GetTimestamp();
                var result = await action(transaction);
                if (Timings is { } timings)
                {
                    var completed = Stopwatch.GetTimestamp();
                    timings[id - 1] = new(transaction.AdmissionWaitMs + Stopwatch.GetElapsedTime(entered, completed).TotalMilliseconds,
                        transaction.AdmissionWaitMs + Stopwatch.GetElapsedTime(entered, acquired).TotalMilliseconds,
                        Stopwatch.GetElapsedTime(acquired, opened).TotalMilliseconds,
                        Stopwatch.GetElapsedTime(opened, completed).TotalMilliseconds,
                        transaction.EngineCreationMs, transaction.EngineRunMs, transaction.SqlMs, transaction.CommitMs);
                }
                return result;
            }
            finally
            {
                _sqliteWriter?.Release();
            }
        }

        public void Dispose()
        {
            try
            {
                if (_sqlitePath is null && _anchor.State == System.Data.ConnectionState.Open)
                {
                    using var command = _anchor.CreateCommand();
                    command.CommandText = $"DROP TABLE IF EXISTS {_audit}, {_lines}, {_orders}";
                    command.ExecuteNonQuery();
                }
            }
            finally
            {
                _anchor.Dispose();
                _sqliteWriter?.Dispose();
            }
            if (_sqlitePath is not null)
            {
                foreach (var path in new[] { _sqlitePath, _sqlitePath + "-wal", _sqlitePath + "-shm" }) File.Delete(path);
            }
        }

        private const string Digits = "(SELECT 0 d UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9)";
        private const string MySqlNumbers = "SELECT 1+a.d+10*b.d+100*c.d+1000*d.d AS n FROM " + Digits +
            " a CROSS JOIN " + Digits + " b CROSS JOIN " + Digits + " c CROSS JOIN " + Digits + " d";
    }

    private static void AddParameter(DbCommand command, string name, int value)
    {
        var parameter = command.CreateParameter();
        parameter.ParameterName = name;
        parameter.Value = value;
        command.Parameters.Add(parameter);
    }

    private sealed class ApprovalTransaction(DbConnection connection, DbTransaction transaction,
        string orders, string linesTable, string auditTable) : IAsyncDisposable
    {
        internal double AdmissionWaitMs { get; set; }
        internal double EngineCreationMs { get; set; }
        internal double EngineRunMs { get; set; }
        internal double SqlMs { get; private set; }
        internal double CommitMs { get; private set; }

        internal async Task<Order?> LoadAsync(int id, CancellationToken cancellation)
        {
            var started = Stopwatch.GetTimestamp();
            using var command = Command($"SELECT o.version, o.status, l.amount FROM {orders} o JOIN {linesTable} l ON l.order_id=o.id WHERE o.id=@id ORDER BY l.amount", id);
            await using var rows = await command.ExecuteReaderAsync(cancellation);
            if (!await rows.ReadAsync(cancellation)) return null;
            var version = rows.GetInt32(0);
            var status = rows.GetInt32(1);
            var lines = new List<ApprovalLine>();
            do { lines.Add(new(rows.GetInt32(2))); } while (await rows.ReadAsync(cancellation));
            SqlMs += Stopwatch.GetElapsedTime(started).TotalMilliseconds;
            return new(version, status, lines.ToArray());
        }

        internal async Task<bool> SaveAsync(int id, int version, int amount, CancellationToken cancellation)
        {
            var started = Stopwatch.GetTimestamp();
            using var update = Command($"UPDATE {orders} SET version=version+1, status=1, amount=@amount WHERE id=@id AND version=@version AND status=0", id);
            AddParameter(update, "@version", version);
            AddParameter(update, "@amount", amount);
            if (await update.ExecuteNonQueryAsync(cancellation) != 1) return false;
            using var audit = Command($"INSERT INTO {auditTable} VALUES(@id, @amount)", id);
            AddParameter(audit, "@amount", amount);
            var saved = await audit.ExecuteNonQueryAsync(cancellation) == 1;
            SqlMs += Stopwatch.GetElapsedTime(started).TotalMilliseconds;
            return saved;
        }

        internal async Task CommitAsync(CancellationToken cancellation)
        {
            var started = Stopwatch.GetTimestamp();
            await transaction.CommitAsync(cancellation);
            CommitMs = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
        }

        private DbCommand Command(string sql, int id)
        {
            var command = connection.CreateCommand();
            command.Transaction = transaction;
            command.CommandText = sql;
            AddParameter(command, "@id", id);
            return command;
        }

        public async ValueTask DisposeAsync()
        {
            try { await transaction.DisposeAsync(); }
            finally { await connection.DisposeAsync(); }
        }
    }

    private sealed class RuntimeFixture : IServiceProvider, IMicroiCacheTenant, IV8TenantAiFactory, IV8ExtensionInjector, IDisposable
    {
        internal const string Tenant = "approval-benchmark-fixture";
        private static readonly FieldInfo Provider = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        private readonly object? _previous = Provider.GetValue(null);
        private readonly IMicroiCache _cache = DispatchProxy.Create<IMicroiCache, UnusedService>();
        private readonly Dictionary<Type, object> _services = new();

        internal RuntimeFixture()
        {
            Add<IApiEngine>(); Add<IFormEngine>(); Add<IDataSourceEngine>(); Add<IModuleEngine>();
            Add<IMicroiHttp>(); Add<IV8Method>(); Add<IMicroiSpider>(); Add<IMicroiOffice>();
            Add<IMongoDB>(); Add<IMicroiMQ>(); Add<IWFEngine>(); Add<ITranslateEngine>();
            var db = new DbSession(DatabaseType.MySql, "Server=127.0.0.1;Database=unused_fixture;");
            Assert.True(OsClientExtend.ClientList.TryAdd(Tenant,
                new OsClientSecret { OsClient = Tenant, OsClientModel = new JObject(), Db = db, DbRead = db }));
            Provider.SetValue(null, this);
        }

        private void Add<T>() where T : class => _services.Add(typeof(T), DispatchProxy.Create<T, UnusedService>());
        public object? GetService(Type type) => type.IsInstanceOfType(this) ? this : _services.GetValueOrDefault(type);
        public IMicroiCache Cache(string osClient) => _cache;
        public IMicroiCache Default() => _cache;
        public IV8AI Create(string osClient, object currentUser) => null!;
        public void InjectAll(Engine engine) { }

        public void Dispose()
        {
            Provider.SetValue(null, _previous);
            OsClientExtend.ClientList.TryRemove(Tenant, out _);
        }
    }

    public class UnusedService : DispatchProxy
    {
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
        {
            if (targetMethod?.DeclaringType == typeof(IMicroiCache) && targetMethod.Name == "Get"
                && targetMethod.ReturnType == typeof(List<TenantSystemSettingValue>)
                && Equals(args?[0], TenantSystemSettingsSecurity.GetSnapshotCacheKey(RuntimeFixture.Tenant)))
            {
                // 模拟已预热的空设置缓存。缓存未命中会连接夹具故意不提供的数据库，污染计时。
                return new List<TenantSystemSettingValue>();
            }
            throw new InvalidOperationException($"Unexpected fixture service call: {targetMethod?.Name}");
        }
    }
}
