using System.Reflection;
using Dos.Common;
using Jint;
using Microi.net;
using Microsoft.Data.Sqlite;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>生产活动管线 + 真实 Jint + SQLite 事务；只替换已授权存储/宿主边界。</summary>
public class RecordActivityWriteTests
{
    private static readonly MethodInfo Pipeline = typeof(RecordActivityWriteService).GetMethod(
        "ExecutePipelineAsync", BindingFlags.Static | BindingFlags.NonPublic)!;

    [Theory]
    [InlineData("DataLog")]
    [InlineData("DataComment")]
    [InlineData("DataVersion")]
    public async Task BeforePersistAfterShareTransactionAndOnlyContentCanChange(string kind)
    {
        using var storage = new ActivityStorage();
        var row = Row(kind);
        var before = "V8.Form.Content = 'changed'; V8.Form.Title = 'changed-title'; V8.Form.Remark = 'changed-remark'; "
            + "V8.Form.Id = 'forged'; V8.Form.TableId = 'other-table'; V8.Form.TableRowId = 'other-row'; V8.Form.UserId = 'intruder'; V8.Form.RequestHash = 'forged-hash'; "
            + "V8.FormEngine.AddFormData('other', { Value:'before' }, V8.DbTrans); return {Code:1};";
        var after = "if(V8.Form.Id !== 'activity-id' || V8.Activity.ParentTableId !== 'parent-table') return {Code:0}; "
            + "V8.FormEngine.AddFormData('other', { Value:'after' }, V8.DbTrans); return {Code:1};";
        var result = await Execute(row, Activity(kind), before, after, storage);
        Assert.Equal(1, result.Code);
        Assert.Equal(new[] { kind + "BeforeServer", "persist", kind + "AfterServer" }, storage.Calls);
        Assert.Equal("activity-id", storage.Persisted!["Id"]!.Value<string>());
        Assert.Equal("parent-table", storage.Persisted["TableId"]!.Value<string>());
        Assert.Equal("parent-row", storage.Persisted["TableRowId"]!.Value<string>());
        Assert.Equal("actor", storage.Persisted["UserId"]!.Value<string>());
        Assert.Equal("server-hash", storage.Persisted["RequestHash"]!.Value<string>());
        Assert.Equal(kind == "DataVersion" ? "original" : "changed", storage.Persisted["Content"]!.Value<string>());
        Assert.Equal(kind == "DataLog" ? "changed-title" : "original-title", storage.Persisted["Title"]!.Value<string>());
        storage.Transaction.Commit();
        Assert.Equal(1, storage.Count("activity"));
        Assert.Equal(2, storage.Count("other"));
        var receipt = (JObject)JObject.FromObject(result.DataAppend)["RecordActivities"]![0]!;
        Assert.Equal("activity-id", receipt["Id"]!.Value<string>());
        Assert.Null(receipt["Content"]); Assert.Null(receipt["Data"]); Assert.Null(receipt["Form"]);
    }

    [Theory]
    [InlineData("DataLog", "before")]
    [InlineData("DataComment", "before")]
    [InlineData("DataVersion", "before")]
    [InlineData("DataLog", "after")]
    [InlineData("DataComment", "after")]
    [InlineData("DataVersion", "after")]
    [InlineData("DataLog", "throw")]
    [InlineData("DataComment", "throw")]
    [InlineData("DataVersion", "throw")]
    public async Task FailureRollsBackActivityParentAndCrossTableWrites(string kind, string failure)
    {
        using var storage = new ActivityStorage();
        storage.Execute("INSERT INTO parent VALUES ('pending');");
        var write = "V8.FormEngine.AddFormData('other',{Value:'pending'},V8.DbTrans); ";
        var before = write + (failure == "before" ? "return {Code:0,Msg:'denied'};" : "return {Code:1};");
        var after = write + (failure == "throw" ? "throw new Error('reject');" : "return {Code:0,Msg:'denied'};");
        DosResult? result = null;
        try { result = await Execute(Row(kind), Activity(kind), before, after, storage); }
        catch { Assert.Equal("throw", failure); }
        Assert.True(result == null || result.Code != 1);
        storage.Transaction.Rollback();
        Assert.Equal(0, storage.Count("parent")); Assert.Equal(0, storage.Count("activity")); Assert.Equal(0, storage.Count("other"));
        if (failure == "before") Assert.DoesNotContain("persist", storage.Calls);
        Assert.True(result?.DataAppend == null || JObject.FromObject(result.DataAppend)["RecordActivities"] == null);
    }

