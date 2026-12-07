using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Microi.HostDiskMaintenance;

internal static class Json
{
    internal static JsonObject Object(JsonNode? node) => node as JsonObject ?? throw new JsonException("JSON 对象无效。");
    internal static JsonArray Array(JsonNode? node) => node as JsonArray ?? throw new JsonException("JSON 数组无效。");
    internal static JsonArray ArrayOrEmpty(JsonNode? node) => node is null ? [] : Array(node);
    internal static JsonObject Copy(JsonObject value) => value.DeepClone().AsObject();
    internal static string Text(this JsonNode value, string key) => value[key]?.GetValue<string>() ?? throw new JsonException($"缺少字段 {key}。");
    internal static string StringOrEmpty(this JsonNode value, string key) => value[key]?.GetValue<string>() ?? "";
    internal static long Integer(this JsonNode value, string key)
    {
        if (value[key] is JsonValue scalar)
        {
            if (scalar.TryGetValue<long>(out var wide)) return wide;
            if (scalar.TryGetValue<int>(out var narrow)) return narrow;
        }
        throw new JsonException($"整数字段 {key} 无效。");
    }

    internal static double Number(this JsonNode value, string key) =>
        value[key] is JsonValue scalar && scalar.TryGetValue<double>(out var number) ? number : value.Integer(key);
    internal static bool Boolean(this JsonNode value, string key) => value[key]?.GetValue<bool>() ?? throw new JsonException($"缺少字段 {key}。");
    internal static JsonArray Strings(IEnumerable<string> values) => new(values.Select(text => (JsonNode?)JsonValue.Create(text)).ToArray());
    internal static string[] ReadStrings(JsonNode? values) => Array(values).Select(value => value?.GetValue<string>() ?? throw new JsonException("列表项无效。")).ToArray();
    internal static JsonArray Objects(IEnumerable<JsonObject> values) => new(values.Select(value => value.DeepClone()).ToArray());

    internal static bool HasKeys(JsonObject body, params string[] keys) => body.Count == keys.Length && keys.All(body.ContainsKey);
    internal static void RequireKeys(JsonObject body, params string[] keys)
    {
        if (!HasKeys(body, keys)) throw new GuardException("维护请求字段无效。", 400);
    }
}

internal sealed partial class Ledger : IDisposable
{
    private const int SqliteRow = 100;
    private const int SqliteDone = 101;
    private const string Sqlite = "sqlite3";
    private nint database;

    internal Ledger(string path)
    {
        LinuxHost.VerifyLedger(path);
        var result = Open(path, out database, 2 | 4 | 0x01000000, 0);
        if (result != 0)
        {
            Dispose();
            throw new IOException($"无法打开维护账本（SQLite {result}）。");
        }
        try
        {
            Check(BusyTimeout(database, 5000));
            Execute("PRAGMA synchronous=FULL");
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    internal void Initialize()
    {
        Execute("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, body TEXT NOT NULL)");
        Execute("CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, body TEXT NOT NULL)");
        Execute("CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, request TEXT UNIQUE NOT NULL, body TEXT NOT NULL)");
    }

    internal JsonNode? Get(string key) => Value("SELECT body FROM settings WHERE key=?", key);

    internal void Set(string key, JsonNode value, bool missingOnly = false) =>
        Execute(missingOnly ? "INSERT OR IGNORE INTO settings(key,body) VALUES(?,?)"
            : "INSERT OR REPLACE INTO settings(key,body) VALUES(?,?)", key, value.ToJsonString());

    internal JsonNode? Value(string sql, params string[] values) => Query(sql, 1, values).SingleOrDefault().Body;

    internal IReadOnlyList<(string Key, JsonNode Body)> Entries(string sql, params string[] values) => Query(sql, 2, values);

    private List<(string Key, JsonNode Body)> Query(string sql, int columns, string[] values)
    {
        var rows = new List<(string, JsonNode)>();
        var statement = Prepare(sql, values);
        try
        {
            int result;
            while ((result = Step(statement)) == SqliteRow)
            {
                var body = ReadText(statement, columns - 1);
                rows.Add((columns == 1 ? "" : ReadText(statement, 0), JsonNode.Parse(body) ?? throw new IOException("维护账本内容无效。")));
            }
            if (result != SqliteDone) Check(result);
            return rows;
        }
        finally { Finalize(statement); }
    }

    internal void Execute(string sql, params string[] values)
    {
        var statement = Prepare(sql, values);
        try
        {
            var result = Step(statement);
            if (result != SqliteDone) Check(result);
        }
        finally { Finalize(statement); }
    }

    // 与旧服务共享表结构和 JSON 字段。提交失败时释放事务，旧版回退仍可读取。
    internal void Transaction(Action action)
    {
        Execute("BEGIN IMMEDIATE");
        try
        {
            action();
            Execute("COMMIT");
        }
        catch
        {
            try { Execute("ROLLBACK"); }
            catch (IOException) { }
            throw;
        }
    }

    private nint Prepare(string sql, string[] values)
    {
        Check(Prepare(database, sql, -1, out var statement, 0));
        try
        {
            for (var index = 0; index < values.Length; index++) Check(Bind(statement, index + 1, values[index], -1, -1));
            return statement;
        }
        catch
        {
            Finalize(statement);
            throw;
        }
    }

    private static string ReadText(nint statement, int index) =>
        Marshal.PtrToStringUTF8(ColumnText(statement, index)) ?? throw new IOException("维护账本字段无效。");

    private static void Check(int result)
    {
        if (result != 0) throw new IOException($"维护账本操作失败（SQLite {result}）。");
    }

    public void Dispose()
    {
        if (database == 0) return;
        Close(database);
        database = 0;
    }

    [LibraryImport(Sqlite, EntryPoint = "sqlite3_open_v2", StringMarshalling = StringMarshalling.Utf8)]
    private static partial int Open(string file, out nint handle, int flags, nint vfs);
    [LibraryImport(Sqlite, EntryPoint = "sqlite3_busy_timeout")]
    private static partial int BusyTimeout(nint handle, int timeout);
    [LibraryImport(Sqlite, EntryPoint = "sqlite3_prepare_v2", StringMarshalling = StringMarshalling.Utf8)]
    private static partial int Prepare(nint handle, string sql, int bytes, out nint statement, nint tail);
    [LibraryImport(Sqlite, EntryPoint = "sqlite3_bind_text", StringMarshalling = StringMarshalling.Utf8)]
    private static partial int Bind(nint statement, int index, string value, int bytes, nint destructor);
    [LibraryImport(Sqlite, EntryPoint = "sqlite3_step")]
    private static partial int Step(nint statement);
    [LibraryImport(Sqlite, EntryPoint = "sqlite3_column_text")]
    private static partial nint ColumnText(nint statement, int index);
    [LibraryImport(Sqlite, EntryPoint = "sqlite3_finalize")]
    private static partial int Finalize(nint statement);
    [LibraryImport(Sqlite, EntryPoint = "sqlite3_close_v2")]
    private static partial int Close(nint handle);
}
