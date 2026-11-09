using Microi.net;

namespace Microi.Tests.Common;

public sealed class OsClientInitializationGuardTests
{
    [Theory]
    [InlineData("OceanBase")]
    [InlineData("oceanbase-mysql")]
    [InlineData("OceanBaseMySql")]
    public void TenantDatabaseAliasesUseTheSamePlatformResolver(string name)
    {
        Assert.Equal(Dos.ORM.DatabaseType.MySql, DiyCommon.GetDbInfo(name).DbType);
        Assert.Equal("MySql", Dos.ORM.DatabaseTypeCompatibility.NormalizeConfigurationName(name));
        Assert.Throws<NotSupportedException>(() => DiyCommon.GetDbInfo("OceanBase-Oracle"));
    }

    [Fact]
    public void CacheInitializationRecursionGuardIsThreadLocal()
    {
        var original = OsClientExtend._isCacheInitializing;
        try
        {
            OsClientExtend._isCacheInitializing = true;
            var otherThreadValue = true;
            var thread = new Thread(() =>
            {
                otherThreadValue = OsClientExtend._isCacheInitializing;
            });

            thread.Start();
            thread.Join();

            Assert.True(OsClientExtend._isCacheInitializing);
            Assert.False(otherThreadValue);
        }
        finally
        {
            OsClientExtend._isCacheInitializing = original;
        }
    }
}
