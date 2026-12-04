using Microi.Panel;
using Microi.Panel.Panel;

namespace Microi.Panel.Tests;

public class TenantFrontendIngressTests
{
    [Fact]
    public void AppendsTenantAliasToEnrolledSiteAndKeepsItsCustomFrontendPort()
    {
        var config = Fixture();
        var ports = new Dictionary<string, int> { ["http"] = 8088, ["https"] = 8443 };
        var alias = new TenantFrontendIngressRequest("new_tenant", "192.168.1.10:8088");

        Assert.True(TenantFrontendIngress.AttachAlias(config, "frontend", alias, "https://api.example.test", ports));
        Assert.False(TenantFrontendIngress.AttachAlias(config, "frontend", alias, "https://api.example.test", ports));
        var rendered = NginxConfig.Render(config, "candidate", new Dictionary<string, PanelCertificate>());
        Assert.Contains("server_name portal.example.test 192.168.1.10;", rendered);
        Assert.Contains("proxy_pass http://web:61723;", rendered);
        Assert.Contains("\"192.168.1.10|/|\" \"ApiBase=https%3A%2F%2Fapi.example.test&OsClient=new_tenant\";", rendered);
    }

    [Theory]
    [InlineData("https://tenant.example.test:8443", "证书")]
    [InlineData("http://tenant.example.test:8089", "端口")]
    [InlineData("http://tenant.example.test:8088/admin", "路径")]
    [InlineData("http://admin@tenant.example.test:8088", "账号")]
    [InlineData("http://existing.example.test:8088", "已被")]
    public void RejectsUnenrolledAddressesAndExistingSites(string address, string reason)
    {
        var config = Fixture();
        config.Sites.Add(new NginxSite { Id = "existing", Domains = ["existing.example.test"] });
        var alias = new TenantFrontendIngressRequest("new_tenant", address);
        var ports = new Dictionary<string, int> { ["http"] = 8088, ["https"] = 8443 };
        var error = Assert.Throws<OpsException>(() =>
            TenantFrontendIngress.AttachAlias(config, "frontend", alias, "https://api.example.test", ports));
        Assert.Contains(reason, error.Message);
        Assert.Empty(config.Sites[0].TenantLaunches);
    }

    private static NginxConfiguration Fixture() => new()
    {
        Sites = [new NginxSite
        {
            Id = "frontend", Domains = ["portal.example.test"],
            Routes = [new NginxRoute { Prefix = "/", Upstream = "http://web:61723" }]
        }]
    };
}
