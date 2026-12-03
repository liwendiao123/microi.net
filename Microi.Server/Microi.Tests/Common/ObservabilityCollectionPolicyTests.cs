using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class ObservabilityCollectionPolicyTests
{
    [Fact]
    public void MissingConfigurationCollectsEverythingAndKeepsLogsPermanently()
    {
        var policy = ObservabilityCollectionPolicy.ParseStored(null);
        Assert.Equal(0, policy.RetentionDays);
        Assert.Empty((JArray)policy.ToJson()["DisabledCollectors"]!);
        Assert.True(policy.Enabled("Requests"));
        Assert.True(policy.Enabled("DiskIo"));
    }

    [Fact]
    public void DisablingDiskDoesNotDisableNetworkOrChangeRetention()
    {
        var policy = ObservabilityCollectionPolicy.ParseStored("""{"DisabledCollectors":["DiskIo"],"RetentionDays":0}""");
        Assert.False(policy.Enabled("DiskIo"));
        Assert.True(policy.Enabled("NetworkInterfaces"));
        Assert.True(policy.Enabled("HttpTraffic"));
        Assert.Equal(0, policy.RetentionDays);
    }

    [Theory]
    [InlineData("""{"DisabledCollectors":["unrecognized"],"RetentionDays":30}""")]
    [InlineData("""{"DisabledCollectors":["DiskIo","DiskIo"],"RetentionDays":30}""")]
    [InlineData("""{"DisabledCollectors":[],"RetentionDays":0.9}""")]
    [InlineData("""{"DisabledCollectors":[],"RetentionDays":"30"}""")]
    [InlineData("""{"DisabledCollectors":[],"RetentionDays":-1}""")]
    public void InvalidPolicyCannotEnableDeletion(string stored)
    {
        Assert.Throws<ArgumentException>(() => ObservabilityCollectionPolicy.ParseStored(stored));
    }

    [Fact]
    public void GenericSaasFormCannotBypassRetentionConfirmation()
    {
        var param = new DiyTableRowParam { _RowModel = new JObject { ["observabilitypolicy"] = "unsafe", ["ClientName"] = "keep" } };
        Assert.True(TenantConfigurationSecurity.ProtectStableSigningKeyWrite(param, "sys_osclients"));
        Assert.Null(param._RowModel["observabilitypolicy"]);
        Assert.Equal("keep", param._RowModel["ClientName"]!.Value<string>());
        Assert.Contains("ObservabilityPolicy", param._NotSaveField);
    }
}
