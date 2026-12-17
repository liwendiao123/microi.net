using System.Data;
using System.Data.Common;
using System.Runtime.InteropServices;
using Dos.ORM;
using Microi.net;
using Newtonsoft.Json.Linq;
namespace Microi.Tests.Common;
// 复用已审的原生 SQLite 适配方式，增加真实 BEGIN/COMMIT/ROLLBACK，不模拟 WHERE 或 UPDATE。
internal sealed class PasswordSqliteFixture : IDisposable
{
    private readonly SqliteDatabase database=new();
    internal string Tenant { get; }="password-"+Guid.NewGuid().ToString("N");
    internal DbSession Db { get; }
    // 只观察实际执行的 SQL 模板，以便断言读取次数，不捕获绑定参数或改变执行结果。
    internal Action<string>? OnExecuting { set => database.OnExecuting = value; }
    internal PasswordSqliteFixture()
    {
        var provider=new Dos.ORM.SqlServer.SqlServerProvider("Database=password-in-memory",new Factory(database));
        provider.DatabaseType=DatabaseType.Sqlite3;
        Db=new DbSession(new Database(provider));
        OsClientExtend.ClientList[Tenant]=new OsClientSecret{OsClient=Tenant,Db=Db,DbRead=Db,OsClientModel=new JObject{["DbType"]="Sqlite3"}};
        Run("CREATE TABLE sys_config(Id TEXT,IsEnable INTEGER,IsDeleted INTEGER,PwdShortestLength INTEGER,PwdContainNumber INTEGER,PwdContainUpperLower INTEGER,PwdContainSpecial INTEGER,PwdForceFirstChange INTEGER)");
        Run("INSERT INTO sys_config VALUES('cfg',1,0,6,1,1,0,1)");
        Run("CREATE TABLE sys_user(Id TEXT PRIMARY KEY,Account TEXT,Pwd TEXT,PwdEncode TEXT,State INTEGER,IsDeleted INTEGER,PwdChangeRequired INTEGER,PwdRevision INTEGER,UpdateTime TEXT)");
        CreateMetadata(new DiyTable(),"diy_table");CreateMetadata(new DiyField(),"diy_field");
        Run("INSERT INTO diy_table(Id,Name,IsDeleted) VALUES('users','sys_user',0)");
        Run("INSERT INTO diy_field(Id,TableId,Name,IsDeleted) VALUES('pending','users','PwdChangeRequired',0)");
        Run("INSERT INTO diy_field(Id,TableId,Name,IsDeleted) VALUES('revision','users','PwdRevision',0)");
    }
    private void CreateMetadata(Entity entity,string name)
    {
        var columns=entity.GetFields().Select(f=>f.Name).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        Run("CREATE TABLE ["+name+"]("+string.Join(",",columns.Select(x=>"["+x+"] TEXT"))+")");
    }
    internal DataTable Run(string sql,Dictionary<string,object?>? values=null)=>database.Run(sql,values);
    internal void LoseNextCommitAcknowledgement()=>database.FailAfterCommit=true;
    internal string? Value(string field)=>Run("SELECT ["+field+"] FROM sys_user WHERE Id='user'").Rows[0][0]?.ToString();
    internal void Seed(string password="old",int required=0,int revision=0)=>Run("INSERT INTO sys_user VALUES('user','account',@pwd,'PBKDF2-SHA256',1,0,@pending,@revision,NULL)",new(){["pwd"]=password,["pending"]=required,["revision"]=revision});
    public void Dispose(){OsClientExtend.ClientList.TryRemove(Tenant,out _);database.Dispose();}
    private sealed class Factory(SqliteDatabase database) : DbProviderFactory
    {
        public override DbConnection CreateConnection() => new Connection(this, database);
        public override DbCommand CreateCommand() => new Command(database);
        public override DbDataAdapter CreateDataAdapter() => new Adapter();
        public override DbParameter CreateParameter() => new System.Data.SqlClient.SqlParameter();
    }
    private sealed class Adapter : DbDataAdapter { }
    private sealed class Connection(Factory factory, SqliteDatabase database) : DbConnection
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
        protected override DbTransaction BeginDbTransaction(IsolationLevel level) => new Transaction(this,database,level);
        protected override DbCommand CreateDbCommand() => factory.CreateCommand();
    }
    private sealed class Transaction : DbTransaction
    {
        private readonly Connection connection;private readonly SqliteDatabase database;private readonly IsolationLevel level;private bool done;
        internal Transaction(Connection connection,SqliteDatabase database,IsolationLevel level)
        {this.connection=connection;this.database=database;this.level=level;database.Run("BEGIN TRANSACTION");}
        public override IsolationLevel IsolationLevel=>level;
        protected override DbConnection DbConnection=>connection;
        public override void Commit(){if(done)throw new InvalidOperationException();database.Run("COMMIT");done=true;
            if(database.FailAfterCommit){database.FailAfterCommit=false;throw new System.IO.IOException("Fixture: commit acknowledgement lost");}}
        public override void Rollback(){if(done)return;database.Run("ROLLBACK");done=true;}
        protected override void Dispose(bool disposing){if(disposing&&!done)Rollback();base.Dispose(disposing);}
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
        internal bool FailAfterCommit { get; set; }
        internal Action<string>? OnExecuting { get; set; }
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
                OnExecuting?.Invoke(sql);
                if (System.Text.RegularExpressions.Regex.IsMatch(sql,@"^\s*SELECT\s+TOP\s+1\s+",System.Text.RegularExpressions.RegexOptions.IgnoreCase))
                    sql=System.Text.RegularExpressions.Regex.Replace(sql,@"^\s*SELECT\s+TOP\s+1\s+","SELECT ",System.Text.RegularExpressions.RegexOptions.IgnoreCase)+" LIMIT 1";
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
