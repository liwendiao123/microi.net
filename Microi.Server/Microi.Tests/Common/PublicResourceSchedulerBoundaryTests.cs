using System.Reflection;
using System.Data;
using System.Data.Common;
using System.Diagnostics.CodeAnalysis;
using Dos.ORM;
using Dos.Common;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

// Shares the existing global-state collection with tenant/service-locator tests.
[Collection("TenantContextGlobal")]
public sealed class PublicResourceSchedulerBoundaryTests
{
    private const string Owner = "public-resource-scheduler-test-owner";
    private const string IdentityDenied = "热点资源固定任务不能改名或重定向，只能绑定当前存储主租户及指定原生入口。";
    private const string SessionDenied = "热点资源调度需要当前存储主租户管理员会话，访问密钥或普通任务角色不适用。";

    [Fact]
    public async Task Save_ExistingReservedIdCannotBecomeOrdinaryJob()
    {
        using var scope = new SaveScope(PublicResourceOffloadRuntime.ScheduledJobId);
        var param = Valid(); param["Id"] = "existing-job";
        param["JobName"] = "ordinary-job"; param["ApiEngineKey"] = "ordinary-engine";
        var result = await ScheduleJobService.SaveAsync(Owner, param);
        AssertDenied(scope, result, 0, IdentityDenied, expectedReads: 1);
        Assert.Equal("existing-job", scope.LastIdentity);
        Assert.EndsWith("WHERE Id=@identity", scope.LastSql);
    }

    [Fact]
    public async Task Save_CaseVariantOfReservedNameCannotBypassCanonicalIdentity()
    {
        using var scope = new SaveScope();
        var param = Valid(); param["JobName"] = PublicResourceOffloadRuntime.ScheduledJobId.ToUpperInvariant();
        var result = await ScheduleJobService.SaveAsync(Owner, param);
        AssertDenied(scope, result, 0, IdentityDenied, expectedReads: 1);
    }

    [Fact]
    public async Task Save_CaseInsensitiveStoredReservedIdentityCannotBeRenamed()
    {
        using var scope = new SaveScope(PublicResourceOffloadRuntime.ScheduledJobId.ToUpperInvariant());
        var param = Valid(); param["Id"] = "existing-job"; param["JobName"] = "ordinary-job";
        var result = await ScheduleJobService.SaveAsync(Owner, param);
        AssertDenied(scope, result, 0, IdentityDenied, expectedReads: 1);
    }

    [Fact]
    public async Task Save_ReservedJobCannotRedirectNativeEngine()
    {
        using var scope = new SaveScope();
        var param = Valid(); param["ApiEngineKey"] = "ordinary-engine";
        var result = await ScheduleJobService.SaveAsync(Owner, param);
        AssertDenied(scope, result, 0, IdentityDenied, expectedReads: 1);
    }

    [Fact]
    public async Task Save_ReservedJobCannotMoveToChildTenant()
    {
        using var scope = new SaveScope();
        var result = await ScheduleJobService.SaveAsync("child-tenant", Valid());
        AssertDenied(scope, result, 0, IdentityDenied, expectedReads: 1);
    }

    [Fact]
    public async Task Save_OrdinaryRoleCannotClaimAdministratorInRequest()
    {
        using var scope = new SaveScope();
        using var identity = V8TrustedExecutionContext.EnterForTenant(
            new JObject { ["Id"] = "ordinary-user", ["Level"] = 1 }, Owner);
        var param = Valid(); param["Level"] = DiyCommon.MaxRoleLevel;
        param["CurrentUser"] = new JObject { ["Id"] = "spoofed-admin", ["Level"] = DiyCommon.MaxRoleLevel };
        var result = await ScheduleJobService.SaveAsync(Owner, param);
        AssertDenied(scope, result, 1002, SessionDenied, expectedReads: 1);
    }

    [Fact]
    public async Task Save_AdministratorAccessKeyCannotManageStorageScheduler()
    {
        using var scope = new SaveScope();
        using var identity = V8TrustedExecutionContext.EnterForTenant(
            new JObject { ["Id"] = "administrator", ["Level"] = DiyCommon.MaxRoleLevel,
                ["_AccessKeySession"] = true }, Owner);
        var result = await ScheduleJobService.SaveAsync(Owner, Valid());
        AssertDenied(scope, result, 1002, SessionDenied, expectedReads: 1);
    }

    [Fact]
    public async Task RuntimeOnly_TrustedTenantMismatchFailsWithoutMetadataOrQuartzRead()
    {
        using var scope = new SaveScope();
        using var identity = V8TrustedExecutionContext.EnterForTenant(
            new JObject { ["Id"] = "administrator", ["Level"] = DiyCommon.MaxRoleLevel }, "other-tenant");
        var result = await ScheduleJobService.SaveAsync(Owner, Valid(), persistMetadata: false);
        AssertDenied(scope, result, 1002, SessionDenied, expectedReads: 0);
    }

