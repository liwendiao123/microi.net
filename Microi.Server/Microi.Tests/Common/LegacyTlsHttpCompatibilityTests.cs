using System.Net;
using System.Net.Http;
using System.Security.Authentication;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class LegacyTlsHttpCompatibilityTests
{
    private const string ConfiguredOrigins = "https://partner.example.test\nhttps://other.example.test:8443";

    [Theory]
    [InlineData("https://partner.example.test/api/token?mode=check", true)]
    [InlineData("https://PARTNER.example.test:443/api/data", true)]
    [InlineData("https://other.example.test:8443/api/token", true)]
    [InlineData("https://partner.example.test:8443/api/token", false)]
    [InlineData("https://other.example.test/api/token", false)]
    [InlineData("http://partner.example.test/api/token", false)]
    [InlineData("https://partner.example.test.evil.test/", false)]
    [InlineData("https://child.partner.example.test/", false)]
    [InlineData("https://partner.example.test./", false)]
    [InlineData("https://service@partner.example.test/api/token", false)]
    [InlineData("https://127.0.0.1/", false)]
    public void CompatibilityMatchesOnlyTheConfiguredHttpsOrigin(string url, bool expected)
    {
        Assert.Equal(expected, LegacyTlsHttpHandler.MatchesOrigin(new Uri(url), ConfiguredOrigins));
    }

    [Theory]
    [InlineData("*")]
    [InlineData("partner.example.test")]
    [InlineData("https://*.example.test")]
    [InlineData("https://partner.example.test/api")]
    [InlineData("https://partner.example.test?value=1")]
    [InlineData("http://partner.example.test")]
    public void InvalidConfigurationDoesNotBroadenCompatibility(string config)
    {
        Assert.False(LegacyTlsHttpHandler.MatchesOrigin(new Uri("https://partner.example.test/api/token"), config));
    }

    [Theory]
    [InlineData("https://previously-unlisted.example.test/api/token", true)]
    [InlineData("https://1.1.1.1/api/token", true)]
    [InlineData("http://previously-unlisted.example.test/api/token", false)]
    [InlineData("https://account@previously-unlisted.example.test/api/token", false)]
    public void EmptyConfigurationAllowsAnyEligibleHttpsOrigin(string url, bool expected)
    {
        Assert.Equal(expected, LegacyTlsHttpHandler.MatchesOrigin(new Uri(url), null));
        Assert.Equal(expected, LegacyTlsHttpHandler.MatchesOrigin(new Uri(url), " \n"));
    }

    [Fact]
    public void CompatibilityFollowsTheCurrentV8TenantAndItsCurrentConfiguration()
    {
        var selectedTenant = "legacy-tls-" + Guid.NewGuid().ToString("N");
        var otherTenant = "other-" + Guid.NewGuid().ToString("N");
        var url = new Uri("https://partner.example.test/api/data");
        var unlisted = new Uri("https://standalone.example.test/api/data");

        OsClientExtend.ClientList[selectedTenant] = new OsClientSecret
        {
            OsClient = selectedTenant,
            OsClientModel = new JObject { [LegacyTlsHttpHandler.OriginsField] = ConfiguredOrigins }
        };
        OsClientExtend.ClientList[otherTenant] = new OsClientSecret { OsClient = otherTenant, OsClientModel = new JObject() };

        try
        {
            Assert.False(LegacyTlsHttpHandler.AppliesTo(url));
            using (V8TenantContext.Enter(selectedTenant))
            {
                Assert.True(LegacyTlsHttpHandler.AppliesTo(url));
                Assert.False(LegacyTlsHttpHandler.AppliesTo(unlisted));
                using (V8TenantContext.Enter(otherTenant))
                    Assert.True(LegacyTlsHttpHandler.AppliesTo(unlisted));

                Assert.True(LegacyTlsHttpHandler.AppliesTo(url));
                OsClientExtend.ClientList[selectedTenant].OsClientModel.Remove(LegacyTlsHttpHandler.OriginsField);
                Assert.True(LegacyTlsHttpHandler.AppliesTo(unlisted));
            }
        }
        finally
        {
            OsClientExtend.ClientList.TryRemove(selectedTenant, out _);
            OsClientExtend.ClientList.TryRemove(otherTenant, out _);
        }
    }

    [Theory]
    [InlineData("1.1.1.1", true)]
    [InlineData("2606:4700:4700::1111", true)]
    [InlineData("127.0.0.1", false)]
    [InlineData("10.0.0.1", false)]
    [InlineData("169.254.169.254", false)]
    [InlineData("100.100.100.200", false)]
    [InlineData("::", false)]
    [InlineData("::ffff:127.0.0.1", false)]
    [InlineData("64:ff9b::a00:1", false)]
    [InlineData("2002:a00:1::1", false)]
    public void CompatibilityRequiresPublicAddresses(string address, bool expected)
    {
        Assert.Equal(expected, LegacyTlsHttpHandler.IsPublicAddress(IPAddress.Parse(address)));
    }

    [Theory]
    [InlineData(null, HttpRequestError.SecureConnectionError, "unsafe legacy renegotiation disabled", true)]
    [InlineData("https://partner.example.test", HttpRequestError.SecureConnectionError, "unsafe legacy renegotiation disabled", true)]
    [InlineData("https://other.example.test", HttpRequestError.SecureConnectionError, "unsafe legacy renegotiation disabled", false)]
    [InlineData(null, HttpRequestError.SecureConnectionError, "certificate verify failed", false)]
    [InlineData(null, HttpRequestError.ResponseEnded, "unsafe legacy renegotiation disabled", false)]
    public async Task FallbackRequiresTheEarlyHandshakeErrorAndTenantPolicy(
        string origins, HttpRequestError errorType, string reason, bool shouldFallback)
    {
        var tenant = "legacy-tls-dispatch-" + Guid.NewGuid().ToString("N");
        var model = new JObject();
        if (origins != null)
            model[LegacyTlsHttpHandler.OriginsField] = origins;
        OsClientExtend.ClientList[tenant] = new OsClientSecret { OsClient = tenant, OsClientModel = model };

        try
        {
            using var scope = V8TenantContext.Enter(tenant);
            var earlyFailure = new HttpRequestException(errorType, "HTTPS failed",
                new AuthenticationException("TLS handshake failed", new InvalidOperationException(reason)));
            var primary = new TestHandler((_, _) => Task.FromException<HttpResponseMessage>(earlyFailure));
            var fallback = new TestHandler(async (message, token) =>
            {
                Assert.Equal(HttpMethod.Post, message.Method);
                Assert.Equal("{}", await message.Content.ReadAsStringAsync(token));
                return new HttpResponseMessage(HttpStatusCode.OK);
            });
            using var client = new HttpClient(new LegacyTlsFallbackHandler(primary, fallback));
            using var request = new HttpRequestMessage(HttpMethod.Post, "https://partner.example.test/items")
            {
                Content = new StringContent("{}")
            };
            if (shouldFallback)
            {
                using var response = await client.SendAsync(request);
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            }
            else
            {
                Assert.Same(earlyFailure, await Assert.ThrowsAsync<HttpRequestException>(() => client.SendAsync(request)));
            }
            Assert.Equal(1, primary.Calls);
            Assert.Equal(shouldFallback ? 1 : 0, fallback.Calls);
        }
        finally
        {
            OsClientExtend.ClientList.TryRemove(tenant, out _);
        }
    }

    private sealed class TestHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send)
        : HttpMessageHandler
    {
        public int Calls { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            return send(request, cancellationToken);
        }
    }
}
