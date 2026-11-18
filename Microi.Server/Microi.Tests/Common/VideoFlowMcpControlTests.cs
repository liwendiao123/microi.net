using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Reflection;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Dos.Common;
using Jint;
using Jint.Runtime;
using Jint.Runtime.Interop;
using Microi.net;
using Microi.net.Api;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

// 真实 MCP 过滤器、私有作用域和影视传输均执行；只替换已验证会话/主库授权和内网 HTTP 边界，
// 不读取客户秘密、不安装生产插件，也不提交模型或媒体任务。
[Collection("TenantContextGlobal")]
public sealed class VideoFlowMcpControlTests
{
    private const string EngineKey = "nz-videoflow-admin";
    private const string Origin = "https://studio.example";
    private const string Secret = "mcp-control-test-secret-at-least-32-characters";

    private sealed class ContextFixture : IDisposable
    {
        private readonly FieldInfo accessorField = typeof(DiyHttpContext)
            .GetField("_httpContextAccessor", BindingFlags.Static | BindingFlags.NonPublic)!;
        private readonly object? previous;
        internal readonly HttpContextAccessor Accessor = new();
        internal DefaultHttpContext Context { get; } = new();
        internal ContextFixture()
        {
            previous = accessorField.GetValue(null);
            Accessor.HttpContext = Context;
            DiyHttpContext.Configure(Accessor);
        }
        public void Dispose() => accessorField.SetValue(null, previous);
    }

    private static CurrentToken Token(string clientType = "MCP", string tenant = "test", string userId = "actor")
    {
        var jwt = new JwtSecurityToken(claims:
        [
            new Claim("ClientType", clientType), new Claim("OsClient", tenant),
            new Claim("UserId", userId), new Claim("Did", "trusted-test-installation")
        ], expires: DateTime.UtcNow.AddMinutes(10));
        return new CurrentToken
        {
            OsClient = tenant, Token = new JwtSecurityTokenHandler().WriteToken(jwt),
            CurrentUser = new JObject { ["Id"] = userId, ["Level"] = 9999 }
        };
    }

    private static McpRoleAuthorization Authorization(CurrentToken token, bool admin = true, bool fullGrant = false)
    {
        // 测试装配已完成的权威结果；产品没有可从 JSON 设置这两个 private setter 的入口。
        var auth = new McpRoleAuthorization();
        typeof(McpRoleAuthorization).GetProperty(nameof(McpRoleAuthorization.Token))!.SetValue(auth, token);
        typeof(McpRoleAuthorization).GetProperty(nameof(McpRoleAuthorization.IsAdministrator))!.SetValue(auth, admin);
        if (fullGrant)
            auth.Grants.Add(new McpRoleGrant
            {
                RoleId = "developer",
                Policy = new McpRolePermissionPolicy { Enabled = true, Scope = "Full", CanWrite = true, CanDelete = true }
            });
        return auth;
    }

    private static async Task RunFilter(ContextFixture fixture, McpRoleAuthorization auth,
        Func<Task> next, string action = nameof(V8EngineController.ExecuteApiEngine), string engineKey = EngineKey)
        => await RunFilter(fixture.Context, auth, next, action, engineKey);

    private static async Task RunFilter(HttpContext http, McpRoleAuthorization auth,
        Func<Task> next, string action = nameof(V8EngineController.ExecuteApiEngine), string engineKey = EngineKey)
    {
        http.Items["Microi.Mcp.RoleAuthorization"] = auth;
        var descriptor = new ControllerActionDescriptor { MethodInfo = typeof(V8EngineController).GetMethod(action)! };
        var actionContext = new ActionContext(http, new RouteData(), descriptor);
        var filters = new List<IFilterMetadata>();
        var controller = new V8EngineController();
        var args = new Dictionary<string, object?> { ["param"] = new JObject { ["ApiEngineKey"] = engineKey } };
        var context = new ActionExecutingContext(actionContext, filters, args, controller);
        await new V8McpAuthorizationFilter().OnActionExecutionAsync(context, async () =>
        {
            await next();
            return new ActionExecutedContext(actionContext, filters, controller);
        });
    }

