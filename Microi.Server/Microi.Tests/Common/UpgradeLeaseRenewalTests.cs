using System.Diagnostics;
using System.Reflection;
using Microi.net;
using StackExchange.Redis;

namespace Microi.Tests.Common;

public sealed class UpgradeLeaseRenewalTests
{
    [Fact]
    public async Task TransientTimeoutRetriesOffTheWorkerPoolAndNewOwnerStopsOldWrites()
    {
        var database = DispatchProxy.Create<IDatabase, RenewalRedis>();
        var redis = (RenewalRedis)database;
        using var lease = new UpgradeDistributedLease(database, "{test}:lease", "1:old", 1,
            Stopwatch.GetTimestamp(), renewInterval: 20);
        await redis.Recovered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.False(redis.RenewalWasOnWorker);
        lease.ConfirmOwnership();
        Volatile.Write(ref redis.HasOwner, false);
        Assert.Throws<InvalidOperationException>(() => lease.ConfirmOwnership());
        Assert.Throws<InvalidOperationException>(() => lease.ThrowIfLost());
    }

    [Fact]
    public void DelayedAcquireResponseCannotCreateAnotherFullLeaseWindow()
    {
        var database = DispatchProxy.Create<IDatabase, RenewalRedis>();
        var started = Stopwatch.GetTimestamp() - Stopwatch.Frequency * 121;
        using var lease = new UpgradeDistributedLease(database, "{test}:lease", "1:old", 1, started);
        Assert.Throws<InvalidOperationException>(() => lease.ConfirmOwnership());
        Assert.Equal(0, ((RenewalRedis)database).Renewals);
    }

    public class RenewalRedis : DispatchProxy
    {
        internal readonly TaskCompletionSource Recovered = new(TaskCreationOptions.RunContinuationsAsynchronously);
        internal bool RenewalWasOnWorker;
        internal bool HasOwner = true;
        internal int Renewals;
        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            if (method?.Name != nameof(IDatabase.ScriptEvaluate)) throw new NotSupportedException(method?.Name);
            if (((string)args![0]!).Contains("'del'")) return RedisResult.Create((RedisValue)0);
            if (Interlocked.Increment(ref Renewals) == 1) throw new TimeoutException("simulated Redis backlog");
            if (Renewals == 2)
            {
                RenewalWasOnWorker = Thread.CurrentThread.IsThreadPoolThread;
                Recovered.TrySetResult();
            }
            return RedisResult.Create((RedisValue)(Volatile.Read(ref HasOwner) ? 1 : 0));
        }
    }
}
