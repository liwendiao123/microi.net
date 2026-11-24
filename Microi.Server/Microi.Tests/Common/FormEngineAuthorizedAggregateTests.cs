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
