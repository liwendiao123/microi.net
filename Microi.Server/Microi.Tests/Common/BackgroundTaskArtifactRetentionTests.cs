using System.Data;
using System.Data.Common;
using System.Reflection;
using System.Runtime.InteropServices;
using Dos.ORM;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class BackgroundTaskArtifactRetentionTests
{
    [Theory]
    [InlineData("__microi_native_ai_local_media__", true)]
    [InlineData("__MICROI_NATIVE_AI_LOCAL_MEDIA__", true)]
    [InlineData("__microi_native_ai_local_image_1__", true)]
    [InlineData("__microi_native_ai_local_image_2__", true)]
    [InlineData("__microi_native_ai_local_image_3__", true)]
    [InlineData("__microi_native_ai_local_image_10__", true)]
    [InlineData("__MICROI_NATIVE_AI_LOCAL_IMAGE_10__", true)]
    [InlineData("__microi_native_ai_local_image_11__", false)]
    [InlineData("__microi_native_ai_local_image_01__", false)]
    [InlineData("__microi_native_ai_local_video_1__", true)]
    [InlineData("__microi_native_ai_local_video_2__", true)]
    [InlineData("__microi_native_ai_timeline_export__", true)]
    [InlineData("__microi_native_owned_work_publication__", true)]
    [InlineData("__MICROI_NATIVE_AI_TIMELINE_EXPORT__", true)]
    [InlineData("__microi_native_ai_local_media__suffix", false)]
    [InlineData("prefix__microi_native_ai_timeline_export__", false)]
    [InlineData("__microi_native_ai_music__", false)]
    [InlineData("__microi_native_private_upload__", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void RetentionIsLimitedToFixedNativeWorkers(string? key, bool expected) =>
        Assert.Equal(expected, BackgroundTaskArtifactRetention.IsRetainedWorker(key!));

    [Fact]
    public void ExpandedLanesUseRealOrmCountsAndKeepTheirPermanentOriginalResults()
    {
        using var fixture = new Fixture();
        fixture.Seed("image-running", "__microi_native_ai_local_image_10__", status: "Running");
        fixture.Seed("image-pending", "__microi_native_ai_local_image_3__", status: "Pending");
        fixture.Seed("video-pending", AiLocalMediaBackgroundTaskService.VideoWorker2, status: "Pending");
        fixture.Seed("other-runtime", "__microi_native_ai_local_image_10__", status: "Pending", runtimeType: "other");
        fixture.Seed("different-tenant", "__microi_native_ai_local_image_10__", status: "Pending", tenant: "other");
        fixture.Seed("image-finished", "__microi_native_ai_local_image_10__");
        fixture.Seed("image-uppercase", "__MICROI_NATIVE_AI_LOCAL_IMAGE_3__");
        fixture.Seed("ordinary", "ordinary-install");
        var loads = BackgroundTaskStore.LocalMediaPoolLaneLoads(fixture.Tenant);
        Assert.Equal(1, loads["__microi_native_ai_local_image_10__"]);
        Assert.Equal(1, loads["__microi_native_ai_local_image_3__"]);
        Assert.Equal(1, loads[AiLocalMediaBackgroundTaskService.VideoWorker2]);
        Assert.Equal(1, BackgroundTaskStore.ClearSucceeded(fixture.Tenant, "owner"));
        Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "image-finished"));
        foreach (var id in new[] { "image-finished", "image-uppercase" })
        {
            Assert.Equal("0", fixture.Value(id, "IsDeleted"));
            Assert.Equal("original-" + id, fixture.Value(id, "IdempotencyKey"));
            Assert.NotNull(BackgroundTaskStore.GetForUser(fixture.Tenant, "owner", id));
        }
    }

    [Fact]
    public void ClearCompletedExecutesRealOrmSqlAndRetainsReusableResultsWithOriginalIdempotency()
    {
        using var fixture = new Fixture();
        fixture.Seed("gpu", AiLocalMediaBackgroundTaskService.WorkerApiEngineKey);
        fixture.Seed("cpu", AiTimelineExportBackgroundTaskService.WorkerApiEngineKey.ToUpperInvariant());
        fixture.Seed("publication", "__microi_native_owned_work_publication__");
        fixture.Seed("ordinary", "ordinary-install");
        fixture.Seed("legacy-null", null);
        fixture.Seed("different-worker", "__microi_native_ai_music__");
        fixture.Seed("pretend-worker", "__microi_native_ai_local_media__suffix");
        fixture.Seed("failed", "ordinary-install", status: "Failed");
        Assert.Equal(4, BackgroundTaskStore.ClearSucceeded(fixture.Tenant, "owner"));
        Assert.Equal(0, BackgroundTaskStore.ClearSucceeded(fixture.Tenant, "owner"));
        foreach (var id in new[] { "gpu", "cpu", "publication" })
        {
            var result = BackgroundTaskStore.GetForUser(fixture.Tenant, "owner", id);
            Assert.NotNull(result);
            Assert.Equal("original-" + id, result.IdempotencyKey);
            Assert.Equal("permanent-private-reference", result.Result["Data"]!["Reference"]);
        }
        Assert.Null(BackgroundTaskStore.GetForUser(fixture.Tenant, "owner", "ordinary"));
        Assert.NotNull(BackgroundTaskStore.GetForUser(fixture.Tenant, "owner", "failed"));
        Assert.Equal("deleted:ordinary", fixture.Value("ordinary", "IdempotencyKey"));
        Assert.Equal("1", fixture.Value("ordinary", "IsDeleted"));
    }

    [Theory]
    [InlineData("Succeeded")]
    [InlineData("Failed")]
    [InlineData("Canceled")]
    public void IndividualStoreRemovalProtectsBothNativeWorkersInEveryTerminalState(string status)
    {
        using var fixture = new Fixture();
        fixture.Seed("gpu", AiLocalMediaBackgroundTaskService.WorkerApiEngineKey, status: status);
        fixture.Seed("cpu", AiTimelineExportBackgroundTaskService.WorkerApiEngineKey, status: status);
        fixture.Seed("publication", "__microi_native_owned_work_publication__", status: status);
        fixture.Seed("ordinary", "ordinary", status: status);
        Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "gpu"));
        Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "cpu"));
        Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "publication"));
        Assert.Equal(1, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "ordinary"));
        Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "ordinary"));
        Assert.Equal("original-gpu", fixture.Value("gpu", "IdempotencyKey"));
        Assert.Equal("original-cpu", fixture.Value("cpu", "IdempotencyKey"));
    }

    [Fact]
    public void CleanupRetainsExistingTenantOwnerRuntimeAndActiveTaskBoundaries()
    {
        using var fixture = new Fixture();
        fixture.Seed("own", "ordinary");
        fixture.Seed("other-owner", "ordinary", owner: "other");
        fixture.Seed("other-tenant", "ordinary", tenant: "unrelated-tenant");
        fixture.Seed("other-type", "ordinary", runtimeType: "other-runtime");
        fixture.Seed("other-network", "ordinary", runtimeNetwork: "other-network");
        fixture.Seed("running", "ordinary", status: "Running");
        fixture.Seed("deleted", "ordinary", deleted: 1);
        Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "other-owner"));
        Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "other-tenant"));
        Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "other-type"));
        Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "other-network"));
        Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "running"));
        Assert.Equal(1, BackgroundTaskStore.ClearSucceeded(fixture.Tenant, "owner"));
        foreach (var id in new[] { "other-owner", "other-tenant", "other-type", "other-network", "running" })
            Assert.Equal("0", fixture.Value(id, "IsDeleted"));
        Assert.Null(BackgroundTaskStore.GetForUser(fixture.Tenant, "owner", "other-owner"));
        Assert.Null(BackgroundTaskStore.GetForUser(fixture.Tenant, "owner", "other-type"));
        Assert.Null(BackgroundTaskStore.GetForUser(fixture.Tenant, "owner", "other-network"));
    }

    [Fact]
    public async Task ConcurrentNativeCompletionAndNotificationCleanupCannotHideCommittedMedia()
    {
        using var fixture = new Fixture();
        fixture.Seed("gpu", AiLocalMediaBackgroundTaskService.WorkerApiEngineKey, status: "Running");
        fixture.Seed("cpu", AiTimelineExportBackgroundTaskService.WorkerApiEngineKey, status: "Running");
        fixture.Seed("publication", "__microi_native_owned_work_publication__", status: "Running");
        fixture.Seed("ordinary", "ordinary");
        using var start = new ManualResetEventSlim();
        var jobs = new[] { "gpu", "cpu", "publication" }.Select(id => Task.Run(() => {
            start.Wait();
            var item = BackgroundTaskStore.GetForUser(fixture.Tenant, "owner", id);
            Assert.True(BackgroundTaskStore.Complete(item!, "Succeeded", "已完成",
                new JObject { ["Code"] = 1, ["Data"] = new JObject { ["Reference"] = "committed-" + id } }, ""));
        })).ToList();
        jobs.Add(Task.Run(() => { start.Wait(); for (var i = 0; i < 20; i++) BackgroundTaskStore.ClearSucceeded(fixture.Tenant, "owner"); }));
        jobs.Add(Task.Run(() => { start.Wait(); for (var i = 0; i < 20; i++) {
            Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "gpu"));
            Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "cpu"));
        Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", "publication"));
        } }));
        start.Set(); await Task.WhenAll(jobs);
        BackgroundTaskStore.ClearSucceeded(fixture.Tenant, "owner");
        foreach (var id in new[] { "gpu", "cpu", "publication" })
        {
            var persisted = BackgroundTaskStore.GetForUser(fixture.Tenant, "owner", id);
            Assert.NotNull(persisted);
            Assert.Equal("Succeeded", persisted.Status);
            Assert.Equal("committed-" + id, persisted.Result["Data"]!["Reference"]);
            Assert.Equal("original-" + id, persisted.IdempotencyKey);
        }
        Assert.Null(BackgroundTaskStore.GetForUser(fixture.Tenant, "owner", "ordinary"));
    }

    [Fact]
    public void NativeStatusKeepsOwnerScopedMediaAndAudioReceiptAfterRepeatedNotificationCleanup()
    {
        using var fixture = new Fixture();
        var gpuId = Guid.NewGuid().ToString("N");
        var audioId = Guid.NewGuid().ToString("N");
        var receipt = new JObject { ["Code"] = 1, ["Data"] = new JObject {
            ["ReceiptKind"] = "UploadedPrivateAudioInspection", ["AudioAsset"] = new JObject {
                ["AssetReceiptTaskId"] = audioId, ["Sha256"] = new string('a', 64),
                ["Probe"] = new JObject { ["HasAudio"] = true, ["DurationMs"] = 15000 } } } };
        fixture.Seed(gpuId, AiLocalMediaBackgroundTaskService.WorkerApiEngineKey);
        fixture.Seed(audioId, AiTimelineExportBackgroundTaskService.WorkerApiEngineKey, resultJson: receipt.ToString());
        for (var i = 0; i < 3; i++)
        {
            Assert.Equal(0, BackgroundTaskService.ClearCompleted(fixture.Tenant, "owner"));
            Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", gpuId));
            Assert.Equal(0, BackgroundTaskStore.SoftDelete(fixture.Tenant, "owner", audioId));
        }
        var media = AiLocalMediaBackgroundTaskService.Status(fixture.Tenant, "owner", gpuId);
        Assert.Equal(1, media.Code);
        Assert.Equal("permanent-private-reference", ((JObject)media.Data)["Reference"]);
        var inspected = AiTimelineExportBackgroundTaskService.Status(fixture.Tenant, "owner", audioId);
        Assert.Equal(1, inspected.Code);
        var data = (JObject)inspected.Data;
        Assert.Equal("UploadedPrivateAudioInspection", data["ReceiptKind"]);
        Assert.Equal(audioId, data["AudioAsset"]!["AssetReceiptTaskId"]);
        Assert.Equal(new string('a', 64), data["AudioAsset"]!["Sha256"]);
        Assert.Null(BackgroundTaskStore.GetForUser(fixture.Tenant, "other", audioId));
        Assert.Null(BackgroundTaskStore.GetForUser(fixture.Tenant, "other", gpuId));
    }

    [Fact]
    public void IndividualRemoveReturnsExplicitRefusalThroughExistingTrustedV8Protocol()
    {
        using var fixture = new Fixture();
        fixture.Seed("gpu", AiLocalMediaBackgroundTaskService.WorkerApiEngineKey);
        fixture.Seed("cpu", AiTimelineExportBackgroundTaskService.WorkerApiEngineKey);
        fixture.Seed("publication", "__microi_native_owned_work_publication__");
        using var tenant = V8TenantContext.Enter(fixture.Tenant, "platform-background-task");
        using var user = V8TrustedExecutionContext.Enter(new JObject { ["Id"] = "owner", ["Level"] = 1 });
        foreach (var id in new[] { "gpu", "cpu", "publication" })
        {
            var result = new V8Method().ManageBackgroundTask(new JObject { ["Action"] = "Remove", ["Id"] = id,
                ["PreserveArtifact"] = false, ["ApiEngineKey"] = "ordinary", ["UserId"] = "other" });
            Assert.Equal(0, result.Code);
            Assert.Contains("创作任务及素材凭据需长期保留", result.Msg);
            Assert.NotNull(BackgroundTaskStore.GetForUser(fixture.Tenant, "owner", id));
        }
        Assert.False(BackgroundTaskService.Remove(fixture.Tenant, "other", "gpu"));
    }

    // Genuine ORM commands execute against a private in-memory SQLite engine. The adapter changes
    // SELECT TOP syntax only and implements CONCAT; WHERE/UPDATE/parameters are never simulated.
    // No customer database, receipt, storage object, schema or task is read or modified.
    private sealed class Fixture : IDisposable
    {
        internal readonly string Tenant = "retention-" + Guid.NewGuid().ToString("N");
        private readonly SqliteDatabase database = new();
        internal Fixture()
        {
            var projection = (string)typeof(BackgroundTaskStore).GetField("Projection", BindingFlags.Static | BindingFlags.NonPublic)!.GetRawConstantValue()!;
            var columns = projection.Split(',').Select(x => x.Trim().Split(" AS ")[0]).Concat(new[] { "IsDeleted", "UpdateTime" }).Distinct().ToArray();
            database.Run("CREATE TABLE mci_background_task (" + string.Join(",", columns.Select(x => "[" + x + "] TEXT")) + ")");
            var factory = new Factory(database);
            var db = new DbSession(new Database(new Dos.ORM.SqlServer.SqlServerProvider("Database=retention-in-memory", factory)));
            OsClientExtend.ClientList[Tenant] = new OsClientSecret { OsClient = Tenant, Db = db, DbRead = db,
                OsClientModel = new JObject { ["DbType"] = "SqlServer" } };
        }
        internal void Seed(string id, string? worker, string status = "Succeeded", string owner = "owner", string? tenant = null,
            string? runtimeType = null, string? runtimeNetwork = null, int deleted = 0, string? resultJson = null)
        {
            var values = new Dictionary<string, object?> {
                ["Id"] = id, ["OsClient"] = tenant ?? Tenant, ["UserKey"] = owner, ["ApiEngineKey"] = worker,
                ["Status"] = status, ["StatusText"] = status, ["Title"] = "fixture", ["IsDeleted"] = deleted,
                ["RuntimeOsClientType"] = runtimeType ?? BackgroundTaskStore.CurrentRuntimeOsClientType(),
                ["RuntimeOsClientNetwork"] = runtimeNetwork ?? BackgroundTaskStore.CurrentRuntimeOsClientNetwork(),
                ["IdempotencyKey"] = "original-" + id, ["CreateTime"] = BackgroundTaskStore.DbTime(DateTime.Now),
                ["LeaseOwner"] = "worker", ["FencingToken"] = 7, ["ParamJson"] = "{}", ["TrustedUserJson"] = "{}",
                ["ResultJson"] = resultJson ?? "{\"Code\":1,\"Data\":{\"Reference\":\"permanent-private-reference\"}}" };
            database.Run("INSERT INTO mci_background_task (" + string.Join(",", values.Keys.Select(x => "[" + x + "]"))
                + ") VALUES (" + string.Join(",", values.Keys.Select(x => "@" + x)) + ")", values);
        }
        internal string? Value(string id, string field) => database.Run("SELECT [" + field + "] FROM mci_background_task WHERE Id=@id",
            new Dictionary<string, object?> { ["id"] = id }).Rows[0][0]?.ToString();
        public void Dispose() { OsClientExtend.ClientList.TryRemove(Tenant, out _); database.Dispose(); }
    }

    private sealed class Factory(SqliteDatabase database) : DbProviderFactory
    {
        public override DbConnection CreateConnection() => new Connection(this);
        public override DbCommand CreateCommand() => new Command(database);
        public override DbParameter CreateParameter() => new System.Data.SqlClient.SqlParameter();
    }
    private sealed class Connection(Factory factory) : DbConnection
    {
        private ConnectionState state;
        public override string ConnectionString { get; set; } = "";
        public override string Database => "retention-in-memory";
        public override string DataSource => "in-process-sqlite";
        public override string ServerVersion => "1";
        public override ConnectionState State => state;
        public override void Open() => state = ConnectionState.Open;
        public override void Close() => state = ConnectionState.Closed;
        public override void ChangeDatabase(string databaseName) => throw new NotSupportedException();
        protected override DbTransaction BeginDbTransaction(IsolationLevel level) => throw new NotSupportedException();
        protected override DbCommand CreateDbCommand() => factory.CreateCommand();
    }
    private sealed class Command(SqliteDatabase database) : DbCommand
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
        private Dictionary<string, object?> Parameters() => owner.Parameters.Cast<DbParameter>().ToDictionary(x => x.ParameterName.TrimStart('@'), x => (object?)x.Value);
        public override int ExecuteNonQuery() { var result = database.Run(CommandText, Parameters()); return result.ExtendedProperties["Changes"] is int changes ? changes : 0; }
        public override object? ExecuteScalar() { var rows = database.Run(CommandText, Parameters()); return rows.Rows.Count == 0 ? null : rows.Rows[0][0]; }
        protected override DbDataReader ExecuteDbDataReader(CommandBehavior behavior) => database.Run(CommandText, Parameters()).CreateDataReader();
        protected override void Dispose(bool disposing) { if (disposing) owner.Dispose(); base.Dispose(disposing); }
    }

    private sealed class SqliteDatabase : IDisposable
    {
        private readonly object gate = new();
        private IntPtr db;
        private readonly Native.SqlFunction concat;
        internal SqliteDatabase()
        {
            Check(Native.Open(":memory:", out db, 6, IntPtr.Zero));
            concat = (context, count, arguments) => {
                var text = string.Concat(Enumerable.Range(0, count).Select(i => Marshal.PtrToStringUTF8(Native.ValueText(Marshal.ReadIntPtr(arguments, i * IntPtr.Size))) ?? ""));
                Native.ResultText(context, text, -1, new IntPtr(-1));
            };
            Check(Native.CreateFunction(db, "CONCAT", -1, 1, IntPtr.Zero, concat, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero));
        }
        internal DataTable Run(string sql, Dictionary<string, object?>? values = null)
        {
            lock (gate)
            {
                if (sql.StartsWith("SELECT TOP 1 ", StringComparison.Ordinal)) sql = "SELECT " + sql[13..] + " LIMIT 1";
                Check(Native.Prepare(db, sql, -1, out var statement, IntPtr.Zero));
                try
                {
                    foreach (var pair in values ?? new())
                    {
                        var index = Native.ParameterIndex(statement, "@" + pair.Key);
                        if (index == 0) throw new InvalidOperationException("Fixture parameter is not present in the real ORM command: " + pair.Key);
                        Check(pair.Value == null || pair.Value == DBNull.Value ? Native.BindNull(statement, index)
                            : Native.BindText(statement, index, Convert.ToString(pair.Value, System.Globalization.CultureInfo.InvariantCulture)!, -1, new IntPtr(-1)));
                    }
                    var table = new DataTable();
                    var step = Native.Step(statement);
                    for (var i = 0; i < Native.ColumnCount(statement); i++)
                    {
                        var kind = step == 100 ? Native.ColumnType(statement, i) : 3;
                        table.Columns.Add(Marshal.PtrToStringUTF8(Native.ColumnName(statement, i))!, kind == 1 ? typeof(long) : kind == 2 ? typeof(double) : typeof(string));
                    }
                    while (step == 100)
                    {
                        var row = table.NewRow();
                        for (var i = 0; i < table.Columns.Count; i++)
                        {
                            var text = Marshal.PtrToStringUTF8(Native.ColumnText(statement, i));
                            row[i] = text == null ? DBNull.Value : Native.ColumnType(statement, i) == 1
                                ? (object)long.Parse(text, System.Globalization.CultureInfo.InvariantCulture)
                                : Native.ColumnType(statement, i) == 2 ? double.Parse(text, System.Globalization.CultureInfo.InvariantCulture) : text;
                        }
                        table.Rows.Add(row);
                        step = Native.Step(statement);
                    }
                    if (step != 101) Check(step);
                    table.ExtendedProperties["Changes"] = Native.Changes(db);
                    return table;
                }
                finally { Native.Finalize(statement); }
            }
        }
        private void Check(int code) { if (code != 0) throw new InvalidOperationException("SQLite fixture: " + Marshal.PtrToStringUTF8(Native.Error(db))); }
        public void Dispose() { lock (gate) { if (db != IntPtr.Zero) { Native.Close(db); db = IntPtr.Zero; } } }

        private static class Native
        {
            private static readonly IntPtr Library = LoadLibrary();
            private static IntPtr LoadLibrary()
            {
                foreach (var name in OperatingSystem.IsWindows() ? new[] { "winsqlite3.dll", "sqlite3.dll" } : new[] { "libsqlite3.so.0", "libsqlite3.so", "libsqlite3.dylib" })
                    if (NativeLibrary.TryLoad(name, out var library)) return library;
                throw new InvalidOperationException("The retention SQL regression requires the operating system SQLite runtime.");
            }
            private static T Function<T>(string name) where T : Delegate => Marshal.GetDelegateForFunctionPointer<T>(NativeLibrary.GetExport(Library, name));
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate int OpenCall([MarshalAs(UnmanagedType.LPUTF8Str)] string path, out IntPtr db, int flags, IntPtr vfs);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate int PrepareCall(IntPtr db, [MarshalAs(UnmanagedType.LPUTF8Str)] string sql, int bytes, out IntPtr statement, IntPtr tail);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate int IndexCall(IntPtr statement, [MarshalAs(UnmanagedType.LPUTF8Str)] string name);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate int TextCall(IntPtr statement, int index, [MarshalAs(UnmanagedType.LPUTF8Str)] string value, int bytes, IntPtr destructor);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate int NullCall(IntPtr statement, int index);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate int IntCall(IntPtr handle);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate IntPtr PointerCall(IntPtr handle);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate IntPtr ColumnCall(IntPtr statement, int index);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate void SqlFunction(IntPtr context, int count, IntPtr arguments);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate int FunctionCall(IntPtr db, [MarshalAs(UnmanagedType.LPUTF8Str)] string name, int count, int encoding, IntPtr data, SqlFunction function, IntPtr step, IntPtr final, IntPtr destroy);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] internal delegate void ResultCall(IntPtr context, [MarshalAs(UnmanagedType.LPUTF8Str)] string text, int bytes, IntPtr destructor);
            internal static readonly OpenCall Open = Function<OpenCall>("sqlite3_open_v2");
            internal static readonly PrepareCall Prepare = Function<PrepareCall>("sqlite3_prepare_v2");
            internal static readonly IndexCall ParameterIndex = Function<IndexCall>("sqlite3_bind_parameter_index");
            internal static readonly TextCall BindText = Function<TextCall>("sqlite3_bind_text");
            internal static readonly NullCall BindNull = Function<NullCall>("sqlite3_bind_null");
            internal static readonly NullCall ColumnType = Function<NullCall>("sqlite3_column_type");
            internal static readonly IntCall Step = Function<IntCall>("sqlite3_step"), Finalize = Function<IntCall>("sqlite3_finalize"), Changes = Function<IntCall>("sqlite3_changes"), Close = Function<IntCall>("sqlite3_close"), ColumnCount = Function<IntCall>("sqlite3_column_count");
            internal static readonly PointerCall Error = Function<PointerCall>("sqlite3_errmsg"), ValueText = Function<PointerCall>("sqlite3_value_text");
            internal static readonly ColumnCall ColumnName = Function<ColumnCall>("sqlite3_column_name"), ColumnText = Function<ColumnCall>("sqlite3_column_text");
            internal static readonly FunctionCall CreateFunction = Function<FunctionCall>("sqlite3_create_function_v2");
            internal static readonly ResultCall ResultText = Function<ResultCall>("sqlite3_result_text");
        }
    }
}