    [Fact]
    public async Task RejectedStorageNeverRunsAfterAndCannotProduceSuccessReceipt()
    {
        using var storage = new ActivityStorage { RejectStorage = true };
        var result = await Execute(Row("DataComment"), Activity("DataComment"), "return {Code:1};", "throw new Error('must not run');", storage);
        Assert.Equal(0, result.Code);
        Assert.Equal(new[] { "DataCommentBeforeServer", "persist" }, storage.Calls);
        storage.Transaction.Rollback();
    }

    [Fact]
    public async Task BeforeClearingLogContentMakesNoWriteReceiptOrAfterEvent()
    {
        using var storage = new ActivityStorage();
        var result = await Execute(Row("DataLog"), Activity("DataLog"), "V8.Form.Content='[]'; return {Code:1};", "throw new Error('must not run');", storage);
        Assert.Equal(1, result.Code); Assert.Single(storage.Calls); Assert.Null(storage.Persisted);
        Assert.Null(result.DataAppend); storage.Transaction.Rollback();
    }

    [Theory]
    [InlineData("DataLog")]
    [InlineData("DataComment")]
    [InlineData("DataVersion")]
    public void LegacyNoEventsDoesNotEnableNewPipelineAndFlagsComeFromTrustedMetadata(string kind)
    {
        var table = new JObject { ["Id"] = "table", ["Name"] = "ordinary", ["Enable" + kind] = true };
        Assert.False(RecordActivityWriteService.UsesTransactionalEvents(table, kind));
        table[kind + "AfterClientV8"] = "return {Code:1};";
        Assert.True(RecordActivityWriteService.UsesTransactionalEvents(table, kind));
        table["Enable" + kind] = false;
        Assert.False(RecordActivityWriteService.UsesTransactionalEvents(table, kind));
        table["Enable" + kind] = true; table["Name"] = "mic_data_version";
        Assert.False(RecordActivityWriteService.UsesTransactionalEvents(table, kind));
    }

    [Theory]
    [InlineData(null, true)]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public void CommentMissingSwitchKeepsCompatibilityButExplicitFalseDenies(bool? enabled, bool expected)
    {
        var table = new JObject { ["Name"] = "ordinary", ["EnableDataComment"] = enabled };
        Assert.Equal(expected, RecordActivityWriteService.IsEnabled(table, "DataComment"));
    }

    [Fact]
    public void BatchReceiptsMergeWithoutDroppingOtherAppendDataOrAddingFailedWrites()
    {
        var target = new DosResult(1, null, "", 0, new JObject { ["Other"] = "keep" });
        foreach (var id in new[] { "a", "b" })
            RecordActivityWriteService.AppendReceipts(target, new DosResult(1, null, "", 0,
                new JObject { ["RecordActivities"] = new JArray(new JObject { ["Kind"] = "DataVersion", ["Id"] = id }) }));
        RecordActivityWriteService.AppendReceipts(target, new DosResult(0, null, "", 0,
            new JObject { ["RecordActivities"] = new JArray(new JObject { ["Id"] = "failed" }) }));
        var append = JObject.FromObject(target.DataAppend);
        Assert.Equal("keep", append["Other"]!.Value<string>());
        Assert.Equal(new[] { "a", "b" }, append["RecordActivities"]!.Select(x => x["Id"]!.Value<string>()));
    }

    [Fact]
    public void RejectedBorrowedSafeProxyRollsBackRealTransactionEvenWhenCallerIgnoresCode()
    {
        var connectionString = "Data Source=activity-rollback-" + Guid.NewGuid().ToString("N") + ";Mode=Memory;Cache=Shared";
        using var keeper = new SqliteConnection(connectionString); keeper.Open();
        using (var create = keeper.CreateCommand()) { create.CommandText = "CREATE TABLE Pending(Value TEXT);"; create.ExecuteNonQuery(); }
        using var writer = new SqliteConnection(connectionString); writer.Open();
        using var raw = writer.BeginTransaction();
        using (var insert = writer.CreateCommand()) { insert.Transaction = raw; insert.CommandText = "INSERT INTO Pending VALUES ('uncommitted');"; insert.ExecuteNonQuery(); }
        using var owned = new Dos.ORM.DbTrans(raw, null!);
        var borrowed = new Dos.ORM.SafeTransactionProxy(owned, "activity-component-test");
        var reject = typeof(RecordActivityWriteService).GetMethod("RejectTransaction", BindingFlags.NonPublic | BindingFlags.Static)!;
        var result = (DosResult)reject.Invoke(null, new object[] { borrowed, new DosResult(0, null, "denied") })!;
        Assert.Equal(0, result.Code); Assert.True(owned.IsCommitOrRollback);
        using var count = keeper.CreateCommand(); count.CommandText = "SELECT COUNT(*) FROM Pending";
        Assert.Equal(0L, count.ExecuteScalar());
        Assert.Throws<InvalidOperationException>(() => owned.Commit());
    }

