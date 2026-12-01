using System.Diagnostics;
using Dos.ORM;
using Microi.net;
using MySql.Data.MySqlClient;
using Newtonsoft.Json.Linq;
using StackExchange.Redis;

namespace Microi.Tests.Common;

[Trait("Category", "FullStack")]
public sealed class DatabasePoolRecoveryIntegrationTests
{
    public static bool HasReadOnlyMySql => !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("MICROI_UPGRADE_TEST_CONN"));

    [Theory(Skip = "Requires the configured MySQL test endpoint", SkipUnless = nameof(HasReadOnlyMySql))]
    [InlineData(false)]
    [InlineData(true)]
    public async Task PlatformDriversReusePhysicalSessionAndResetItsState(bool legacy)
    {
        var settings = new MySqlConnectionStringBuilder(ConnectionStringCompatibility.NormalizeProviderSyntax(DatabaseType.MySql,
            Environment.GetEnvironmentVariable("MICROI_UPGRADE_TEST_CONN")!))
        {
            Pooling = true, MaximumPoolSize = 1, MinimumPoolSize = 0, ConnectionReset = true,
            ConnectionLifeTime = (uint)Random.Shared.Next(600, int.MaxValue), AllowUserVariables = true
        };
        if (legacy) settings.UseCompression = false;
        var session = MicroiORMExtensions.CreateDbSession(settings.ConnectionString, DatabaseType.MySql);
        Assert.Equal(legacy ? "MySql.Data" : "MySqlConnector", session.Db.GetConnectionPoolSnapshot().Provider);
        long id;
        using (var first = session.Db.CreateConnection(true))
        using (var command = first.CreateCommand())
        {
            command.CommandText = "SELECT CONNECTION_ID()";
            id = Convert.ToInt64(command.ExecuteScalar());
            if (settings.SslMode == MySqlSslMode.Required || settings.SslMode == MySqlSslMode.VerifyCA || settings.SslMode == MySqlSslMode.VerifyFull)
            {
                command.CommandText = "SHOW SESSION STATUS LIKE 'Ssl_cipher'";
                using var status = command.ExecuteReader();
                Assert.True(status.Read());
                Assert.False(string.IsNullOrWhiteSpace(status.GetString(1)));
            }
            command.CommandText = "SET @microi_pool_fixture = '已写入'";
            command.ExecuteNonQuery();
            command.CommandText = "SELECT @microi_pool_fixture";
            Assert.Equal("已写入", command.ExecuteScalar());
            command.CommandText = "SELECT CAST('2026-01-02 12:34:56' AS DATETIME), CAST(125.50 AS DECIMAL(8,2))";
            using var values = command.ExecuteReader();
            Assert.True(values.Read());
            Assert.Equal(new DateTime(2026, 1, 2, 12, 34, 56), values.GetDateTime(0));
            Assert.Equal(125.50m, values.GetDecimal(1));
            if (!settings.AllowZeroDateTime) Assert.IsType<DateTime>(values.GetValue(0));
            else if (legacy) Assert.IsType<MySql.Data.Types.MySqlDateTime>(values.GetValue(0));
            else Assert.IsType<MySqlConnector.MySqlDateTime>(values.GetValue(0));
        }
        using (var second = await session.Db.CreateConnectionAsync())
        using (var command = second.CreateCommand())
        {
            command.CommandText = "SELECT CONNECTION_ID(), @microi_pool_fixture";
            using var reader = command.ExecuteReader();
            Assert.True(reader.Read());
            Assert.Equal(id, Convert.ToInt64(reader.GetValue(0)));
            Assert.True(reader.IsDBNull(1));
        }
        var value = session.FromSql("SELECT @p0").AddInParameter("p0", "吾码-连接池").ToScalar<string>();
        Assert.Equal("吾码-连接池", value);
        const string dateQuery = "SELECT CAST('2026-01-02 12:34:56' AS DATETIME) AS Stamp";
        var row = session.FromSql(dateQuery).First<dynamic>();
        Assert.Equal("2026-01-02 12:34:56", (string)row.Stamp);
        Assert.Equal(new DateTime(2026, 1, 2, 12, 34, 56), session.FromSql(dateQuery).First<DriverDateRow>().Stamp);

        // 独立调度器从字符串提供商目录创建连接；DI 注册由 MicroiTaskSchedulingTests 另行验证。
        var quartzString = MicroiJobExtension.NormalizeQuartzConnectionString(DatabaseType.MySql, settings.ConnectionString);
        var quartz = new Quartz.Impl.AdoJobStore.Common.DbProvider(MicroiJobExtension.GetProviderName(DatabaseType.MySql, quartzString), quartzString);
        using var scheduled = quartz.CreateConnection();
        scheduled.Open();
        using var probe = scheduled.CreateCommand();
        probe.CommandText = "SELECT 1";
        Assert.Equal(1, Convert.ToInt32(probe.ExecuteScalar()));
    }

    public sealed class DriverDateRow
    {
        public DateTime Stamp { get; set; }
    }

    [Fact(Skip = "Requires a configured MySQL connection for read-only queries", SkipUnless = nameof(HasReadOnlyMySql))]
    public async Task MaintenanceLeavesARealMySqlQueryAndHeldTransactionUsableDuringRecovery()
    {
        var raw = Environment.GetEnvironmentVariable("MICROI_UPGRADE_TEST_CONN");
        var settings = new MySqlConnectionStringBuilder(ConnectionStringCompatibility.NormalizeProviderSyntax(DatabaseType.MySql, raw))
        {
            Pooling = true, MinimumPoolSize = 0, MaximumPoolSize = 4,
            ConnectionLifeTime = (uint)Random.Shared.Next(600, int.MaxValue)
        };
        var session = new DbSession(DatabaseType.MySql, settings.ConnectionString);
        var db = session.Db;
        using var live = db.CreateConnection(true);
        using var transaction = live.BeginTransaction();
        var borrowed = new List<System.Data.Common.DbConnection>();
        try
        {
            using (Database.BeginBackgroundMaintenance())
            {
                borrowed.Add(await db.CreateConnectionAsync());
                borrowed.Add(db.CreateConnection(true));
            }
            Assert.Equal(1, session.FromSql("SELECT 1").ToScalar<int>());
            // 断连只注入本测试池的 Open 路径，真实实例和其它应用继续服务。
            using var unavailable = new MySqlConnection(new MySqlConnectionStringBuilder
            {
                Server = "127.0.0.1", Port = (uint)UnusedPort(), UserID = "probe", ConnectionTimeout = 1, Pooling = false
            }.ConnectionString);
            await Assert.ThrowsAnyAsync<Exception>(() => db.OpenConnectionWithGuardAsync(unavailable));
            var failed = db.GetConnectionPoolSnapshot();
            Assert.Equal("DatabaseEndpointUnreachable", failed.FailureCode);
            await Task.Delay(TimeSpan.FromSeconds(failed.BackoffSeconds + 0.2), TestContext.Current.CancellationToken);
            Assert.Equal(1, session.FromSql("SELECT 1").ToScalar<int>());
            Assert.Equal("Closed", db.GetConnectionPoolSnapshot().CircuitState);
            using var command = live.CreateCommand();
            command.Transaction = transaction;
            command.CommandText = "SELECT 1";
            Assert.Equal(1, Convert.ToInt32(await command.ExecuteScalarAsync(TestContext.Current.CancellationToken)));
        }
        finally
        {
            foreach (var connection in borrowed) connection.Dispose();
        }
        transaction.Rollback();
        live.Close();
        Assert.Equal(0, db.GetConnectionPoolSnapshot().AdmittedConnections);
    }

    private static int UnusedPort()
    {
        using var listener = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        listener.Start();
        return ((System.Net.IPEndPoint)listener.LocalEndpoint).Port;
    }

    public static bool HasSqlServerFixture => !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("MICROI_UPGRADE_SQLSERVER_TEST_CONN"));

    internal static string Connection()
    {
        var raw = Environment.GetEnvironmentVariable("MICROI_UPGRADE_TEST_CONN");
        Assert.False(string.IsNullOrWhiteSpace(raw), "Full 连接池测试需要隔离本地 MySQL。");
        var settings = new MySqlConnectionStringBuilder(raw);
        Assert.Contains(settings.Server, new[] { "127.0.0.1", "localhost" });
        settings.MaximumPoolSize = 1; settings.MinimumPoolSize = 0; settings.ConnectionTimeout = 1;
        settings.Pooling = true;
        // 每次测试使用独立池身份，不能耗尽其它并行回归的池。
        settings.ConnectionLifeTime = (uint)Random.Shared.Next(600, int.MaxValue);
        return settings.ConnectionString;
    }
    internal static string RedisAddress()
    {
        var address = Environment.GetEnvironmentVariable("MICROI_POOL_TEST_REDIS")
            ?? Environment.GetEnvironmentVariable("MICROI_TEST_SCHEDULE_REDIS");
        Assert.Matches(@"^127\.0\.0\.1:\d{1,5}$", address ?? "");
        return address!;
    }

    [Fact]
    public async Task RealMySql_Exhaustion_IsolatedAuthAndRotation_DoNotKillBorrowedTransaction()
    {
        var db = new DbSession(DatabaseType.MySql, Connection()).Db;
        using var held = db.CreateConnection(true);
        using var transaction = held.BeginTransaction();
        var ex = Assert.ThrowsAny<Exception>(() => db.CreateConnection(true));
        Assert.Equal("DatabasePoolExhausted", Database.ClassifyConnectionFailure(ex));
        Assert.True(db.GetConnectionPoolSnapshot().BackoffSeconds > 0);
        using (Database.BeginIsolatedConnections())
        using (var independent = db.CreateConnection(true))
        {
            Assert.False(new MySqlConnectionStringBuilder(independent.ConnectionString).Pooling);
            Assert.NotSame(held, independent);
        }
        db.ResetConnectionPool();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        Assert.Null(await db.ProbeConnectionPoolAsync(timeout.Token));
        using var command = held.CreateCommand();
        command.Transaction = transaction; command.CommandText = "SELECT 1";
        Assert.Equal(1, Convert.ToInt32(await command.ExecuteScalarAsync()));
        transaction.Rollback();
        Assert.Equal(0, db.GetConnectionPoolSnapshot().BackoffSeconds);
    }

    [Fact(Skip = "Requires an isolated SQL Server fixture", SkipUnless = nameof(HasSqlServerFixture))]
    [Trait("DatabaseProvider", "SqlServer")]
    public async Task RealSqlServer_RotationRecoversPool_AndPreservesBorrowedTransaction()
    {
        var raw = Environment.GetEnvironmentVariable("MICROI_UPGRADE_SQLSERVER_TEST_CONN");
        Assert.False(string.IsNullOrWhiteSpace(raw), "Full 连接池测试需要隔离本地 SQL Server。");
        var settings = new System.Data.SqlClient.SqlConnectionStringBuilder(raw);
        SqlServerFixtureGuard.Verify(settings);
        settings.ApplicationName = "pool-recovery-" + Guid.NewGuid().ToString("N");
        settings.MaxPoolSize = 1; settings.MinPoolSize = 0; settings.ConnectTimeout = 1;
        var pool = new DbSession(DatabaseType.SqlServer, settings.ConnectionString).Db;
        using var held = pool.CreateConnection(true);
        using var transaction = held.BeginTransaction();
        Assert.Equal("DatabasePoolExhausted", Database.ClassifyConnectionFailure(Assert.ThrowsAny<Exception>(() => pool.CreateConnection(true))));
        using (Database.BeginIsolatedConnections())
        using (var independent = pool.CreateConnection(true))
            Assert.False(new System.Data.SqlClient.SqlConnectionStringBuilder(independent.ConnectionString).Pooling);
        pool.ResetConnectionPool();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        Assert.Null(await pool.ProbeConnectionPoolAsync(timeout.Token));
        using var command = held.CreateCommand(); command.Transaction = transaction; command.CommandText = "SELECT 1";
        Assert.Equal(1, Convert.ToInt32(await command.ExecuteScalarAsync(TestContext.Current.CancellationToken)));
        transaction.Rollback();
    }

    [Fact]
    public async Task TwoRealProcesses_RecoverOnce_KeepTransactions_ReportEveryNodeAndRejectDrift()
    {
        var connection = Connection();
        var pool = new DbSession(DatabaseType.MySql, connection).Db;
        using var redis = await ConnectionMultiplexer.ConnectAsync(RedisAddress());
        var cache = redis.GetDatabase();
        var partition = "pool-recovery-" + Guid.NewGuid().ToString("N");
        var tenant = "tenant-" + Guid.NewGuid().ToString("N");
        var coordinator = new DatabasePoolCoordinator(cache, partition, (t, _) => t == tenant ? new[] { pool } : Array.Empty<Database>(), (_, _) => false);
        var workers = new List<Process>();
        try
        {
            for (var i = 0; i < 2; i++) workers.Add(StartNode(connection, partition, tenant));
            await Until(async () => await cache.HashLengthAsync(partition + ":ready") == 2);
            var ready = await cache.HashGetAllAsync(partition + ":ready");
            Assert.All(ready, r => Assert.Equal("DatabasePoolExhausted", JObject.Parse(r.Value.ToString()).Value<string>("FailureCode")));
            var preview = await coordinator.PreviewAsync(tenant, "Both");
            var id = preview.Value<string>("OperationId")!;
            var ids = preview["PoolIds"]!.ToObject<string[]>()!;
            var accepted = await coordinator.SubmitAsync(tenant, "Both", id, ids, "administrator");
            Assert.Equal("Pending", accepted.Value<string>("State"));
            await Until(async () =>
            {
                await coordinator.TickAsync();
                return (await coordinator.StatusAsync(tenant, id)).Value<string>("State") == "CompletedForRegisteredNodes";
            });
            await Until(async () => await cache.HashLengthAsync(partition + ":verified") == 2);
            var verified = await cache.HashGetAllAsync(partition + ":verified");
            Assert.All(verified, r => Assert.True(JObject.Parse(r.Value.ToString()).Value<bool>("TransactionSurvived")));
            var repeat = await coordinator.SubmitAsync(tenant, "Both", id, ids, "administrator");
            Assert.Equal(3, repeat["Nodes"]!.Count());
            await coordinator.TickAsync();
            Assert.Equal(1, pool.GetConnectionPoolSnapshot().Generation);
            Assert.All(verified, r => Assert.Equal(1, JObject.Parse(r.Value.ToString()).Value<int>("Generation")));
            await Assert.ThrowsAsync<InvalidOperationException>(() => coordinator.SubmitAsync(tenant, "Read", id, ids, "administrator"));
            var next = await coordinator.PreviewAsync(tenant, "Both");
            var drift = await Assert.ThrowsAsync<InvalidOperationException>(() => coordinator.SubmitAsync(tenant, "Both", next.Value<string>("OperationId")!, new[] { new string('0', 64) }, "administrator"));
            Assert.Equal("PoolConfigurationChanged", drift.Message);
            var cooldown = await Assert.ThrowsAsync<InvalidOperationException>(() => coordinator.SubmitAsync(tenant, "Both", next.Value<string>("OperationId")!, ids, "administrator"));
            Assert.Equal("PoolRecoveryCooldown60Seconds", cooldown.Message);
            var expired = await Assert.ThrowsAsync<InvalidOperationException>(() => coordinator.SubmitAsync(tenant, "Both", Guid.NewGuid().ToString("N"), ids, "administrator"));
            Assert.Equal("PoolRecoveryPreviewExpired", expired.Message);
            await Assert.ThrowsAsync<InvalidOperationException>(() => coordinator.StatusAsync("another-tenant", id));
            var shared = new DatabasePoolCoordinator(cache, partition, (_, _) => new[] { pool }, (_, _) => true);
            Assert.False((await shared.PreviewAsync(tenant, "Both")).Value<bool>("CanReset"));
        }
        finally
        {
            await cache.StringSetAsync(partition + ":stop", "1", TimeSpan.FromMinutes(2));
            foreach (var worker in workers)
            {
                if (!worker.WaitForExit(5000)) worker.Kill(entireProcessTree: true);
                var error = await worker.StandardError.ReadToEndAsync();
                Assert.True(worker.ExitCode == 0, "独立连接池节点失败：" + error);
                worker.Dispose();
            }
        }
    }

    internal static async Task Until(Func<Task<bool>> predicate)
    {
        var deadline = DateTime.UtcNow.AddSeconds(40);
        while (DateTime.UtcNow < deadline)
        {
            if (await predicate()) return;
            await Task.Delay(100);
        }
        Assert.Fail("隔离连接池故障验收未在时限内完成。");
    }

    internal static Process StartNode(string connection, string partition, string tenant, string mode = "recovery")
    {
        var path = Environment.GetEnvironmentVariable("MICROI_POOL_NODE_DLL");
        if (string.IsNullOrWhiteSpace(path))
        {
            var output = new DirectoryInfo(AppContext.BaseDirectory);
            var artifacts = Path.GetFullPath(Path.Combine(output.FullName, "..", "..", "DatabasePoolNode", output.Name, "Microi.PoolRecoveryNode.dll"));
            var configuration = typeof(DatabasePoolNodeHarness).Assembly
                .GetCustomAttributes(typeof(System.Reflection.AssemblyConfigurationAttribute), false)
                .Cast<System.Reflection.AssemblyConfigurationAttribute>().Single().Configuration;
            var root = AppContext.BaseDirectory;
            while (!Directory.Exists(Path.Combine(root, "Microi.Server"))) root = Directory.GetParent(root)?.FullName ?? throw new InvalidOperationException("Workspace not found");
            var regular = Path.Combine(root, "Microi.Server", "Microi.Tests", "Fixtures", "DatabasePoolNode", "bin", configuration, output.Name, "Microi.PoolRecoveryNode.dll");
            // 依据当前程序集的输出布局与 Configuration 选定唯一候选，禁止缺失时借用旧 Debug 产物。
            path = output.Parent?.Name == configuration && output.Parent.Parent?.Name == "bin" ? regular : artifacts;
        }
        Assert.True(File.Exists(path), "须先构建 DatabasePoolNode 独立回归夹具。");
        var start = new ProcessStartInfo("dotnet") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true, RedirectStandardOutput = true };
        start.ArgumentList.Add(path!);
        start.Environment["MICROI_POOL_TEST_CONNECTION"] = connection;
        start.Environment["MICROI_POOL_TEST_PARTITION"] = partition;
        start.Environment["MICROI_POOL_TEST_TENANT"] = tenant;
        start.Environment["MICROI_POOL_TEST_REDIS"] = RedisAddress();
        start.Environment["MICROI_POOL_TEST_ASSEMBLY"] = typeof(DatabasePoolNodeHarness).Assembly.Location;
        start.Environment["MICROI_POOL_TEST_MODE"] = mode;
        return Process.Start(start)!;
    }
}
