using System;
using System.Collections.Concurrent;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>同一受控资源共享一次采样；调用者取消只取消自己的等待，不中断其它用户的共享采样。</summary>
    public sealed class FrameworkStatusSampler
    {
        private sealed class Entry
        {
            internal readonly object Gate = new object();
            internal Task<JObject> InFlight;
            internal Task<JObject> Draining;
            internal JObject Snapshot;
            internal long AtTicks = long.MinValue;
            internal int Users;
        }
        private readonly ConcurrentDictionary<string, Entry> entries = new ConcurrentDictionary<string, Entry>(StringComparer.Ordinal);
        private readonly object registryGate = new object();
        private readonly Func<long> clock;
        private readonly int intervalMs;
        private readonly int maximumResources;
        private readonly int collectorBudgetMs;
        public FrameworkStatusSampler(Func<long> monotonicMilliseconds, int intervalMilliseconds = 15000, int maximumRegisteredResources = 64, int collectorTimeoutMilliseconds = 3000)
        {
            if (intervalMilliseconds < 10000 || intervalMilliseconds > 15000 || maximumRegisteredResources < 1 || maximumRegisteredResources > 128 || collectorTimeoutMilliseconds < 50 || collectorTimeoutMilliseconds > 3000) throw new ArgumentOutOfRangeException();
            clock = monotonicMilliseconds ?? throw new ArgumentNullException(nameof(monotonicMilliseconds)); intervalMs = intervalMilliseconds; maximumResources = maximumRegisteredResources; collectorBudgetMs = collectorTimeoutMilliseconds;
        }
        public async Task<JObject> ReadAsync(string registeredResourceKey, Func<CancellationToken, Task<JObject>> trustedCollector, CancellationToken callerCancellation)
        {
            if (string.IsNullOrEmpty(registeredResourceKey) || registeredResourceKey.Length > 200 || trustedCollector == null) throw new ArgumentException("RegisteredStatusResourceRequired");
            callerCancellation.ThrowIfCancellationRequested(); Entry entry;
            lock (registryGate)
            {
                if (!entries.TryGetValue(registeredResourceKey, out entry))
                {
                    if (entries.Count >= maximumResources)
                    {
                        // 本人scope会变化；仅淘汰过期且没有采集/排空的旧条目，避免永久占满登记表。
                        foreach (var pair in entries.ToArray().OrderBy(x => x.Value.AtTicks))
                            lock (pair.Value.Gate)
                                if (pair.Value.Users == 0 && pair.Value.InFlight == null && (pair.Value.Draining == null || pair.Value.Draining.IsCompleted)
                                    && (pair.Value.AtTicks == long.MinValue || clock() - pair.Value.AtTicks >= intervalMs))
                                { entries.TryRemove(pair.Key, out _); break; }
                        if (entries.Count >= maximumResources) throw new InvalidOperationException("StatusResourceCapacityReached");
                    }
                    entry = new Entry(); entries[registeredResourceKey] = entry;
                }
                // 登记引用和淘汰共用registryGate，避免已取到旧entry的等待者与新entry同时采样。
                Interlocked.Increment(ref entry.Users);
            }
            try
            {
                Task<JObject> pending;
                lock (entry.Gate)
                {
                    // 超时 collector 尚未结束时不再启动第二个；忽略取消的底层I/O不能积累成资源风暴。
                    if (entry.Draining != null && !entry.Draining.IsCompleted) return entry.Snapshot != null ? FrameworkStatusProtocol.Stale(entry.Snapshot) : throw new InvalidOperationException("StatusCollectorStillDraining");
                    var elapsed = clock() - entry.AtTicks;
                    if (entry.Snapshot != null && elapsed >= 0 && elapsed < intervalMs) return (JObject)entry.Snapshot.DeepClone();
                    if (entry.InFlight == null) entry.InFlight = CollectAsync(entry, trustedCollector);
                    pending = entry.InFlight;
                }
                var canceled = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                using (callerCancellation.Register(() => canceled.TrySetResult(true)))
                {
                    if (await Task.WhenAny(pending, canceled.Task).ConfigureAwait(false) != pending) throw new OperationCanceledException(callerCancellation);
                    callerCancellation.ThrowIfCancellationRequested(); return (JObject)(await pending.ConfigureAwait(false)).DeepClone();
                }
            }
            finally { Interlocked.Decrement(ref entry.Users); }
        }
        private async Task<JObject> CollectAsync(Entry entry, Func<CancellationToken, Task<JObject>> collect)
        {
            await Task.Yield(); JObject result;
            try
            {
                using var deadline = new CancellationTokenSource(collectorBudgetMs);
                var work = collect(deadline.Token); var expired = Task.Delay(collectorBudgetMs);
                if (await Task.WhenAny(work, expired).ConfigureAwait(false) != work)
                {
                    _ = work.ContinueWith(t => { var ignored = t.Exception; }, TaskContinuationOptions.OnlyOnFaulted);
                    lock (entry.Gate) entry.Draining = work;
                    throw new TimeoutException();
                }
                result = FrameworkStatusProtocol.ValidateSnapshot(await work.ConfigureAwait(false));
            }
            catch
            {
                lock (entry.Gate)
                {
                    entry.InFlight = null;
                    if (entry.Snapshot == null) throw new InvalidOperationException("StatusCollectorUnavailable");
                    result = FrameworkStatusProtocol.Stale(entry.Snapshot);
                }
            }
            lock (entry.Gate) { entry.Snapshot = result; entry.AtTicks = clock(); entry.InFlight = null; }
            return result;
        }
    }
}
