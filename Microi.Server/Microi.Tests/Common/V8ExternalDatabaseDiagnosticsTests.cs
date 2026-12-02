using System.Net;
using System.Net.Sockets;
using Dos.ORM;
using Jint;
using Jint.Native;
using Microi.net;

namespace Microi.Tests.Common;

public sealed class V8ExternalDatabaseDiagnosticsTests
{
    [Theory]
    [InlineData("V8.Dbs.Tiptop.FromSql('SELECT 1')", 1, 15)]
    [InlineData("V8['Dbs']['tiptop']\n  .FromSql('SELECT 1')", 2, 4)]
    [InlineData("try { V8.Dbs.Other.FromSql('SELECT 1'); } catch {}\nV8.Dbs.Tiptop.FromSql('SELECT 1')", 2, 15)]
    [InlineData("const name = 'Tiptop';\nV8.Dbs[name].FromSql('SELECT 1')", 2, 14)]
    [InlineData("const name = 'Tiptop';\nconst db = V8.Dbs[name];\ndb.FromSql('SELECT 1')", 3, 4)]
    [InlineData("await Promise.resolve();\nV8.Dbs.Tiptop.FromSql('SELECT 1')", 2, 15)]
    public async Task MissingAliasIdentifiesTheActualCall(string source, int line, int column)
    {
        var failure = (await RunScript(source)).Failure;

        Assert.NotNull(failure);
        Assert.Equal("V8_DB_NOT_CONFIGURED", failure.Code);
        Assert.Equal("Tiptop", failure.DbKey, ignoreCase: true);
        Assert.Equal("Fixture.BomLookup", failure.Script);
        Assert.Equal(line, failure.Line);
        Assert.Equal(column, failure.Column);
        Assert.Contains("未配置", failure.Message);
    }

    [Theory]
    [InlineData("typeof V8.Dbs.Tiptop === 'undefined'")]
    [InlineData("V8.Dbs['Tiptop'] === undefined")]
    [InlineData("V8.Dbs.Tiptop?.FromSql('SELECT 1') === undefined")]
    [InlineData("!!(V8.Dbs.Tiptop || 'fallback')")]
    public async Task OptionalMissingAliasLookupsKeepTheirOldBehavior(string source)
    {
        var result = await RunScript(source);

        Assert.Null(result.Failure);
        Assert.Null(result.Error);
        Assert.True(result.Value.AsBoolean());
    }

    [Theory]
    [InlineData("V8.Dbs.Tiptop;\nvar row;\nrow.FromSql('SELECT 1')")]
    [InlineData("const db = V8.Dbs.Tiptop;\n(function (db) { db.FromSql('SELECT 1'); })()")]
    [InlineData("const V8 = { Dbs: {} };\nV8.Dbs.Tiptop.FromSql('SELECT 1')")]
    public async Task UnrelatedUndefinedIsNotMisdiagnosed(string source)
    {
        var result = await RunScript(source);

        Assert.NotNull(result.Error);
        Assert.Null(result.Failure);
    }

    [Fact]
    public async Task ReloadedCatalogReportsMissingDisabledAndUnavailableSeparately()
    {
        using var fixture = new PasswordSqliteFixture();
        var client = OsClientExtend.ClientList[fixture.Tenant];
        Assert.Null(OsClientExtend.InitOsClientDataBases(fixture.Db, client));
        Assert.False(client.DataBasesInitialized);
        var unavailable = await RunScript("V8.Dbs.tiptop.FromSql('SELECT 1')", OsClient.GetAllClientDataBase(client));
        Assert.Equal("V8_DB_CATALOG_UNAVAILABLE", unavailable.Failure?.Code);
        Assert.Equal(1, unavailable.Failure?.Line);

        fixture.Run("""
            CREATE TABLE microi_database(Id TEXT PRIMARY KEY, DbName TEXT, DbKey TEXT, IsEnable INTEGER, IsDeleted INTEGER);
            """);
        fixture.Run("INSERT INTO microi_database VALUES('live','Live','Tiptop',1,0),('gone','Gone','Gone',0,1),('off','Fallback','',NULL,0)");
        Assert.Same(client, OsClientExtend.InitOsClientDataBases(fixture.Db, client));
        Assert.True(OsClient.GetAllClientDataBase(client).ContainsKey("Tiptop"));

        fixture.Run("UPDATE microi_database SET IsEnable=0 WHERE Id='live'");
        Assert.Same(client, OsClientExtend.InitOsClientDataBases(fixture.Db, client));
        var catalog = OsClient.GetAllClientDataBase(client);
        Assert.Empty(catalog.Keys);
        var disabled = await RunScript("V8.Dbs.tiptop.FromSql('SELECT 1')", catalog);
        Assert.Equal("V8_DB_DISABLED", disabled.Failure?.Code);
        var fallback = await RunScript("V8.Dbs.Fallback.FromSql('SELECT 1')", catalog);
        Assert.Equal("V8_DB_DISABLED", fallback.Failure?.Code);
        var missing = await RunScript("V8.Dbs.Gone.FromSql('SELECT 1')", catalog);
        Assert.Equal("V8_DB_NOT_CONFIGURED", missing.Failure?.Code);
        var optional = await RunScript("typeof V8.Dbs.tiptop === 'undefined'", catalog);
        Assert.True(optional.Value.AsBoolean());
    }

