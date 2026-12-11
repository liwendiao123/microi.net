using System.Reflection;
using Dos.Common;
using Jint;
using Microi.net;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class ModuleEngineRequestBindingTests
{
    [Theory]
    [InlineData("list", "GetTableDataAsync")]
    [InlineData("count", "GetTableDataCountAsync")]
    [InlineData("tree", "GetTableDataTreeAsync")]
    public async Task NumericPagingKeepsTheDelegatedModuleQuery(string action, string expectedMethod)
    {
        using var engine = new Engine();
        var request = JsonHelper.ToJObject(engine.Evaluate("""
            ({
              OsClient: 'regression-tenant',
              _CurrentUser: { Id: 'reader' },
              _InvokeType: 'Client',
              FormEngineKey: 'orders',
              ModuleEngineKey: 'orders-menu',
              _PageIndex: 2,
              _PageSize: 15,
              _Top: 25,
              _TableChildAuth: { ParentRowId: 'parent-001', ParentValue: 'parent-001' },
              _Where: [['CustomerId', '=', 'parent-001']]
            })
            """).ToObject());
        Assert.Equal(JTokenType.Float, request["_PageSize"]!.Type);

        var endpoint = DispatchProxy.Create<IFormEngine, FormEngineQueryProbe>();
        var probe = (FormEngineQueryProbe)endpoint;
        using var services = new ServiceCollection().AddSingleton(endpoint).BuildServiceProvider();
        var serviceProvider = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.NonPublic | BindingFlags.Static)!;
        var previous = serviceProvider.GetValue(null);
        try
        {
            serviceProvider.SetValue(null, services);
            var modules = new ModuleEngine();
            switch (action)
            {
                case "list": await modules.GetTableDataAsync(request); break;
                case "count": await modules.GetTableDataCountAsync(request); break;
                case "tree": await modules.GetTableDataTreeAsync(request); break;
            }
        }
        finally
        {
            serviceProvider.SetValue(null, previous);
        }

        Assert.Equal(expectedMethod, probe.Method);
        var query = Assert.IsType<DiyTableRowParam>(probe.Query);
        Assert.Equal("orders", query.FormEngineKey);
        Assert.Equal("orders-menu", query.ModuleEngineKey);
        Assert.Equal("Client", query._InvokeType);
        Assert.Equal(2, query._PageIndex);
        Assert.Equal(15, query._PageSize);
        Assert.Equal(25, query._Top);
        Assert.Equal("parent-001", query._TableChildAuth?.ParentRowId);
        Assert.NotNull(query._Where);
        Assert.False(query._TrustedServerInvocation);
    }

    public class FormEngineQueryProbe : DispatchProxy
    {
        public string? Method { get; private set; }
        public DiyTableRowParam? Query { get; private set; }

        protected override object Invoke(MethodInfo? method, object?[]? args) => CaptureQueryAsync(method!, args![0]!);

        private async Task<DosResultList<dynamic>> CaptureQueryAsync(MethodInfo method, object request)
        {
            Method = method.Name;
            Query = await new FormEngine().DynamicToDiyTableRowParam(request);
            return new DosResultList<dynamic> { Code = 1 };
        }
    }
}
