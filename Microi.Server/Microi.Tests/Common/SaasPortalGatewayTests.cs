using System.IO;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using Microi.net;
using Microi.net.Api;
using Newtonsoft.Json.Linq;
using Xunit;

public sealed class SaasPortalGatewayTests
{
    [Theory]
    [InlineData("/mes/apiengine/platform-sys-menu", "mes", "/apiengine/platform-sys-menu")]
    [InlineData("/finance/api/FormEngine/GetTableData", "finance", "/api/FormEngine/GetTableData")]
    [InlineData("/ops/api/HDFS/Upload", "ops", "/api/HDFS/Upload")]
    public void ResolvesAnExplicitMountAndAPlatformRoute(string input, string mountKey, string route)
    {
        Assert.True(SaasPortalGatewayMiddleware.TryParse(input, out var key, out var path));
        Assert.Equal(mountKey, key);
        Assert.Equal(route, path);
    }

    [Theory]
    [InlineData("/MES/apiengine/orders")]
    [InlineData("/mes/api/SaasPortal/Save")]
    [InlineData("/mes/api/SysUser/Login")]
    [InlineData("/mes/apiengine/")]
    public void RejectsOutOfScopePathsBeforeSelectingAnEndpoint(string input)
    {
        Assert.False(SaasPortalGatewayMiddleware.TryParse(input, out _, out _));
    }

    [Fact]
    public void RestrictsTheResolvedActionEvenWhenThePublicAliasIsAllowed()
    {
        Assert.True(SaasPortalGatewayMiddleware.IsAllowedEndpoint("/apiengine/orders", "ApiEngine", "Run", "order-list"));
        Assert.False(SaasPortalGatewayMiddleware.IsAllowedEndpoint("/apiengine/orders", "ApiEngine", "Run", "platform-sys-user-session"));
        Assert.False(SaasPortalGatewayMiddleware.IsAllowedEndpoint("/apiengine/orders", "ApiEngine", "Run", null));
        Assert.True(SaasPortalGatewayMiddleware.IsAllowedEndpoint("/api/FormEngine/GetTableData", "FormEngine", "GetTableData", null));
        Assert.False(SaasPortalGatewayMiddleware.IsAllowedEndpoint("/api/FormEngine/GetTableDataAnonymous", "FormEngine", "GetTableDataAnonymous", null));
        Assert.False(SaasPortalGatewayMiddleware.IsAllowedEndpoint("/api/HDFS/ProbeMinio", "HDFS", "ProbeMinio", null));
    }

    [Fact]
    public async Task OrdinaryRoutesRetainTheirOriginalPipeline()
    {
        var context = new DefaultHttpContext();
        context.Request.Path = "/apiengine/platform-current-user";
        var nextRuns = 0;
        var middleware = new SaasPortalGatewayMiddleware(_ => { nextRuns++; return Task.CompletedTask; },
            NullLogger<SaasPortalGatewayMiddleware>.Instance);
        await middleware.InvokeAsync(context);
        Assert.Equal(1, nextRuns);
        Assert.Equal("/apiengine/platform-current-user", context.Request.Path.Value);
        Assert.Null(context.Features.Get<SaasPortalMountRuntime.RequestIdentity>());
    }

    [Fact]
    public async Task PreflightAndAnonymousRequestsDoNotRunBusinessEndpoints()
    {
        foreach (var (method, expected) in new[] { ("OPTIONS", 204), ("POST", 401) })
        {
            var context = new DefaultHttpContext();
            context.Request.Path = "/subsystem-api/mes/apiengine/orders";
            context.Request.Method = method;
            context.Request.Headers.Origin = "null";
            context.Response.Body = new MemoryStream();
            var middleware = new SaasPortalGatewayMiddleware(_ => throw new System.Exception("目标端不应运行"),
                NullLogger<SaasPortalGatewayMiddleware>.Instance);
            await middleware.InvokeAsync(context);
            Assert.Equal(expected, context.Response.StatusCode);
            Assert.Null(context.Features.Get<SaasPortalMountRuntime.RequestIdentity>());
        }
    }

    [Fact]
    public void TheInternalProjectionCarriesOnlyATargetIdentity()
    {
        var user = JObject.Parse("""{"Id":"target-user","RoleIds":"[\"target-role\"]"}""");
        var context = new SaasPortalMountRuntime.RequestIdentity("portal-user", "mes", user);
        var first = context.ToCurrentToken();
        first.CurrentUser["Id"] = "modified";
        Assert.Equal("target-user", context.ToCurrentToken().CurrentUser["Id"]?.ToString());
        Assert.Equal("mes", first.OsClient);
        Assert.True(string.IsNullOrEmpty(first.Token));
    }

    [Fact]
    public async Task ForwardingBindsTheVerifiedTargetOnlyForThisRequest()
    {
        const string mainPath = "/subsystem-api/mes/api/FormEngine/GetTableData";
        var context = new DefaultHttpContext();
        context.Request.Path = mainPath;
        context.Request.Headers.Authorization = "opaque-credential";
        var user = new JObject { ["Id"] = "target-user" };
        var identity = new SaasPortalMountRuntime.RequestIdentity("main-user", "mes", user);
        var reached = false;
        await SaasPortalGatewayMiddleware.ForwardAuthorizedAsync(context, "mes", "/api/FormEngine/GetTableData",
            identity, target =>
            {
                reached = true;
                Assert.Equal("/api/FormEngine/GetTableData", target.Request.Path.Value);
                Assert.Equal("/subsystem-api/mes", target.Request.PathBase.Value);
                Assert.Equal("mes", target.Request.Headers["OsClient"].ToString());
                Assert.False(target.Request.Headers.ContainsKey("Authorization"));
                Assert.Equal("target-user", target.User.FindFirst("UserId")?.Value);
                Assert.Same(identity, target.Features.Get<SaasPortalMountRuntime.RequestIdentity>());
                return Task.CompletedTask;
            });
        Assert.True(reached);
        Assert.Equal(mainPath, context.Request.Path.Value);
        Assert.Null(context.Features.Get<SaasPortalMountRuntime.RequestIdentity>());
    }
}
