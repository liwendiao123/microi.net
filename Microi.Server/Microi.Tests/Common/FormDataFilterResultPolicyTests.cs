using System.Reflection;
using System.Runtime.Loader;
using System.Text.RegularExpressions;
using Dos.Common;
using Jint;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class FormDataFilterResultPolicyTests
{
    // 六个生产分支共用同一组编译引用。测试宿主还装载全部数据库和媒体驱动，
    // 把它们逐次映射给 Roslyn 会让只验证表单返回值的探针耗尽提交内存。
    private static readonly MetadataReference[] ProbeReferences = new[]
    {
        typeof(object).Assembly,
        Assembly.Load("System.Runtime"),
        Assembly.Load("System.Collections"),
        Assembly.Load("netstandard"),
        typeof(System.Linq.Expressions.Expression).Assembly,
        typeof(Microsoft.CSharp.RuntimeBinder.Binder).Assembly,
        typeof(DosResult).Assembly,
        typeof(V8EngineParam).Assembly,
        typeof(JObject).Assembly
    }.Distinct().Select(assembly => MetadataReference.CreateFromFile(assembly.Location)).ToArray();

    [Theory]
    [InlineData("({Code:0,Msg:'RECORD_DENIED'})", true, 0)]
    [InlineData("({Code:1002,Msg:'DENIED'})", true, 1002)]
    [InlineData("({Code:'0'})", true, 0)]
    [InlineData("({Code:null})", true, 0)]
    [InlineData("({Code:false})", true, 0)]
    [InlineData("({Code:1.1})", true, 0)]
    [InlineData("({Code:1})", false, 0)]
    [InlineData("({Code:'1'})", false, 0)]
    [InlineData("({Label:'已脱敏'})", false, 0)]
    [InlineData("'normal value'", false, 0)]
    [InlineData("null", false, 0)]
    public void ActualJintValuesRespectExplicitFailureAndRetainLegacyTransforms(string expression, bool denied, int expectedCode)
    {
        using var engine = new Engine();
        var actual = engine.Evaluate(expression).ToObject();
        Assert.Equal(denied, FormDataFilterResultPolicy.TryGetFailure(actual, out var code, out _));
        if (denied) Assert.Equal(expectedCode, code);
    }

    [Fact]
    public void JsonAndClrResultsAreHandledWithoutSerializingPrivateRowData()
    {
        Assert.True(FormDataFilterResultPolicy.TryGetFailure(new JObject { ["Code"] = 0, ["Msg"] = "无权读取", ["Data"] = "PRIVATE" }, out _, out var message));
        Assert.Equal("无权读取", message);
        Assert.True(FormDataFilterResultPolicy.TryGetFailure(new DosResult(0, new { Secret = "PRIVATE" }, "拒绝"), out _, out message));
        Assert.Equal("拒绝", message);
        Assert.False(FormDataFilterResultPolicy.TryGetFailure(new { Label = "正常加工", Expensive = new ThrowOnRead() }, out _, out _));
        Assert.True(FormDataFilterResultPolicy.TryGetFailure(new { Code = 0, Msg = new string('x', 2500) }, out _, out message));
        Assert.Equal(2000, message.Length);
    }

    public sealed class ThrowOnRead { public string Private => throw new InvalidOperationException("Must not serialize"); }

    [Theory]
    [InlineData("FormEngineGet.cs", "ServerDataV8", 0)]
    [InlineData("FormEngineGetTableData.cs", "ServerDataV8", 0)]
    [InlineData("FormEngineGetTableData.cs", "ServerDataV8", 1)]
    [InlineData("FormEngineGet.cs", "GlobalServerV8Code", 0)]
    [InlineData("FormEngineGetTableData.cs", "GlobalServerV8Code", 0)]
    [InlineData("FormEngineGetTableData.cs", "GlobalServerV8Code", 1)]
    public async Task ProductionReadBranchesRejectCodeZeroBeforeReturningProjectedRows(string file, string script, int branch)
    {
        var folder = Environment.GetEnvironmentVariable("TEST_FORM_RESULT_SOURCE")
            ?? Path.Combine(FindRoot(), "Microi.Server", "Microi.net", "FormEngine");
        if (!Directory.Exists(folder)) return; // 公共仓不包含私有宿主；纯协议用例仍执行。
        var source = File.ReadAllText(Path.Combine(folder, file));
        var anchors = Regex.Matches(source, @"v8EngineParam\.V8Code = " + script + ";");
        Assert.True(anchors.Count > branch);
        var offset = anchors[branch].Index;
        var resultName = script == "GlobalServerV8Code" && file == "FormEngineGet.cs" ? "v8RunResult1" : "v8RunResult";
        var begin = source.IndexOf("var " + resultName + " = await MicroiEngine.V8Engine.Run(v8EngineParam);", offset, StringComparison.Ordinal);
        var assignment = "v8EngineParam = " + resultName + ".Data;";
        var end = source.IndexOf(assignment, begin, StringComparison.Ordinal);
        Assert.True(begin > 0 && end > begin);
        var body = source.Substring(begin, end - begin + assignment.Length);
        var probeSource = "using System;using System.Threading.Tasks;using Dos.Common;using Microi.net;namespace ReadResultProbe {"
            + "public static class Probe { public static async Task<object> Run<T>(object result) {"
            + "object diyTableModel=new {Name=\"probe\"};var v8EngineParam=new V8EngineParam {Result=result,Form=new {Id=\"row-other\",Secret=\"PRIVATE\"}};"
            + body + "return new DosResult<object>(1,v8EngineParam.Form);}}"
            + "public static class MicroiEngine {public static Executor V8Engine {get;}=new Executor();}"
            + "public sealed class Executor {public Task<DosResult<V8EngineParam>> Run(V8EngineParam p)=>Task.FromResult(new DosResult<V8EngineParam>(1,p));}}";
        var compilation = CSharpCompilation.Create("ReadResultProbe_" + Guid.NewGuid().ToString("N"),
            new[] { CSharpSyntaxTree.ParseText(probeSource) }, ProbeReferences,
            new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary));
        using var pe = new MemoryStream();
        var emitted = compilation.Emit(pe, cancellationToken: TestContext.Current.CancellationToken);
        Assert.True(emitted.Success, string.Join(Environment.NewLine, emitted.Diagnostics));
        pe.Position = 0;
        var context = new AssemblyLoadContext("ReadResultProbe", isCollectible: true);
        try
        {
            var run = context.LoadFromStream(pe).GetType("ReadResultProbe.Probe")!.GetMethod("Run")!.MakeGenericMethod(typeof(object));
            using var engine = new Engine();
            foreach (var sample in new[] { "({Code:0,Msg:'RECORD_DENIED'})", "({Code:1})", "({Label:'processed'})" })
            {
                var inner = engine.Evaluate(sample).ToObject();
                var task = (Task<object>)run.Invoke(null, new[] { inner })!;
                var actual = JObject.FromObject(await task);
                var denied = sample.Contains("Code:0", StringComparison.Ordinal);
                Assert.Equal(denied ? 0 : 1, actual.Value<int>("Code"));
                if (denied)
                {
                    Assert.True(actual["Data"] == null || actual["Data"]!.Type == JTokenType.Null);
                    Assert.DoesNotContain("PRIVATE", actual.ToString());
                }
            }
        }
        finally { context.Unload(); }
    }

    private static string FindRoot()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir != null; dir = dir.Parent)
            if (Directory.Exists(Path.Combine(dir.FullName, "Microi.Server"))) return dir.FullName;
        throw new DirectoryNotFoundException("Workspace root not found");
    }
}