    [Fact]
    public async Task RuntimeOnly_RedirectedIdentityFailsWithoutReadingUncommittedRow()
    {
        using var scope = new SaveScope();
        var param = Valid(); param["ApiEngineKey"] = "other-engine";
        var result = await ScheduleJobService.SaveAsync(Owner, param, persistMetadata: false);
        AssertDenied(scope, result, 0, IdentityDenied, expectedReads: 0);
    }

    [Fact]
    public async Task Save_PrimaryReadFailureDoesNotUseReadReplicaOrQuartz()
    {
        using var db = new OffloadPrimaryFixture(Owner);
        db.Read = _ => throw new InvalidOperationException("sensitive-provider-detail");
        var result = await ScheduleJobService.SaveAsync(Owner, Valid());
        Assert.Equal(0, result.Code);
        Assert.Equal("任务原有身份读取失败；未修改调度运行态。", result.Msg);
        Assert.Equal(1, db.Reads); Assert.Equal(0, db.ReadReplicaCalls); Assert.Equal(0, db.Writes);
        Assert.DoesNotContain(typeof(IMicroiJob), db.RequestedServices);
    }

    [Fact]
    public async Task Save_DuplicatePrimaryIdentityFailsClosed()
    {
        using var db = new OffloadPrimaryFixture(Owner);
        db.Read = _ =>
        {
            var table = new DataTable(); table.Columns.Add("Id"); table.Columns.Add("JobName");
            table.Rows.Add("a", PublicResourceOffloadRuntime.ScheduledJobId);
            table.Rows.Add("b", PublicResourceOffloadRuntime.ScheduledJobId);
            return table.CreateDataReader();
        };
        var result = await ScheduleJobService.SaveAsync(Owner, Valid());
        Assert.Equal(0, result.Code);
        Assert.Equal("任务原有身份读取失败；未修改调度运行态。", result.Msg);
        Assert.Equal(1, db.Reads); Assert.Equal(0, db.ReadReplicaCalls);
        Assert.DoesNotContain(typeof(IMicroiJob), db.RequestedServices);
    }

    [Fact]
    public async Task Save_ExistingIdentityIsParameterValueNeverSqlText()
    {
        using var scope = new SaveScope(PublicResourceOffloadRuntime.ScheduledJobId);
        var param = Valid(); const string suppliedId = "x' OR 1=1 --";
        param["Id"] = suppliedId; param["JobName"] = "ordinary-job";
        var result = await ScheduleJobService.SaveAsync(Owner, param);
        AssertDenied(scope, result, 0, IdentityDenied, expectedReads: 1);
        Assert.Equal(suppliedId, scope.LastIdentity);
        Assert.DoesNotContain(suppliedId, scope.LastSql);
    }

    private static JObject Valid() => new()
    {
        ["JobName"] = PublicResourceOffloadRuntime.ScheduledJobId,
        ["ApiEngineKey"] = PublicResourceOffloadRuntime.SchedulerApiEngineKey,
        ["CronExpression"] = "0 * * * * ?"
    };

    private static void AssertDenied(SaveScope scope, DosResult<object> result,
        int code, string message, int expectedReads)
    {
        // A missing IJob would otherwise produce SaveAsync's generic catch result.
        // Requiring the precise rejection and zero service requests proves ordering.
        Assert.Equal(code, result.Code); Assert.Equal(message, result.Msg);
        Assert.Null(result.Data); Assert.Equal(expectedReads, scope.Reads);
        Assert.Equal(0, scope.Db.ReadReplicaCalls); Assert.Equal(0, scope.Db.Writes);
        Assert.DoesNotContain(typeof(IMicroiJob), scope.Db.RequestedServices);
        Assert.DoesNotContain(typeof(IFormEngine), scope.Db.RequestedServices);
    }

    private sealed class SaveScope : IDisposable
    {
        public OffloadPrimaryFixture Db { get; }
        public int Reads { get; private set; }
        public string? LastIdentity { get; private set; }
        public string? LastSql { get; private set; }
        public SaveScope(string? existingName = null)
        {
            Db = new OffloadPrimaryFixture(Owner);
            Db.Read = command =>
            {
                Reads++; LastSql = command.CommandText;
                Assert.True(command.CommandText == "SELECT Id,JobName FROM diy_schedule_job WHERE Id=@identity"
                    || command.CommandText == "SELECT Id,JobName FROM diy_schedule_job WHERE JobName=@identity");
                Assert.Equal(5, command.CommandTimeout); Assert.Single(command.Parameters.Cast<DbParameter>());
                LastIdentity = (string)command.Parameters["@identity"].Value!;
                var table = new DataTable(); table.Columns.Add("Id", typeof(string)); table.Columns.Add("JobName", typeof(string));
                if (existingName != null) table.Rows.Add("existing-job", existingName);
                return table.CreateDataReader();
            };
            Db.AddTenant("child-tenant");
        }
        public void Dispose() => Db.Dispose();
    }
}

