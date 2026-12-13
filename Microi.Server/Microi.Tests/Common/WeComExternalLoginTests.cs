using System.Net;
using System.Reflection;
using Microi.net;
using Microsoft.AspNetCore.WebUtilities;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class WeComExternalLoginTests
{
    private static ExternalLoginProviderOptions Provider(string corpId = "ww-company", string agentId = "1000002") => new()
    {
        Key = "WeCom", Enabled = true, ClientId = corpId, AgentId = agentId,
        ClientSecret = "application-secret&private",
        AuthorizationEndpoint = "https://attacker.invalid/authorize",
        TokenEndpoint = "https://attacker.invalid/token",
        UserInfoEndpoint = "https://attacker.invalid/userinfo"
    };

    [Fact]
    public void WebViewUsesSilentAuthorizationAndExactTenantOrigin()
    {
        var builder = typeof(ExternalLoginRuntime).GetMethod("BuildWeComWebViewUrl", BindingFlags.Static | BindingFlags.NonPublic)!;
        const string callback = "https://api.example.test/api/ExternalLogin/Callback?OsClient=demo&Provider=WeCom";
        var url = (string)builder.Invoke(null, new object[] { Provider(), callback, "one-time-state" })!;
        Assert.StartsWith("https://open.weixin.qq.com/connect/oauth2/authorize?", url);
        Assert.Contains("scope=snsapi_base", url);
        Assert.Contains("redirect_uri=" + Uri.EscapeDataString(callback), url);
        Assert.EndsWith("#wechat_redirect", url);
        Assert.DoesNotContain("application-secret", url);
        var trust = typeof(ExternalLoginRuntime).GetMethod("TrustedWeComOrigin", BindingFlags.Static | BindingFlags.NonPublic)!;
        bool Trusted(string origin) => (bool)trust.Invoke(null, new object[] { origin, callback, "work.example.test" })!;
        Assert.True(Trusted("https://work.example.test"));
        Assert.False(Trusted("https://work.example.test.evil.test"));
        Assert.False(Trusted("https://work.example.test:8080"));
        Assert.False(Trusted("https://work.example.test@evil.test"));
    }

    [Theory]
    [InlineData("ww-company", "1000002", true)]
    [InlineData("", "1000002", false)]
    [InlineData("ww-company", "", false)]
    [InlineData("ww-company", "0", false)]
    [InlineData("ww-company", "-1", false)]
    [InlineData("ww-company", "1000002&other=1", false)]
    [InlineData("ww-company:another", "1000002", false)]
    public void Configuration_RequiresExactEnterpriseAndApplication(string corpId, string agentId, bool expected)
    {
        var provider = Provider(corpId, agentId);
        Assert.Equal(expected, provider.Configured);
        provider.Enabled = false;
        Assert.False(provider.Configured);
        provider.Enabled = true;
        provider.ClientSecret = "";
        Assert.False(provider.Configured);
    }

    [Fact]
    public void Authorization_UsesFixedEnterpriseQrProtocolAndNeverSendsSecret()
    {
        var builder = typeof(ExternalLoginRuntime).GetMethod("BuildAuthorizeUrl", BindingFlags.Static | BindingFlags.NonPublic)!;
        const string callback = "https://api.example.test/gateway/api/ExternalLogin/Callback?OsClient=tenant&Provider=WeCom";
        const string state = "state&other=untrusted";
        var provider = Provider();
        var url = Assert.IsType<string>(builder.Invoke(null, [provider, callback, state]));
        var uri = new Uri(url);
        var query = QueryHelpers.ParseQuery(uri.Query);
        Assert.Equal("https://open.work.weixin.qq.com/wwopen/sso/qrConnect", uri.GetLeftPart(UriPartial.Path));
        Assert.Equal("ww-company", query["appid"].ToString());
        Assert.Equal("1000002", query["agentid"].ToString());
        Assert.Equal(callback, query["redirect_uri"].ToString());
        Assert.Equal(state, query["state"].ToString());
        Assert.Equal(4, query.Count);
        Assert.Empty(uri.Fragment);
        Assert.DoesNotContain(provider.ClientSecret, url);
    }

    [Theory]
    [InlineData("ww-company", "1000002", true)]
    [InlineData("ww-other-company", "1000002", false)]
    [InlineData("ww-company", "1000003", false)]
    public void Ticket_RejectsEnterpriseOrApplicationChanges(string corpId, string agentId, bool expected)
    {
        var validate = typeof(ExternalLoginRuntime).GetMethod("IsProviderTicketValid", BindingFlags.Static | BindingFlags.NonPublic)!;
        var ticket = new JObject { ["ClientId"] = "ww-company", ["AgentId"] = "1000002" };
        Assert.Equal(expected, validate.Invoke(null, [Provider(corpId, agentId), ticket]));
        Assert.Equal(false, validate.Invoke(null, [Provider(corpId, agentId), new JObject()]));
    }

    [Fact]
    public async Task Exchange_UsesApplicationTokenAndEnterpriseScopedMemberIdentity()
    {
        var handler = new ProviderHandler();
        var profile = await ExchangeAsync(Provider(), handler);
        Assert.Equal("ww-company:member-01", profile["Subject"]!.ToString());
        Assert.Equal("member-01", profile["AccountName"]!.ToString());
        Assert.Equal(2, handler.RequestCount);
        var other = await ExchangeAsync(Provider("ww-other-company"), new ProviderHandler());
        Assert.NotEqual(profile["Subject"]!.ToString(), other["Subject"]!.ToString());
    }

    [Theory]
    [InlineData("{\"errcode\":40029,\"errmsg\":\"invalid code\"}")]
    [InlineData("{\"errcode\":0,\"openid\":\"external-person\"}")]
    [InlineData("{\"errcode\":0,\"open_userid\":\"external-person\"}")]
    [InlineData("{\"errcode\":0,\"userid\":\"\"}")]
    [InlineData("{\"errcode\":0,\"userid\":123}")]
    [InlineData("{\"errcode\":0,\"userid\":\"member\\nadmin\"}")]
    [InlineData("{\"userid\":\"member-01\"}")]
    public async Task Exchange_RejectsProviderErrorsAndNonMembers(string identity)
    {
        await Assert.ThrowsAsync<InvalidOperationException>(() => ExchangeAsync(Provider(), new ProviderHandler(identity)));
    }

    [Theory]
    [InlineData("{\"errcode\":40013,\"errmsg\":\"invalid corp\"}")]
    [InlineData("{\"errcode\":0}")]
    [InlineData("{\"access_token\":\"unverified\"}")]
    public async Task Exchange_RejectsApplicationTokenFailureBeforeMemberLookup(string token)
    {
        var handler = new ProviderHandler(tokenJson: token);
        await Assert.ThrowsAsync<InvalidOperationException>(() => ExchangeAsync(Provider(), handler));
        Assert.Equal(1, handler.RequestCount);
    }

    private static async Task<JObject> ExchangeAsync(ExternalLoginProviderOptions provider, ProviderHandler handler)
    {
        var runtime = new ExternalLoginRuntime(new Factory(handler));
        var exchange = typeof(ExternalLoginRuntime).GetMethod("ExchangeProfileAsync", BindingFlags.Instance | BindingFlags.NonPublic)!;
        var task = Assert.IsAssignableFrom<Task>(exchange.Invoke(runtime, [provider, "code&exact=1", "https://tenant.example/callback", null]));
        await task;
        return JObject.FromObject(task.GetType().GetProperty("Result")!.GetValue(task)!);
    }

    private sealed class Factory(ProviderHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private sealed class ProviderHandler(
        string identityJson = "{\"errcode\":0,\"userid\":\"member-01\"}",
        string tokenJson = "{\"errcode\":0,\"access_token\":\"application-token&exact=1\"}") : HttpMessageHandler
    {
        public int RequestCount { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            RequestCount++;
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal("qyapi.weixin.qq.com", request.RequestUri!.Host);
            Assert.Equal("https", request.RequestUri.Scheme);
            var query = QueryHelpers.ParseQuery(request.RequestUri.Query);
            if (RequestCount == 1)
            {
                Assert.Equal("/cgi-bin/gettoken", request.RequestUri.AbsolutePath);
                Assert.Equal("application-secret&private", query["corpsecret"].ToString());
                Assert.True(query.ContainsKey("corpid"));
                Assert.False(query.ContainsKey("code"));
            }
            else
            {
                Assert.Equal("/cgi-bin/auth/getuserinfo", request.RequestUri.AbsolutePath);
                Assert.Equal("application-token&exact=1", query["access_token"].ToString());
                Assert.Equal("code&exact=1", query["code"].ToString());
                Assert.False(query.ContainsKey("corpsecret"));
            }
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(RequestCount == 1 ? tokenJson : identityJson)
            });
        }
    }
}
