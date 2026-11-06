using System.Linq.Expressions;
using System.Reflection;
using System.Runtime.Loader;
using Dos.Common;
using Dos.ORM;
using Microi.net;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.Data.Sqlite;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>原样执行生产 MCP 方法；真实 Mapper/ORM 修改集与 SQLite 持久结果，替换租户网络/关系检查边界。</summary>
[Collection("TenantContextGlobal")]
public sealed class McpFieldPresentationPersistenceTests
{
    private static readonly Lazy<Type> Production = new(CompileProduction);

    [Theory]
    [InlineData(false, null)] [InlineData(true, null)]
    [InlineData(false, "")] [InlineData(true, "")]
    [InlineData(false, "auto")] [InlineData(true, "auto")]
    [InlineData(false, "center")] [InlineData(true, "right")]
    public async Task SparseAndPhysicalDefinitionPatchesPersistTheExplicitAlignment(bool physical, string? alignment)
    {
        using var fixture = new McpFieldPersistenceFixture();
        var patch = new JObject { ["Id"] = "field-1", ["TableAlign"] = alignment == null ? JValue.CreateNull() : new JValue(alignment) };
        if (physical) patch["Type"] = "varchar(200)";
        var result = await Run(fixture, patch);
        Assert.Equal(1, result.Code);
        Assert.Equal(alignment, fixture.Read()["TableAlign"]?.Value<string>());
        Assert.Equal(physical ? "varchar(200)" : "varchar(100)", fixture.Read()["Type"]?.Value<string>());
        Assert.Equal(physical ? 1 : 0, fixture.PhysicalUpdates);
        Assert.Equal(1, fixture.MetadataUpdates);
        Assert.Equal(1, fixture.PrimaryReads);
        Assert.Equal(1, fixture.TrustedMetadataUpdates);
    }

    [Fact]
    public async Task OmittedAlignmentKeepsItsValueAndExplicitNullCoexistsWithFieldEvents()
    {
        using var omitted = new McpFieldPersistenceFixture();
        Assert.Equal(1, (await Run(omitted, new JObject { ["Id"] = "field-1", ["Type"] = "varchar(200)" })).Code);
        Assert.Equal("right", omitted.Read()["TableAlign"]?.Value<string>());
        Assert.Equal(0, omitted.MetadataUpdates); Assert.Equal(0, omitted.PrimaryReads);
        using var withEvent = new McpFieldPersistenceFixture();
        Assert.Equal(1, (await Run(withEvent, new JObject { ["Id"] = "field-1", ["Type"] = "varchar(200)",
            ["TableAlign"] = JValue.CreateNull(), ["V8Code"] = "return 'changed';" })).Code);
        Assert.Null(withEvent.Read()["TableAlign"]?.Value<string>());
        Assert.Equal("return 'changed';", withEvent.Read()["V8Code"]?.Value<string>());
        Assert.Equal("return 'keyup-kept';", withEvent.Read()["KeyupV8Code"]?.Value<string>());
    }

    [Theory]
    [InlineData(true)] [InlineData(false)]
    public async Task FailedOrSilentlyFilteredMetadataCannotBeReportedAsSuccessfullyCleared(bool explicitFailure)
    {
        using var fixture = new McpFieldPersistenceFixture { RejectMetadataWrite = explicitFailure, IgnoreMetadataWrite = !explicitFailure };
        var result = await Run(fixture, new JObject { ["Id"] = "field-1", ["Type"] = "varchar(200)", ["TableAlign"] = JValue.CreateNull() });
        Assert.Equal(0, result.Code);
        Assert.Equal("right", fixture.Read()["TableAlign"]?.Value<string>());
        Assert.Contains(explicitFailure ? "fixture rejected" : "主库回读不一致", result.Msg);
    }

    private static Task<DosResult<object>> Run(McpFieldPersistenceFixture fixture, JObject patch)
    {
        McpFieldPersistenceBoundary.Current = fixture;
        return (Task<DosResult<object>>)Production.Value.GetMethod("UpdateField")!.Invoke(null, new object[] { "fixture", patch })!;
    }

