using System.Reflection;
using Microi.net;

namespace Microi.Tests.Common;

public sealed class ApplicationAssetRecoveryWorkerTests
{
    private static ApplicationAssetAliasReconciliationWorkerService Worker(
        Func<CancellationToken, Task> recover, Func<CancellationToken, Task> legacy,
        Func<CancellationToken, Task> installed, TimeSpan? initialDelay = null)
        => (ApplicationAssetAliasReconciliationWorkerService)Activator.CreateInstance(
            typeof(ApplicationAssetAliasReconciliationWorkerService),
            BindingFlags.NonPublic | BindingFlags.Instance, null,
            new object[] { recover, legacy, installed, initialDelay ?? TimeSpan.Zero,
                TimeSpan.FromMilliseconds(10) }, null)!;

    private static TaskCompletionSource Signal()
        => new(TaskCreationOptions.RunContinuationsAsynchronously);

    [Fact]
    public async Task SlowLegacyStorageCannotStarveV3Verification()
    {
        var legacyStarted = Signal();
        var secondV3 = Signal();
        var v3Calls = 0;
        var legacyCalls = 0;
        using var worker = Worker(_ =>
        {
            if (Interlocked.Increment(ref v3Calls) >= 2) secondV3.TrySetResult();
            return Task.CompletedTask;
        }, async token =>
        {
            Interlocked.Increment(ref legacyCalls);
            legacyStarted.TrySetResult();
            await Task.Delay(Timeout.Infinite, token);
        }, token => Task.Delay(Timeout.Infinite, token));

        await worker.StartAsync(CancellationToken.None);
        try
        {
            await legacyStarted.Task.WaitAsync(TimeSpan.FromSeconds(5));
            await secondV3.Task.WaitAsync(TimeSpan.FromSeconds(5));
            Assert.Equal(1, Volatile.Read(ref legacyCalls));
        }
        finally { await worker.StopAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(5)); }
    }

    [Fact]
    public async Task SlowV3DoesNotPreventEitherLegacyLoopFromAdvancing()
    {
        var secondLegacy = Signal();
        var secondInstalled = Signal();
        var legacyCalls = 0;
        var installedCalls = 0;
        using var worker = Worker(token => Task.Delay(Timeout.Infinite, token), _ =>
        {
            if (Interlocked.Increment(ref legacyCalls) >= 2) secondLegacy.TrySetResult();
            return Task.CompletedTask;
        }, _ =>
        {
            if (Interlocked.Increment(ref installedCalls) >= 2) secondInstalled.TrySetResult();
            return Task.CompletedTask;
        });

        await worker.StartAsync(CancellationToken.None);
        try { await Task.WhenAll(secondLegacy.Task, secondInstalled.Task).WaitAsync(TimeSpan.FromSeconds(5)); }
        finally { await worker.StopAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(5)); }
    }

    [Fact]
    public async Task FailedPassRetriesAndCannotTerminateOtherLoops()
    {
        var recovered = Signal();
        var legacyRan = Signal();
        var installedRan = Signal();
        var attempts = 0;
        using var worker = Worker(_ =>
        {
            if (Interlocked.Increment(ref attempts) == 1) throw new InvalidOperationException("fixture failure");
            recovered.TrySetResult();
            return Task.CompletedTask;
        }, _ => { legacyRan.TrySetResult(); return Task.CompletedTask; },
           _ => { installedRan.TrySetResult(); return Task.CompletedTask; });

        await worker.StartAsync(CancellationToken.None);
        try { await Task.WhenAll(recovered.Task, legacyRan.Task, installedRan.Task).WaitAsync(TimeSpan.FromSeconds(5)); }
        finally { await worker.StopAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(5)); }
    }

    [Fact]
    public async Task StopDuringInitialDelayRunsNoPassAndLeavesNoFutureCallbacks()
    {
        var calls = 0;
        Task Pass(CancellationToken _) { Interlocked.Increment(ref calls); return Task.CompletedTask; }
        using var worker = Worker(Pass, Pass, Pass, TimeSpan.FromMinutes(1));
        await worker.StartAsync(CancellationToken.None);
        await worker.StopAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(5));
        await Task.Delay(40);
        Assert.Equal(0, Volatile.Read(ref calls));
    }
}
