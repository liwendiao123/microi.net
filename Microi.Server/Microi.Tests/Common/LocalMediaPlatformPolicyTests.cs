using Microi.net;

namespace Microi.Tests.Common;

public class LocalMediaPlatformPolicyTests
{
    [Theory]
    [InlineData("mci_ai_gpu_slot", "Read")]
    [InlineData("mci_ai_gpu_slot", "List")]
    [InlineData("mci_ai_gpu_slot", "Add")]
    [InlineData("mci_ai_gpu_slot", "Edit")]
    [InlineData("mci_ai_gpu_slot", "Delete")]
    [InlineData("mci_ai_gpu_slot", "UptByWhere")]
    [InlineData("mci_ai_gpu_claim", "Read")]
    [InlineData("mci_ai_gpu_claim", "List")]
    [InlineData("mci_ai_gpu_claim", "Add")]
    [InlineData("mci_ai_gpu_claim", "Edit")]
    [InlineData("mci_ai_gpu_claim", "Delete")]
    [InlineData("mci_ai_gpu_claim", "UptByWhere")]
    [InlineData("mci_ai_gpu_claim", "DelByWhere")]
    [InlineData("mci_ai_local_media_receipt", "Read")]
    [InlineData("mci_ai_local_media_receipt", "List")]
    [InlineData("mci_ai_local_media_receipt", "Add")]
    [InlineData("mci_ai_local_media_receipt", "Edit")]
    [InlineData("mci_ai_local_media_receipt", "Delete")]
    [InlineData("mci_ai_local_media_receipt", "DelByWhere")]
    public void OrdinaryRoleCannotReceiveGenericAccessToNativeExecutionState(string table, string operation)
    {
        Assert.True(PlatformResourceSecurity.DeniesAnonymousAccess(table));
        Assert.True(PlatformResourceSecurity.RequiresPlatformAdministrator(table.ToUpperInvariant(), operation));
        Assert.False(PlatformResourceSecurity.CanGrantDirectTablePermission(table, "Read", 1));
        Assert.False(PlatformResourceSecurity.CanGrantDirectTablePermission(table, "Edit", 1));
    }
}
