using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.CompilerServices;
using System.Threading;
using Dos.ORM;

namespace Microi.net
{
    internal static class BackgroundTaskPayloadRecovery
    {
        private const int BatchSize = 8;
        private const long BatchBytes = 16L * 1024 * 1024;
        private static readonly SemaphoreSlim Slots = new SemaphoreSlim(2, 2);
        private static readonly ConditionalWeakTable<DbSession, ConcurrentDictionary<Scope, Sweep>> Sweeps = new();
        private readonly record struct Scope(string Tenant, string Type, string Network);
        private readonly record struct Candidate(string Id, string UserKey, long Fence, long Bytes);

        internal static void Schedule(OsClientSecret client, string osClient)
        {
            var session = client?.Db;
            if (!BackgroundTaskPayload.Supported(client)
                || string.IsNullOrWhiteSpace(osClient)
                || !string.Equals(client.OsClient, osClient, StringComparison.OrdinalIgnoreCase)) return;
            var scope = new Scope(client.OsClient, BackgroundTaskStore.CurrentRuntimeOsClientType(),
                BackgroundTaskStore.CurrentRuntimeOsClientNetwork());
            if (string.IsNullOrWhiteSpace(scope.Type) || string.IsNullOrWhiteSpace(scope.Network)) return;
            var sweep = Sweeps.GetOrCreateValue(session).GetOrAdd(scope, static _ => new Sweep());
            if (!sweep.TryEnter(Environment.TickCount64)) return;
            if (!Slots.Wait(0))
            {
                sweep.Defer(Environment.TickCount64, TimeSpan.FromSeconds(5));
                return;
            }
            bool queued = false;
            try
            {
                queued = ThreadPool.UnsafeQueueUserWorkItem(static work =>
                {
                    var delay = TimeSpan.FromMinutes(5);
                    try
                    {
                        delay = Recover(work.Client, work.Session, work.Scope, work.Sweep);
                    }
                    catch
                    {
                        Report(work.Scope.Tenant, "PayloadRecoveryDeferred", "后台任务大参数迁移稍后重试");
                    }
                    finally
                    {
                        work.Sweep.Defer(Environment.TickCount64, delay);
                        Slots.Release();
                    }
                }, (Client: client, Session: session, Scope: scope, Sweep: sweep), preferLocal: false);
            }
            catch
            {
                Report(scope.Tenant, "PayloadRecoverySchedulingDeferred", "后台任务大参数迁移调度暂缓");
            }
            finally
            {
                if (!queued)
                {
                    sweep.Defer(Environment.TickCount64, TimeSpan.FromMinutes(1));
                    Slots.Release();
                }
            }
        }

        private static void Report(string tenant, string action, string message)
        {
            try { MicroiEngine.QueueSystemLog(tenant, "BackgroundTask", action, message,
                "请检查后台任务存储连接和建表权限。将在后续维护轮次重试。", 2, false); }
            catch { }
        }

        private static bool IsCurrent(OsClientSecret client, DbSession session, Scope scope)
            => ReferenceEquals(client.Db, session)
               && string.Equals(client.OsClient, scope.Tenant, StringComparison.OrdinalIgnoreCase)
               && scope.Type == BackgroundTaskStore.CurrentRuntimeOsClientType()
               && scope.Network == BackgroundTaskStore.CurrentRuntimeOsClientNetwork()
               && OsClientExtend.TryResolveUniqueLoadedClient(scope.Tenant, out _, out var loaded, out _)
               && ReferenceEquals(loaded.Db, session);

