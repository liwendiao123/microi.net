using System.Data;
using System.Reflection;
using Dos.Common;
using Dos.ORM;
using Jint;
using Microi.net;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>真实执行表单更新和日志 SQL。缓存、用户、租户和 SQLite 实例仅在本次用例内存活。</summary>
[Collection("TenantContextGlobal")]
public sealed class FormUpdateLogSqlTests
{
    [Fact]
    public async Task SingleUsesActualStoredValueAndIgnoresEmptySelectionAndForgedLog()
    {
        using var scope = new Scope();
        scope.Store.Run("""
            CREATE TRIGGER normalize AFTER UPDATE OF Unit ON audit_items
            BEGIN UPDATE audit_items SET Unit=trim(NEW.Unit) WHERE Id=NEW.Id; END
            """);
        var request = scope.Row("0001", "  finished  ");
        request._RowModel["Origin"] = new JObject();
        request._RowModel["Memo"] = "ignored";
        request._NotSaveField = ["Memo"];
        request._DataLog = """[{"Name":"Memo","NVal":"fake"}]""";
        request._ActivityData = JObject.Parse("""{"DataLog":{"Title":"fake","Content":"fake"}}""");
        var result = await scope.Engine.UptDiyTableRow(request);
        Assert.True(result.Code == 1, result.Msg);
        Assert.Equal(2, scope.Count("SELECT", "audit_items"));
        var log = Assert.Single(scope.Logs());
        Assert.Equal("0001", log["DataId"]);
        Assert.Equal("operator", log["UserId"]);
        Assert.DoesNotContain("fake", (string)log["Title"]);
        var change = Assert.Single(JArray.Parse((string)log["Content"]));
        Assert.Equal("Unit", (string?)change["Name"]);
        Assert.Equal("单元", (string?)change["Label"]);
        Assert.Equal("Text", (string?)change["Component"]);
        Assert.Equal("", (string?)change["OVal"]);
        Assert.Equal("finished", (string?)change["NVal"]);
        Assert.Equal("original", scope.Store.Run("SELECT Memo FROM audit_items").Rows[0][0]);
    }

    [Fact]
    public async Task NullEmptyAndZeroAreDistinctForPhysicalFields()
    {
        using var scope = new Scope();
        scope.Store.Run("UPDATE audit_items SET Unit=NULL WHERE Id='0001'");
        var request = scope.Row("0001", "filled");
        request._RowModel["Qty"] = 0;
        request._RowModel["Memo"] = JValue.CreateNull();
        var result = await scope.Engine.UptDiyTableRow(request);
        Assert.True(result.Code == 1, result.Msg);
        var changes = JArray.Parse((string)Assert.Single(scope.Logs())["Content"]).ToDictionary(x => (string)x["Name"]!);
        Assert.Equal(3, changes.Count);
        Assert.Equal(JTokenType.Null, changes["Unit"]["OVal"]!.Type);
        Assert.Equal("filled", (string?)changes["Unit"]["NVal"]);
        Assert.Equal(0, (int?)changes["Qty"]["NVal"]);
        Assert.Equal("original", (string?)changes["Memo"]["OVal"]);
        Assert.Equal(JTokenType.Null, changes["Memo"]["NVal"]!.Type);
    }

