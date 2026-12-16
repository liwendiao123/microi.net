using System;
using System.Data;
using System.Reflection;
using Dos.Common;
using Dos.ORM;
using Microsoft.Data.Sqlite;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

public class FormEngineAuthorizedAggregateTests
{
    [Theory]
    [InlineData("mediumtext", "Text", DatabaseType.MySql, true)]
    [InlineData(" MEDIUMTEXT ", "text", DatabaseType.MySql, true)]
    [InlineData("varchar(50)", "Text", DatabaseType.MySql, true)]
    [InlineData("text", "Text", DatabaseType.PostgreSql, true)]
    [InlineData("text", "Text", DatabaseType.SqlServer, false)]
    [InlineData("mediumtext", "RichText", DatabaseType.MySql, false)]
    [InlineData("mediumtext", "CodeEditor", DatabaseType.MySql, false)]
    [InlineData("mediumtext", "FileUpload", DatabaseType.MySql, false)]
    [InlineData("mediumblob", "Text", DatabaseType.MySql, false)]
    [InlineData("varchar(80)", "Password", DatabaseType.MySql, false)]
    public void ColumnTextStorageRequiresAnAppropriateControlAndProvider(string storageType, string component, DatabaseType provider, bool supported)
    {
        var check = typeof(FormEngine).GetMethod("SupportsColumnValueStorage", BindingFlags.NonPublic | BindingFlags.Static)!;
        Assert.Equal(supported, check.Invoke(null, [storageType, component, provider]));
    }

    [Fact]
    public void ColumnGroupsRespectScopeSearchAndLookaheadPages()
    {
        var build = typeof(FormEngine).GetMethod("BuildColumnValuesSql", BindingFlags.NonPublic | BindingFlags.Static)!;
        string Query(int page, string? search) => (string)build.Invoke(null, [
            "SELECT value AS MciValue FROM rows WHERE owner=@owner AND removed=0", DatabaseType.Sqlite3, page, 2, search])!;
        using var database = new SqliteConnection("Data Source=:memory:");
        database.Open();
        using var command = database.CreateCommand();
        command.CommandText = """
            CREATE TABLE rows(value TEXT, owner INTEGER, removed INTEGER);
            INSERT INTO rows VALUES(NULL,1,0),('',1,0),('100%',1,0),('100%',1,0),('ignored',2,0),('deleted',1,1),('z',1,0);
            """;
        command.ExecuteNonQuery();
        command.Parameters.AddWithValue("@owner", 1);
        command.CommandText = Query(1, null);
        using (var rows = command.ExecuteReader())
        {
            Assert.True(rows.Read() && rows.IsDBNull(0));
            Assert.True(rows.Read());
            Assert.Equal("", rows.GetString(0));
            Assert.True(rows.Read());
            Assert.Equal("100%", rows.GetString(0));
            Assert.False(rows.Read());
        }
        command.CommandText = Query(2, null);
        using (var rows = command.ExecuteReader())
        {
            Assert.True(rows.Read());
            Assert.Equal("100%", rows.GetString(0));
            Assert.Equal(2, rows.GetInt64(1));
            Assert.True(rows.Read());
            Assert.Equal("z", rows.GetString(0));
            Assert.False(rows.Read());
        }
        command.CommandText = Query(1, "@pattern");
        command.Parameters.AddWithValue("@pattern", "%!%%");
        Assert.Equal("100%", command.ExecuteScalar());
    }

    [Theory]
    [InlineData("Domain", 1, 50, true)]
    [InlineData("UserName", 2, 100, true)]
    [InlineData("Domain;select 1", 1, 50, false)]
    [InlineData("A.Pwd", 1, 50, false)]
    [InlineData("Id", 0, 1, false)]
    [InlineData("Id", 1, 101, false)]
    [InlineData("Id", int.MaxValue, 20, false)]
    public void ColumnWindowRejectsExpressionsAndUnboundedPages(string field, int page, int size, bool expected)
    {
        var valid = typeof(FormEngine).GetMethod("ValidColumnWindow", BindingFlags.NonPublic | BindingFlags.Static)!;
        Assert.Equal(expected, valid.Invoke(null, [field, "", page, size]));
        Assert.Equal(false, valid.Invoke(null, [field, new string('x', 101), 1, 50]));
    }

