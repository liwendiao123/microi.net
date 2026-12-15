using System.Data;
using System.Data.Common;
using System.Reflection;
using Dos.ORM;
using Microi.net;
using Microsoft.Data.Sqlite;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class AutoNumberReservationTests
{
    [Fact]
    public void PackageNumberRequiresTheCurrentTenantAndImporterTransaction()
    {
        const string number = "YY-20261214-0016";
        Assert.Null(AutoNumberRuntime.PackageNumber("tenant", true, true, number));
        using var scope = V8TenantContext.Enter("tenant", "import-microi-store-package");
        Assert.Equal(number, AutoNumberRuntime.PackageNumber("tenant", true, true, number));
        Assert.Equal("0", AutoNumberRuntime.PackageNumber("tenant", true, true, 0));
        Assert.Null(AutoNumberRuntime.PackageNumber("other", true, true, number));
        Assert.Null(AutoNumberRuntime.PackageNumber("tenant", false, true, number));
        Assert.Null(AutoNumberRuntime.PackageNumber("tenant", true, false, number));
        Assert.Null(AutoNumberRuntime.PackageNumber("tenant", true, true, ""));
        using var nested = V8TenantContext.Enter("tenant", "other");
        Assert.Null(AutoNumberRuntime.PackageNumber("tenant", true, true, number));
    }

    private static readonly DateTime Now = new(2026, 11, 4, 12, 0, 0, DateTimeKind.Utc);
    private static string Key(string tenant = "tenant", string table = "table", string field = "field") =>
        AutoNumberRuntime.ContextKey(tenant, table, field);
    private static (IMicroiCache cache, CacheProxy store) Cache()
    {
        var cache = DispatchProxy.Create<IMicroiCache, CacheProxy>(); return (cache, (CacheProxy)cache);
    }
    private static DbTrans Transaction(bool unknown = false, bool rollbackSucceeds = false) => new(new FixtureTransaction(new FixtureConnection(), unknown, rollbackSucceeds), null!);

    [Fact]
    public void DeletedCommittedHighWater_DoesNotOverrideTheCurrentDatabaseFactor()
    {
        var (cache, store) = Cache(); var key = Key();
        using (var committed = Transaction())
        {
            Assert.Equal(80, AutoNumberRuntime.Reserve(cache, key, () => 79, committed, Now)); committed.Commit();
        }
        Assert.Empty(store.Rows[key]);
        // Once the committed last record is deleted, NoDeleted MAX is 79 again.
        using var next = Transaction();
        Assert.Equal(80, AutoNumberRuntime.Reserve(cache, key, () => 79, next, Now));
        Assert.Equal("P0080", AutoNumberRuntime.Format("P", 80, 4));
    }

    [Fact]
    public void OuterUncommittedTransactions_ReserveDistinctNumbersDespiteTheSameDatabaseSnapshot()
    {
        var (cache, _) = Cache(); var key = Key();
        using var outer = Transaction(); using var concurrent = Transaction();
        Assert.Equal(80, AutoNumberRuntime.Reserve(cache, key, () => 79, outer, Now));
        Assert.Equal(81, AutoNumberRuntime.Reserve(cache, key, () => 79, concurrent, Now));
        outer.Commit();
        using var third = Transaction();
        Assert.Equal(82, AutoNumberRuntime.Reserve(cache, key, () => 80, third, Now));
        concurrent.Rollback(); third.Rollback();
        using var afterRollback = Transaction();
        Assert.Equal(81, AutoNumberRuntime.Reserve(cache, key, () => 80, afterRollback, Now));
    }

    [Theory]
    [InlineData("commit", DbTransactionCompletion.Committed)]
    [InlineData("rollback", DbTransactionCompletion.RolledBack)]
    [InlineData("dispose", DbTransactionCompletion.RolledBack)]
    public void Completion_IsExactlyOnce_AndOnlyReleasesItsOwnReservations(string operation, DbTransactionCompletion expected)
    {
        var (cache, store) = Cache(); var key = Key(); var calls = new List<DbTransactionCompletion>();
        using var tx = Transaction(); using var other = Transaction();
        AutoNumberRuntime.Reserve(cache, key, () => 79, tx, Now);
        AutoNumberRuntime.Reserve(cache, key, () => 79, other, Now);
        tx.RegisterAfterCompletion(calls.Add);
        if (operation == "commit") tx.Commit(); else if (operation == "rollback") tx.Rollback(); else tx.Dispose();
        tx.Dispose(); tx.Close(); tx.Rollback();
        Assert.Equal(expected, Assert.Single(calls));
        Assert.Equal(81, Assert.Single(store.Rows[key]).Value.Number);
    }

    [Fact]
    public async Task SafeProxy_RegistersOnTheActualOuterTransaction()
    {
        using var inner = Transaction(); var proxy = new SafeTransactionProxy(inner);
        var calls = new List<DbTransactionCompletion>(); proxy.RegisterAfterCompletion(calls.Add);
        await proxy.CommitAsync();
        Assert.False(inner.IsCommitOrRollback);
        Assert.Empty(calls);
        inner.Commit(); proxy.Dispose();
        Assert.Equal(DbTransactionCompletion.Committed, Assert.Single(calls));
    }

    [Fact]
    public void ExpiredLease_DoesNotRecycleAStillActiveTransactionOrDiscardItsReservation()
    {
        var (cache, store) = Cache(); var key = Key();
        using var active = Transaction(); using var next = Transaction();
        Assert.Equal(80, AutoNumberRuntime.Reserve(cache, key, () => 79, active, Now));
        Assert.Throws<InvalidOperationException>(() => AutoNumberRuntime.Reserve(cache, key, () => 79, next, Now.Add(AutoNumberRuntime.ReservationLease).AddSeconds(1)));
        Assert.Equal(80, Assert.Single(store.Rows[key]).Value.Number);
        active.Rollback();
        Assert.Equal(80, AutoNumberRuntime.Reserve(cache, key, () => 79, next, Now.AddHours(1)));
    }

    [Fact]
    public void UnknownCommitAndRollbackOutcome_KeepsTheReservationInsteadOfAssumingRollback()
    {
        var (cache, store) = Cache(); var key = Key();
        using var uncertain = Transaction(unknown: true);
        var calls = new List<DbTransactionCompletion>(); uncertain.RegisterAfterCompletion(calls.Add);
        AutoNumberRuntime.Reserve(cache, key, () => 79, uncertain, Now);
        Assert.Throws<InvalidOperationException>(() => uncertain.Commit());
        Assert.Equal(DbTransactionCompletion.Unknown, Assert.Single(calls));
        Assert.Single(store.Rows[key]);
        using var next = Transaction();
        Assert.Throws<InvalidOperationException>(() => AutoNumberRuntime.Reserve(cache, key, () => 79, next, Now.AddHours(1)));
    }

    [Fact]
    public void CommitBetweenDatabaseReadAndPendingRead_CannotReissueTheCommittedNumber()
    {
        var (cache, _) = Cache(); var key = Key();
        using var first = Transaction(); using var second = Transaction();
        Assert.Equal(80, AutoNumberRuntime.Reserve(cache,key,() => 79,first,Now));
        var committedFactor = 79L;
        var next = AutoNumberRuntime.Reserve(cache,key,() =>
        {
            var snapshot = committedFactor;
            first.Commit(); committedFactor = 80;
            return snapshot;
        },second,Now);
        Assert.Equal(81,next);
    }

    [Fact]
    public void FailedCommitFollowedBySuccessfulCompensatingRollback_StillHasUnknownOutcome()
    {
        var (cache, store) = Cache(); var key = Key();
        using var uncertain = Transaction(unknown:true,rollbackSucceeds:true);
        var calls = new List<DbTransactionCompletion>(); uncertain.RegisterAfterCompletion(calls.Add);
        AutoNumberRuntime.Reserve(cache,key,() => 79,uncertain,Now);
        Assert.Throws<InvalidOperationException>(() => uncertain.Commit());
        Assert.Equal(DbTransactionCompletion.Unknown,Assert.Single(calls));
        Assert.Single(store.Rows[key]);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task HostCommitAwaitsTheDriverBeforeReturningTheConnectionAndNotifying(bool acknowledgementLost)
    {
        var connection = new FixtureConnection();
        var confirmation = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var raw = new FixtureTransaction(connection, unknown: false) { PendingCommit = confirmation.Task };
        using var tx = new DbTrans(raw, null);
        var events = new List<string>();
        tx.RegisterAfterCompletion(result => events.Add($"{result}:{connection.Closed}"));
        tx.RegisterAfterCommit(() => events.Add($"AfterCommit:{connection.Closed}"));

        var commit = tx.CommitAsync();
        Assert.False(commit.IsCompleted);
        Assert.False(connection.Closed);
        Assert.Empty(events);

        if (acknowledgementLost)
        {
            confirmation.SetException(new InvalidOperationException("Commit acknowledgement lost"));
            await Assert.ThrowsAsync<InvalidOperationException>(() => commit);
            Assert.Equal(new[] { "Unknown:True" }, events);
        }
        else
        {
            confirmation.SetResult();
            await commit;
            Assert.Equal(new[] { "Committed:True", "AfterCommit:True" }, events);
        }

        tx.Dispose();
        Assert.Equal(acknowledgementLost ? 1 : 2, events.Count);
    }

    [Fact]
    public void PendingIdentity_UsesPhysicalColumn_AndConservativelyFoldsIdentifierCase()
    {
        var keys = new[] { Key(), Key(tenant:"other"), Key(table:"other"), Key(field:"other"), Key(table:"A:B",field:"C"), Key(table:"A",field:"B:C") };
        Assert.Equal(keys.Length, keys.Distinct().Count());
        Assert.Equal(Key(), Key(tenant:"TENANT",table:"TABLE",field:"FIELD"));
    }

    [Fact]
    public void RuleChangesAndCaseEquivalentGroups_CannotHideAnUncommittedReservation()
    {
        var (cache, _) = Cache(); var key = Key();
        using var oldMaxRule = Transaction(); using var newCountRule = Transaction(); using var lowerCaseGroup = Transaction();
        Assert.Equal(80, AutoNumberRuntime.Reserve(cache,key,() => 79,oldMaxRule,Now));
        // 配置切换为 COUNT 后，DB 因子可能降为 1；旧 MAX 预留仍必须可见。
        Assert.Equal(81, AutoNumberRuntime.Reserve(cache,key,() => 1,newCountRule,Now));
        // MySQL 可将 A/a 视为同组；分组值不再参与 pending key，不需模拟排序规则。
        Assert.Equal(82, AutoNumberRuntime.Reserve(cache,key,() => 79,lowerCaseGroup,Now));
    }

    [Fact]
    public void DifferentGroups_ConservativelyAvoidPendingNumbers_ThenRecoverTheirOwnCommittedFactor()
    {
        var (cache, _) = Cache(); var key = Key();
        using (var groupA = Transaction())
        using (var groupB = Transaction())
        {
            Assert.Equal(80, AutoNumberRuntime.Reserve(cache,key,() => 79,groupA,Now));
            Assert.Equal(81, AutoNumberRuntime.Reserve(cache,key,() => 0,groupB,Now));
            groupA.Commit(); groupB.Rollback();
        }
        using var nextGroupB = Transaction();
        Assert.Equal(1, AutoNumberRuntime.Reserve(cache,key,() => 0,nextGroupB,Now));
    }

    [Fact]
    public void ActualWhereBuilder_ExcludesOnlyDeletedRows_AndKeepsNullAndEmptyGroupsDistinct()
    {
        var method = typeof(FormEngine).GetMethod("AddRow_BuildAutoNumberWhere", BindingFlags.Instance | BindingFlags.NonPublic)!;
        var config = new DiyFieldConfig { AutoNumber = new AutoNumber { DataRule = "NoDeleted" }, AutoNumberFields = ["Group"] };
        var fields = new List<JObject> { new() { ["Id"] = "Group", ["Name"] = "Group" } };
        var info = new DbInfo { DbType = DatabaseType.MySql, L = '`', R = '`', P = '@' };
        var result = ((string where, List<(string name,string value)> values))method.Invoke(new FormEngine(), [config,new JObject { ["Group"] = JValue.CreateNull() },fields,info,"Number","P_%"])!;
        Assert.Contains("IsDeleted` <> 1 OR `IsDeleted` IS NULL", result.where);
        Assert.Contains("`Group` IS NULL", result.where);
        Assert.Contains(result.values, row => row.name == "anf_prefix" && row.value == "P!_!%%");
        result = ((string where,List<(string name,string value)> values))method.Invoke(new FormEngine(), [config,new JObject { ["Group"] = "" },fields,info,"Number","P"])!;
        Assert.Contains(result.values, row => row.name == "anf_Group" && row.value == "");
    }

    [Fact]
    public void PreviewFormatting_UsesActualConfiguredLength_AndDoesNotTruncateLargerNumbers()
    {
        Assert.Equal("P0080", AutoNumberRuntime.Format("P", 80, 4));
        Assert.Equal("P" + new string('0', 18) + "80", AutoNumberRuntime.Format("P", 80, 20));
        Assert.Equal("P10000", AutoNumberRuntime.Format("P", 10000, 4));
    }

    [Fact]
    public void NumericStorage_CannotPretendToPersistPrefixesOrZeroPadding()
    {
        Assert.Throws<AutoNumberConfigurationException>(() => AutoNumberRuntime.ValidateStorageType("int", "P", 4));
        Assert.Throws<AutoNumberConfigurationException>(() => AutoNumberRuntime.ValidateStorageType("bigint", "", 4));
        AutoNumberRuntime.ValidateStorageType("int", "", 1);
        AutoNumberRuntime.ValidateStorageType("varchar(200)", "P", 4);
    }

    [Fact]
    public void ActualDatabaseQuery_UsesLegacyNumericMax_AndRecalculatesAfterDeletedRows()
    {
        using var db = new SqliteConnection("Data Source=:memory:"); db.Open();
        using var seed = db.CreateCommand();
        seed.CommandText = "CREATE TABLE Numbers(Id TEXT, Number TEXT, IsDeleted INTEGER, Team TEXT);"
            + "INSERT INTO Numbers VALUES ('a','79',0,'A'),('b','80',1,'A'),('c','81',1,'A'),('d','82',1,'A'),('e','Q9999',0,'A'),('f','P9000',0,'B');";
        seed.ExecuteNonQuery();
        var method = typeof(FormEngine).GetMethod("AddRow_BuildAutoNumberQuery", BindingFlags.Instance | BindingFlags.NonPublic)!;
        var config = new DiyFieldConfig { AutoNumber = new AutoNumber { DataRule = "NoDeleted", CreateRule = "MaxValueAdd1" }, AutoNumberFields = ["Team"] };
        var fields = new List<JObject> { new() { ["Id"] = "Team", ["Name"] = "Team" } };
        long Factor()
        {
            var plan = ((string sql, List<(string name, string value)> parameters))method.Invoke(new FormEngine(),
                [config,"Numbers","Number","P",new JObject { ["Team"] = "A" },fields,new DbInfo { DbType = DatabaseType.Sqlite3, L = '"', R = '"', P = '@' }])!;
            using var query = db.CreateCommand(); query.CommandText = plan.sql;
            foreach (var (name,value) in plan.parameters) query.Parameters.AddWithValue(name,value);
            return Convert.ToInt64(query.ExecuteScalar());
        }
        Assert.Equal(79, Factor()); Assert.Equal("P0080", AutoNumberRuntime.Format("P", Factor()+1, 4));
        config.AutoNumber.DataRule = ""; Assert.Equal(82, Factor());
        config.AutoNumber.CreateRule = ""; Assert.Equal(4, Factor());
        config.AutoNumber.DataRule = "NoDeleted"; Assert.Equal(1, Factor());
        seed.CommandText = "INSERT INTO Numbers VALUES ('g','P0080',0,'A');"; seed.ExecuteNonQuery();
        config.AutoNumber.CreateRule = "MaxValueAdd1"; Assert.Equal(80, Factor());
        seed.CommandText = "UPDATE Numbers SET IsDeleted=1 WHERE Id='g';"; seed.ExecuteNonQuery();
        Assert.Equal(79, Factor());
    }

    [Fact]
    public async Task Preview_RejectsAnonymousOrUntrustedCallersBeforeReadingDatabaseOrSequence()
    {
        var runtime = new FormEngine();
        Assert.Equal(1001, (await runtime.PreviewAutoNumbersAsync(new DiyTableRowParam { OsClient = "fixture", _InvokeType = "Client" })).Code);
        Assert.Equal(0, (await runtime.PreviewAutoNumbersAsync(new DiyTableRowParam
            { OsClient = "fixture", _CurrentUser = new JObject { ["Id"] = "fixture" }, _InvokeType = "Server" })).Code);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("forged-parent")]
    public async Task ChildPreview_MissingOrForgedForeignKey_UsesTheAuthorizedParentGroup(string? clientParent)
    {
        var input = new JObject { ["OtherAssociation"] = "unchanged" };
        if (clientParent != null) input["ParentId"] = clientParent;
        var request = new DiyTableRowParam { _FormData = input };
        var prepare = typeof(FormEngine).GetMethod("PrepareAutoNumberPreviewRowAsync", BindingFlags.Static | BindingFlags.NonPublic)!;
        Func<Task<bool>> authorize = () =>
        {
            Assert.Empty(request._FormData);
            // 对应真实 Delegated TableChild 授权向 _RowModel 注入父值；不能再用客户端旧 row 覆盖它。
            request._RowModel["ParentId"] = "authorized-parent";
            return Task.FromResult(true);
        };
        var result = await (Task<(bool Allowed, JObject Row)>)prepare.Invoke(null,[request,authorize])!;
        Assert.True(result.Allowed);
        Assert.Equal("authorized-parent",result.Row["ParentId"]!.ToString());
        Assert.Equal("unchanged",result.Row["OtherAssociation"]!.ToString());
        Assert.Same(result.Row,request._FormData);
        Assert.Equal(clientParent,input["ParentId"]?.ToString());

        using var db = new SqliteConnection("Data Source=:memory:"); db.Open();
        using var command = db.CreateCommand();
        command.CommandText = "CREATE TABLE ChildNumbers(Id TEXT, Number TEXT, IsDeleted INTEGER, ParentId TEXT);"
            + "INSERT INTO ChildNumbers VALUES ('a','79',0,'authorized-parent'),('b','P9000',0,'forged-parent'),('c','P8000',0,NULL);";
        command.ExecuteNonQuery();
        var config = new DiyFieldConfig { AutoNumber = new AutoNumber { DataRule="NoDeleted",CreateRule="MaxValueAdd1" },AutoNumberFields=["ParentId"] };
        var fields = new List<JObject> { new() { ["Id"]="ParentId",["Name"]="ParentId" } };
        var build = typeof(FormEngine).GetMethod("AddRow_BuildAutoNumberQuery",BindingFlags.Instance|BindingFlags.NonPublic)!;
        var plan = ((string sql,List<(string name,string value)> parameters))build.Invoke(new FormEngine(),
            [config,"ChildNumbers","Number","P",result.Row,fields,new DbInfo { DbType=DatabaseType.Sqlite3,L='"',R='"',P='@' }])!;
        command.CommandText=plan.sql;
        foreach(var (name,value) in plan.parameters) command.Parameters.AddWithValue(name,value);
        Assert.Equal("P0080",AutoNumberRuntime.Format("P",Convert.ToInt64(command.ExecuteScalar())+1,4));
    }

    [Fact]
    public void CountRule_SkipsRealOccupiedCandidates_AndReservesOnlyTheAvailableNumber()
    {
        var (cache, store) = Cache(); using var tx = Transaction(); var key = Key();
        var occupied = new HashSet<long> { 80, 81 };
        Assert.Equal(82, AutoNumberRuntime.NextAvailable(79, occupied.Contains));
        Assert.Empty(store.Rows);
        Assert.Equal(82, AutoNumberRuntime.Reserve(cache,key,() => 79,tx,Now,occupied.Contains));
        Assert.Equal(82, Assert.Single(store.Rows[key]).Value.Number);
        Assert.Throws<InvalidOperationException>(() => AutoNumberRuntime.NextAvailable(79, _ => true));
    }

    public class CacheProxy : DispatchProxy
    {
        internal Dictionary<string, Dictionary<string, AutoNumberReservation>> Rows { get; } = new();
        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            var key = (string)args![0]!;
            if (method!.Name == "HashGetAllValues") return Rows.TryGetValue(key,out var rows) ? rows.Values.ToList() : new List<AutoNumberReservation>();
            if (method.Name == "HashSet") { if (!Rows.TryGetValue(key,out var rows)) Rows[key] = rows = new(); rows[(string)args[1]!] = (AutoNumberReservation)args[2]!; return true; }
            if (method.Name == "HashDelete") return Rows.TryGetValue(key,out var rows) && rows.Remove((string)args[1]!);
            throw new NotSupportedException("Unexpected cache operation; previews and reservations must not touch legacy counters or TTL: " + method.Name);
        }
    }
    private sealed class FixtureTransaction(DbConnection connection, bool unknown, bool rollbackSucceeds = false) : DbTransaction
    {
        public Task? PendingCommit { get; init; }
        public override IsolationLevel IsolationLevel => IsolationLevel.ReadCommitted;
        protected override DbConnection DbConnection => connection;
        public override void Commit() { if (unknown) throw new InvalidOperationException("Unknown commit"); }
        public override Task CommitAsync(CancellationToken cancellationToken = default) =>
            PendingCommit ?? base.CommitAsync(cancellationToken);
        public override void Rollback() { if (unknown && !rollbackSucceeds) throw new InvalidOperationException("Unknown rollback"); }
    }
    private sealed class FixtureConnection : DbConnection
    {
        public bool Closed { get; private set; }
        public override string ConnectionString { get; set; } = "";
        public override string Database => "fixture";
        public override string DataSource => "fixture";
        public override string ServerVersion => "fixture";
        public override ConnectionState State => ConnectionState.Open;
        public override void ChangeDatabase(string databaseName) => throw new NotSupportedException();
        public override void Close() => Closed = true;
        public override void Open() { }
        protected override DbTransaction BeginDbTransaction(IsolationLevel isolationLevel) => throw new NotSupportedException();
        protected override DbCommand CreateDbCommand() => throw new NotSupportedException();
    }
}
