using System.Net;
using Microsoft.AspNetCore.Http;
using Microi.net;

namespace Microi.Tests.Common;

public sealed class OfficialAiTrialTests
{
    [Fact]
    public void ClientCannotChangeQuotaIdentityThroughForwardingHeaders()
    {
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse("::ffff:203.0.113.7");
        context.Request.Headers["X-Forwarded-For"] = "198.51.100.9";
        context.Request.Headers["X-Real-IP"] = "198.51.100.10";
        Assert.Equal("203.0.113.7", SecurityGuardRuntimePolicy.GetConnectionIp(context));
        context.Connection.RemoteIpAddress = null;
        Assert.Equal("", SecurityGuardRuntimePolicy.GetConnectionIp(context));
    }

    [Fact]
    public void ProvisioningRetryKeepsItsRequestAndOtherInstallationsStaySeparate()
    {
        var original = OfficialAiTrialClient.CreateRequestId("installation-a", "example");
        Assert.Equal(original, OfficialAiTrialClient.CreateRequestId("installation-a", "example"));
        Assert.NotEqual(original, OfficialAiTrialClient.CreateRequestId("installation-b", "example"));
        Assert.NotEqual(original, OfficialAiTrialClient.CreateRequestId("installation-a", "example_dev"));
        Assert.Equal(64, original.Length);
        Assert.DoesNotContain("installation", original);
        Assert.Throws<ArgumentException>(() => OfficialAiTrialClient.CreateRequestId("", "example"));
    }
}
