using System.Reflection;
using Dos.Common;
using Microi.License;

namespace Microi.Tests.Common;

public sealed class LicenseRestoreRetryTests
{
    private static readonly MethodInfo Restore = typeof(MicroiLicense).Assembly
        .GetType("Microi.net.LicenseRestoreHostedService", true)!
        .GetMethod("RestoreWithRetryAsync", BindingFlags.Static | BindingFlags.NonPublic)!;

    private static DosResult Unavailable() => (DosResult)typeof(LicenseService)
        .GetMethod("IssuerUnavailable", BindingFlags.Static | BindingFlags.NonPublic)!
        .Invoke(null, new object[] { new HttpRequestException("test issuer unavailable") })!;

    [Fact]
    public async Task RestoredLicenseRecoversAfterTheIssuerReturns()
    {
        var attempts = 0;
        var delays = new List<TimeSpan>();
        var unavailable = Unavailable();
        await RunAsync(attempt =>
        {
            attempts = attempt;
            return attempt < 12 ? unavailable : new DosResult { Code = 1 };
        }, delays);

        Assert.Equal(12, attempts);
        Assert.Equal(new[] { 10d, 10, 10, 30, 60, 120, 240, 480, 900, 900, 900 },
            delays.Select(delay => delay.TotalSeconds));
    }

    [Fact]
    public async Task AuthoritativeDenialEndsTheDeferredRecovery()
    {
        var attempts = 0;
        var unavailable = Unavailable();
        await RunAsync(attempt =>
        {
            attempts = attempt;
            return attempt <= 4 ? unavailable : new DosResult { Code = 0, Msg = "此授权已失效" };
        }, new List<TimeSpan>());

        Assert.Equal(5, attempts);
    }

    [Fact]
    public async Task StoppingTheHostCancelsThePendingRetry()
    {
        using var stop = new CancellationTokenSource();
        var attempts = 0;
        Func<int, Task<DosResult>> restore = _ =>
        {
            attempts++;
            return Task.FromResult(Unavailable());
        };
        Func<TimeSpan, CancellationToken, Task> delay = (_, token) =>
        {
            stop.Cancel();
            return Task.FromCanceled(token);
        };

        await (Task)Restore.Invoke(null, new object[] { restore, delay, stop.Token })!;
        Assert.Equal(1, attempts);
    }

    private static Task RunAsync(Func<int, DosResult> restore, List<TimeSpan> delays)
    {
        Func<int, Task<DosResult>> step = attempt => Task.FromResult(restore(attempt));
        Func<TimeSpan, CancellationToken, Task> delay = (duration, _) =>
        {
            delays.Add(duration);
            return Task.CompletedTask;
        };
        return (Task)Restore.Invoke(null, new object[] { step, delay, TestContext.Current.CancellationToken })!;
    }
}
