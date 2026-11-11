using System.Collections.Concurrent;
using Microi.net;

namespace Dos.Common.Tests;

public sealed class CaptchaConsumptionSecurityTests
{
    private const string Id = "tenant:Captcha:01ARZ3NDEKTSV4RRFFQ69G5FAV";

    [Fact]
    public async Task ConcurrentConsumption_OnlyOneCallerReachesProvider()
    {
        var used = new ConcurrentDictionary<string, byte>();
        var validations = 0;
        var results = await Task.WhenAll(Enumerable.Range(0, 30).Select(_ => Task.Run(() =>
            CaptchaConsumptionSecurity.ValidateAndConsume("tenant", Id, "42",
                id => used.TryAdd(id, 0), (_, _, _) => { Interlocked.Increment(ref validations); return true; }))));
        Assert.Single(results.Where(x => x));
        Assert.Equal(1, validations);
    }

    [Theory]
    [InlineData("other:Captcha:01ARZ3NDEKTSV4RRFFQ69G5FAV")]
    [InlineData("tenant:Captcha:../../admin")]
    [InlineData("tenant:Captcha:01ARZ3NDEKTSV4RRFFQ69G5FAV:extra")]
    [InlineData("tenant:Captcha:01ARZ3NDEKTSV4RRFFQ69G5FAI")]
    public void CrossTenantAndMalformedId_NeverConsumeOrValidate(string id)
    {
        var claims = 0;
        Assert.False(CaptchaConsumptionSecurity.ValidateAndConsume("tenant", id, "42",
            _ => { claims++; return true; }, (_, _, _) => true));
        Assert.Equal(0, claims);
    }

    [Fact]
    public void WrongAnswer_StillConsumesOneAttempt()
    {
        var used = new HashSet<string>();
        Assert.False(CaptchaConsumptionSecurity.ValidateAndConsume("tenant", Id, "wrong", used.Add, (_, _, _) => false));
        Assert.False(CaptchaConsumptionSecurity.ValidateAndConsume("tenant", Id, "42", used.Add, (_, _, _) => true));
    }

    [Fact]
    public void ClaimFailure_NeverCallsProvider()
    {
        var called = false;
        Assert.False(CaptchaConsumptionSecurity.ValidateAndConsume("tenant", Id, "42",
            _ => throw new IOException("offline"), (_, _, _) => { called = true; return true; }));
        Assert.False(called);
    }

    [Fact]
    public void ProviderFailure_FailsClosed()
    {
        Assert.False(CaptchaConsumptionSecurity.ValidateAndConsume("tenant", Id, "42", _ => true,
            (_, _, _) => throw new IOException("offline")));
    }

    [Fact]
    public void EmptyAndOversizedValues_NeverClaim()
    {
        foreach (var value in new[] { "", " ", new string('a', 33) })
        {
            var claims = 0;
            Assert.False(CaptchaConsumptionSecurity.ValidateAndConsume("tenant", Id, value,
                _ => { claims++; return true; }, (_, _, _) => true));
            Assert.Equal(0, claims);
        }
    }
}
