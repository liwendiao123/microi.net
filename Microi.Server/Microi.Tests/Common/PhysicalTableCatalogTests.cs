using Microi.net;

namespace Microi.Tests.Common;

public sealed class PhysicalTableCatalogTests
{
    [Fact]
    public void SameNameIsLoadedOnlyInItsOwnDatabaseAndDeletedFormsDoNotOccupyIt()
    {
        var forms = new[]
        {
            new DiyTable { Id = "main", Name = "orders", DataBaseId = null },
            new DiyTable { Id = "extension", Name = "ORDERS", DataBaseId = "db-one" },
            new DiyTable { Id = "deleted", Name = "customers", DataBaseId = "db-one", IsDeleted = 1 }
        };
        var main = Assert.Single(PhysicalTableCatalog.Project(new[] { "orders" }, forms, ""));
        Assert.True(main.IsLoaded);
        Assert.Equal("main", main.FormId);
        var extension = PhysicalTableCatalog.Project(new[] { "orders", "customers" }, forms, "DB-ONE");
        Assert.Equal(2, extension.Count);
        Assert.Equal("extension", extension.Single(table => table.Name == "orders").FormId);
        Assert.False(extension.Single(table => table.Name == "customers").IsLoaded);
        Assert.False(Assert.Single(PhysicalTableCatalog.Project(new[] { "orders" }, forms, "db-two")).IsLoaded);
    }

    [Fact]
    public void EmptyDatabaseAliasesAreEquivalentAndPhysicalNamesArePreserved()
    {
        var rows = PhysicalTableCatalog.Project(new[] { "SalesOrder", "salesorder", "", "  ", "Customer" },
            new[] { new DiyTable { Id = "legacy", Name = "salesorder", DataBaseId = " " } }, null);
        Assert.Equal(new[] { "Customer", "SalesOrder" }, rows.Select(row => row.Name));
        Assert.Equal("legacy", rows[1].FormId);
    }

    [Fact]
    public void AmbiguousFormsFailRatherThanSelectingAnArbitraryMetadataRecord()
    {
        var forms = new[]
        {
            new DiyTable { Id = "first", Name = "orders", DataBaseId = "db-one" },
            new DiyTable { Id = "second", Name = "ORDERS", DataBaseId = "DB-ONE" }
        };
        Assert.Throws<InvalidOperationException>(() => PhysicalTableCatalog.Project(new[] { "orders" }, forms, "db-one"));
        Assert.False(Assert.Single(PhysicalTableCatalog.Project(new[] { "orders" }, forms, "db-two")).IsLoaded);
    }
}
