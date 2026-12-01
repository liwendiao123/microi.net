using Microi.net;

namespace Microi.Tests.Common;

public class BackgroundTaskClaimCooldownTests
{
    [Fact]
    public void Host_pool_ownership_uses_registered_sessions_without_opening_a_database()
    {
        var db = new Dos.ORM.DbSession(Dos.ORM.DatabaseType.SqlServer,
            "Server=localhost;Database=fixture;User Id=test;Password=fixture-secret");
        var registrations = new[] {
            new OsClientSecret { OsClient = "A", Db = db, DbRead = db },
            new OsClientSecret { OsClient = "B", DataBases = new() { new OsClientDataBase { Db = db } } }
        };
        Assert.Equal("A/Write,A/Read,B/ExtensionWrite", MicroiEngine.DescribeConnectionPoolOwners(db.Db.ConnectionPoolId, registrations));
        Assert.Equal("Unregistered", MicroiEngine.DescribeConnectionPoolOwners("unrelated", registrations));
    }
    [Fact]
    public void Failed_claim_keeps_healthy_tenants_and_rotated_pools_runnable()
    {
        var tenant = Guid.NewGuid().ToString("N");
        var now = DateTime.UtcNow;
        Assert.True(BackgroundTaskStore.DeferClaim(tenant, "old", "DatabaseCredentialsRejected", now));
        Assert.True(BackgroundTaskStore.IsClaimDeferred(tenant, "old", now.AddSeconds(1)));
        Assert.False(BackgroundTaskStore.IsClaimDeferred(tenant + "-healthy", "old", now));
        Assert.False(BackgroundTaskStore.IsClaimDeferred(tenant, "changed", now));
        Assert.False(BackgroundTaskStore.IsClaimDeferred(tenant, "old", now.AddSeconds(31)));
        Assert.False(BackgroundTaskStore.DeferClaim(tenant, "old", "DatabaseCredentialsRejected", now.AddSeconds(31)));
        Assert.True(BackgroundTaskStore.DeferClaim(tenant, "old", "DatabaseCommandFailed", now.AddSeconds(62)));
    }
}