    [Fact]
    public async Task DiagnosticKeepsTheScriptIdentityCapturedBeforeEvaluation()
    {
        var result = await RunScript("""
            V8.ApiEngineKey = 'Other.Resource';
            V8.EventName = 'Other.Event';
            V8.Dbs.Tiptop.FromSql('SELECT 1');
            """);

        Assert.Equal("Fixture.BomLookup", result.Failure?.Script);
        Assert.Equal(3, result.Failure?.Line);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task InvalidConfigurationDoesNotExposeTheProviderException(bool hasSession)
    {
        var databases = new V8DatabaseCollection();
        databases.AddLazy("broken", () => hasSession
            ? throw new InvalidOperationException("Password=fixture-secret;Server=fixture-host;")
            : null!);

        var failure = (await RunScript("\nV8.Dbs.broken.FromSql('SELECT 1')", databases)).Failure;

        Assert.NotNull(failure);
        Assert.Equal("V8_DB_CONFIGURATION_INVALID", failure.Code);
        Assert.Equal("broken", failure.DbKey);
        Assert.Equal(2, failure.Line);
        Assert.DoesNotContain("fixture-secret", failure.Message);
        Assert.DoesNotContain("fixture-host", failure.Message);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ConnectionFailureStillIdentifiesAnAliasStoredInAVariable(bool async)
    {
        // 仅保留一个没有开始监听的本地端口，复现连接被拒绝，无真实数据库或账号。
        using var closedPort = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        closedPort.Bind(new IPEndPoint(IPAddress.Loopback, 0));
        var port = ((IPEndPoint)closedPort.LocalEndPoint!).Port;
        var databases = new V8DatabaseCollection();
        databases.AddLazy("ApsRead", () => MicroiORMExtensions.CreateDbSession(
            $"Server=127.0.0.1;Port={port};Database=fixture_db;Uid=fixture_user;Pwd=fixture_secret;Pooling=false;ConnectionTimeout=1;",
            DatabaseType.MySql));
        databases.AddLazy("Unused", () => throw new InvalidOperationException("Unrelated factory must not run"));
        var invocation = async
            ? "await db.FromSql('SELECT 54321').ToScalarAsync()"
            : "db.FromSql('SELECT 54321').ToScalar()";

        var failure = (await RunScript("var db = V8.Dbs['ApsRead'];\n" + invocation, databases)).Failure;

        Assert.NotNull(failure);
        Assert.Equal("V8_DB_CONNECTION_FAILED", failure.Code);
        Assert.Equal("ApsRead", failure.DbKey);
        Assert.Contains("连接", failure.Message);
        if (!async) Assert.Equal(2, failure.Line);
        Assert.DoesNotContain("fixture_secret", failure.Message);
        Assert.DoesNotContain("fixture_user", failure.Message);
        Assert.DoesNotContain("127.0.0.1", failure.Message);
        Assert.DoesNotContain("54321", failure.Message);
    }

    [Fact]
    public async Task CancelledOpenIsNotClassifiedAsAConnectionFailure()
    {
        var databases = new V8DatabaseCollection();
        var session = MicroiORMExtensions.CreateDbSession("Server=127.0.0.1;Database=fixture_cancel;Uid=fixture_user;Pooling=false;",
            DatabaseType.MySql);
        databases.Add("ApsRead", session);
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();

        var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => session.Db.CreateConnectionAsync(cancellation.Token));

        Assert.False(Database.TryGetConnectionOpenFailure(error, out _));
        Assert.Null(V8ExternalDatabaseDiagnostics.Resolve(error, databases, null, null, 0));
    }

    private static async Task<(JsValue Value, Exception? Error, V8ExternalDatabaseDiagnostics.Failure? Failure)> RunScript(
        string source, V8DatabaseCollection? databases = null)
    {
        var runtime = new V8Engine();
        var engine = runtime.CreateEngine();
        var param = new V8EngineParam { Dbs = databases ?? new V8DatabaseCollection(), ApiEngineKey = "Fixture.BomLookup" };
        var scriptKey = param.ApiEngineKey;
        using var scope = V8TenantContext.Enter("diagnostic_fixture");
        var execution = V8TenantContext.Current;
        execution.ExternalDatabases = param.Dbs;
        execution.ScriptEngine = engine;
        engine.SetValue("V8", param);
        var prepared = V8Engine.PrepareExecutableScript(source, out var lineOffset);
        try
        {
            var value = await engine.EvaluateAsync(prepared, TestContext.Current.CancellationToken);
            return (value, null, null);
        }
        catch (Exception error)
        {
            return (JsValue.Undefined, error, V8ExternalDatabaseDiagnostics.Resolve(error, execution.ExternalDatabases,
                scriptKey, prepared.Program, lineOffset));
        }
        finally
        {
            runtime.ReturnEngine(engine);
        }
    }
}
