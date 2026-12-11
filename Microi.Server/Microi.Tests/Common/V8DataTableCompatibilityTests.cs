using System.Data;
using Jint;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class V8DataTableCompatibilityTests
{
    [Theory]
    [InlineData("V8.Db", false)]
    [InlineData("V8.DbRead", false)]
    [InlineData("V8.DbTrans", false)]
    [InlineData("V8.Dbs.Reporting", false)]
    [InlineData("V8.Db", true)]
    public async Task LegacyScriptReadsRowsFromDosOrm(string database, bool unlimited)
    {
        using var fixture = new PasswordSqliteFixture();
        using var transaction = fixture.Db.BeginTransaction();
        var context = new V8EngineParam { Db = fixture.Db, DbRead = fixture.Db, DbTrans = transaction };
        context.Dbs.Add("Reporting", fixture.Db);
        using var engine = new V8Engine().CreateEngine(new CreateV8EngineParam { UnlimitedRuntime = unlimited });
        using var host = new JintHostEnvironment();
        engine.SetValue("V8", V8ScriptParameterBinding.Bind(engine, context));
        host.InjectTo(engine);

        var script = V8Engine.PrepareExecutableScript($$"""
            var table = {{database}}.FromSql("SELECT @name AS Name, 42 AS Quantity, NULL AS Remark UNION ALL SELECT 'second', 6, 'ok'")
                .AddInParameter("@name", "测试").ToDataTable();
            return table.Rows.Count === 2
                && table.Rows[0]["Name"] === "测试"
                && table.Rows[0][1] === 42
                && table.Rows[0]["Remark"] === null
                && table.Rows[1].ItemArray[1] === 6
                && table.Rows[1]["Name"] === "second";
            """);

        Assert.True((await engine.EvaluateAsync(script, TestContext.Current.CancellationToken)).AsBoolean());
    }

    [Fact]
    public void EmptyRowsAndExistingResultShapesRemainCompatible()
    {
        using var fixture = new PasswordSqliteFixture();
        using var engine = new V8Engine().CreateEngine();
        using var host = new JintHostEnvironment();
        var context = new V8EngineParam { Db = fixture.Db };
        engine.SetValue("V8", V8ScriptParameterBinding.Bind(engine, context));
        host.InjectTo(engine);

        Assert.Equal(0, engine.Evaluate("V8.Db.FromSql('SELECT 1 AS Id WHERE 1 = 0').ToDataTable().Rows.Count").AsNumber());
        engine.Execute("var query = V8.Db.FromSql('SELECT 42 AS Id, NULL AS Remark'); var table = query.ToDataTable();");
        Assert.Equal(42L, Assert.IsType<DataTable>(engine.GetValue("table").ToObject()).Rows[0]["Id"]);
        Assert.Equal(JArray.Parse("""[{"Id":42,"Remark":null}]"""),
            JArray.Parse(engine.Evaluate("JSON.stringify(table)").AsString()), JToken.EqualityComparer);
        Assert.True(engine.Evaluate("var array = query.ToArray(); Array.isArray(array) && array.length === 1 && array[0].Id === 42").AsBoolean());
    }

    [Fact]
    public void DatabaseAndReflectionMembersKeepTheirExistingRestrictions()
    {
        using var table = new DataTable();
        using var command = new System.Data.SqlClient.SqlCommand();
        using var engine = new V8Engine().CreateEngine();
        engine.SetValue("result", table);
        engine.SetValue("command", command);

        Assert.True(engine.Evaluate("""
            result.Rows.Count === 0
                && typeof result.Rows.Add === "undefined"
                && typeof result.DataSet === "undefined"
                && typeof result.GetType === "undefined"
                && typeof command.ExecuteReader === "undefined"
            """).AsBoolean());
    }
}
