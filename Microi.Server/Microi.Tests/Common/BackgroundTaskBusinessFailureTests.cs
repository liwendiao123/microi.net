using System.Data;
using System.Data.Common;
using Dos.ORM;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class BackgroundTaskBusinessFailureTests
{
    [Fact]
    public void FailureProjectionPreservesResourceReasonWithoutSecretsAndWithoutMutatingResponse()
    {
        var source = new JObject { ["Code"] = 0, ["Data"] = new JObject {
            ["失败详情"] = new JArray(new JObject { ["Resource"] = "menu-original", ["Reason"] = "路由唯一值冲突" }),
            ["ApiKey"] = "must-not-persist", ["Nested"] = "{\"Password\":\"nested-secret\"}",
            ["Signature"] = "signed-secret", ["OutputUrl"] = "https://example.invalid/private?X-Amz-Signature=presigned-secret",
            ["AuthorizationText"] = "Bearer bearer-secret",
            ["Error"] = "password=raw-secret; SELECT private" } };
        var before = source.ToString();
        var result = BackgroundTaskBusinessFailure.Project(source);
        Assert.Equal("路由唯一值冲突", result["Data"]!["失败详情"]![0]!["Reason"]);
        foreach (var secret in new[] { "must-not-persist", "nested-secret", "raw-secret", "signed-secret", "presigned-secret", "bearer-secret" })
            Assert.DoesNotContain(secret, result.ToString());
        Assert.Equal(before, source.ToString());
    }

    [Fact]
    public void LargeDeepAndWideResponsesRemainBoundedValidJson()
    {
        foreach (var source in new[] {
            new JObject { ["Code"] = 0, ["Data"] = new string('"', 500_000) },
            new JObject { ["Code"] = 0, ["Data"] = new JArray(Enumerable.Range(0, 10000).Select(x => new JObject { ["Id"] = x })) },
            new JObject { ["Code"] = 0, ["Data"] = JToken.Parse(new string('[', 20) + "0" + new string(']', 20)) } })
        {
            var result = BackgroundTaskBusinessFailure.Project(source);
            Assert.True(result.ToString(Newtonsoft.Json.Formatting.None).Length <= BackgroundTaskBusinessFailure.MaximumCharacters);
            Assert.True(result.Value<bool>("ResultTruncated"));
            Assert.Equal(0, JObject.Parse(result.ToString()).Value<int>("Code"));
        }
    }

    [Fact]
    public void RetryThenFinalFailurePersistsLatestDetailThroughRealOrmWithOriginalFence()
    {
        var tenant = "business-failure-" + Guid.NewGuid().ToString("N");
        var factory = new Factory(tenant);
        var db = new DbSession(new Database(new Dos.ORM.SqlServer.SqlServerProvider("Database=bounded-failure-fixture", factory)));
        OsClientExtend.ClientList[tenant] = new OsClientSecret { OsClient = tenant, Db = db, DbRead = db,
            OsClientModel = new JObject { ["DbType"] = "SqlServer" } };
        try
        {
            var item = new BackgroundTaskRecord { Id = "owned", OsClient = tenant, UserKey = "owner", Status = "Running",
                LeaseOwner = "worker", FencingToken = 7, MaxAttempts = 2, ResultJson = "{}" };
            Assert.True(BackgroundTaskStore.RetryOrFail(item, new InvalidOperationException("第一次失败"), false,
                new JObject { ["Code"] = 0, ["Data"] = new JObject { ["Reason"] = "first" } }));
            Assert.Equal("Retrying", item.Status);
            Assert.Equal("first", JObject.Parse(factory.PersistedResult)["Data"]!["Reason"]);
            item.Status = "Running";
            Assert.True(BackgroundTaskStore.RetryOrFail(item, new InvalidOperationException("第二次失败"), false,
                new JObject { ["Code"] = 0, ["Data"] = new JObject { ["Reason"] = "last" } }));
            Assert.Equal("Failed", item.Status);
            Assert.Equal("last", JObject.Parse(factory.PersistedResult)["Data"]!["Reason"]);
            Assert.Equal(2, item.AttemptCount);
            Assert.Equal("last", BackgroundTaskStore.GetForUser(tenant, "owner", "owned")!.Result["Data"]!["Reason"]);
            Assert.Null(BackgroundTaskStore.GetForUser(tenant, "different-user", "owned"));
            var previous = factory.PersistedResult;
            item.FencingToken = 6;
            Assert.False(BackgroundTaskStore.RetryOrFail(item, new InvalidOperationException("stale"), false,
                new JObject { ["Code"] = 0, ["Data"] = "stale" }));
            Assert.Equal(previous, factory.PersistedResult);
            Assert.Equal(3, factory.Calls);
        }
        finally { OsClientExtend.ClientList.TryRemove(tenant, out _); }
    }

    // 执行实际SqlSection参数化和OwnedUpdate，不连接或创建任何数据库；提供商夹具只模拟CAS行数。
    private sealed class Factory(string tenant) : DbProviderFactory
    {
        public string PersistedResult = "{}";
        public int Calls;
        public override DbConnection CreateConnection() => new Connection(this);
        public override DbCommand CreateCommand() => new Command(this);
        public override DbParameter CreateParameter() => new System.Data.SqlClient.SqlParameter();
        public int Write(string sql, DbParameterCollection parameters)
        {
            Calls++;
            foreach (var predicate in new[] { "[Id]=@ownerId", "[OsClient]=@ownerOsClient", "[Status]='Running'",
                "[LeaseOwner]=@ownerLease", "[FencingToken]=@ownerFence", "[ResultJson]=@businessResult" }) Assert.Contains(predicate, sql);
            Assert.Equal(tenant, parameters["@ownerOsClient"].Value);
            Assert.Equal("owned", parameters["@ownerId"].Value);
            Assert.Equal("worker", parameters["@ownerLease"].Value);
            if (Convert.ToInt64(parameters["@ownerFence"].Value) != 7) return 0;
            PersistedResult = (string)parameters["@businessResult"].Value;
            return 1;
        }
        public DbDataReader Read(string sql, DbParameterCollection parameters)
        {
            var table = new DataTable();
            table.Columns.Add("Id", typeof(string));
            if (sql.Contains("WHERE 1=0")) return table.CreateDataReader();
            foreach (var predicate in new[] { "[OsClient]=@p0", "[UserKey]=@p1", "[Id]=@p2", "[RuntimeOsClientType]", "[RuntimeOsClientNetwork]" }) Assert.Contains(predicate, sql);
            table.Columns.Add("OsClient", typeof(string));table.Columns.Add("UserKey", typeof(string));
            table.Columns.Add("Status", typeof(string));table.Columns.Add("ResultJson", typeof(string));table.Columns.Add("CreateTime", typeof(DateTime));
            if ((string)parameters["@p0"].Value == tenant && (string)parameters["@p1"].Value == "owner" && (string)parameters["@p2"].Value == "owned")
                table.Rows.Add("owned",tenant,"owner","Failed",PersistedResult,DateTime.Now);
            return table.CreateDataReader();
        }
    }
    private sealed class Connection(Factory factory) : DbConnection
    {
        private ConnectionState state;
        public override string ConnectionString { get; set; } = "";
        public override string Database => "bounded-failure-fixture";
        public override string DataSource => "in-process";
        public override string ServerVersion => "1";
        public override ConnectionState State => state;
        public override void Open() => state = ConnectionState.Open;
        public override void Close() => state = ConnectionState.Closed;
        public override void ChangeDatabase(string databaseName) => throw new NotSupportedException();
        protected override DbTransaction BeginDbTransaction(IsolationLevel level) => throw new NotSupportedException();
        protected override DbCommand CreateDbCommand() => factory.CreateCommand();
    }
    private sealed class Command(Factory factory) : DbCommand
    {
        private readonly System.Data.SqlClient.SqlCommand owner = new();
        public override string CommandText { get; set; } = "";
        public override int CommandTimeout { get; set; }
        public override CommandType CommandType { get; set; }
        public override bool DesignTimeVisible { get; set; }
        public override UpdateRowSource UpdatedRowSource { get; set; }
        protected override DbConnection? DbConnection { get; set; }
        protected override DbTransaction? DbTransaction { get; set; }
        protected override DbParameterCollection DbParameterCollection => owner.Parameters;
        protected override DbParameter CreateDbParameter() => owner.CreateParameter();
        public override void Prepare() { }
        public override void Cancel() { }
        public override int ExecuteNonQuery() => factory.Write(CommandText, owner.Parameters);
        public override object ExecuteScalar() => throw new NotSupportedException();
        protected override DbDataReader ExecuteDbDataReader(CommandBehavior behavior) => factory.Read(CommandText, owner.Parameters);
        protected override void Dispose(bool disposing) { if (disposing) owner.Dispose(); base.Dispose(disposing); }
    }
}