    private static Type CompileProduction()
    {
        var root = TestProjectPaths.WorkspaceRoot();
        var sourcePath = Environment.GetEnvironmentVariable("TEST_MCP_FIELD_UPDATE_SOURCE")
            ?? Path.Combine(root, "Microi.Server/Microi.MCP/V8Engine/V8McpLogic.cs");
        var tree = CSharpSyntaxTree.ParseText(File.ReadAllText(sourcePath)).GetRoot();
        var names = new[] { "UpdateField", "BuildTrustedMcpFormWriteParam", "VerifyMcpFieldAlignment" };
        var methods = tree.DescendantNodes().OfType<MethodDeclarationSyntax>().Where(m => names.Contains(m.Identifier.Text)).ToArray();
        Assert.Single(methods, m => m.Identifier.Text == "UpdateField");
        var patchReader = CSharpSyntaxTree.ParseText(File.ReadAllText(Path.Combine(root, "Microi.Server/Microi.MCP/V8Engine/V8McpFieldRelationGuard.cs")))
            .GetRoot().DescendantNodes().OfType<MethodDeclarationSyntax>().Single(m => m.Identifier.Text == "ReadMcpPatchValue");
        var code = """
            using System; using System.Linq; using System.Collections.Generic; using System.Threading.Tasks;
            using Dos.Common; using Microi.net; using Newtonsoft.Json.Linq; using Microi.Tests.Common;
            using MicroiEngine = Microi.Tests.Common.McpFieldPersistenceBoundary;
            using OsClientExtend = Microi.Tests.Common.McpFieldPersistenceBoundary;
            public static class McpFieldPersistenceProbe {
            private static Task<(bool Ok,string Msg)> ValidateMcpFieldRelationAsync(string os,string table,string name,string component,string config)
                => Task.FromResult((true,""));
            """ + string.Join("\n", methods.Select(m => m.WithoutLeadingTrivia().WithoutTrailingTrivia().ToFullString()))
            + patchReader.WithoutLeadingTrivia().WithoutTrailingTrivia().ToFullString() + "}";
        var references = ((string?)AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES") ?? "")
            .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries)
            .Concat(new[] { typeof(McpFieldPersistenceFixture).Assembly.Location, typeof(DiyField).Assembly.Location,
                typeof(McpFormPresentation).Assembly.Location, typeof(MapperHelper).Assembly.Location, typeof(Entity).Assembly.Location,
                typeof(JObject).Assembly.Location, typeof(Microsoft.CSharp.RuntimeBinder.Binder).Assembly.Location })
            .Distinct(StringComparer.OrdinalIgnoreCase).Select(p => MetadataReference.CreateFromFile(p));
        var compilation = CSharpCompilation.Create("McpFieldPersistenceProbe_" + Guid.NewGuid().ToString("N"),
            new[] { CSharpSyntaxTree.ParseText(code) }, references, new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary));
        using var stream = new MemoryStream(); var emitted = compilation.Emit(stream);
        Assert.True(emitted.Success, string.Join(Environment.NewLine, emitted.Diagnostics.Where(d => d.Severity == DiagnosticSeverity.Error)));
        stream.Position = 0;
        return AssemblyLoadContext.Default.LoadFromStream(stream).GetType("McpFieldPersistenceProbe")!;
    }
}

public static class McpFieldPersistenceBoundary
{
    private static readonly AsyncLocal<McpFieldPersistenceFixture?> State = new();
    public static McpFieldPersistenceFixture Current { get => State.Value!; set => State.Value = value; }
    public static McpFieldPersistenceFixture FormEngine => Current;
    public static McpFieldPersistenceFixture GetClient(string _) => Current;
}

