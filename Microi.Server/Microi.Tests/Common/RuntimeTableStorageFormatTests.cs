using System.Data.Common;
using Dos.ORM;
using Microi.net;
using MySql.Data.MySqlClient;

namespace Microi.Tests.Common;

[Trait("Category", "FullStack")]
public class RuntimeTableStorageFormatTests
{
    public static bool HasMySqlFixture => !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("MICROI_UPGRADE_MYSQL_TEST_CONN"));

    [Fact(Skip = "Explicit owned MySQL fixture required", SkipUnless = nameof(HasMySqlFixture))]
    public void CompactLegacyMenu_Reproduces8126ThenPreservesRowsIndexesAndRepeatedOverwrite()
    {
        var raw = Environment.GetEnvironmentVariable("MICROI_UPGRADE_MYSQL_TEST_CONN")!;
        MySqlFixtureGuard.VerifyUpgrade(raw);
        var settings = new MySqlConnectionStringBuilder(raw) { Pooling = false };
        var name = "microi_rowformat_fixture_" + Guid.NewGuid().ToString("N");
        settings.Database = "mysql";
        var master = MicroiORMExtensions.CreateDbSession(settings.ConnectionString, DatabaseType.MySql);
        master.FromSql("CREATE DATABASE `" + name + "` CHARACTER SET utf8mb4").ExecuteNonQuery();
        settings.Database = name;
        var db = MicroiORMExtensions.CreateDbSession(settings.ConnectionString, DatabaseType.MySql);
        try
        {
            using (var connection = new MySqlConnection(settings.ConnectionString))
            {
                connection.Open();
                using var command = connection.CreateCommand();
                command.CommandText = "SELECT @@SESSION.innodb_strict_mode";
                var previous = Convert.ToInt32(command.ExecuteScalar());
                try
                {
                    // Only this owned fixture connection reproduces a legacy backup
                    // created before strict DDL validation. The product never relaxes it.
                    command.CommandText = "SET SESSION innodb_strict_mode=OFF;CREATE TABLE sys_menu (Id varchar(36) PRIMARY KEY, Name varchar(255), " +
                        string.Join(",", Enumerable.Range(0, 10).Select(i => "Config" + i + " mediumtext NULL")) +
                        ",CustomerOwned varchar(80) COLLATE utf8mb4_bin DEFAULT 'keep', UNIQUE KEY ux_name(Name(50))) ENGINE=InnoDB ROW_FORMAT=COMPACT;";
                    command.ExecuteNonQuery();
                }
                finally { command.CommandText = "SET SESSION innodb_strict_mode=" + previous; command.ExecuteNonQuery(); }
            }
            db.FromSql("INSERT INTO sys_menu(Id,Name,Config0) VALUES('old','old','保留😀')").ExecuteNonQuery();
            var fields = string.Join(",", Enumerable.Range(0, 10).Select(i => "Config" + i));
            var values = string.Join(",", Enumerable.Repeat("@payload", 10));
            var insert = "INSERT INTO sys_menu(Id,Name," + fields + ") VALUES('new',@name," + values + ") ON DUPLICATE KEY UPDATE Config0=@payload";
            var payload = new string('中', 2000);
            var error = Assert.ThrowsAny<DbException>(() =>
                db.FromSql(insert).AddInParameter("name", new string('中', 255)).AddInParameter("payload", payload).ExecuteNonQuery());
            Assert.Equal(1118, error switch
            {
                MySqlException legacy => legacy.Number,
                MySqlConnector.MySqlException connector => connector.Number,
                _ => -1
            });
            var client = new OsClientSecret { OsClient = name, Db = db, DbRead = db };
            Assert.False(RuntimeTableStorageFormat.Ready(client));
            Assert.Equal(1, RuntimeTableStorageFormat.EnsureUnderLease(client));
            Assert.Equal("Dynamic", db.FromSql("SELECT ROW_FORMAT FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='sys_menu'").ToScalar<string>());
            Assert.Equal("保留😀", db.FromSql("SELECT Config0 FROM sys_menu WHERE Id='old'").ToScalar<string>());
            Assert.Equal("keep", db.FromSql("SELECT CustomerOwned FROM sys_menu WHERE Id='old'").ToScalar<string>());
            Assert.Equal(1, db.FromSql("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='sys_menu' AND INDEX_NAME='ux_name'").ToScalar<int>());
            for (var attempt = 0; attempt < 2; attempt++)
                db.FromSql(insert).AddInParameter("name", new string('中', 255)).AddInParameter("payload", payload).ExecuteNonQuery();
            Assert.Equal(2, db.FromSql("SELECT COUNT(*) FROM sys_menu").ToScalar<int>());
            Assert.Equal(payload, db.FromSql("SELECT Config0 FROM sys_menu WHERE Id='new'").ToScalar<string>());
            Assert.Equal(0, RuntimeTableStorageFormat.EnsureUnderLease(client));
        }
        finally { master.FromSql("DROP DATABASE `" + name + "`").ExecuteNonQuery(); }
    }
}
