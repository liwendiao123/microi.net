using System.Net;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Microi.Panel;
using Microi.Panel.Panel;
using Microsoft.AspNetCore.Http;

namespace Microi.Tests.Panel;

public sealed class WorkloadHttpsTests
{
    [Fact]
    public void InstallerProvidesIndependentPortAndCanonicalOrigin()
    {
        var input = new PanelBootstrapPlan("/microi/panel", "https://panel.example.test:61890", 61890,
            PanelBootstrap.DefaultImage, "0.0.0.0", "https://192.0.2.18:61891");
        var result = PanelBootstrap.Build(input);
        var ports = JsonNode.Parse(result.Compose)!["services"]!["microi-panel"]!["ports"]!.AsArray();
        Assert.Equal(["0.0.0.0:61890:8443", "0.0.0.0:61891:8444"], ports.Select(port => port!.GetValue<string>()));
        Assert.Contains("OPS_WORKLOAD_HTTPS_URL=https://192.0.2.18:61891\n", result.Environment);
        Assert.Throws<OpsException>(() => PanelBootstrap.Build(input with { WorkloadHttpsUrl = "https://192.0.2.18:61890" }));
    }

    [Theory]
    [InlineData("http://127.0.0.1:61891")]
    [InlineData("https://example.test:61891")]
    [InlineData("https://192.0.2.18:61891/app")]
    [InlineData("https://192.0.2.18:443")]
    [InlineData("https://0.0.0.0:61891")]
    public void GatewayRejectsInvalidOrigins(string url) =>
        Assert.Throws<OpsException>(() => WorkloadHttpsListener.ParseOrigin(url));

    [Fact]
    public void CertificateUsesIpSanAndSurvivesRestart()
    {
        using var area = new PanelTestDirectory();
        var address = IPAddress.Parse("192.0.2.18");
        using var first = WorkloadHttpsListener.LoadCertificate(area.Root, address);
        using var next = WorkloadHttpsListener.LoadCertificate(area.Root, address);
        Assert.True(first.HasPrivateKey);
        Assert.True(next.MatchesHostname("192.0.2.18", allowCommonName: false));
        Assert.False(next.MatchesHostname("192.0.2.19", allowCommonName: false));
        Assert.Equal(first.GetCertHashString(HashAlgorithmName.SHA256), next.GetCertHashString(HashAlgorithmName.SHA256));
    }

    [Theory]
    [InlineData(8444, "https", "/workload-https/v1/tenant/demo/readyz", true)]
    [InlineData(8444, "http", "/workload-https/v1/tenant/demo/readyz", false)]
    [InlineData(8444, "https", "/java-workload/v1/tenant/demo/publish/1.0.0", false)]
    [InlineData(8444, "https", "/ops-api/session", false)]
    [InlineData(8443, "https", "/workload-https/v1/tenant/demo/readyz", false)]
    [InlineData(8443, "https", "/java-workload/v1/tenant/demo/status", true)]
    public void GatewayRoutesAndPanelManagementUseSeparateListeners(int port, string scheme, string route, bool expected)
    {
        var context = new DefaultHttpContext();
        context.Connection.LocalPort = port;
        context.Request.Scheme = scheme;
        context.Request.Path = route;
        Assert.Equal(expected, WorkloadHttpsListener.AcceptsRequest(context));
    }
}