    private static string BuildSql(string scoped, string operation, DatabaseType database, string storageType = null)
    {
        return (string)typeof(FormEngine).GetMethod("BuildAuthorizedAggregateSql", BindingFlags.NonPublic | BindingFlags.Static)!
            .Invoke(null, [scoped, operation, database, storageType])!;
    }

    private static DosResultList<object> ReadResult(IDataReader rows, string operation)
    {
        return (DosResultList<object>)typeof(FormEngine).GetMethod("ReadAuthorizedAggregate", BindingFlags.NonPublic | BindingFlags.Static)!
            .MakeGenericMethod(typeof(object)).Invoke(null, [rows, operation])!;
    }

    [Fact]
    public void CountsAndGroupsAllAuthorizedPrimaryRowsInTheDatabase()
    {
        using var connection = new SqliteConnection("Data Source=:memory:");
        connection.Open();
        using var command = connection.CreateCommand();
        const string fixture = """
            WITH RECURSIVE records(Id, Owner, Status) AS (
                SELECT 1, 'member-1', 'Ready'
                UNION ALL SELECT Id + 1, CASE WHEN Id < 1601 THEN 'member-1' ELSE 'member-2' END,
                    CASE WHEN Id % 10 = 0 THEN NULL ELSE 'Ready' END
                FROM records WHERE Id < 1700
            ), related(Fanout) AS (VALUES (1), (2))
            """;
        const string scope = """
            SELECT DISTINCT records.Id AS MciId, records.Status AS MciValue
            FROM records CROSS JOIN related WHERE records.Owner = @owner
            """;
        command.Parameters.AddWithValue("@owner", "member-1");
        command.CommandText = fixture + "\n" + BuildSql(scope, "status", DatabaseType.Sqlite3);
        using var reader = command.ExecuteReader();
        var result = ReadResult(reader, "status");
        reader.Close();
        var data = Assert.IsType<JObject>(result.DataAppend);
        Assert.Equal(1, result.Code);
        Assert.Equal("1601", data["Total"]!.Value<string>());
        Assert.Contains(data["Groups"]!, group => group["Value"]!.Type == JTokenType.Null);
        command.CommandText = fixture + "\n" + BuildSql(scope, "count", DatabaseType.Sqlite3);
        Assert.Equal(1601L, Convert.ToInt64(command.ExecuteScalar()));
    }

    [Fact]
    public void PreservesFullDecimalPrecisionAndReportsGroupOverflow()
    {
        const string scoped = "SELECT 1 AS MciId, 1 AS MciValue";
        Assert.Contains("CAST(SUM(MciValue) AS CHAR)", BuildSql(scoped, "sum", DatabaseType.MySql, "decimal(30,6)"));
        Assert.Contains("SUM(CONVERT(decimal(38,0), MciValue))", BuildSql(scoped, "sum", DatabaseType.SqlServer, "int"));
        using var rows = new DataTable();
        rows.Columns.Add("MciCount", typeof(long));
        rows.Columns.Add("MciValue", typeof(string));
        rows.Rows.Add(1601L, "9007199254740993.125000");
        using var sumReader = rows.CreateDataReader();
        var result = ReadResult(sumReader, "sum");
        sumReader.Close();
        var data = Assert.IsType<JObject>(result.DataAppend);
        Assert.Equal("9007199254740993.125000", data["Sum"]!.Value<string>());
        rows.Clear();
        for (var index = 0; index < 101; index++) rows.Rows.Add(1L, $"status-{index}");
        using var groupsReader = rows.CreateDataReader();
        var overflow = ReadResult(groupsReader, "status");
        Assert.Equal(0, overflow.Code);
        Assert.Null(overflow.DataAppend);
    }
}