public sealed class McpFieldPersistenceFixture : IDisposable
{
    private readonly SqliteConnection connection = new("Data Source=:memory:");
    public McpFieldPersistenceFixture Db => this;
    public int PhysicalUpdates, MetadataUpdates, PrimaryReads, TrustedMetadataUpdates;
    public bool RejectMetadataWrite, IgnoreMetadataWrite;
    public McpFieldPersistenceFixture()
    {
        connection.Open(); using var command = connection.CreateCommand();
        command.CommandText = "CREATE TABLE diy_field (Id TEXT,TableId TEXT,Name TEXT,Type TEXT,Component TEXT,Config TEXT,TableAlign TEXT,V8Code TEXT,KeyupV8Code TEXT);" +
            "INSERT INTO diy_field VALUES ('field-1','table-1','Code','varchar(100)','Text','{}','right','return 1;', 'return ''keyup-kept'';');";
        command.ExecuteNonQuery();
    }
    public JObject Read()
    {
        using var command = connection.CreateCommand(); command.CommandText = "SELECT * FROM diy_field WHERE Id='field-1'";
        using var reader = command.ExecuteReader(); Assert.True(reader.Read()); var row = new JObject();
        for (var i = 0; i < reader.FieldCount; i++) row[reader.GetName(i)] = reader.IsDBNull(i) ? JValue.CreateNull() : JToken.FromObject(reader.GetValue(i));
        return row;
    }
    public Task<DosResult<T>> GetFormDataAsync<T>(string table, object query)
    {
        object row = table == "diy_table" ? new JObject { ["Id"] = "table-1", ["Name"] = "fixture_business" } : Read();
        return Task.FromResult(new DosResult<T>(1, (T)row));
    }
    public Task<DosResult> UptDiyField(DiyFieldParam request)
    {
        PhysicalUpdates++;
        // Same production mapper and ORM dirty-field semantics as Core.UptDiyField.
        var entity = MapperHelper.MapNotNull<object, DiyField>(request);
        var fields = entity.GetModifyFieldsStr(); var patch = new JObject { ["Type"] = request.Type };
        if (fields.Contains("TableAlign")) patch["TableAlign"] = entity.TableAlign;
        Write(patch); return Task.FromResult(new DosResult(1));
    }
    public Task<DosResult> UptFormDataAsync(string table, object request)
    {
        MetadataUpdates++;
        var patch = request is DiyTableRowParam trusted ? trusted._RowModel : (JObject)request;
        if (request is DiyTableRowParam && (bool?)request.GetType().GetProperty("_TrustedServerInvocation", BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)?.GetValue(request) == true)
            TrustedMetadataUpdates++;
        if (RejectMetadataWrite) return Task.FromResult(new DosResult(0, null, "fixture rejected"));
        if (!IgnoreMetadataWrite) Write(patch);
        return Task.FromResult(new DosResult(1));
    }
    private void Write(JObject patch)
    {
        foreach (var name in new[] { "Type", "TableAlign", "V8Code", "KeyupV8Code" })
        {
            if (patch.Property(name) == null) continue;
            using var command = connection.CreateCommand(); command.CommandText = "UPDATE diy_field SET " + name + "=@value WHERE Id='field-1'";
            command.Parameters.AddWithValue("@value", patch[name]!.Type == JTokenType.Null ? DBNull.Value : patch[name]!.Value<string>());
            command.ExecuteNonQuery();
        }
    }
    public McpFieldPersistenceQuery<T> From<T>() => new(this);
    public void Dispose() => connection.Dispose();
}

public sealed class McpFieldPersistenceQuery<T>(McpFieldPersistenceFixture fixture)
{
    private Func<T, bool>? predicate;
    public McpFieldPersistenceQuery<T> Where(Expression<Func<T, bool>> condition) { predicate = condition.Compile(); return this; }
    public TOut? First<TOut>()
    {
        fixture.PrimaryReads++; var row = fixture.Read();
        return predicate != null && !predicate(row.ToObject<T>()!) ? default : (TOut)(object)row;
    }
}
