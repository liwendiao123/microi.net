using System.Data;
using System.Data.Common;
using System.Reflection;
using Dos.ORM.Oracle;
using Microi.net;
using Oracle.ManagedDataAccess.Client;

namespace Microi.Tests.ORM.Db;

public class SqlParameterAllocationTests
{
    private static string Render(string sql, DbParameter[] parameters, int limit = 0) =>
        (string)typeof(FormEngine).GetMethod("BuildExecutableSql", BindingFlags.NonPublic | BindingFlags.Static)!
            .Invoke(null, new object[] { sql, parameters, limit })!;

    [Fact]
    public void LargeInQuery_PreparationAndPrintSqlStayWithinLinearAllocationBudget()
    {
        var provider = new OracleProvider("Data Source=unused;User Id=unused;Password=unused;");
        using var command = new OracleCommand("SELECT * FROM menu WHERE Id IN (" +
            string.Join(",", Enumerable.Range(0, 3000).Select(i => "@p" + i)) + ")");
        foreach (var i in Enumerable.Range(0, 3000))
            command.Parameters.Add(new OracleParameter(":p" + i, "menu-" + i));
        using var warmup = new OracleCommand("SELECT :p FROM DUAL");
        warmup.Parameters.Add(new OracleParameter(":p", "warmup"));
        provider.PrepareCommand(warmup);
        var before = GC.GetAllocatedBytesForCurrentThread();
        provider.PrepareCommand(command);
        var prepareBytes = GC.GetAllocatedBytesForCurrentThread() - before;
        Assert.True(prepareBytes < 12_000_000, $"PrepareCommand allocated {prepareBytes:N0} bytes for 3000 parameters");
        var parameters = command.Parameters.Cast<DbParameter>().ToArray();
        Render("SELECT :p", new DbParameter[] { new OracleParameter(":p", "warmup") });
        before = GC.GetAllocatedBytesForCurrentThread();
        var sql = Render(command.CommandText, parameters);
        var renderBytes = GC.GetAllocatedBytesForCurrentThread() - before;
        Assert.True(renderBytes < 12_000_000, $"PrintSqlToPage allocated {renderBytes:N0} bytes for 3000 parameters");
        Assert.Contains("'menu-0','menu-1'", sql);
        Assert.EndsWith("'menu-2999')", sql);
        Assert.DoesNotContain(":p", sql);
    }

    [Fact]
    public void ParameterText_DoesNotTouchLiteralsCommentsIdentifiersOrParameterValues()
    {
        const string original = "SELECT @p, @p1, @p10, @p_other, '@p', \"@p\", [@p], `@p`, @@p, 1::p /* @p */ -- @p\nFROM T WHERE x=?p AND y=:p";
        using var command = new OracleCommand(original);
        command.Parameters.Add(new OracleParameter(":p", "literal @p1 O'Brien"));
        command.Parameters.Add(new OracleParameter(":p1", 1));
        command.Parameters.Add(new OracleParameter(":p10", 10));
        var provider = new OracleProvider("Data Source=unused;User Id=unused;Password=unused;");
        provider.PrepareCommand(command);
        Assert.StartsWith("SELECT :p, :p1, :p10, @p_other, '@p'", command.CommandText);
        Assert.Contains("@@p, 1::p /* @p */ -- @p", command.CommandText);
        var prepared = command.CommandText;
        provider.PrepareCommand(command);
        Assert.Equal(prepared, command.CommandText);
        var rendered = Render(original, command.Parameters.Cast<DbParameter>().ToArray());
        Assert.StartsWith("SELECT 'literal @p1 O''Brien', 1, 10, @p_other, '@p'", rendered);
        Assert.Contains("\"@p\", [@p], `@p`, @@p, 1::p /* @p */ -- @p", rendered);
    }

    [Fact]
    public void PrintSql_RemainsCompleteAndSlowLogTruncatesWithoutRewritingValues()
    {
        var parameters = new DbParameter[] { new OracleParameter(":p", new string('x', 20000)), new OracleParameter(":n", DBNull.Value) };
        var full = Render("SELECT :p, :n", parameters);
        Assert.Equal("SELECT '" + new string('x', 20000) + "', NULL", full);
        Assert.Equal(full[..40] + "...", Render("SELECT :p, :n", parameters, 40));
        Assert.Equal("SELECT NULL", Render("SELECT :n", parameters));
    }

    [Fact]
    public void ParameterText_ReusesIdenticalSqlAndTruncatesAtTheProjectedBoundary()
    {
        const string sql = "SELECT @value /* unchanged */, @value";
        DbParameter[] parameters = [new MySqlConnector.MySqlParameter("@value", 7)];
        Assert.Same(sql, Dos.ORM.SqlParameterText.Rewrite(sql, parameters, parameter => parameter.ParameterName));

        var rendered = Render(sql, parameters);
        Assert.Equal("SELECT 7 /* unchanged */, 7", rendered);
        for (var limit = 1; limit <= rendered.Length; limit++)
        {
            var expected = limit == rendered.Length ? rendered : rendered[..limit] + "...";
            Assert.Equal(expected, Render(sql, parameters, limit));
        }
    }

    [Fact]
    public void ParameterText_SingleParameterLeavesTheOriginalTextAndAvoidsAnIndexAllocation()
    {
        const string sql = "SELECT '@value', @value, @value_other /* @value */";
        DbParameter[] parameters = [new MySqlConnector.MySqlParameter("@value", 7)];
        Func<DbParameter, string> name = parameter => parameter.ParameterName;
        Dos.ORM.SqlParameterText.Rewrite(sql, parameters, name);

        // 单参数查询需要完整扫描 SQL，常规命中只保留数组枚举开销。
        var before = GC.GetAllocatedBytesForCurrentThread();
        var rewritten = sql;
        for (var i = 0; i < 256; i++)
            rewritten = Dos.ORM.SqlParameterText.Rewrite(sql, parameters, name);
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;

        Assert.Same(sql, rewritten);
        Assert.True(allocated < 256 * 96, $"Single-parameter scan allocated {allocated:N0} bytes for 256 executions.");
    }

