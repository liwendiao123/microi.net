using System.Reflection;
using System.Text;
using Jint;
using Microi.net;
using Microi.net.Api;
using Microsoft.AspNetCore.Http;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>用已解析的路由和可控 HTTP 上下文执行生产参数归一化及身份投影。</summary>
[Collection("TenantContextGlobal")]
public class ApiEngineHttpBusinessTargetTests
{
    private static readonly MethodInfo Normalize = typeof(ApiEngineController).GetMethod(
        "DefaultParam", BindingFlags.Static | BindingFlags.NonPublic)!;

    [Theory]
    [InlineData(false, "platform-service-health", false)]
    [InlineData(true, "platform-service-health", false)]
    [InlineData(false, "", false)]
    [InlineData(true, "", false)]
    [InlineData(false, null, false)]
    [InlineData(true, null, false)]
    [InlineData(false, "platform-service-health", true)]
    [InlineData(true, "platform-service-health", true)]
    public async Task HttpTargetIsPreservedWithoutReplacingAuthoritativeRoute(
        bool form, string? target, bool mounted)
    {
        var values = new Dictionary<string, string>
        {
            ["_RequestApiEngineKey"] = "forged-target",
            ["_RequestPath"] = "/api/Job/DeleteJob",
            ["_HttpMethod"] = "GET",
            ["_TrustedServerInvocation"] = "true",
            ["_InvokeType"] = "Server",
            ["OsClient"] = "request-tenant",
            ["Action"] = "Delete"
        };
        if (target != null) values["ApiEngineKey"] = target;
        var context = new DefaultHttpContext();
        context.Request.Method = "POST";
        context.Request.Path = "/api/Job/AddJob";
        context.Request.Headers["OsClient"] = "request-tenant";
        context.Items[DynamicRoute.ResolvedApiEngineKeyItem] = "platform-schedule-job";
        var targetUser = new JObject { ["Id"] = "mounted-user" };
        if (mounted)
            context.Features.Set(new SaasPortalMountRuntime.RequestIdentity("source-user", "mounted-tenant", targetUser));
        string body;
        if (form)
        {
            context.Request.ContentType = "application/x-www-form-urlencoded";
            using var content = new FormUrlEncodedContent(values);
            body = await content.ReadAsStringAsync();
        }
        else
        {
            context.Request.ContentType = "application/json";
            var json = JObject.FromObject(values);
            json["_CurrentUser"] = new JObject { ["Id"] = "untrusted-user" };
            body = json.ToString();
        }
        using var requestBody = new MemoryStream(Encoding.UTF8.GetBytes(body));
        context.Request.Body = requestBody;
        context.Request.ContentLength = requestBody.Length;
        using var scope = new HttpAccessorScope(new HttpContextAccessor { HttpContext = context });
        var result = await (Task<JObject>)Normalize.Invoke(null, new object[] { new JObject() })!;

        Assert.Equal("platform-schedule-job", result["ApiEngineKey"]?.ToString());
        Assert.Equal(target, result["_RequestApiEngineKey"]?.ToString());
        Assert.Equal("/api/Job/AddJob", result["_RequestPath"]?.ToString());
        Assert.Equal("POST", result["_HttpMethod"]?.ToString());
        Assert.Equal("Client", result["_InvokeType"]?.ToString());
        Assert.Null(result["_TrustedServerInvocation"]);
        Assert.NotEqual("forged-target", result["_RequestApiEngineKey"]?.ToString());
        Assert.Equal(mounted ? "mounted-tenant" : "request-tenant", result["OsClient"]?.ToString());
        Assert.Equal(mounted ? "mounted-user" : null, result["_CurrentUser"]?["Id"]?.ToString());
        if (mounted)
            Assert.NotSame(targetUser, result["_CurrentUser"]);
    }