    [Theory]
    [InlineData(null, false)]
    [InlineData("", false)]
    [InlineData("  ", false)]
    [InlineData("[]", false)]
    [InlineData("{}", false)]
    [InlineData("null", false)]
    [InlineData("\"\"", false)]
    [InlineData("[{\"Name\":\"changed\"}]", true)]
    [InlineData("historical free text", true)]
    public void EmptyLogContentCannotCreateAnActivityOrRunAfter(string? content, bool expected)
    {
        var method = typeof(FormEngine).GetMethod("HasRecordLogChanges", BindingFlags.NonPublic | BindingFlags.Static)!;
        Assert.NotNull(method);
        Assert.Equal(expected, (bool)method.Invoke(null, new object?[] { content })!);
    }

    private static JObject Row(string kind) => new()
    {
        ["Id"] = "activity-id", ["TableId"] = "parent-table", ["TableRowId"] = "parent-row", ["UserId"] = "actor",
        ["Content"] = "original", ["Title"] = "original-title", ["Data"] = "{\"Name\":\"real snapshot\"}", ["Remark"] = "original-remark", ["RequestHash"] = "server-hash"
    };
    private static JObject Activity(string kind) => new()
    {
        ["Kind"] = kind, ["Action"] = "Update", ["ParentTableId"] = "parent-table", ["ParentTableName"] = "ordinary",
        ["ParentRecordId"] = "parent-row", ["RequestId"] = null
    };
    private static Task<DosResult> Execute(JObject row, JObject activity, string before, string after, ActivityStorage storage)
    {
        Assert.NotNull(Pipeline);
        Func<string, string, JObject, Task<DosResult>> run = (name, code, form) =>
        {
            storage.Calls.Add(name);
            var engine = new Engine();
            engine.SetValue("store", storage);
            engine.Execute("var V8={Form:" + form.ToString(Formatting.None) + ",Activity:" + activity.ToString(Formatting.None)
                + ",DbTrans:store,FormEngine:store,CurrentUser:{Id:'actor'},TableModel:{Id:'parent-table'}};");
            var value = engine.Evaluate("(function(){" + code + "})()");
            var changed = JObject.Parse(engine.Evaluate("JSON.stringify(V8.Form)").AsString());
            form.RemoveAll(); foreach (var property in changed.Properties()) form.Add(property.Name, property.Value.DeepClone());
            return Task.FromResult(value.IsUndefined() || value.IsNull() ? new DosResult(1)
                : JObject.FromObject(value.ToObject()!).ToObject<DosResult>()!);
        };
        Func<JObject, Task<DosResult>> persist = form =>
        {
            storage.Calls.Add("persist");
            if (storage.RejectStorage) return Task.FromResult(new DosResult(0, null, "storage denied"));
            storage.Persisted = (JObject)form.DeepClone();
            storage.Execute("INSERT INTO activity VALUES ('saved');");
            return Task.FromResult(new DosResult(1));
        };
        return (Task<DosResult>)Pipeline.Invoke(null, new object[] { row, activity, before, after, run, persist })!;
    }

    public sealed class ActivityStorage : IDisposable
    {
        public SqliteConnection Connection { get; } = new("Data Source=:memory:");
        public SqliteTransaction Transaction { get; }
        public List<string> Calls { get; } = new();
        public JObject? Persisted { get; set; }
        public bool RejectStorage { get; set; }
        public ActivityStorage()
        {
            Connection.Open();
            using var create = Connection.CreateCommand();
            create.CommandText = "CREATE TABLE parent(Value TEXT); CREATE TABLE activity(Value TEXT); CREATE TABLE other(Value TEXT);";
            create.ExecuteNonQuery();
            Transaction = Connection.BeginTransaction();
        }
        public object AddFormData(string table, object row, ActivityStorage suppliedTransaction)
        {
            Assert.Equal("other", table); Assert.Same(this, suppliedTransaction);
            Execute("INSERT INTO other VALUES ('hook-write');"); return new { Code = 1 };
        }
        public void Execute(string sql)
        {
            using var command = Connection.CreateCommand(); command.Transaction = Transaction; command.CommandText = sql; command.ExecuteNonQuery();
        }
        public int Count(string table)
        {
            using var command = Connection.CreateCommand(); command.CommandText = "SELECT COUNT(*) FROM " + table;
            return Convert.ToInt32(command.ExecuteScalar());
        }
        public void Dispose() { Transaction.Dispose(); Connection.Dispose(); }
    }
}