    [Fact]
    public void ApiUpdateWorksWithoutClientDiffAndRollsBackWithSharedTransaction()
    {
        using var scope = new Scope();
        using var tx = scope.Store.Db.BeginTransaction();
        using var tenant = V8TenantContext.Enter(scope.Store.Tenant, "fixture", dbTrans: tx);
        var result = scope.Engine.UptFormData("audit_items", new
        {
            Id = "0001", Unit = "real", _CurrentUser = Scope.User
        }, tx);
        Assert.True(result.Code == 1, result.Msg);
        Assert.Equal("real", scope.Unit());
        Assert.Equal("real", (string?)JArray.Parse((string)Assert.Single(scope.Logs())["Content"])[0]!["NVal"]);
        tx.Rollback();
        Assert.Empty(scope.Logs());
        Assert.Equal("", scope.Unit());
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task RejectedSubmitAfterCannotBeCommittedByAnOuterCaller(bool byWhere, bool proxy)
    {
        using var scope = new Scope(rows: 2);
        scope.Store.Run("UPDATE diy_table SET SubmitAfterServerV8=@script WHERE Id='items'",
            new() { ["script"] = "return {Code:0, Msg:'fixture veto'};" });
        using var owner = scope.Store.Db.BeginTransaction();
        var transaction = proxy ? new SafeTransactionProxy(owner, "fixture") : owner;
        var request = scope.Row("0001", "changed");
        request._InvokeType = "Client";
        if (byWhere)
        {
            request.Id = null;
            request._SearchEqual = new() { ["Memo"] = "original" };
        }
        var result = byWhere
            ? await scope.Engine.UptDiyDataListByWhere(request, transaction)
            : await scope.Engine.UptDiyTableRow(request, transaction);

        // 必须先到达实际 UPDATE 和后置脚本，不能因授权、配置或 SQL 错误而误判为回滚成功。
        Assert.Equal(0, result.Code);
        Assert.Equal("fixture veto", result.Msg);
        Assert.Equal(1, scope.Count("UPDATE", "audit_items"));
        // 即便外部调用者忽略错误并试图继续提交，业务数据与已经写入的批量日志都不得落库。
        Assert.Throws<InvalidOperationException>(() => owner.Commit());
        Assert.Equal(DbTransactionCompletion.RolledBack, owner.Completion);
        Assert.Empty(scope.Logs());
        Assert.Equal(0L, scope.Store.Run("SELECT COUNT(*) FROM audit_items WHERE Unit <> ''").Rows[0][0]);
    }

    [Theory]
    [InlineData(true, "")]
    [InlineData(false, "changed")]
    public async Task DisabledOrUnchangedDoesNotPersistCallerContent(bool enabled, string value)
    {
        using var scope = new Scope(enabled: enabled);
        using var tenant = V8TenantContext.Enter(scope.Store.Tenant, "fixture");
        var result = await scope.Engine.UptFormDataAsync("audit_items", new
        {
            Id = "0001", _CurrentUser = Scope.User, _DataLog = new[] { new { Name = "Memo", NVal = "forged" } },
            _FormData = new { Unit = value, _DataLog = "fake" }, _ActivityData = new { DataLog = new { Title = "fake" } }
        });
        Assert.True(result.Code == 1, result.Msg);
        Assert.Equal(0, scope.Count("INSERT", "microi_datalog"));
        Assert.Equal(value, scope.Unit());
        Assert.Empty(scope.Logs());
    }

    [Fact]
    public async Task DifferentRowsUseTheirOwnValuesAndShareLogInserts()
    {
        using var scope = new Scope(rows: 70);
        var rows = Enumerable.Range(1, 70).Select(i => scope.Row(i.ToString("D4"), "new-" + i)).ToList();
        var result = await scope.Engine.UptDiyTableRowBatch(rows);
        Assert.True(result.Code == 1, result.Msg);
        Assert.InRange(scope.Count("INSERT", "microi_datalog"), 1, 2);
        Assert.InRange(scope.Count("SELECT", "audit_items"), 1, 72);
        var logs = scope.Logs();
        Assert.Equal(70, logs.Count);
        foreach (var row in logs)
            Assert.Equal("new-" + int.Parse((string)row["DataId"]), (string?)JArray.Parse((string)row["Content"])[0]!["NVal"]);
    }

    [Fact]
    public async Task RepeatedIdPreservesBothIntermediateValuesAndActors()
    {
        using var scope = new Scope();
        var first = scope.Row("0001", "intermediate");
        var second = scope.Row("0001", "final");
        second._CurrentUser["Id"] = "second";
        var result = await scope.Engine.UptDiyTableRowBatch([first, second]);
        Assert.True(result.Code == 1, result.Msg);
        var logs = scope.Logs().ToDictionary(row => (string)row["UserId"],
            row => Assert.Single(JArray.Parse((string)row["Content"])));
        Assert.Equal(2, logs.Count);
        Assert.Equal("", (string?)logs["operator"]["OVal"]);
        Assert.Equal("intermediate", (string?)logs["operator"]["NVal"]);
        Assert.Equal("intermediate", (string?)logs["second"]["OVal"]);
        Assert.Equal("final", (string?)logs["second"]["NVal"]);
        Assert.Equal("final", scope.Unit());
    }

    [Fact]
    public async Task ConditionalUpdateDoesNotLoseRowsThatExitPredicateAndAvoidsPerRowSql()
    {
        using var scope = new Scope(rows: 301);
        scope.Store.Run("UPDATE audit_items SET IsDeleted=1 WHERE Id='0301'");
        scope.Store.Run("UPDATE audit_items SET Unit='outside' WHERE Id='0300'");
        scope.Store.Run("UPDATE audit_items SET Unit='stage' WHERE Unit=''");
        scope.Commands.Clear();
        using var tenant = V8TenantContext.Enter(scope.Store.Tenant, "fixture");
        var result = await scope.Engine.UptFormDataByWhereAsync("audit_items", new
        {
            _Where = new[] { new[] { "Unit", "=", "stage" } }, _CurrentUser = Scope.User, Unit = "done"
        });
        Assert.True(result.Code == 1, result.Msg);
        Assert.Equal(299, result.DataCount);
        Assert.InRange(scope.Count("SELECT", "audit_items"), 1, 5);
        Assert.InRange(scope.Count("UPDATE", "audit_items"), 1, 2);
        Assert.InRange(scope.Count("INSERT", "microi_datalog"), 1, 6);
        var logs = scope.Logs();
        Assert.Equal(299, logs.Select(x => x["DataId"]).Distinct().Count());
        Assert.Equal(299, logs.Count);
        Assert.Equal(299L, scope.Store.Run("SELECT COUNT(*) FROM audit_items WHERE Unit='done'").Rows[0][0]);
        Assert.DoesNotContain(logs, row => (string)row["DataId"] is "0300" or "0301");
        foreach (var row in logs)
        {
            var diff = Assert.Single(JArray.Parse((string)row["Content"]));
            Assert.Equal("stage", (string?)diff["OVal"]);
            Assert.Equal("done", (string?)diff["NVal"]);
        }
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(true, true)]
    public async Task SharedNewValuePreservesEachOfThreeHundredHistories(bool byWhere, bool distinctOldValues)
    {
        using var scope = new Scope(rows: 300);
        scope.Store.Run(distinctOldValues
            ? "UPDATE audit_items SET Unit='old-' || Id"
            : "UPDATE audit_items SET Unit='old'");
        var originals = scope.Store.Run("SELECT Id,Unit FROM audit_items").AsEnumerable()
            .ToDictionary(row => (string)row["Id"], row => (string)row["Unit"]);
        scope.Commands.Clear();
        using var tenant = V8TenantContext.Enter(scope.Store.Tenant, "fixture");
        var result = byWhere
            ? await scope.Engine.UptFormDataByWhereAsync("audit_items", new
            {
                _Where = new[] { new[] { "Memo", "=", "original" } }, _CurrentUser = Scope.User, Unit = "done"
            })
            : await scope.Engine.UptDiyTableRowBatch(originals.Keys.Select(id => scope.Row(id, "done")).ToList());
        Assert.True(result.Code == 1, result.Msg);

        // 只合并 SQL、复用参数，不合并各单据历史。旧值不同的场景允许按绑定参数上限拆分。
        var inserts = scope.Count("INSERT", "microi_datalog");
        var logs = scope.Logs();
        TestContext.Current.TestOutputHelper?.WriteLine(
            $"条件更新={byWhere}, 旧值种类={originals.Values.Distinct().Count()}, 明细日志={logs.Count}, 日志 INSERT={inserts}");
        if (distinctOldValues) Assert.InRange(inserts, 1, 2);
        else Assert.Equal(1, inserts);
        Assert.Equal(300, logs.Count);
        Assert.Equal(300, logs.Select(log => (string)log["Id"]).Distinct().Count());
        Assert.Equal(300, logs.Select(log => (string)log["DataId"]).Distinct().Count());
        Assert.Equal(300L, scope.Store.Run("SELECT COUNT(*) FROM audit_items WHERE Unit='done'").Rows[0][0]);
        foreach (var log in logs)
        {
            var change = Assert.Single(JArray.Parse((string)log["Content"]));
            Assert.Equal("items", log["TableId"]);
            Assert.Equal("audit_items", log["TableName"]);
            Assert.Equal("operator", log["UserId"]);
            Assert.Equal("Unit", (string?)change["Name"]);
            Assert.Equal(originals[(string)log["DataId"]], (string?)change["OVal"]);
            Assert.Equal("done", (string?)change["NVal"]);
        }
    }

    [Fact]
    public async Task ConditionalUpdateFailureAfterMoreThanFiveHundredRowsRollsBackEarlierInserts()
    {
        using var scope = new Scope(rows: 513);
        // 拒绝最后一条日志，确认前面已成功插入的日志与跨块业务修改一起回滚。
        scope.Store.Run("""
            CREATE TRIGGER reject_last BEFORE INSERT ON microi_datalog
            WHEN NEW.DataId='0513'
            BEGIN SELECT RAISE(ABORT,'reject last audit'); END
            """);
        using var tenant = V8TenantContext.Enter(scope.Store.Tenant, "fixture");
        var result = await scope.Engine.UptFormDataByWhereAsync("audit_items", new
        {
            _Where = new[] { new[] { "Memo", "=", "original" } }, _CurrentUser = Scope.User, Unit = "changed"
        });
        Assert.NotEqual(1, result.Code);
        Assert.Contains("reject last audit", result.Msg);
        Assert.True(scope.Count("INSERT", "microi_datalog") >= 2);
        Assert.Empty(scope.Logs());
        Assert.Equal(513L, scope.Store.Run("SELECT COUNT(*) FROM audit_items WHERE Unit='' AND UpdateTime IS NULL").Rows[0][0]);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task LogInsertFailureAbortsSingleAndPerRowUpdates(bool batch)
    {
        using var scope = new Scope(rows: batch ? 70 : 1);
        // 批量模式下拒绝最后一条，整批业务 UPDATE 都不能留下。
        scope.Store.Run("""
            CREATE TRIGGER reject_log BEFORE INSERT ON microi_datalog
            WHEN NEW.DataId IN ('0070','0001') AND (NEW.DataId='0070' OR (SELECT count(*) FROM audit_items)=1)
            BEGIN SELECT RAISE(ABORT,'reject audit'); END
            """);
        var result = batch
            ? await scope.Engine.UptDiyTableRowBatch(Enumerable.Range(1, 70).Select(i => scope.Row(i.ToString("D4"), "changed")).ToList())
            : await scope.Engine.UptDiyTableRow(scope.Row("0001", "changed"));
        Assert.NotEqual(1, result.Code);
        Assert.True(scope.Count("INSERT", "microi_datalog") >= 1, result.Msg);
        Assert.Empty(scope.Logs());
        Assert.Equal(0L, scope.Store.Run("SELECT COUNT(*) FROM audit_items WHERE Unit <> ''").Rows[0][0]);
    }

    private sealed class Scope : IDisposable
    {
        public PasswordSqliteFixture Store { get; } = new();
        public FormEngine Engine { get; } = new();
        public List<string> Commands { get; } = new();
        public static JObject User => new() { ["Id"] = "operator", ["Name"] = "Tester" };
        private readonly PasswordMemorySessionScope services;

        public Scope(int rows = 1, bool enabled = true)
        {
            var cache = DispatchProxy.Create<IMicroiCache, FormCache>();
            services = new PasswordMemorySessionScope(Engine, DispatchProxy.Create<IMongoDB, FormPresentationMetadataTests.MetadataLogProxy>(),
                registrations => registrations.AddSingleton<IDbFactory>(new FixtureOrm())
                    .AddSingleton<IMicroiCacheTenant>(new TenantCache(cache))
                    .AddSingleton<IV8Engine>(new FormEvents()));
            var cacheState = (FormCache)cache;
            cacheState.Database = services.Database;
            DiyHttpContext.Current.Request.Headers["OsClient"] = Store.Tenant;
            var client = OsClientExtend.ClientList[Store.Tenant];
            client.DataBases = [];
            client.DataBasesInitialized = true;
            client.DataBasesLoadedAtUtc = DateTime.UtcNow;
            cacheState.Values[$"Microi:{Store.Tenant}:SysConfig"] = """{"Id":"cfg","IsEnable":1}""";
            Store.Run("CREATE TABLE audit_items(Id TEXT PRIMARY KEY,Unit TEXT,Origin TEXT,Memo TEXT,Qty INTEGER,UpdateTime TEXT,IsDeleted INTEGER)");
            Store.Run("CREATE TABLE microi_datalog(Id TEXT PRIMARY KEY,CreateTime TEXT,UpdateTime TEXT,UserId TEXT,UserName TEXT,Avatar TEXT,DataId TEXT,TableId TEXT,TableName TEXT,Type TEXT,Title TEXT,Content TEXT,IsDeleted INTEGER)");
            if (!Store.Run("SELECT * FROM diy_table LIMIT 0").Columns.Contains("EnableDataLog"))
                Store.Run("ALTER TABLE diy_table ADD COLUMN EnableDataLog INTEGER");
            Store.Run("INSERT INTO diy_table(Id,Name,EnableDataLog,IsDeleted) VALUES('items','audit_items',@enabled,0),('logs','microi_datalog',0,0)",
                new() { ["enabled"] = enabled ? 1 : 0 });
            Store.Run("""
                INSERT INTO diy_field(Id,TableId,Name,Label,Component,Type,IsDeleted) VALUES
                ('u','items','Unit','单元','Text','varchar(50)',0),
                ('s','items','Origin','来源','Select','varchar(50)',0),
                ('q','items','Qty','数量','Number','int',0),
                ('m','items','Memo','备注','Text','varchar(50)',0)
                """);
            for (var i = 1; i <= rows; i++)
                Store.Run("INSERT INTO audit_items VALUES(@id,'','','original',1,NULL,0)", new() { ["id"] = i.ToString("D4") });
            Store.OnExecuting = Commands.Add;
        }

        public DiyTableRowParam Row(string id, string value) => new()
        {
            FormEngineKey = "audit_items", Id = id, OsClient = Store.Tenant, _CurrentUser = User,
            _TrustedServerInvocation = true, _InvokeType = "Server", _RowModel = new JObject { ["Unit"] = value }
        };
        public int Count(string verb, string table) => Commands.Count(sql =>
            sql.TrimStart().StartsWith(verb, StringComparison.OrdinalIgnoreCase) && sql.Contains(table, StringComparison.OrdinalIgnoreCase));
        public List<DataRow> Logs() => Store.Run("SELECT * FROM microi_datalog ORDER BY DataId").Rows.Cast<DataRow>().ToList();
        public string Unit() => (string)Store.Run("SELECT Unit FROM audit_items").Rows[0][0];
        public void Dispose() { services.Dispose(); Store.Dispose(); }
    }

    private sealed class TenantCache(IMicroiCache cache) : IMicroiCacheTenant
    {
        public IMicroiCache Cache(string osClient) => cache;
        public IMicroiCache Default() => cache;
    }

    // 只为全局函数库提供空快照，避免委托查询真实租户配置。
    private class FormCache : PasswordMemorySessionScope.CacheProxy
    {
        public FormCache() { }
        protected override object? Invoke(MethodInfo? method, object?[]? args) => method!.Name switch
        {
            "Get" when method.ReturnType == typeof(GlobalFunctionSnapshot) => new GlobalFunctionSnapshot { Rows = new(), Fingerprint = "empty" },
            "Get" => null,
            "Set" => true,
            _ => base.Invoke(method, args)
        };
    }

    // 使用真实 Jint 执行表定义中的后置拒绝脚本，不加载网络、外部服务及租户插件。
    private sealed class FormEvents : IV8Engine
    {
        public Engine CreateEngine(CreateV8EngineParam? options = null) => new();
        public void ReturnEngine(Engine engine) => engine?.Dispose();
        public Task<DosResult<V8EngineParam>> Run(V8EngineParam param)
        {
            if (param.EventName == "FormSubmitAfter")
                param.Result = JObject.FromObject(param.Engine.Evaluate("(function(){" + param.V8Code + "})()").ToObject()!);
            return Task.FromResult(new DosResult<V8EngineParam>(1, param));
        }
    }

    // 借用同样使用方括号的标识符和日期格式，事务及全部 SQL 实际由 SQLite 执行。
    private sealed class FixtureOrm : IDbFactory
    {
        private readonly SqlServerService orm = new();
        public IMicroiORM Create(DatabaseType type) => type == DatabaseType.Sqlite3 ? orm : throw new NotSupportedException(type.ToString());
    }
}
