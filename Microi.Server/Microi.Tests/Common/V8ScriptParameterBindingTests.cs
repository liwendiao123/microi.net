using Dos.Common;
using Jint;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class V8ScriptParameterBindingTests
{
    [Fact]
    public async Task InterfaceScriptAcceptsOriginalMasterDetailAssignmentsAndNestedArrowCallbacks()
    {
        var request = JObject.Parse("""
            {"Payload":{"Master":[{"id":7,"lines":[{"price":1.25}]}],"Detail":{"approved":false}}}
            """);
        var context = new V8EngineParam { Param = ApiEngineScriptParameters.Copy(request) };
        using var engine = new V8Engine().CreateEngine();
        using var host = new JintHostEnvironment();
        Bind(engine, context);
        host.InjectTo(engine);

        var script = V8Engine.PrepareExecutableScript("""
            const params = V8.Param.Payload;
            V8.Param.Master = params.Master;
            V8.Param.Detail = { approved: params.Detail.approved };
            V8.Param.Master[0].lines.push({ price: 2.5 });
            V8.Param.Master[0].lines[1].labels = ['测试', null, 0, true];
            V8.Param.Detail.summary = await Promise.resolve(
                V8.Param.Master.flatMap(row => row.lines).map(({price}) => price));
            return JSON.stringify({
                Code: 1,
                Data: {
                    master: V8.Param.Master, detail: V8.Param.Detail,
                    isArray: Array.isArray(params.Master)
                }
            });
            """);
        var completion = await engine.EvaluateAsync(script, TestContext.Current.CancellationToken);
        var result = JObject.Parse(completion.AsString());
        Assert.Equal(1, result.Value<int>("Code"));
        Assert.True(result["Data"]!.Value<bool>("isArray"));
        Assert.Equal(
            JArray.Parse("""[{"id":7,"lines":[{"price":1.25},{"price":2.5,"labels":["测试",null,0,true]}]}]"""),
            result["Data"]!["master"], JToken.EqualityComparer);
        Assert.Equal(new JArray(1.25, 2.5), result["Data"]!["detail"]!["summary"], JToken.EqualityComparer);
        Assert.False(result["Data"]!["detail"]!.Value<bool>("approved"));
        Assert.Single((JArray)request["Payload"]!["Master"]![0]!["lines"]!);
    }

    [Theory]
    [InlineData("[]", "Array.isArray(V8.Param) && V8.Param.length === 0")]
    [InlineData("({})", "typeof V8.Param === 'object' && Object.keys(V8.Param).length === 0")]
    [InlineData("12", "V8.Param === 12")]
    [InlineData("-12.375", "V8.Param === -12.375")]
    [InlineData("'吾码'", "V8.Param === '吾码'")]
    [InlineData("false", "V8.Param === false")]
    [InlineData("null", "V8.Param === null")]
    public void ScriptCanReplaceTheEntireParameterAndEachNestedValue(string value, string assertion)
    {
        using var engine = new V8Engine().CreateEngine();
        var context = new V8EngineParam { Param = new JObject { ["original"] = true } };
        Bind(engine, context);

        engine.Execute($"V8.Param = {{ first: {{ second: {value} }} }};");
        Assert.True(engine.Evaluate(assertion.Replace("V8.Param", "V8.Param.first.second")).AsBoolean());
        engine.Execute($"V8.Param = {value};");
        Assert.True(engine.Evaluate(assertion).AsBoolean());
        Assert.True(context.Param.Value<bool>("original"));
    }

    [Theory]
    [InlineData("[1,2.25,{\"nested\":[true,null]}]", "Array.isArray(V8.Param) && V8.Param[2].nested[1] === null")]
    [InlineData("17", "V8.Param === 17")]
    [InlineData("2.25", "V8.Param === 2.25")]
    [InlineData("\"12.5\"", "V8.Param === '12.5'")]
    [InlineData("false", "V8.Param === false")]
    [InlineData("null", "V8.Param === null")]
    public void ExplicitKeyedInvocationPreservesNonObjectInput(string json, string assertion)
    {
        using var engine = new V8Engine().CreateEngine();
        var body = JToken.Parse(json);
        // 与真实的 Jint → Run(key, value) 一样，经由 CLR 对象转换传递业务数据。
        var input = body.Type == JTokenType.Null
            ? body
            : engine.Evaluate($"({json})").ToObject();
        var request = ApiEngineScriptParameters.CreateKeyedRequest("probe-worker", input);
        Assert.Equal("probe-worker", request.Value<string>("ApiEngineKey"));
        Assert.Single(request.Properties());
        Bind(engine, new V8EngineParam
        {
            Param = ApiEngineScriptParameters.Copy(request),
            ScriptParameterRoot = ApiEngineScriptParameters.GetRootInput(request)
        });
        Assert.True(engine.Evaluate(assertion).AsBoolean());
    }

    [Fact]
    public void KeyedGatewayPreservesNamedParametersAcrossV8AndClr()
    {
        using var engine = new V8Engine().CreateEngine();
        var context = new V8EngineParam
        {
            Param = JObject.Parse("""
                {
                  "Id": "customer-001",
                  "DataSourceKey": "customer-stats",
                  "FormEngineKey": "customer-orders",
                  "ModuleEngineKey": "orders",
                  "_Where": [["CustomerId", "=", "customer-001"]],
                  "_TableChildAuth": { "ParentRowId": "customer-001" }
                }
                """)
        };
        Bind(engine, context);
        var namedRequest = JsonHelper.ToJObject(engine.Evaluate("V8.Param").ToObject());
        var forwarded = ApiEngineScriptParameters.CreateKeyedRequest("orders-worker", namedRequest);

        Assert.Null(ApiEngineScriptParameters.GetRootInput(forwarded));
        Bind(engine, new V8EngineParam { Param = ApiEngineScriptParameters.Copy(forwarded) });
        Assert.True(engine.Evaluate("""
            V8.Param.ApiEngineKey === 'orders-worker'
              && V8.Param.Id === 'customer-001'
              && V8.Param.DataSourceKey === 'customer-stats'
              && V8.Param.FormEngineKey === 'customer-orders'
              && V8.Param.ModuleEngineKey === 'orders'
              && V8.Param._Where[0][2] === 'customer-001'
              && V8.Param._TableChildAuth.ParentRowId === 'customer-001'
            """).AsBoolean());
    }

    [Fact]
    public void ReportDataSourceUsesTheRequestedFilterAndPage()
    {
        using var engine = new V8Engine().CreateEngine();
        var input = JObject.Parse("""
            {
              "DataSourceKey": "report-fixture-id",
              "_PageIndex": 2,
              "_PageSize": 1,
              "_SearchEqual": { "Status": "approved" }
            }
            """);
        Bind(engine, new V8EngineParam { Param = input });
        var incoming = JsonHelper.ToJObject(engine.Evaluate("V8.Param").ToObject());
        var target = ApiEngineScriptParameters.CreateKeyedRequest("report-fixture", incoming);
        Bind(engine, new V8EngineParam { Param = ApiEngineScriptParameters.Copy(target) });

        var result = JObject.Parse(engine.Evaluate("""
            (() => {
                const rows = [
                    { Id: 'first', Status: 'approved' },
                    { Id: 'excluded', Status: 'pending' },
                    { Id: 'second', Status: 'approved' }
                ].filter(row => row.Status === V8.Param._SearchEqual.Status);
                const offset = (V8.Param._PageIndex - 1) * V8.Param._PageSize;
                return JSON.stringify({
                    Data: rows.slice(offset, offset + V8.Param._PageSize),
                    DataCount: rows.length
                });
            })()
            """).AsString());

        Assert.Equal(2, result.Value<int>("DataCount"));
        var row = Assert.Single(Assert.IsType<JArray>(result["Data"]));
        Assert.Equal("second", row.Value<string>("Id"));
    }

    [Fact]
    public void GlobalActionAndMutationsSurviveRebindingForTheSameContext()
    {
        using var engine = new V8Engine().CreateEngine();
        var context = new V8EngineParam { EventName = "FormSubmitBefore" };
        Bind(engine, context);
        engine.Execute("""
            const tax = 0.25;
            V8.Action.compute = (value) => ({ total: value * (1 + tax) });
            V8.Param = { order: [{ price: 4 }] };
            """);
        Bind(engine, context);
        engine.Evaluate(V8Engine.PrepareExecutableScript("""
            (() => {
                V8.Result = V8.Param.order.map(x => V8.Action.compute(x.price));
            })();
            """));
        Assert.Equal(new JArray(new JObject { ["total"] = 5d }),
            JArray.FromObject(context.Result), JToken.EqualityComparer);

        // 新事件上下文与新请求都必须使用自己的 Param。
        var next = new V8EngineParam { Param = new JObject { ["request"] = "next" } };
        Bind(engine, next);
        Assert.True(engine.Evaluate("V8.Param.request === 'next' && V8.Param.order === undefined").AsBoolean());
        using var secondEngine = new V8Engine().CreateEngine();
        Bind(secondEngine, context);
        Assert.True(secondEngine.Evaluate("V8.Param.order === undefined").AsBoolean());
    }

    [Fact]
    public void NamedInputsPreserveValuesLookupAndCanStillBeForwardedToClr()
    {
        using var engine = new V8Engine().CreateEngine();
        var input = JObject.Parse("""
            {"values":[0,2.25],"Null":null,"Flag":false,"Id":"001","Nested":{"GetValue":"business"}}
            """);
        var context = new V8EngineParam { Param = input, OsClient = "fixture" };
        Bind(engine, context);
        engine.SetValue("forward", new Func<object, JObject>(value => JsonHelper.ToJObject(value)));
        engine.SetValue("typed", new Func<AiVideoFlowDispatchParam, bool>(request =>
            request.Query?.Value<string>("GetValue") == "business"
            && request.Body is JArray body && body[1]!.Value<double>() == 2.25));
        Assert.True(engine.Evaluate("""
            const legacy = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(V8.Param), 'GetValue');
            Array.isArray(V8.Param.values) &&
            legacy.value === V8.Param.GetValue && legacy.writable && legacy.configurable && !legacy.enumerable &&
            V8.Param.GetValue('missing') === null &&
            V8.Param.Null === null && V8.Param.Flag === false &&
            V8.Param.Id === '001' && V8.Param.Nested.GetValue === 'business' &&
            Object.keys(V8.Param).length === 5 && V8.OsClient === 'fixture'
            """).AsBoolean());
        var forwarded = Assert.IsType<JObject>(engine.Evaluate("forward(V8.Param)").ToObject());
        Assert.Equal("001", forwarded.Value<string>("Id"));
        Assert.Equal(JTokenType.Null, forwarded["Null"]!.Type);
        Assert.Equal(2.25, forwarded["values"]![1]!.Value<double>());
        Assert.True(engine.Evaluate("""
            typed({ Query: V8.Param.GetValue('Nested'), Body: V8.Param.GetValue('values') })
            """).AsBoolean());
    }

    [Fact]
    public void DeeplyNestedInputsAndRepeatedScalarTransitionsKeepTheirTypes()
    {
        const int depth = 512;
        JToken root = new JValue(4.625);
        for (var i = 0; i < depth; i++)
            root = new JObject { ["child"] = new JArray(root) };
        using var engine = new V8Engine().CreateEngine();
        Bind(engine, new V8EngineParam { Param = (JObject)root });
        engine.SetValue("depth", depth);
        Assert.True(engine.Evaluate("""
            (() => {
                let p = V8.Param;
                for (let i = 1; i < depth; i++) p = p.child[0];
                if (!Array.isArray(p.child) || p.child[0] !== 4.625) return false;
                p.child[0] = { more: [[1], false, null] };
                p.child[0].more[0][0] = 'done';
                return p.child[0].more[0][0] === 'done' && p.child[0].more[1] === false;
            })()
            """).AsBoolean());
    }

    [Fact]
    public void LegacyCountAndLowercaseParamAliasRemainUsable()
    {
        using var engine = new V8Engine().CreateEngine();
        Bind(engine, new V8EngineParam
        {
            Param = JObject.Parse("""{"rows":[1,2],"nested":{"Count":45}}""")
        });
        Assert.True(engine.Evaluate("""
            (() => {
                if (V8.param !== V8.Param || V8.Param.Count !== 2 ||
                    V8.Param.rows.Count !== 2 || V8.Param.nested.Count !== 45) return false;
                V8.param.rows.push(3);
                if (V8.Param.rows.Count !== 3 || Object.keys(V8.Param.rows).length !== 3) return false;
                V8.Param.Count = 50;
                if (V8.param.Count !== 50) return false;
                V8.param = [4];
                return Array.isArray(V8.Param) && V8.Param[0] === 4;
            })()
            """).AsBoolean());
    }

    [Fact]
    public void ReadingASingleFieldDoesNotProjectUnrelatedBulkInput()
    {
        var input = new JObject
        {
            ["Version"] = 17,
            ["Rows"] = new JArray(Enumerable.Range(0, 5000).Select(i => new JObject { ["Id"] = i }))
        };
        using var engine = new V8Engine().CreateEngine();
        var script = Engine.PrepareScript("V8.Param.Version");
        Bind(engine, new V8EngineParam { Param = input });
        Assert.Equal(17, engine.Evaluate(script).AsNumber());

        var before = GC.GetAllocatedBytesForCurrentThread();
        Bind(engine, new V8EngineParam { Param = input });
        var result = engine.Evaluate(script).AsNumber();
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;
        Assert.Equal(17, result);
        Assert.True(allocated < 128 * 1024, $"Single-field access allocated {allocated:N0} bytes.");
    }

    [Fact]
    public void BulkParameterArraysRemainMutableAndHonorTheEngineCapacity()
    {
        var items = new JArray(Enumerable.Range(0, 64).Select(i => new JValue(i)));
        items[16] = JValue.CreateNull();
        var context = new V8EngineParam { Param = new JObject { ["items"] = items } };
        using var engine = new Engine(options => options.Constraints.MaxArraySize = 64);
        Bind(engine, context);
        Assert.True(engine.Evaluate("""
            (() => {
                const rows = V8.Param.items;
                if (!Array.isArray(rows) || rows.Count !== 64 || rows[16] !== null) return false;
                rows.pop();
                rows[0] = { id: 1 };
                return rows.Count === 63 && rows[0].id === 1 && rows[62] === 62;
            })()
            """).AsBoolean());
        Assert.Equal(64, items.Count);
        Assert.Equal(0, items[0]!.Value<int>());

        using var limited = new Engine(options => options.Constraints.MaxArraySize = 63);
        Bind(limited, context);
        Assert.Throws<Jint.Runtime.MemoryLimitExceededException>(() => limited.Evaluate("V8.Param.items"));
    }

    [Fact]
    public void LazyHostAndNestedValuesKeepOrdinaryPropertySemantics()
    {
        using var engine = new V8Engine().CreateEngine();
        using var host = new JintHostEnvironment();
        var input = JObject.Parse("""{"read":{"children":[4]},"replace":[1],"remove":{"unused":true}}""");
        Bind(engine, new V8EngineParam { Param = input });
        host.InjectTo(engine);

        Assert.True(engine.Evaluate("""
            (() => {
                const p = V8.Param;
                if (!Object.keys(globalThis).includes('console') ||
                    typeof console.log !== 'function' || typeof console.warn !== 'function') return false;
                console = { value: 7 };
                if (console.value !== 7) return false;
                const descriptor = Object.getOwnPropertyDescriptor(p, 'read');
                if (!descriptor.writable || !descriptor.enumerable || !descriptor.configurable ||
                    descriptor.value !== p.read || descriptor.value.children[0] !== 4) return false;
                p.replace = 'new';
                delete p.remove;
                return JSON.stringify({ ...p }) === '{"read":{"children":[4]},"replace":"new"}';
            })()
            """).AsBoolean());
        Assert.IsType<JArray>(input["replace"]);
        Assert.NotNull(input["remove"]);
    }

    private static void Bind(Engine engine, V8EngineParam context)
        => engine.SetValue("V8", V8ScriptParameterBinding.Bind(engine, context));
}
