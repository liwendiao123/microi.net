using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Microi.net
{
    internal readonly record struct ApiCallCountKey(string OsClient, string ApiEngineKey);
    internal readonly record struct ApiCallCountDelta(string? Name, long Count, DateTime FirstCallUtc, DateTime LastCallUtc);

    /// <summary>调用排行是节点内合并的遥测。请求只累加计数，数据库调用由后台执行。</summary>
    internal sealed class ApiCallCountBuffer : BackgroundService, IApiCallCountRecorder
    {
        private static readonly TimeSpan FlushInterval = TimeSpan.FromSeconds(5);
        private static readonly TimeSpan WriteTimeout = TimeSpan.FromSeconds(3);
        private readonly object gate = new();
        private readonly int capacity;
        private readonly int writerCount;
        private readonly Func<string, IEnumerable<KeyValuePair<ApiCallCountKey, ApiCallCountDelta>>, CancellationToken, Task> write;
        private readonly ILogger<ApiCallCountBuffer> logger;
        private Dictionary<ApiCallCountKey, ApiCallCountDelta> pending = new();
        private bool accepting = true;
        private long dropped;
        private long unconfirmed;
        private DateTime nextWarningUtc;

        public ApiCallCountBuffer(ILogger<ApiCallCountBuffer> logger)
            : this(Math.Clamp(Environment.ProcessorCount * 2048, 16384, 131072),
                Math.Clamp(Environment.ProcessorCount, 2, 16), V8MongoDB.WriteApiCallCountBatchAsync, logger)
        {
        }

        internal ApiCallCountBuffer(int capacity, int writerCount,
            Func<string, IEnumerable<KeyValuePair<ApiCallCountKey, ApiCallCountDelta>>, CancellationToken, Task> write,
            ILogger<ApiCallCountBuffer> logger)
        {
            this.capacity = capacity;
            this.writerCount = writerCount;
            this.write = write;
            this.logger = logger;
        }

        public void Record(string osClient, string apiEngineKey, string name)
        {
            if (string.IsNullOrWhiteSpace(osClient) || string.IsNullOrWhiteSpace(apiEngineKey)) return;
            var key = new ApiCallCountKey(osClient, apiEngineKey);
            lock (gate)
            {
                if (!accepting) return;
                if (pending.TryGetValue(key, out var value))
                    pending[key] = value with { Count = value.Count + 1, LastCallUtc = DateTime.UtcNow };
                else if (pending.Count < capacity)
                {
                    var now = DateTime.UtcNow;
                    pending.Add(key, new ApiCallCountDelta(name, 1, now, now));
                }
                else
                    Interlocked.Increment(ref dropped);
            }
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            using var timer = new PeriodicTimer(FlushInterval);
            while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false))
                // 正常停机先让已提交的批次完成，再同步排空下一批。
                await FlushAsync(CancellationToken.None).ConfigureAwait(false);
        }

        public override async Task StopAsync(CancellationToken cancellationToken)
        {
            lock (gate) accepting = false;
            await base.StopAsync(cancellationToken).ConfigureAwait(false);
            if (!cancellationToken.IsCancellationRequested)
                await FlushAsync(cancellationToken).ConfigureAwait(false);
        }

        internal async Task FlushAsync(CancellationToken cancellationToken)
        {
            Dictionary<ApiCallCountKey, ApiCallCountDelta> snapshot;
            lock (gate)
            {
                if (pending.Count == 0) return;
                snapshot = pending;
                pending = new();
            }

            // 相同 key 在快照中只占一条。按租户写入实际 Mongo 目标，错误与超时不占用业务请求。
            await Parallel.ForEachAsync(snapshot.GroupBy(entry => entry.Key.OsClient),
                new ParallelOptions { MaxDegreeOfParallelism = writerCount },
                async (tenant, _) =>
                {
                    using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                    budget.CancelAfter(WriteTimeout);
                    try
                    {
                        await write(tenant.Key, tenant, budget.Token).ConfigureAwait(false);
                    }
                    catch (Exception)
                    {
                        // $inc 提交结果未知时重复发送可能多计。保留未确认数量，等待下一批新统计。
                        Interlocked.Add(ref unconfirmed, tenant.Sum(entry => entry.Value.Count));
                    }
                }).ConfigureAwait(false);

            var now = DateTime.UtcNow;
            if (now < nextWarningUtc) return;
            var exceeded = Interlocked.Exchange(ref dropped, 0);
            var uncertain = Interlocked.Exchange(ref unconfirmed, 0);
            if (exceeded == 0 && uncertain == 0) return;
            nextWarningUtc = now.AddMinutes(1);
            logger.LogWarning("接口调用排行计数暂存超出容量 {DroppedCalls} 次，写入未获确认 {UnconfirmedCalls} 次。",
                exceeded, uncertain);
        }
    }
}
