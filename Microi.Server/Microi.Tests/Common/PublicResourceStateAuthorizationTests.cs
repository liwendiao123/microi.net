using Microi.net;
using Xunit;

namespace Microi.Tests.Common;

/// <summary>Actual native platform policy prevents ordinary CRUD from replaying signed offload state.</summary>
public sealed class PublicResourceStateAuthorizationTests
{
    private const string Table = "mci_file_offload_state";

    [Fact]
    public void EveryGenericReadWriteAndBulkOperationRequiresPlatformAdministrator()
    {
        foreach (var operation in new[] { "Read", "List", "Add", "Edit", "Delete",
                     "EditByWhere", "DeleteByWhere", "Import", "Export" })
            Assert.True(PlatformResourceSecurity.RequiresPlatformAdministrator(Table, operation));
        Assert.True(PlatformResourceSecurity.IsProtectedTable(Table));
        Assert.False(PlatformResourceSecurity.IsReadOnlyTable(Table));
        Assert.False(PlatformResourceSecurity.IsRoleManagedTable(Table));
    }

    [Fact]
    public void OrdinaryRolesCannotReceiveDirectGrantsEvenWhenExplicitlyRequested()
    {
        foreach (var level in new[] { 0, 1, DiyCommon.MaxRoleLevel - 1 })
        foreach (var permission in new[] { "Read", "Add", "Edit", "Del" })
            Assert.False(PlatformResourceSecurity.CanGrantDirectTablePermission(Table, permission, level));
        // The established platform-administrator maintenance boundary is preserved.
        Assert.True(PlatformResourceSecurity.CanGrantDirectTablePermission(Table, "Read", DiyCommon.MaxRoleLevel));
        Assert.True(PlatformResourceSecurity.CanGrantDirectTablePermission(Table, "Edit", DiyCommon.MaxRoleLevel));
    }

    [Fact]
    public void AnonymousAndCaseVariantsAreDeniedAndPolicyCatalogAdvertisesNoOrdinaryPermissions()
    {
        foreach (var name in new[] { Table, "MCI_FILE_OFFLOAD_STATE", " mci_file_offload_state " })
        {
            Assert.True(PlatformResourceSecurity.DeniesAnonymousAccess(name));
            Assert.True(PlatformResourceSecurity.RequiresPlatformAdministrator(name, "Read"));
        }
        var policy = Assert.Single(PlatformResourceSecurity.DirectTableGrantPolicies, row => row.TableName == Table);
        Assert.Equal(PlatformResourceSecurity.AdministratorOnlyMode, policy.Mode);
        Assert.Empty(policy.AllowedPermissions);
        Assert.Single(PlatformResourceSecurity.ProtectedTableNames, name => name == Table);
    }

    [Fact]
    public void ExactNativeTableProtectionDoesNotExpandToOtherFileOrBusinessTables()
    {
        foreach (var table in new[] { "mci_file_offload_state_notes", "mci_file_resource", "mci_customer_document", "diy_order" })
        {
            Assert.False(PlatformResourceSecurity.IsProtectedTable(table));
            Assert.False(PlatformResourceSecurity.RequiresPlatformAdministrator(table, "Edit"));
            Assert.True(PlatformResourceSecurity.CanGrantDirectTablePermission(table, "Read", 1));
        }
    }
}