    private sealed class Handler : HttpMessageHandler
    {
        internal readonly List<JObject> Envelopes = [];
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Envelopes.Add(JObject.Parse(await request.Content!.ReadAsStringAsync(token)));
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"StatusCode\":200,\"ContentType\":\"application/json\",\"Body\":{\"ready\":false}}",
                    Encoding.UTF8, "application/json")
            };
        }
    }

    private static AiVideoFlowRuntime Runtime(Handler handler, CurrentToken token, string? origin = "", bool admin = true) =>
        new(new HttpClient(handler), _ => new AiVideoFlowRuntime.Configuration
        {
            Enabled = true, ServiceUrl = "http://videoflow:3000", SharedSecret = Secret,
            AllowedOrigins = [Origin], TimeoutSeconds = 5
        }, (tenant, user, key) => Task.FromResult(new AiVideoFlowRuntime.Actor
        {
            Tenant = tenant, UserId = user.Value<string>("Id"), SessionToken = token.Token,
            SessionDid = "trusted-test-installation", SessionOrigin = origin, IsAdministrator = admin,
            // 与生产 ResolveActor 使用同一个只读来源证明；该值从未加入 HTTP/V8 参数。
            IsMcpAdministrator = McpAdministrativeInvocation.IsApiEngineAuthorized(token, key)
        }), (_, _) => Task.FromResult(new DosResult(1)));

    private static AiVideoFlowDispatchParam Request(string path = "/api/microi/admin/plugins", string method = "GET") =>
        new()
        {
            Method = method, Path = path, Query = new JObject(),
            RequestId = "mcp-plugins-test-request-0001",
            Body = method == "POST" ? new JObject { ["artifactId"] = "approved-plugin", ["expectedSha256"] = new string('a', 64) } : null
        };

    [Theory]
    [InlineData("MCP")]
    [InlineData("VSCode")]
    public async Task Real_authorized_filter_grants_only_current_fixed_engine_during_request(string clientType)
    {
        using var fixture = new ContextFixture();
        var token = Token(clientType);
        Assert.False(McpAdministrativeInvocation.IsApiEngineAuthorized(token, EngineKey));
        await RunFilter(fixture, Authorization(token), async () =>
        {
            Assert.True(McpAdministrativeInvocation.IsApiEngineAuthorized(token, EngineKey));
            await Task.Yield();
            Assert.True(McpAdministrativeInvocation.IsApiEngineAuthorized(token, EngineKey));
            Assert.False(McpAdministrativeInvocation.IsApiEngineAuthorized(token, "nz-videoflow"));
            Assert.False(McpAdministrativeInvocation.IsApiEngineAuthorized(Token(tenant: "other"), EngineKey));
            Assert.False(McpAdministrativeInvocation.IsApiEngineAuthorized(Token(userId: "other"), EngineKey));
            var changed = Token(); changed.Token += "changed";
            Assert.False(McpAdministrativeInvocation.IsApiEngineAuthorized(changed, EngineKey));
        });
        Assert.False(McpAdministrativeInvocation.IsApiEngineAuthorized(token, EngineKey));
    }

    [Theory]
    [InlineData("PC", true, false, "ExecuteApiEngine", EngineKey)]
    [InlineData("MCP", false, true, "ExecuteApiEngine", EngineKey)]
    [InlineData("MCP", true, false, "GetStatus", EngineKey)]
    [InlineData("MCP", true, false, "ExecuteApiEngine", "ordinary-engine")]
    public async Task Browser_developer_other_action_and_other_engine_cannot_acquire_proof(
        string clientType, bool admin, bool fullGrant, string action, string engineKey)
    {
        using var fixture = new ContextFixture(); var token = Token(clientType); var observed = false;
        await RunFilter(fixture, Authorization(token, admin, fullGrant), () =>
        {
            observed = true;
            Assert.False(McpAdministrativeInvocation.IsApiEngineAuthorized(token, EngineKey));
            return Task.CompletedTask;
        }, action, engineKey);
        Assert.True(observed);
    }

    [Theory]
    [InlineData("access-key")]
    [InlineData("bad-jwt")]
    [InlineData("claim-user")]
    [InlineData("claim-tenant")]
    public async Task Detached_access_key_and_unbound_signed_identity_never_acquire_proof(string kind)
    {
        using var fixture = new ContextFixture(); var token = Token();
        if (kind == "access-key") token.CurrentUser["_AccessKeySession"] = true;
        if (kind == "bad-jwt") token.Token = "invalid";
        if (kind == "claim-user") token.CurrentUser["Id"] = "forged";
        if (kind == "claim-tenant") token.OsClient = "forged";
        await RunFilter(fixture, Authorization(token), () =>
        {
            Assert.False(McpAdministrativeInvocation.IsApiEngineAuthorized(token, EngineKey));
            return Task.CompletedTask;
        });
    }

    [Fact]
    public async Task Request_switch_and_nested_nonadministrative_call_cannot_reuse_outer_proof()
    {
        using var fixture = new ContextFixture(); var token = Token();
        await RunFilter(fixture, Authorization(token), async () =>
        {
            Assert.True(McpAdministrativeInvocation.IsApiEngineAuthorized(token, EngineKey));
            fixture.Accessor.HttpContext = new DefaultHttpContext();
            Assert.False(McpAdministrativeInvocation.IsApiEngineAuthorized(token, EngineKey));
            fixture.Accessor.HttpContext = fixture.Context;
            await RunFilter(fixture, Authorization(token), () =>
            {
                Assert.False(McpAdministrativeInvocation.IsApiEngineAuthorized(token, EngineKey));
                return Task.CompletedTask;
            }, engineKey: "ordinary-engine");
            Assert.True(McpAdministrativeInvocation.IsApiEngineAuthorized(token, EngineKey));
        });
    }

    [Fact]
    public async Task Exception_and_captured_execution_context_both_lose_authority_after_scope_exit()
    {
        using var fixture = new ContextFixture(); var token = Token();
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        Task<bool>? detached = null;
        await Assert.ThrowsAsync<InvalidOperationException>(() => RunFilter(fixture, Authorization(token), () =>
        {
            detached = Task.Run(async () =>
            {
                await release.Task;
                return McpAdministrativeInvocation.IsApiEngineAuthorized(token, EngineKey);
            });
            throw new InvalidOperationException("fixture-request-fault");
        }));
        Assert.False(McpAdministrativeInvocation.IsApiEngineAuthorized(token, EngineKey));
        release.SetResult();
        Assert.False(await detached!.WaitAsync(TimeSpan.FromSeconds(5)));
    }

    [Fact]
    public async Task Headers_body_and_legacy_action_marker_do_not_replace_private_host_grant()
    {
        using var fixture = new ContextFixture(); var token = Token();
        fixture.Context.Request.Headers["ClientType"] = "MCP";
        fixture.Context.Request.Headers["Microi.Mcp.AuthorizedAction"] = "ExecuteApiEngine";
        fixture.Context.Request.Headers["IsMcpAdministrator"] = "true";
        fixture.Context.Items[McpRoleAuthorization.AuthorizedActionItem] = "ExecuteApiEngine";
        using var handler = new Handler();
        var request = Request(); request.Query!["IsMcpAdministrator"] = true;
        var result = await Runtime(handler, token).DispatchAsync("test", token.CurrentUser, EngineKey, request, default);
        Assert.Equal(1002, result.Code);
        Assert.Equal("VideoFlowOriginRejected", JObject.FromObject(result.Data).Value<string>("Reason"));
        Assert.Empty(handler.Envelopes);
    }

    [Theory]
    [InlineData("/api/microi/admin/plugins", "GET")]
    [InlineData("/api/microi/admin/plugins/install", "POST")]
    public async Task Authorized_mcp_plugin_control_without_origin_signs_actual_empty_origin(string path, string method)
    {
        using var fixture = new ContextFixture(); var token = Token(); using var handler = new Handler();
        await RunFilter(fixture, Authorization(token), async () =>
        {
            var result = await Runtime(handler, token).DispatchAsync("test", token.CurrentUser, EngineKey, Request(path, method), default);
            Assert.Equal(1, result.Code);
            var envelope = Assert.Single(handler.Envelopes); var payload = envelope.Value<string>("Payload")!;
            var value = JObject.Parse(payload);
            Assert.Equal("", value.Value<string>("SessionOrigin"));
            Assert.Equal("test", value.Value<string>("Tenant")); Assert.Equal("actor", value.Value<string>("UserId"));
            Assert.Equal("trusted-test-installation", value.Value<string>("SessionDid"));
            Assert.Equal("mcp-plugins-test-request-0001", value.Value<string>("RequestId"));
            Assert.Equal(Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(Secret), Encoding.UTF8.GetBytes(payload))),
                envelope.Value<string>("Signature"));
            Assert.DoesNotContain(token.Token, JsonConvert.SerializeObject(result));
            Assert.DoesNotContain(Secret, JsonConvert.SerializeObject(result));
        });
    }

    [Theory]
    [InlineData("https://unconfigured.example", true)]
    [InlineData(" ", true)]
    [InlineData(null, true)]
    [InlineData("", false)]
    public async Task Mcp_grant_does_not_override_bad_origin_or_current_administrator_recheck(string? origin, bool administrator)
    {
        using var fixture = new ContextFixture(); var token = Token(); using var handler = new Handler();
        await RunFilter(fixture, Authorization(token), async () =>
        {
            var result = await Runtime(handler, token, origin, administrator).DispatchAsync("test", token.CurrentUser, EngineKey, Request(), default);
            Assert.Equal(1002, result.Code);
            Assert.Empty(handler.Envelopes);
        });
    }

    [Theory]
    [InlineData("/api/microi/admin/projects", "GET", EngineKey, false)]
    [InlineData("/api/microi/admin/plugins/install", "GET", EngineKey, false)]
    [InlineData("/api/microi/admin/plugins", "POST", EngineKey, false)]
    [InlineData("/api/workspaces/list", "GET", "nz-videoflow", false)]
    [InlineData("/api/agent", "POST", "nz-videoflow-events", true)]
    public async Task Originless_grant_is_not_a_general_admin_creator_or_stream_bypass(string path, string method, string key, bool stream)
    {
        using var fixture = new ContextFixture(); var token = Token(); using var handler = new Handler();
        await RunFilter(fixture, Authorization(token), async () =>
        {
            var runtime = Runtime(handler, token);
            var request = Request(path, method);
            var result = stream
                ? await runtime.StreamAsync("test", token.CurrentUser, key, request, default)
                : await runtime.DispatchAsync("test", token.CurrentUser, key, request, default);
            Assert.Equal(1002, result.Code);
            Assert.Empty(handler.Envelopes);
        });
    }

    [Fact]
    public async Task Existing_browser_origin_contract_still_allows_administrative_projection()
    {
        using var fixture = new ContextFixture(); var token = Token("PC"); using var handler = new Handler();
        var result = await Runtime(handler, token, Origin).DispatchAsync("test", token.CurrentUser, EngineKey,
            Request("/api/microi/admin/projects"), default);
        Assert.Equal(1, result.Code);
        Assert.Equal(Origin, JObject.Parse(Assert.Single(handler.Envelopes).Value<string>("Payload")!).Value<string>("SessionOrigin"));
    }

    [Theory]
    [InlineData("MCP", true, "", "/api/microi/admin/plugins", "GET", 1)]
    [InlineData("VSCode", true, "", "/api/microi/admin/plugins/install", "POST", 1)]
    [InlineData("MCP", false, "", "/api/microi/admin/plugins", "GET", 1002)]
    [InlineData("PC", true, "", "/api/microi/admin/plugins", "GET", 1002)]
    [InlineData("MCP", true, "https://unconfigured.example", "/api/microi/admin/plugins", "GET", 1002)]
    [InlineData("MCP", true, "", "/api/microi/admin/projects", "GET", 1002)]
    [InlineData("PC", true, Origin, "/api/microi/admin/plugins", "GET", 1)]
    public async Task Loopback_http_executes_real_mcp_filters_and_bridge_without_origin_forgery(
        string clientType, bool administrator, string origin, string path, string method, int expected)
    {
        using var fixture = new ContextFixture(); var token = Token(clientType); using var handler = new Handler();
        var authorization = Authorization(token, administrator, fullGrant: true);
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing", Args = [] });
        builder.WebHost.UseUrls("http://127.0.0.1:0"); builder.Services.AddHttpContextAccessor();
        await using var app = builder.Build();
        app.MapPost("/mcp-plugin-control-fixture", async (HttpContext http) =>
        {
            // HTTP 夹具只替换既有 DiyToken/主库鉴权结果；执行生产授权过滤器、参数解析与签名传输。
            // 不注册生产平台、数据库、Worker 或任意插件执行入口。
            http.Items["Microi.Mcp.RoleAuthorization"] = authorization;
            var descriptor = new ControllerActionDescriptor
            {
                MethodInfo = typeof(V8EngineController).GetMethod(nameof(V8EngineController.ExecuteApiEngine))!
            };
            var authorizationContext = new AuthorizationFilterContext(
                new ActionContext(http, new RouteData(), descriptor), new List<IFilterMetadata>());
            await new V8McpAuthorizationFilter().OnAuthorizationAsync(authorizationContext);
            DosResult? result = null;
            if (authorizationContext.Result != null)
                result = (authorizationContext.Result as ObjectResult)?.Value as DosResult;
            else
            {
                using var reader = new StreamReader(http.Request.Body);
                var input = JObject.Parse(await reader.ReadToEndAsync(http.RequestAborted)).ToObject<AiVideoFlowDispatchParam>()!;
                await RunFilter(http, authorization, async () =>
                {
                    result = await Runtime(handler, token, http.Request.Headers.Origin.ToString(), administrator)
                        .DispatchAsync("test", token.CurrentUser, EngineKey, input, http.RequestAborted);
                });
            }
            http.Response.ContentType = "application/json";
            await http.Response.WriteAsync(JsonConvert.SerializeObject(result), http.RequestAborted);
        });
        try
        {
            DiyHttpContext.Configure(app.Services.GetRequiredService<IHttpContextAccessor>());
            await app.StartAsync(TestContext.Current.CancellationToken);
            var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
            using var client = new HttpClient { BaseAddress = new Uri(address) };
            if (origin.Length > 0) client.DefaultRequestHeaders.TryAddWithoutValidation("Origin", origin);
            using var body = new StringContent(JsonConvert.SerializeObject(Request(path, method)), Encoding.UTF8, "application/json");
            using var response = await client.PostAsync("/mcp-plugin-control-fixture", body, TestContext.Current.CancellationToken);
            var result = JObject.Parse(await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
            Assert.Equal(expected, result.Value<int>("Code"));
            if (expected == 1)
            {
                var payload = JObject.Parse(Assert.Single(handler.Envelopes).Value<string>("Payload")!);
                Assert.Equal(origin, payload.Value<string>("SessionOrigin"));
                Assert.Equal("actor", payload.Value<string>("UserId"));
            }
            else Assert.Empty(handler.Envelopes);
        }
        finally { await app.StopAsync(CancellationToken.None); }
    }

    [Fact]
    public void Ordinary_v8_cannot_call_proof_writer_reader_or_host_authorization_filter()
    {
        using var fixture = new ContextFixture();
        using var engine = new V8Engine().CreateEngine(new CreateV8EngineParam { Timeout = 10 });
        engine.SetValue("proofPath", typeof(McpAdministrativeInvocation).AssemblyQualifiedName);
        engine.SetValue("filterPath", typeof(V8McpAuthorizationFilter).AssemblyQualifiedName);
        Assert.IsType<TypeReference>(engine.Evaluate("importNamespace('')[proofPath]"));
        Assert.IsType<TypeReference>(engine.Evaluate("importNamespace('')[filterPath]"));
        engine.Execute("var proof=importNamespace('')[proofPath]; var filterType=importNamespace('')[filterPath];");
        Assert.True(engine.Evaluate("proof.Enter").IsUndefined());
        Assert.True(engine.Evaluate("proof.IsApiEngineAuthorized").IsUndefined());
        Assert.Throws<JavaScriptException>(() => engine.Execute("proof.Enter('ExecuteApiEngine',null,'nz-videoflow-admin')"));
        engine.SetValue("hostFilter", new V8McpAuthorizationFilter());
        // 接口回退曾绕过成员过滤器，因此加强为整个宿主对象不可投影，不只检查某个方法名。
        Assert.True(engine.Evaluate("hostFilter").IsUndefined());
        Assert.Throws<JavaScriptException>(() => engine.Execute("hostFilter.OnActionExecutionAsync(null,null)"));
        Assert.False(engine.Evaluate("""
            (function(){
              try { var candidate=new filterType(); return typeof candidate.OnActionExecutionAsync==='function'; }
              catch(e) { return false; }
            })()
            """).AsBoolean());
        Assert.False(McpAdministrativeInvocation.IsApiEngineAuthorized(Token(), EngineKey));
    }
}
