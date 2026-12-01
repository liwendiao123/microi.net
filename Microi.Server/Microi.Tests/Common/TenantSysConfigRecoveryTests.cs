using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class TenantSysConfigRecoveryTests
{
    [Fact]
    public void ColdReadsPreserveTenantValuesAndEnableOnlyOneExistingRow()
    {
        using var fixture = new PasswordSqliteFixture();
        fixture.Run("UPDATE sys_config SET IsEnable=0, PwdShortestLength=23 WHERE Id='cfg'");
        fixture.Run("INSERT INTO sys_config(Id,IsEnable,IsDeleted) VALUES('other',0,0),('deleted',0,1)");
        var service = new TenantProvisioningService();
        for (var i = 0; i < 3; i++)
            Assert.Equal(1, service.RestoreMissingSysConfig(fixture.Db, fixture.Tenant, null,
                () => throw new Exception("Existing configuration must not read a template"), null).Code);
        Assert.Equal(1L, fixture.Run("SELECT COUNT(*) FROM sys_config WHERE IsEnable=1").Rows[0][0]);
        Assert.Equal(23L, fixture.Run("SELECT PwdShortestLength FROM sys_config WHERE Id='cfg' AND IsEnable=1").Rows[0][0]);
        Assert.Equal(3L, fixture.Run("SELECT COUNT(*) FROM sys_config").Rows[0][0]);
    }

    [Fact]
    public void TemplateFailureOrLeaseLossRollsBackAndLaterColdReadCanRecover()
    {
        using var fixture = new PasswordSqliteFixture();
        fixture.Run("DELETE FROM sys_config");
        fixture.Run("ALTER TABLE sys_config ADD COLUMN SysTitle TEXT");
        var service = new TenantProvisioningService();
        Assert.Throws<IOException>(() => service.RestoreMissingSysConfig(fixture.Db, fixture.Tenant, null,
            () => throw new IOException("primary unavailable"), null));
        var checks = 0;
        Assert.Throws<OperationCanceledException>(() => service.RestoreMissingSysConfig(fixture.Db, fixture.Tenant, null,
            () => null!, () => { if (++checks == 2) throw new OperationCanceledException("lease lost before commit"); }));
        Assert.Equal(0L, fixture.Run("SELECT COUNT(*) FROM sys_config").Rows[0][0]);
        Assert.Equal(1, service.RestoreMissingSysConfig(fixture.Db, fixture.Tenant, null,
            () => new JObject { ["SysTitle"] = "模板标题", ["PwdShortestLength"] = 17 }, null).Code);
        Assert.Equal(1L, fixture.Run("SELECT COUNT(*) FROM sys_config WHERE IsEnable=1 AND SysTitle='模板标题' AND PwdShortestLength IS NULL").Rows[0][0]);
    }

    [Fact]
    public void FailureReadingTenantPrimaryStopsBeforeTheTemplate()
    {
        using var fixture = new PasswordSqliteFixture();
        fixture.Run("DROP TABLE sys_config");
        var templateRead = false;
        Assert.ThrowsAny<Exception>(() => new TenantProvisioningService().RestoreMissingSysConfig(fixture.Db, fixture.Tenant, null,
            () => { templateRead = true; return null!; }, null));
        Assert.False(templateRead);
    }
}