    [Theory]
    [InlineData(1)]
    [InlineData(5)]
    [InlineData(9)]
    public void PrepareMySqlCommand_PreservesLegacyPlaceholderRulesOnBothSidesOfSmallCommandLimit(int count)
    {
        const string sql = "SELECT @p0, :p0, ?p0, @p4, @p8, @p10, '@p0', `@p0`, @@p0 # @p0\nFROM T";
        using var command = new MySqlConnector.MySqlCommand(sql);
        for (var i = 0; i < count; i++)
            command.Parameters.Add(new MySqlConnector.MySqlParameter("?p" + i, i));

        var expected = Dos.ORM.SqlParameterText.Rewrite(sql, command.Parameters.Cast<DbParameter>(),
            parameter => parameter.ParameterName);
        var provider = new Dos.ORM.MySql.MySqlProvider("Server=localhost;Database=unused;");
        provider.PrepareCommand(command);

        Assert.Equal(expected, command.CommandText);
        Assert.StartsWith("SELECT ?p0, ?p0, ?p0,", command.CommandText);
        Assert.Contains("'@p0', `@p0`, @@p0 # @p0", command.CommandText);
    }

    [Theory]
    [InlineData("DELETE FROM T WHERE Id = @id", "DELETE FROM T WHERE Id = ?id")]
    [InlineData("UPDATE T SET Stamp = 2 WHERE Id = :id", "UPDATE T SET Stamp = 2 WHERE Id = ?id")]
    [InlineData("INSERT INTO T (Id) VALUES (@id)", "INSERT INTO T (Id) VALUES (?id)")]
    [InlineData("SELECT datepart(year, Stamp), datepart(month, Stamp), datepart(day, Stamp) FROM T WHERE Id IN (@id)",
        "SELECT year( Stamp), month( Stamp), day( Stamp) FROM T WHERE Id IN (?id)")]
    [InlineData("SELECT coalesce(datalen(Name), 0), CHARINDEX('a', Name) FROM T WHERE Id = @id",
        "SELECT coalesce(datalength(Name), 0), instr( Name,'a') FROM T WHERE Id = ?id")]
    [InlineData("SELECT len(Name), getdate(), charindex('a', Name) FROM T WHERE Id = @id",
        "SELECT length(Name), now(), instr( Name,'a') FROM T WHERE Id = ?id")]
    public void PrepareMySqlCommand_PreservesParametersAndLegacyFunctions(string sql, string expected)
    {
        using var command = new MySqlConnector.MySqlCommand(sql);
        command.Parameters.Add(new MySqlConnector.MySqlParameter("?id", 7));
        var provider = new Dos.ORM.MySql.MySqlProvider("Server=localhost;Database=unused;");

        provider.PrepareCommand(command);

        Assert.Equal(expected, command.CommandText);
        Assert.Equal(7, command.Parameters[0].Value);
    }

    [Theory]
    [InlineData("@order.Id", "?order_Id", ":order_Id")]
    [InlineData(":id", "?id", ":id")]
    [InlineData("?id", "?id", ":id")]
    [InlineData("id", "?id", ":id")]
    [InlineData(" ", " ", " ")]
    public void ParameterNames_KeepProviderPrefixAndLegacyPropertyNormalization(
        string input, string mysqlName, string oracleName)
    {
        var mysql = new Dos.ORM.MySql.MySqlProvider("Server=localhost;Database=unused;");
        var oracle = new OracleProvider("Data Source=unused;User Id=unused;Password=unused;");
        Assert.Equal(mysqlName, mysql.BuildParameterName(input));
        Assert.Equal(oracleName, oracle.BuildParameterName(input));
        Assert.Equal("?order_Id", mysql.BuildParameterName("`@order.Id`"));
        Assert.Equal(":order_Id", oracle.BuildParameterName("\"@order.Id\""));
    }

    [Fact]
    public void ParameterText_RespectsProviderSpecificQuotesAndHashCharacters()
    {
        // Oracle / SQL Server 的反斜杠不是字符串转义；# 也不是它们的行注释。
        var standard = new DbParameter[] { new OracleParameter(":p", 7) };
        Assert.Equal(@"SELECT 'C:\', 7 FROM #Temp WHERE Id=7", Render(@"SELECT 'C:\', @p FROM #Temp WHERE Id=:p", standard));
        var mysql = new DbParameter[] { new MySql.Data.MySqlClient.MySqlParameter("@p", 7) };
        Assert.Equal(@"SELECT 'can\'t @p', 7 # @p" + "\n,7", Render(@"SELECT 'can\'t @p', @p # @p" + "\n,@p", mysql));
        Assert.Equal("SELECT 1--2 + 7", Render("SELECT 1--2 + @p", mysql));
    }

    [Fact]
    public void StoredProcedure_KeepsCommandNameAndNormalizesNullValues()
    {
        var provider = new OracleProvider("Data Source=unused;User Id=unused;Password=unused;");
        using var command = new OracleCommand("some_procedure") { CommandType = CommandType.StoredProcedure };
        command.Parameters.Add(new OracleParameter(":p", OracleDbType.Varchar2) { Value = null });
        provider.PrepareCommand(command);
        Assert.Equal("some_procedure", command.CommandText);
        Assert.Equal(DBNull.Value, command.Parameters[0].Value);
    }
}
