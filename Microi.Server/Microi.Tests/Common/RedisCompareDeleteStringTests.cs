using System.Reflection;
using Microi.Cache;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class RedisCompareDeleteStringTests
{
    [Fact]
    public async Task ComparisonRejectsForeignTenantKeyBeforeConnectionLookup()
    {
        var previous = Environment.GetEnvironmentVariable("OsClient");
        try
        {
            Environment.SetEnvironmentVariable("OsClient", "cas-main");
            await Assert.ThrowsAsync<UnauthorizedAccessException>(() => new MicroiRedisManager().ExecuteAsync("cas-child",
                "CompareDeleteString", new JObject { ["Keys"] = new JArray("Microi:cas-main:protected"), ["ExpectedValue"] = "owner" }));
        }
        finally { Environment.SetEnvironmentVariable("OsClient", previous); }
    }

    [Theory]
    [InlineData(0)]
    [InlineData(2)]
    public async Task ComparisonNeverAcceptsZeroOrMultipleKeys(int count)
    {
        var keys = new JArray(Enumerable.Range(0, count).Select(index => "Microi:cas-child:" + index));
        await Assert.ThrowsAsync<ArgumentException>(() => new MicroiRedisManager().ExecuteAsync("cas-child",
            "CompareDeleteString", new JObject { ["Keys"] = keys, ["ExpectedValue"] = "owner" }));
    }

    [Theory]
    [InlineData("DeleteKeys")]
    [InlineData("SetTtl")]
    public void ExpectedValueCannotSilentlyFallBackToAnUnconditionalAction(string action)
    {
        using var tenant = V8TenantContext.Enter("cas-child", "platform-cache-manager");
        using var identity = V8TrustedExecutionContext.EnterForTenant(new JObject { ["Id"] = "admin", ["Level"] = 9999 }, "cas-child");
        var result = new V8Method().ManageCache(new JObject {
            ["Action"] = action, ["Keys"] = new JArray("Microi:cas-child:protected"), ["ExpectedValue"] = "old-owner",
        });
        Assert.Equal(0, result.Code);
        Assert.Contains("CompareDeleteString", result.Msg);
    }

    [Fact]
    public void AuditDoesNotExposeComparisonOwnerOrMutateOriginalRequest()
    {
        var request = new JObject { ["Action"] = "CompareDeleteString", ["ExpectedValue"] = "private-owner", ["Key"] = "key" };
        var method = typeof(V8Method).GetMethod("CreateCacheAuditData", BindingFlags.Static | BindingFlags.NonPublic)!;
        var audit = Assert.IsType<JObject>(method.Invoke(null, new object[] { request }));
        Assert.DoesNotContain("private-owner", audit.ToString());
        Assert.Equal("private-owner", request["ExpectedValue"]!.ToString());
    }

    [Theory]
    [InlineData(1)]
    [InlineData(9998)]
    public void OrdinaryTrustedUserCannotUseAtomicDeleteOrForgeAdminInBody(int level)
    {
        using var tenant = V8TenantContext.Enter("cas-child", "platform-cache-manager");
        using var identity = V8TrustedExecutionContext.EnterForTenant(new JObject { ["Id"] = "ordinary", ["Level"] = level }, "cas-child");
        var result = new V8Method().ManageCache(new JObject {
            ["Action"] = "CompareDeleteString", ["Keys"] = new JArray("Microi:cas-child:protected"), ["ExpectedValue"] = "owner",
            ["Level"] = 9999, ["_CurrentUser"] = new JObject { ["Id"] = "admin", ["Level"] = 9999 },
        });
        Assert.Equal(0, result.Code);
        Assert.Contains("超级管理员", result.Msg);
    }

    [Fact]
    public void AccessKeySessionCannotUseAtomicDeleteEvenAtAdministratorLevel()
    {
        using var tenant = V8TenantContext.Enter("cas-child", "platform-cache-manager");
        using var identity = V8TrustedExecutionContext.EnterForTenant(new JObject {
            ["Id"] = "access-key-user", ["Level"] = 9999, ["_AccessKeySession"] = true,
        }, "cas-child");
        var result = new V8Method().ManageCache(new JObject {
            ["Action"] = "CompareDeleteString", ["Keys"] = new JArray("Microi:cas-child:key"), ["ExpectedValue"] = "owner",
        });
        Assert.Equal(0, result.Code);
        Assert.Contains("访问密钥", result.Msg);
    }

    [Fact]
    public async Task MissingNonStringAmbiguousOrWrongActionComparisonFailsBeforeConnection()
    {
        foreach (var value in new JToken[] { JValue.CreateNull(), new JValue(123), new JObject(), new JArray() })
            await Assert.ThrowsAsync<ArgumentException>(() => new MicroiRedisManager().ExecuteAsync("cas-child",
                "CompareDeleteString", new JObject { ["Keys"] = new JArray("Microi:cas-child:key"), ["ExpectedValue"] = value }));
        await Assert.ThrowsAsync<ArgumentException>(() => new MicroiRedisManager().ExecuteAsync("cas-child",
            "CompareDeleteString", new JObject { ["Keys"] = new JArray("Microi:cas-child:key") }));
        await Assert.ThrowsAsync<ArgumentException>(() => new MicroiRedisManager().ExecuteAsync("cas-child",
            "CompareDeleteString", new JObject { ["Keys"] = new JArray("Microi:cas-child:key"),
                ["ExpectedValue"] = "one", ["expectedvalue"] = "two" }));
        await Assert.ThrowsAsync<ArgumentException>(() => new MicroiRedisManager().DeleteKeysAsync("cas-child",
            new RedisManagerDeleteRequest { Keys = new List<string> { "Microi:cas-child:key" }, ExpectedValue = "owner" }));
    }
}
