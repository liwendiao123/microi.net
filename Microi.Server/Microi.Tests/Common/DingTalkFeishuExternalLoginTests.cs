using System.Net;
using System.Reflection;
using Microi.net;
using Microsoft.AspNetCore.WebUtilities;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class DingTalkFeishuExternalLoginTests
{
    private const string Callback = "https://api.example.test/gateway/api/ExternalLogin/Callback?OsClient=tenant";
    private const string TestCode = "fixture-code&exact";
    private const string TestSecret = "fixture-server-secret";
    private const string TestToken = "fixture-user-token";
    private const string OpenId = "open-Abc";
    private static readonly string Verifier = SsoSecurity.CreatePkceVerifier();

    private static IReadOnlyList<ExternalLoginProviderOptions> Catalog(
        JObject config, Dictionary<string, TenantSystemSettingValue>? secrets = null,
        bool includeDisabledByTenant = false)
    {
        var resolve = typeof(ExternalLoginProviderCatalog).GetMethod("ResolveConfigured", BindingFlags.NonPublic | BindingFlags.Static)!;
        return Assert.IsAssignableFrom<IReadOnlyList<ExternalLoginProviderOptions>>(
            resolve.Invoke(null, [config, secrets ?? new(), new JObject(), false, includeDisabledByTenant]));
    }

    [Theory]
    [InlineData("DingTalk", "DingTalkAppKey")]
    [InlineData("Feishu", "FeishuAppId")]
    public void Configuration_IsTenantScopedAndRequiresProtectedSecret(string key, string appField)
    {
        Assert.False(Catalog(new JObject()).Single(item => item.Key == key).Enabled);
        var config = new JObject { [key + "LoginEnabled"] = 1, [appField] = "app_123" };
        var rejected = Catalog(config, new()
        {
            ["Login." + key + ".ClientSecret"] = new() { Value = TestSecret, IsEnabled = true }
        }).Single(item => item.Key == key);
        Assert.True(rejected.Enabled);
        Assert.Equal("app_123", rejected.ClientId);
        Assert.False(rejected.Configured);
        rejected.ClientSecret = TestSecret;
        Assert.True(rejected.Configured);
        rejected.ClientId = "app_123\n";
        Assert.False(rejected.Configured);
        config["ExternalLoginEnabled"] = 0;
        Assert.Empty(Catalog(config));
        Assert.Contains(Catalog(config, includeDisabledByTenant: true), item => item.Key == key);
    }

    [Theory]
    [InlineData("DingTalk", "login.dingtalk.com", "/oauth2/auth", "openid", false)]
    [InlineData("Feishu", "accounts.feishu.cn", "/open-apis/authen/v1/authorize", "contact:user.base:readonly", true)]
    public void Authorize_UsesFixedEndpointAndProviderParameters(
        string key, string host, string path, string scope, bool pkce)
    {
        var provider = Provider(key);
        var url = Assert.IsType<string>(InvokeStatic("BuildProviderAuthorizeUrl", provider, Callback, "state&exact", Verifier, null));
        var uri = new Uri(url);
        var query = QueryHelpers.ParseQuery(uri.Query);
        Assert.Equal("https", uri.Scheme);
        Assert.Equal(host, uri.Host);
        Assert.Equal(path, uri.AbsolutePath);
        Assert.Equal("code", query["response_type"].ToString());
        Assert.Equal("consent", query["prompt"].ToString());
        Assert.Equal(scope, query["scope"].ToString());
        Assert.Equal(Callback, query["redirect_uri"].ToString());
        Assert.Equal("state&exact", query["state"].ToString());
        Assert.DoesNotContain(TestSecret, url);
        Assert.DoesNotContain(Verifier, url);
        Assert.False(query.ContainsKey("nonce"));
        Assert.Equal(pkce, query.ContainsKey("code_challenge"));
        if (pkce)
        {
            Assert.Equal(SsoSecurity.CreatePkceChallenge(Verifier), query["code_challenge"].ToString());
            Assert.Equal("S256", query["code_challenge_method"].ToString());
        }
    }

    [Theory]
    [InlineData("DingTalk", "authCode", "code")]
    [InlineData("Feishu", "code", "authCode")]
    public void Callback_UsesProviderCodeAndRejectsDenial(string key, string field, string otherProviderField)
    {
        var query = new JObject { ["Provider"] = key, [field] = TestCode };
        Assert.Equal(TestCode, InvokeStatic("ReadCallbackCode", query));
        query["error"] = "access_denied";
        Assert.Null(InvokeStatic("ReadCallbackCode", query));
        query.Remove("error");
        query.Remove(field);
        query[otherProviderField] = TestCode;
        Assert.Null(InvokeStatic("ReadCallbackCode", query));
    }

    [Theory]
    [InlineData("DingTalk")]
    [InlineData("Feishu")]
    public async Task Exchange_UsesProviderContractAndAnExactApplicationScopedSubject(string key)
    {
        var provider = Provider(key);
        var handler = new ProviderHandler(provider);
        var profile = await Exchange(provider, handler);
        Assert.Equal(2, handler.Calls);
        var subject = profile.Value<string>("Subject");
        Assert.Matches("^[0-9A-F]{64}$", subject!);
        Assert.Equal("同名用户", profile.Value<string>("DisplayName"));
        Assert.Null(profile.Value<string>("Email"));
        Assert.DoesNotContain(TestToken, profile.ToString());

        // 常见不区分大小写的数据库排序规则仍必须区分这两个供应商标识。
        var differentCase = await Exchange(provider, new ProviderHandler(provider, openId: OpenId.ToLowerInvariant()));
        Assert.NotEqual(subject, differentCase.Value<string>("Subject"));
        var otherApp = Provider(key, "other_app");
        var differentApp = await Exchange(otherApp, new ProviderHandler(otherApp));
        Assert.NotEqual(subject, differentApp.Value<string>("Subject"));
        var ticket = new JObject { ["ClientId"] = provider.ClientId };
        Assert.Equal(true, InvokeStatic("IsProviderTicketValid", provider, ticket));
        Assert.Equal(false, InvokeStatic("IsProviderTicketValid", otherApp, ticket));
        provider.Enabled = false;
        Assert.Equal(false, InvokeStatic("IsProviderTicketValid", provider, ticket));
    }

    [Theory]
    [InlineData("DingTalk", "{\"code\":\"Denied\",\"accessToken\":\"unexpected\"}", 1)]
    [InlineData("Feishu", "{\"error\":\"invalid_grant\",\"token_type\":\"Bearer\",\"access_token\":\"unexpected\"}", 1)]
    [InlineData("DingTalk", "{\"unionId\":\"only-union-id\",\"nick\":\"name\"}", 2)]
    [InlineData("Feishu", "{\"code\":1,\"data\":{\"open_id\":\"ignored\"}}", 2)]
    [InlineData("Feishu", "{\"code\":0,\"data\":{\"open_id\":123}}", 2)]
    public async Task Exchange_RejectsProviderFailureAndMissingStableIdentity(string key, string json, int calls)
    {
        var provider = Provider(key);
        var handler = calls == 1 ? new ProviderHandler(provider, tokenJson: json) : new ProviderHandler(provider, profileJson: json);
        await Assert.ThrowsAsync<InvalidOperationException>(() => Exchange(provider, handler));
        Assert.Equal(calls, handler.Calls);
    }

    private static ExternalLoginProviderOptions Provider(string key, string clientId = "app_123")
    {
        var provider = Catalog(new JObject()).Single(item => item.Key == key);
        provider.ClientId = clientId;
        provider.ClientSecret = TestSecret;
        provider.Enabled = true;
        return provider;
    }

    private static object? InvokeStatic(string name, params object?[] arguments) =>
        typeof(ExternalLoginRuntime).GetMethod(name, BindingFlags.Static | BindingFlags.NonPublic)!.Invoke(null, arguments);

    private static async Task<JObject> Exchange(ExternalLoginProviderOptions provider, ProviderHandler handler)
    {
        var runtime = new ExternalLoginRuntime(new ClientFactory(handler));
        var method = typeof(ExternalLoginRuntime).GetMethod("ExchangeProfileAsync", BindingFlags.NonPublic | BindingFlags.Instance)!;
        var task = Assert.IsAssignableFrom<Task>(method.Invoke(runtime, [provider, TestCode, Callback, Verifier]));
        await task;
        return JObject.FromObject(task.GetType().GetProperty("Result")!.GetValue(task)!);
    }

    private sealed class ClientFactory(ProviderHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name)
        {
            Assert.Equal("Microi.ExternalLogin.FixedProvider", name);
            return new HttpClient(handler, disposeHandler: false);
        }
    }

    private sealed class ProviderHandler(ExternalLoginProviderOptions provider, string openId = OpenId,
        string? tokenJson = null, string? profileJson = null) : HttpMessageHandler
    {
        public int Calls { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            var dingtalk = provider.Key == "DingTalk";
            Assert.Equal("https", request.RequestUri!.Scheme);
            Assert.Empty(request.RequestUri.Query);
            if (Calls == 1)
            {
                Assert.Equal(HttpMethod.Post, request.Method);
                Assert.Equal(new Uri(dingtalk ? "https://api.dingtalk.com/v1.0/oauth2/userAccessToken"
                    : "https://accounts.feishu.cn/oauth/v3/token"), request.RequestUri);
                var body = await request.Content!.ReadAsStringAsync(cancellationToken);
                if (dingtalk)
                {
                    Assert.Equal("application/json", request.Content.Headers.ContentType!.MediaType);
                    var parsed = JObject.Parse(body);
                    Assert.Equal(provider.ClientId, parsed.Value<string>("clientId"));
                    Assert.Equal(TestSecret, parsed.Value<string>("clientSecret"));
                    Assert.Equal(TestCode, parsed.Value<string>("code"));
                    Assert.Equal("authorization_code", parsed.Value<string>("grantType"));
                }
                else
                {
                    Assert.Equal("application/x-www-form-urlencoded", request.Content.Headers.ContentType!.MediaType);
                    var parsed = QueryHelpers.ParseQuery(body);
                    Assert.Equal(provider.ClientId, parsed["client_id"].ToString());
                    Assert.Equal(TestSecret, parsed["client_secret"].ToString());
                    Assert.Equal(Verifier, parsed["code_verifier"].ToString());
                    Assert.Equal(Callback, parsed["redirect_uri"].ToString());
                    Assert.Equal(TestCode, parsed["code"].ToString());
                    Assert.Equal("authorization_code", parsed["grant_type"].ToString());
                }
                return Response(tokenJson ?? (dingtalk ? $$"""{"accessToken":"{{TestToken}}"}"""
                    : $$"""{"token_type":"Bearer","access_token":"{{TestToken}}"}"""));
            }

            Assert.Equal(2, Calls);
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal(new Uri(dingtalk ? "https://api.dingtalk.com/v1.0/contact/users/me"
                : "https://open.feishu.cn/open-apis/authen/v1/user_info"), request.RequestUri);
            if (dingtalk)
                Assert.Equal(TestToken, Assert.Single(request.Headers.GetValues("x-acs-dingtalk-access-token")));
            else
                Assert.Equal("Bearer " + TestToken, request.Headers.Authorization!.ToString());
            return Response(profileJson ?? (dingtalk ? $$"""{"openId":"{{openId}}","nick":"同名用户"}"""
                : $$$"""{"code":0,"data":{"open_id":"{{{openId}}}","name":"同名用户","email":"ignored@example.test"}}"""));
        }

        private static HttpResponseMessage Response(string json) => new(HttpStatusCode.OK) { Content = new StringContent(json) };
    }
}