        private static TimeSpan Recover(OsClientSecret client, DbSession session, Scope scope, Sweep sweep)
        {
            if (!IsCurrent(client, session, scope)) return TimeSpan.FromMinutes(1);
            var batch = ReadBatch(session, scope, sweep.Cursor);
            long bytes = 0;
            bool missed = false;
            foreach (var candidate in batch)
            {
                if (bytes > 0 && candidate.Bytes > BatchBytes - bytes) return TimeSpan.FromSeconds(30);
                if (!IsCurrent(client, session, scope)) return TimeSpan.FromMinutes(1);
                sweep.Cursor = candidate.Id;
                if (candidate.Bytes < BackgroundTaskPayload.InlineLimit) continue;
                bytes += candidate.Bytes;
                var record = BackgroundTaskStore.Get(scope.Tenant, candidate.Id);
                if (!Eligible(record, scope.Tenant, scope.Type, scope.Network, candidate.Id, candidate.UserKey, candidate.Fence)
                    || !IsCurrent(client, session, scope)
                    || !BackgroundTaskStore.TryCompactPending(client, record))
                    missed = true;
            }
            if (batch.Count == BatchSize) return TimeSpan.FromSeconds(30);
            sweep.Cursor = "";
            return missed ? TimeSpan.FromMinutes(1) : TimeSpan.FromMinutes(15);
        }

        internal static bool Eligible(BackgroundTaskRecord record, string tenant, string type, string network,
            string id, string owner, long fence)
            => record != null && !string.IsNullOrWhiteSpace(owner) && record.UserKey == owner
               && !string.IsNullOrWhiteSpace(id) && record.Id == id && record.FencingToken == fence
               && string.Equals(record.OsClient, tenant, StringComparison.OrdinalIgnoreCase)
               && !string.IsNullOrWhiteSpace(type) && record.RuntimeOsClientType == type
               && !string.IsNullOrWhiteSpace(network) && record.RuntimeOsClientNetwork == network
               && record.Status is "Pending" or "Retrying" && !record.CancelRequested
               && string.IsNullOrEmpty(record.LeaseOwner) && record.LeaseExpiresAt == null
               && record.StoredParamJson == null && BackgroundTaskPayload.Large(record.ParamJson);

        private static List<Candidate> ReadBatch(DbSession session, Scope scope, string cursor)
        {
            const string sql = @"SELECT pending.Id, pending.UserKey, pending.FencingToken,
    OCTET_LENGTH(active.ParamJson) AS PayloadBytes
FROM (SELECT Id, UserKey, FencingToken FROM mci_background_task
    WHERE OsClient=@tenant AND RuntimeOsClientType=@runtimeType AND RuntimeOsClientNetwork=@runtimeNetwork
      AND Status IN ('Pending','Retrying') AND CancelRequested=0 AND (IsDeleted=0 OR IsDeleted IS NULL)
      AND (LeaseOwner IS NULL OR LeaseOwner='') AND LeaseExpiresAt IS NULL
      AND UserKey<>'' AND Id>@cursor ORDER BY Id LIMIT @batchSize) pending
LEFT JOIN mci_background_task active ON active.Id=pending.Id AND active.UserKey=pending.UserKey
    AND active.OsClient=@tenant AND active.RuntimeOsClientType=@runtimeType AND active.RuntimeOsClientNetwork=@runtimeNetwork
    AND active.Status IN ('Pending','Retrying') AND active.FencingToken=pending.FencingToken
ORDER BY pending.Id";
            var batch = new List<Candidate>(BatchSize);
            using var reader = session.FromSql(sql)
                .AddInParameter("tenant", scope.Tenant).AddInParameter("runtimeType", scope.Type)
                .AddInParameter("runtimeNetwork", scope.Network).AddInParameter("cursor", cursor)
                .AddInParameter("batchSize", BatchSize).SetCommandTimeout(3).ToDataReader();
            while (reader.Read())
                batch.Add(new Candidate(reader.GetString(0), reader.GetString(1), reader.IsDBNull(2) ? 0 : reader.GetInt64(2),
                    reader.IsDBNull(3) ? 0 : Convert.ToInt64(reader.GetValue(3), CultureInfo.InvariantCulture)));
            return batch;
        }

        internal sealed class Sweep
        {
            private long next;
            internal string Cursor { get; set; } = "";

            internal bool TryEnter(long now)
            {
                var expected = Volatile.Read(ref next);
                return now >= expected && Interlocked.CompareExchange(ref next, long.MaxValue, expected) == expected;
            }

            internal void Defer(long now, TimeSpan delay)
                => Volatile.Write(ref next, now + (long)delay.TotalMilliseconds);
        }
    }
}