    [Theory]
    [InlineData("[{\"rows\":[1,2.25,false,null]}]")]
    [InlineData("42")]
    [InlineData("-0.125")]
    [InlineData("\"吾码\"")]
    [InlineData("\"2026-12-09T00:00:00Z\"")]
    [InlineData("false")]
    [InlineData("null")]
    public async Task JsonRootReachesV8SeparatelyFromHttpControlFields(string body)
    {
        var http = new DefaultHttpContext();
        http.Request.Method = "POST";
        http.Request.Path = "/apiengine/probe";
        http.Request.QueryString = new QueryString("?OsClient=fixture&Filter=query");
        http.Request.ContentType = "application/json";
        http.Items[DynamicRoute.ResolvedApiEngineKeyItem] = "probe";
        using var bodyStream = new MemoryStream(Encoding.UTF8.GetBytes(body));
        http.Request.Body = bodyStream;
        http.Request.ContentLength = bodyStream.Length;
        using var scope = new HttpAccessorScope(new HttpContextAccessor { HttpContext = http });

        var request = await (Task<JObject>)Normalize.Invoke(null, new object[] { new JObject() })!;
        var root = ApiEngineScriptParameters.GetRootInput(request);
        Assert.NotNull(root);
        Assert.Equal("fixture", request.Value<string>("OsClient"));
        Assert.Equal("probe", request.Value<string>("ApiEngineKey"));
        Assert.Equal("query", request.Value<string>("Filter"));
        Assert.Equal("Client", request.Value<string>("_InvokeType"));
        Assert.Equal(body, request.Value<string>("_RawBody"));

        using var engine = new V8Engine().CreateEngine();
        using var environment = new JintHostEnvironment();
        var v8 = new V8EngineParam
        {
            OsClient = "fixture",
            Param = ApiEngineScriptParameters.Copy(request)
        };
        engine.SetValue("V8", V8ScriptParameterBinding.Bind(engine, v8));
        environment.InjectTo(engine);
        engine.Execute("""
            const initialized = Object.keys(V8.Param).includes('_HttpMethod') && V8.Param.Filter === 'query';
            V8.Action.readBody = () => JSON.stringify(V8.Param);
            """);
        Assert.True(engine.Evaluate("initialized").AsBoolean());
        v8.ScriptParameterRoot = root;
        engine.SetValue("V8", V8ScriptParameterBinding.Bind(engine, v8));
        Assert.Equal(body, engine.Evaluate("V8.Action.readBody()").AsString());
    }

    [Fact]
    public async Task NamedJsonAndQueryKeepTheirPrecedenceAndARegularObjectRoot()
    {
        var http = new DefaultHttpContext();
        http.Request.Method = "POST";
        http.Request.ContentType = "application/json";
        http.Request.QueryString = new QueryString("?Filter=query");
        using var bodyStream = new MemoryStream(Encoding.UTF8.GetBytes("""
            {"Filter":"json","Order":{"items":[1,2.25]},"_CurrentUser":{"Id":"untrusted"}}
            """));
        http.Request.Body = bodyStream;
        http.Request.ContentLength = bodyStream.Length;
        using var scope = new HttpAccessorScope(new HttpContextAccessor { HttpContext = http });

        var request = await (Task<JObject>)Normalize.Invoke(null, new object[] { new JObject() })!;
        Assert.Null(ApiEngineScriptParameters.GetRootInput(request));
        Assert.Equal("query", request.Value<string>("Filter"));
        Assert.Equal(2.25, request["Order"]!["items"]![1]!.Value<double>());
        Assert.Null(request["_CurrentUser"]);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task BackgroundCallerHasNoRequestIdentity(bool accessorRegistered)
    {
        using var scope = new HttpAccessorScope(accessorRegistered ? new HttpContextAccessor() : null);

        var token = await DiyToken.GetCurrentToken(returnDefaultOsClient: false);

        Assert.Equal("", token.OsClient);
        Assert.Null(token.CurrentUser);
        Assert.True(string.IsNullOrEmpty(token.Token));
    }

    private sealed class HttpAccessorScope : IDisposable
    {
        private static readonly FieldInfo Accessor = typeof(DiyHttpContext).GetField(
            "_httpContextAccessor", BindingFlags.Static | BindingFlags.NonPublic)!;
        private readonly IHttpContextAccessor? previous;

        internal HttpAccessorScope(IHttpContextAccessor? accessor)
        {
            // 复用生产静态入口，供正在运行的测试使用的访问器在用例结束时原样恢复。
            previous = (IHttpContextAccessor?)Accessor.GetValue(null);
            DiyHttpContext.Configure(accessor);
        }

        public void Dispose() => DiyHttpContext.Configure(previous);
    }
}
