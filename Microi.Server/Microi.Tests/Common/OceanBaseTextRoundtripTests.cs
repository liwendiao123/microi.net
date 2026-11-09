using Dos.ORM;
using MySql.Data.MySqlClient;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>已还原并进入 API 阶段的独占库只验证连接和文本，不再触发整库种子导入。</summary>
[Collection("TenantContextGlobal")]
[Trait("Category", "FullStack")]
[Trait("Provider", "OceanBase")]
public class OceanBaseTextRoundtripTests
{
    public static bool HasTarget => OceanBaseProviderIntegrationTests.HasTarget;

    [Fact(Skip = "Explicit OceanBase fixture required", SkipUnless = nameof(HasTarget))]
    public async Task PostStartupTypedOrm_DdlCrudTransactionsBulkUpsertAndPaging()
    {
        var input = JObject.Parse(File.ReadAllText(Environment.GetEnvironmentVariable("MICROI_OCEANBASE_CONNECTION_FILE")!));
        var settings = new MySqlConnectionStringBuilder(input["ConnectionString"]!.ToString());
        Assert.Equal("127.0.0.1", settings.Server);
        Assert.Equal(63965u, settings.Port);
        Assert.Equal("microi_empty", settings.Database);
        var db = new DbSession(null, "OceanBase", ConnectionStringCompatibility.Normalize(DatabaseType.MySql, settings.ConnectionString, 100, 0, 90));
        Assert.Equal("microi-oceanbase-20261110-01a1bfff", input["Owner"]!.ToString());
        Assert.Equal(input["Owner"]!.ToString(), db.FromSql("SELECT Owner FROM microi_oceanbase_acceptance WHERE Id=1").ToScalar<string>());
        await OceanBaseProviderIntegrationTests.VerifyTypedOrmAsync(db);
    }

    [Fact(Skip = "Explicit OceanBase fixture required", SkipUnless = nameof(HasTarget))]
    public async Task PooledReset_MixedAsyncAndSyncConnections_PreserveAuthenticationAndText()
    {
        var input = JObject.Parse(File.ReadAllText(Environment.GetEnvironmentVariable("MICROI_OCEANBASE_CONNECTION_FILE")!));
        var settings = new MySqlConnectionStringBuilder(input["ConnectionString"]!.ToString());
        Assert.Equal("127.0.0.1", settings.Server);
        Assert.Equal(63965u, settings.Port);
        Assert.Equal("microi_empty", settings.Database);
        var db = new DbSession(null, "OceanBase", ConnectionStringCompatibility.Normalize(DatabaseType.MySql, settings.ConnectionString, 100, 0, 90));
        for (var i = 0; i < 30; i++)
        {
            var text = "异步复用中文😀-" + i;
            Assert.Equal(text, await db.FromSql("SELECT @text").AddInParameter("text", text).ToScalarAsync<string>());
            Assert.Equal(text, db.FromSql("SELECT @text").AddInParameter("text", text).ToScalar<string>());
        }
        // 宿主启动会读取含大段 Managed JavaScript 的整行，然后归还连接并重置认证。
        // 同时覆盖大 LOB/宽行读取，避免只测 SELECT 一个短参数遗漏残留协议包。
        for (var i = 0; i < 12; i++)
        {
            foreach (var key in new[] { "platform-current-user", "import-microi-store-package" })
            {
                Assert.NotNull(db.FromSql("SELECT * FROM sys_apiengine WHERE LOWER(ApiEngineKey)=LOWER(@key)")
                    .AddInParameter("key", key).First<dynamic>());
                Assert.Equal("就绪😀", db.FromSql("SELECT @text").AddInParameter("text", "就绪😀").ToScalar<string>());
            }
            await Task.Delay(1);
        }
    }

    [Fact(Skip = "Explicit OceanBase fixture required", SkipUnless = nameof(HasTarget))]
    public void ParameterizedManagedSource_RoundtripsThroughRealProvider()
    {
        var input = JObject.Parse(File.ReadAllText(Environment.GetEnvironmentVariable("MICROI_OCEANBASE_CONNECTION_FILE")!));
        var settings = new MySqlConnectionStringBuilder(input["ConnectionString"]!.ToString());
        Assert.Equal("127.0.0.1", settings.Server);
        Assert.Equal(63965u, settings.Port);
        Assert.Equal("microi_empty", settings.Database);
        // 使用平台真实工厂补充的池复用参数；只测驱动默认 ConnectionReset=false 会漏掉宿主路径。
        var normalized = ConnectionStringCompatibility.Normalize(DatabaseType.MySql, settings.ConnectionString, 100, 0, 90);
        var db = new DbSession(null, "OceanBase", normalized);
        Assert.Equal(input["Owner"]!.ToString(), db.FromSql("SELECT Owner FROM microi_oceanbase_acceptance WHERE Id=1").ToScalar<string>());
        const string table = "microi_ob_text_roundtrip";
        db.FromSql("CREATE TABLE " + table + " (Id int PRIMARY KEY, Source mediumtext) DEFAULT CHARSET=utf8mb4").ExecuteNonQuery();
        try
        {
            db.FromSql("INSERT INTO " + table + " VALUES (1,'')").ExecuteNonQuery();
            foreach (var length in new[] { 10, 1954, 65536 })
            {
                var source = string.Concat(Enumerable.Repeat("【吾码】中文😀'\\\r\n", length / 10 + 1));
                Assert.Equal(source, db.FromSql("SELECT @text").AddInParameter("text", source).ToScalar<string>());
                Assert.Equal(1, db.FromSql("UPDATE " + table + " SET Source=@text WHERE Id=1").AddInParameter("text", source).ExecuteNonQuery());
                Assert.Equal(source, db.FromSql("SELECT Source FROM " + table + " WHERE Id=1").ToScalar<string>());
            }
        }
        finally { db.FromSql("DROP TABLE " + table).ExecuteNonQuery(); }
    }
}
