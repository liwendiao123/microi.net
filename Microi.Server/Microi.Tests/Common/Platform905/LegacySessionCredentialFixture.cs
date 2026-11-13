using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>给旧会话夹具补真实主库活动账号；不替代凭据版本检查，也不连接实际租户数据库。</summary>
internal sealed class LegacySessionCredentialFixture : IDisposable
{
    private readonly PasswordSqliteFixture database = new();
    private readonly string tenant;
    private readonly OsClientSecret client;
    private bool disposed;

    internal LegacySessionCredentialFixture(string tenant, string userId)
    {
        if (!(tenant is "count-test" or "coexist-test" or "session-revoke-fixture")
            && !tenant.StartsWith("credential-fixture-", StringComparison.Ordinal))
        {
            database.Dispose();
            throw new InvalidOperationException("Only registered in-memory test tenant aliases are permitted.");
        }
        this.tenant = tenant;
        client = new OsClientSecret { OsClient = tenant, Db = database.Db, DbRead = database.Db,
            OsClientModel = new JObject { ["DbType"] = "Sqlite3" } };
        try
        {
            // 历史 JWT 没有 revision 声明；两列 NULL 的真实旧账号按服务端合同兼容为 revision 0。
            database.Run("INSERT INTO sys_user(Id,Account,Pwd,PwdEncode,State,IsDeleted,PwdChangeRequired,PwdRevision) VALUES(@id,'legacy-fixture','unused-fixture-credential','PBKDF2-SHA256',1,0,NULL,NULL)",
                new() { ["id"] = userId });
            if (!OsClientExtend.ClientList.TryAdd(tenant, client))
                throw new InvalidOperationException("The test credential tenant alias is already registered; never overwrite it.");
        }
        catch { database.Dispose(); throw; }
    }

    internal void Run(string sql) => database.Run(sql);

    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        // 只按同一个实例原子移除本夹具别名；不能清空 ClientList 或移除后来属于其它所有者的项。
        ((ICollection<KeyValuePair<string, OsClientSecret>>)OsClientExtend.ClientList)
            .Remove(new KeyValuePair<string, OsClientSecret>(tenant, client));
        database.Dispose();
    }
}
