using System.Reflection;
using System.Data;
using Dos.Common.Tests;
using Dos.ORM;
using Microi.net;
using Microsoft.Extensions.DependencyInjection;
using MySql.Data.MySqlClient;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public class DiyLangRuntimeCacheMySqlTests
{
    public static bool HasMySqlFixture => !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("MICROI_UPGRADE_MYSQL_TEST_CONN"));

    [Fact(Skip = "Requires isolated local MySQL fixture", SkipUnless = nameof(HasMySqlFixture))]
    [Trait("Category", "FullStack")]
    public void ChangedRowsUpdate_AcceptsSameValueAndRejectsASoftDeleteAfterTheSnapshot()
    {
        var connection = new MySqlConnectionStringBuilder(ConnectionStringCompatibility.NormalizeProviderSyntax(
            DatabaseType.MySql, Environment.GetEnvironmentVariable("MICROI_UPGRADE_MYSQL_TEST_CONN")));
        Assert.Equal("127.0.0.1", connection.Server);
        connection.UseAffectedRows = true;
        connection.Database = "mysql";
        var master = Dos.ORM.MySql.MySqlProvider.CreatePlatformSession(connection.ConnectionString);
        var schema = "lang_rows_fixture_" + Guid.NewGuid().ToString("N");
        master.FromSql($"CREATE DATABASE `{schema}` CHARACTER SET utf8mb4").ExecuteNonQuery();
        try
        {
            connection.Database = schema;
            var db = Dos.ORM.MySql.MySqlProvider.CreatePlatformSession(connection.ConnectionString);
            db.FromSql("""
                CREATE TABLE diy_lang (Id varchar(36) PRIMARY KEY, IsDeleted int NULL,
                    Owner varchar(36), vi varchar(60), UpdateTime datetime) ENGINE=InnoDB
                """).ExecuteNonQuery();
            db.FromSql("INSERT INTO diy_lang VALUES ('row',NULL,'owner','Số lượng','2026-12-08 14:00:00')")
                .ExecuteNonQuery();
            Assert.True(FormEngineExtend.UsesDiyLangMySqlChangedRows(db));

            var where = "Id=@id AND Owner=@scope AND " + FormEngineExtend.BuildDiyLangDeleteStatePredicate("IsDeleted");
            void Bind(SqlSection command) => command.AddInParameter("id", "row").AddInParameter("scope", "owner");
            int Save(DbTrans transaction, string text)
            {
                var command = transaction.FromSql($"UPDATE diy_lang SET vi=@vi, UpdateTime=@time WHERE {where}");
                Bind(command);
                return command.AddInParameter("vi", text).AddInParameter("time", new DateTime(2026, 12, 8, 14, 0, 0))
                    .ExecuteNonQuery();
            }

            using (var transaction = db.BeginTransaction(IsolationLevel.RepeatableRead))
            {
                Assert.Equal(0, FormEngineExtend.ExecuteDiyLangRowUpdate(
                    transaction, "`diy_lang`", where, Bind, () => Save(transaction, "Số lượng")));
                transaction.Commit();
            }

            using (var transaction = db.BeginTransaction(IsolationLevel.RepeatableRead))
            {
                var original = transaction.FromSql($"SELECT vi FROM diy_lang WHERE {where}");
                Bind(original);
                Assert.Equal("Số lượng", original.ToStringValue());
                Assert.Equal(1, db.FromSql("UPDATE diy_lang SET IsDeleted=1 WHERE Id='row'").ExecuteNonQuery());
                Assert.Null(FormEngineExtend.ExecuteDiyLangRowUpdate(transaction, "`diy_lang`", where, Bind,
                    () => throw new InvalidOperationException("The deleted row must not reach UPDATE.")));
                transaction.Rollback();
            }
            Assert.Equal("Số lượng", db.FromSql("SELECT vi FROM diy_lang WHERE Id='row'").ToStringValue());
        }
        finally
        {
            master.FromSql($"DROP DATABASE `{schema}`").ExecuteNonQuery();
        }
    }

    [Fact(Skip = "Requires isolated local MySQL fixture", SkipUnless = nameof(HasMySqlFixture))]
    [Trait("Category", "FullStack")]
    public void LegacyDictionaryAboveTenThousandRows_LoadsAllPages_AndExplicitBudgetPreservesSnapshot()
    {
        var connection = new MySqlConnectionStringBuilder(ConnectionStringCompatibility.NormalizeProviderSyntax(
            DatabaseType.MySql, Environment.GetEnvironmentVariable("MICROI_UPGRADE_MYSQL_TEST_CONN")));
        Assert.Equal("127.0.0.1", connection.Server);
        var tenant = "lang_fixture_" + Guid.NewGuid().ToString("N");
        connection.Database = "mysql";
        var master = MicroiORMExtensions.CreateDbSession(connection.ConnectionString, DatabaseType.MySql);
        master.FromSql("CREATE DATABASE `" + tenant + "` CHARACTER SET utf8mb4").ExecuteNonQuery();
        connection.Database = tenant;
        var db = MicroiORMExtensions.CreateDbSession(connection.ConnectionString, DatabaseType.MySql);
        var engine = new FormEngine();
        var services = new ServiceCollection();
        services.AddMicroiORM();
        services.AddSingleton<IFormEngine>(engine);
        using var provider = services.BuildServiceProvider();
        var providerField = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.Static | BindingFlags.NonPublic)!;
        var previous = providerField.GetValue(null);
        MicroiEngine.Init(provider);
        OsClientExtend.ClientList[tenant] = new OsClientSecret
        {
            OsClient = tenant, Db = db, DbRead = db, OsClientModel = new JObject { ["DbType"] = "MySql" }
        };
        try
        {
            db.FromSql("CREATE TABLE sys_config (Id varchar(36) PRIMARY KEY, IsEnable int NULL, SysLangs text NULL); INSERT INTO sys_config VALUES ('config',1,'[\"zh-CN\",\"en\",\"vi\"]'); CREATE TABLE diy_lang (Id varchar(36) PRIMARY KEY, `Key` varchar(100) NULL, Code varchar(100) NULL, ZhCN text NULL, En text NULL, vi text NULL, IsDeleted int NULL)").ExecuteNonQuery();
            const int fixtureRows = 48960;
            const int loginRows = 141;
            for (var offset = 0; offset < fixtureRows; offset += 500)
            {
                var values = Enumerable.Range(offset, Math.Min(500, fixtureRows - offset))
                    .Select(n => $"('{n:D6}','key-{n}','code-{n}','词条{n}','Text {n}','Mục {n}',0)");
                db.FromSql("INSERT INTO diy_lang VALUES " + string.Join(",", values)).ExecuteNonQuery();
            }
            SaaSRuntimeConfigurationScope.Run(new JObject(), () =>
            {
                var messages = Enumerable.Range(0, loginRows - 1)
                    .Select(n => $"('login-{n}','Msg.Ui{n}','登录词条{n}','Message {n}',0)");
                db.FromSql("INSERT INTO diy_lang (Id,`Key`,ZhCN,En,IsDeleted) VALUES ('000vendor','Msg.Cold','登录词条','Login message',NULL),('000hidden','Msg.Hidden','已删除','Deleted',1),"
                    + string.Join(",", messages)).ExecuteNonQuery();
                var allocatedBefore = GC.GetTotalAllocatedBytes(precise: true);
                var loginBundle = V8Method.GetLangBundleCoreAsync(tenant, "en", "mSg.").GetAwaiter().GetResult();
                var allocated = GC.GetTotalAllocatedBytes(precise: true) - allocatedBefore;
                Assert.Equal(1, loginBundle.Code);
                var loginValues = Assert.IsType<JObject>((object)loginBundle.Data);
                Assert.Equal(loginRows, loginValues.Count);
                Assert.Equal("Login message", loginValues.Value<string>("Msg.Cold"));
                Assert.Null(loginValues["Msg.Hidden"]);
                Assert.Null(loginValues["key-10508"]);
                Assert.False(DiyMessage.HasLoadedTenantMessages(tenant));
                Assert.InRange(allocated, 0, 64 * 1024 * 1024);
                Assert.Equal("登录词条", ((JObject)V8Method.GetLangBundleCoreAsync(
                    tenant, "zh-CN", "Msg.").GetAwaiter().GetResult().Data).Value<string>("Msg.Cold"));

                // 模拟另一个节点发布版本。旧缓存的调用者仍保留此前的独立响应。
                var oldPage = FormEngineExtend.ReadLoginMessageBundleAsync(tenant, "en", "100").GetAwaiter().GetResult();
                db.FromSql("UPDATE diy_lang SET En='New wording' WHERE Id='000vendor'").ExecuteNonQuery();
                var newPage = FormEngineExtend.ReadLoginMessageBundleAsync(tenant, "en", "101").GetAwaiter().GetResult();
                Assert.Equal("Login message", ((JObject)oldPage.Data).Value<string>("Msg.Cold"));
                Assert.Equal("New wording", ((JObject)newPage.Data).Value<string>("Msg.Cold"));

                db.FromSql("DELETE FROM diy_lang WHERE Id IN ('000vendor','000hidden') OR Id LIKE 'login-%'").ExecuteNonQuery();
                FormEngineExtend.InvalidateLoginMessages(tenant);
                var result = engine.ReloadDiyLangCacheAsync(tenant).GetAwaiter().GetResult();
                Assert.Equal(1, result.Code);
                Assert.Equal(fixtureRows, result.DataCount);
                Assert.Equal("词条10508", DiyMessage.GetLang(tenant, "key-10508"));
                Assert.Equal("Mục 10508", DiyMessage.GetLang(tenant, "key-10508", "vi"));
            });
            var rowReference = new JObject { ["Id"] = "010508" };
            using (var transaction = db.BeginTransaction())
            {
                transaction.FromSql("UPDATE diy_lang SET vi='Rollback' WHERE Id='010508'").ExecuteNonQuery();
                engine.CacheClear(tenant, null, "diy_lang", FormEngineExtend.FormSubmitType.Upt, rowReference, transaction)
                    .GetAwaiter().GetResult();
                Assert.Equal("Mục 10508", DiyMessage.GetLang(tenant, "key-10508", "vi"));
                transaction.Rollback();
            }
            using (var transaction = db.BeginTransaction())
            {
                transaction.FromSql("UPDATE diy_lang SET vi='Đã lưu' WHERE Id='010508'").ExecuteNonQuery();
                engine.CacheClear(tenant, null, "diy_lang", FormEngineExtend.FormSubmitType.Upt, rowReference, transaction)
                    .GetAwaiter().GetResult();
                Assert.Equal("Mục 10508", DiyMessage.GetLang(tenant, "key-10508", "vi"));
                transaction.Commit();
            }
            Assert.Equal("Đã lưu", DiyMessage.GetLang(tenant, "key-10508", "vi"));
            Assert.Equal("Text 10508", DiyMessage.GetLang(tenant, "key-10508", "en"));
            db.FromSql("UPDATE diy_lang SET ZhCN='changed' WHERE Id='010508'").ExecuteNonQuery();
            SaaSRuntimeConfigurationScope.Run(new JObject { ["DiyLangRuntimeCacheMaxRows"] = 10000 }, () =>
            {
                var result = engine.ReloadDiyLangCacheAsync(tenant).GetAwaiter().GetResult();
                Assert.Equal(0, result.Code);
                Assert.Contains("安全预算", result.Msg);
                Assert.Equal("词条10508", DiyMessage.GetLang(tenant, "key-10508"));
                db.FromSql("INSERT INTO diy_lang (Id,`Key`,ZhCN,En,IsDeleted) VALUES ('test-msg','Msg.Regression','词条','Message',0),('test-deleted','Msg.Deleted','已删除','Deleted',1)").ExecuteNonQuery();
                var bundle = FormEngineExtend.ReadLoginMessageBundleAsync(tenant, "en").GetAwaiter().GetResult();
                var values = Assert.IsType<JObject>((object)bundle.Data);
                Assert.Equal(1, bundle.Code);
                Assert.Equal("Message", values.Value<string>("Msg.Regression"));
                Assert.Null(values["Msg.Deleted"]);
                Assert.Null(values["key-10508"]);
                values["Msg.Regression"] = "changed by caller";
                var repeat = FormEngineExtend.ReadLoginMessageBundleAsync(tenant, "en").GetAwaiter().GetResult();
                Assert.Equal("Message", ((JObject)repeat.Data).Value<string>("Msg.Regression"));
            });
            SaaSRuntimeConfigurationScope.Run(new JObject(), () =>
            {
                Assert.Equal(1, engine.ReloadDiyLangCacheAsync(tenant).GetAwaiter().GetResult().Code);
                Assert.Equal("changed", DiyMessage.GetLang(tenant, "key-10508"));
            });
        }
        finally
        {
            providerField.SetValue(null, previous);
            OsClientExtend.ClientList.TryRemove(tenant, out _);
            DiyMessage.ReplaceTenantMessages(tenant, new Dictionary<string, JObject>());
            master.FromSql("DROP DATABASE `" + tenant + "`").ExecuteNonQuery();
        }
    }
}