// Shared in-process provider exercises real Dos.ORM commands; it does not emulate
// the production authorization/CAS logic or contact any external database.
// Dos.ORM's existing SqlServerProvider requires these System.Data.SqlClient parameter types.
#pragma warning disable CS0618
internal sealed class OffloadPrimaryFixture : IServiceProvider, IDisposable
{
    private readonly FieldInfo providerField = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.Static | BindingFlags.NonPublic)!;
    private readonly object? previousProvider;
    private readonly string previousOwner;
    private readonly Dictionary<string, OsClientSecret?> previousClients = new();
    private readonly DbSession primary;
    private readonly DbSession replica;
    public string Owner { get; }
    public OsClientSecret Client { get; }
    public Func<DbCommand, DbDataReader> Read { get; set; } = _ => throw new InvalidOperationException("Unexpected native read");
    public Func<DbCommand, int> Write { get; set; } = _ => throw new InvalidOperationException("Unexpected native write");
    public int ReadReplicaCalls { get; private set; }
    public int Reads { get; private set; }
    public int Writes { get; private set; }
    public List<Type> RequestedServices { get; } = new();

    public OffloadPrimaryFixture(string owner)
    {
        Owner = owner; previousOwner = OsClientDefault.OsClient; previousProvider = providerField.GetValue(null);
        primary = new DbSession(new Database(new Dos.ORM.SqlServer.SqlServerProvider("Database=offload-primary-fixture", new Factory(this, false))));
        replica = new DbSession(new Database(new Dos.ORM.SqlServer.SqlServerProvider("Database=offload-replica-trap", new Factory(this, true))));
        Client = AddTenant(owner); OsClientDefault.OsClient = owner;
        try { MicroiEngine.Init(this); } catch { Dispose(); throw; }
    }
    public OsClientSecret AddTenant(string tenant)
    {
        if (!previousClients.ContainsKey(tenant))
        { OsClientExtend.ClientList.TryGetValue(tenant, out var old); previousClients.Add(tenant, old); }
        var client = new OsClientSecret { OsClient = tenant, Db = primary, DbRead = replica, OsClientModel = new JObject() };
        OsClientExtend.ClientList[tenant] = client; return client;
    }
    public object? GetService(Type type) { RequestedServices.Add(type); return null; }
    public void Dispose()
    {
        foreach (var item in previousClients)
        { if (item.Value == null) OsClientExtend.ClientList.TryRemove(item.Key, out _); else OsClientExtend.ClientList[item.Key] = item.Value; }
        OsClientDefault.OsClient = previousOwner; providerField.SetValue(null, previousProvider);
    }
    private sealed class Factory(OffloadPrimaryFixture fixture, bool isReplica) : DbProviderFactory
    {
        public override DbConnection CreateConnection() => new Connection(this);
        public override DbCommand CreateCommand() => new Command(this);
        public override DbParameter CreateParameter() => new System.Data.SqlClient.SqlParameter();
        public DbDataReader Read(DbCommand command)
        { if (isReplica) { fixture.ReadReplicaCalls++; throw new InvalidOperationException("DbRead must never supply authority"); } fixture.Reads++; return fixture.Read(command); }
        public int Write(DbCommand command)
        { if (isReplica) { fixture.ReadReplicaCalls++; throw new InvalidOperationException("DbRead cannot write"); } fixture.Writes++; return fixture.Write(command); }
    }
    private sealed class Connection(Factory factory) : DbConnection
    {
        private ConnectionState state;
        [AllowNull] public override string ConnectionString { get; set; } = "";
        public override string Database => "offload-fixture";
        public override string DataSource => "in-process";
        public override string ServerVersion => "1";
        public override ConnectionState State => state;
        public override void Open() => state = ConnectionState.Open;
        public override void Close() => state = ConnectionState.Closed;
        public override void ChangeDatabase(string databaseName) => throw new NotSupportedException();
        protected override DbTransaction BeginDbTransaction(IsolationLevel isolationLevel) => throw new NotSupportedException();
        protected override DbCommand CreateDbCommand() => factory.CreateCommand();
        protected override void Dispose(bool disposing) { Close(); base.Dispose(disposing); }
    }
    private sealed class Command(Factory factory) : DbCommand
    {
        private readonly System.Data.SqlClient.SqlCommand parameterOwner = new();
        [AllowNull] public override string CommandText { get; set; } = "";
        public override int CommandTimeout { get; set; }
        public override CommandType CommandType { get; set; }
        public override bool DesignTimeVisible { get; set; }
        public override UpdateRowSource UpdatedRowSource { get; set; }
        protected override DbConnection? DbConnection { get; set; }
        protected override DbTransaction? DbTransaction { get; set; }
        protected override DbParameterCollection DbParameterCollection => parameterOwner.Parameters;
        protected override DbParameter CreateDbParameter() => parameterOwner.CreateParameter();
        public override void Prepare() { }
        public override void Cancel() { }
        public override int ExecuteNonQuery() => factory.Write(this);
        public override object ExecuteScalar() => throw new NotSupportedException();
        protected override DbDataReader ExecuteDbDataReader(CommandBehavior behavior) => factory.Read(this);
        protected override void Dispose(bool disposing) { if (disposing) parameterOwner.Dispose(); base.Dispose(disposing); }
    }
}
#pragma warning restore CS0618
