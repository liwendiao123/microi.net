using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace Microi.net
{
    /// <summary>合并短时间内到达的同分区写入。调用方仍等待存储确认，并负责原有的失败处理。</summary>
    internal sealed class TimedPersistenceBatch<TKey, TValue>
    {
        private const int MaximumPendingPartitions = 256;
        private readonly object gate = new();
        private readonly Dictionary<TKey, Batch> pending = new();
        private readonly int batchSize;
        private readonly TimeSpan window;
        private readonly Func<TKey, IReadOnlyList<TValue>, Task<bool>> persist;

        internal TimedPersistenceBatch(int batchSize, TimeSpan window,
            Func<TKey, IReadOnlyList<TValue>, Task<bool>> persist)
        {
            this.batchSize = batchSize;
            this.window = window;
            this.persist = persist;
        }

        internal Task<bool> TryWriteAsync(TKey key, TValue value)
        {
            lock (gate)
            {
                if (!pending.TryGetValue(key, out var batch))
                {
                    // 分区过多时直接走现有写入路径，聚合只有优化作用，不拒绝业务。
                    if (pending.Count >= MaximumPendingPartitions) return null;
                    batch = new Batch(key);
                    pending.Add(key, batch);
                    // 写入由显式分区决定，不能携带首个调用的 HttpContext、租户或 Quartz 锁身份。
                    ThreadPool.UnsafeQueueUserWorkItem(next => _ = FlushAsync(next), batch, preferLocal: false);
                }

                batch.Values.Add(value);
                if (batch.Values.Count == batchSize)
                {
                    pending.Remove(key);
                    batch.Full.SetResult(true);
                }
                return batch.Receipt.Task;
            }
        }

        private async Task FlushAsync(Batch batch)
        {
            if (!batch.Full.Task.IsCompleted)
                await Task.WhenAny(batch.Full.Task, Task.Delay(window)).ConfigureAwait(false);

            lock (gate)
            {
                if (pending.TryGetValue(batch.Key, out var current) && ReferenceEquals(current, batch))
                    pending.Remove(batch.Key);
            }

            // 先摘下此批，再等待 I/O。一个分区的慢写不占用其它分区的聚合窗口。
            var written = false;
            try { written = await persist(batch.Key, batch.Values).ConfigureAwait(false); }
            catch (Exception) { /* 调用方收到失败后沿用自己的持久化与重试语义。 */ }
            batch.Receipt.SetResult(written);
        }

        private sealed class Batch(TKey key)
        {
            internal readonly TKey Key = key;
            internal readonly List<TValue> Values = new();
            internal readonly TaskCompletionSource<bool> Full = new(TaskCreationOptions.RunContinuationsAsynchronously);
            internal readonly TaskCompletionSource<bool> Receipt = new(TaskCreationOptions.RunContinuationsAsynchronously);
        }
    }
}
