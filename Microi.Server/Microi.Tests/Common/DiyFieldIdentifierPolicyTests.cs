using Microi.net;

namespace Dos.Common.Tests;

public sealed class DiyFieldIdentifierPolicyTests
{
    [Theory]
    [InlineData("mysql")]
    [InlineData("MYSQL")]
    [InlineData("mysql5.7")]
    [InlineData("mysql8")]
    public void VerifiedMySqlAliasesSupportOfficial31AndMaximum64WithoutMetadataWidening(string provider)
    {
        Assert.Equal(64, DiyFieldIdentifierPolicy.MaximumLengthForTarget(provider));
        Assert.True(DiyFieldIdentifierPolicy.IsValidForTarget("ApiEngineStreamHeartbeatSeconds", provider));
        Assert.True(DiyFieldIdentifierPolicy.IsValidForTarget(new string('a', 64), provider));
        Assert.False(DiyFieldIdentifierPolicy.IsValidForTarget(new string('a', 65), provider));
    }
    [Theory]
    [InlineData("oracle")]
    [InlineData("oracle11g")]
    [InlineData("oracle19c")]
    [InlineData("sqlserver")]
    [InlineData("postgresql")]
    [InlineData("kingbase")]
    [InlineData("dm8")]
    [InlineData("oceanbase")]
    [InlineData("oceanbase-mysql")]
    [InlineData("oceanbasemysql")]
    public void ExternalTargetAndCompatibleProvidersKeepExistingThirtyCharacterBoundary(string resolvedTarget)
    {
        // A MySQL primary does not determine the length for a table bound to this external target.
        Assert.True(DiyFieldIdentifierPolicy.IsValidForTarget(new string('a', 30), resolvedTarget));
        Assert.Equal(30, DiyFieldIdentifierPolicy.MaximumLengthForTarget(resolvedTarget));
        Assert.False(DiyFieldIdentifierPolicy.IsValidForTarget("ApiEngineStreamHeartbeatSeconds", resolvedTarget));
    }
    [Theory]
    [InlineData("unknown")]
    [InlineData("")]
    [InlineData(null)]
    public void UnknownDatabaseNeverFallsBackToMySql(string provider)
        => Assert.ThrowsAny<Exception>(() => DiyFieldIdentifierPolicy.MaximumLengthForTarget(provider));
    [Theory]
    [InlineData("1invalid")]
    [InlineData("semi;drop")]
    [InlineData("space name")]
    [InlineData("schema.column")]
    [InlineData("字段")]
    [InlineData("dash-name")]
    public void AbsoluteCheckNeverLoosensExistingDdlIdentifierSafety(string name)
    {
        Assert.False(DiyFieldIdentifierPolicy.IsValidAbsoluteName(name));
        Assert.False(DiyFieldIdentifierPolicy.IsValidForTarget(name, "mysql8"));
    }
    [Fact]
    public void EmptyKeepsAutomaticNamingAndAbsoluteCapIsCheckedBeforeDatabaseWork()
    {
        Assert.True(DiyFieldIdentifierPolicy.IsValidAbsoluteName(null));
        Assert.True(DiyFieldIdentifierPolicy.IsValidAbsoluteName(""));
        Assert.False(DiyFieldIdentifierPolicy.IsValidAbsoluteName(new string('a', 65)));
    }
}
