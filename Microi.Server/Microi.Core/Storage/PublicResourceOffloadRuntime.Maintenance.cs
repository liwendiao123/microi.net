using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        internal sealed class ReadyMaintenanceWork
        {
            internal string Kind;
            internal string Key;
            internal JObject State;
            internal Func<CancellationToken, Task<JObject>> Renew;
        }

        private static readonly SemaphoreSlim HealthProbeGate = new SemaphoreSlim(4, 4);

        // 仅并发无副作用的 HEAD/ACL 元数据探测；复制、签名回执与租约提交仍串行。
        // Task.WhenAll 等全部探测收尾，失败时不能留下继续写健康状态的后台任务。
        internal static async Task ProbeHealthAssetsAsync(IEnumerable<JObject> assets,
            Func<JObject, CancellationToken, Task> probe, CancellationToken token)
        {
            async Task Check(JObject asset)
            {
                await HealthProbeGate.WaitAsync(token).ConfigureAwait(false);
                try { token.ThrowIfCancellationRequested(); await probe(asset, token).ConfigureAwait(false); }
                finally { HealthProbeGate.Release(); }
            }
            await Task.WhenAll(assets.Select(Check)).ConfigureAwait(false);
        }

        internal static bool NeedsReadyMaintenance(JObject state, long now) =>
            state?.Value<string>("State") == "Ready" && state.Value<bool?>("Enabled") == true
            && state.Value<bool?>("RevocationPending") != true && state.Value<bool?>("LargeTransferAbandonPending") != true
            && state["PendingSelection"]?.Type != JTokenType.Object && state["PendingSourceSelection"]?.Type != JTokenType.Object
            && state.Value<long>("RetryAtUtc") <= now && state.Value<long>("HealthValidUntilUtc") <= now + 60;

        internal static async Task<JArray> RunReadyMaintenanceBatchAsync(IReadOnlyList<ReadyMaintenanceWork> work,
            long now, CancellationToken token)
        {
            var outcomes = new JArray();
            // 三类资源共用到期顺序；新大文件的复制不能把既有健康续验挤到整轮预算之后。
            foreach (var item in work.Where(x => NeedsReadyMaintenance(x.State, now))
                .OrderBy(x => x.State.Value<long>("HealthValidUntilUtc")).ThenBy(x => x.Key, StringComparer.Ordinal))
            {
                token.ThrowIfCancellationRequested();
                JObject result;
                try { result = await item.Renew(token).ConfigureAwait(false); }
                catch (OperationCanceledException) { throw; }
                catch (Exception error) { result = new JObject { ["LastErrorCode"] = CollectionErrorCode(error) }; }
                result ??= new JObject { ["LastErrorCode"] = "MaintenanceResultMissing" };
                result["Kind"] = item.Kind; result["Key"] = item.Key;
                outcomes.Add(result);
            }
            return outcomes;
        }

        private static async Task<JObject> RefreshReadyResourcesAsync(Binding b, IMicroiLockLease tickLease,
            CancellationToken token)
        {
            var work = new List<ReadyMaintenanceWork>();
            var groups = await b.Redis.SetMembersAsync(RootKey(b) + "groups").ConfigureAwait(false);
            foreach (var group in UniqueGroups(b, groups).Take(500))
            {
                token.ThrowIfCancellationRequested();
                var tenant = group.Tenant; var app = group.App;
                var state = await ReadAsync(b, tenant, app).ConfigureAwait(false);
                work.Add(new ReadyMaintenanceWork { Kind = "Application", Key = GroupIndexEntry(tenant, app), State = state,
                    Renew = async ct => { await tickLease.EnsureHeldAsync().ConfigureAwait(false);
                        var r = await PrepareWithinModeAsync(b, tenant, app, false, ct, true).ConfigureAwait(false);
                        return r.Data == null ? new JObject { ["LastErrorCode"] = "ApplicationMaintenanceUnavailable" } : JObject.FromObject(r.Data); } });
            }
            foreach (var member in (await b.Redis.SetMembersAsync(GenericRoot(b) + "entries").ConfigureAwait(false)).Take(1000))
            {
                token.ThrowIfCancellationRequested(); var key = member.ToString();
                try { GenericPublicResourcePlanner.ObjectKey(key); } catch { continue; }
                work.Add(new ReadyMaintenanceWork { Kind = "Object", Key = key, State = await GenericReadAsync(b, key).ConfigureAwait(false),
                    Renew = async ct => { await tickLease.EnsureHeldAsync().ConfigureAwait(false);
                        return await PrepareGenericWithinModeAsync(b, key, ct, true).ConfigureAwait(false); } });
            }
            foreach (var member in (await b.Redis.SetMembersAsync(ArchiveRoot(b) + "entries").ConfigureAwait(false)).Take(200))
            {
                token.ThrowIfCancellationRequested(); var id = member.ToString();
                work.Add(new ReadyMaintenanceWork { Kind = "Archive", Key = id, State = await ArchiveReadAsync(b, id).ConfigureAwait(false),
                    Renew = async ct => { await tickLease.EnsureHeldAsync().ConfigureAwait(false);
                        return await ArchiveAdvanceWithinModeAsync(b, id, ct, true).ConfigureAwait(false); } });
            }
            using var phase = CancellationTokenSource.CreateLinkedTokenSource(token);
            phase.CancelAfter(TimeSpan.FromMinutes(2));
            try
            {
                var outcomes = await RunReadyMaintenanceBatchAsync(work, DateTimeOffset.UtcNow.ToUnixTimeSeconds(), phase.Token).ConfigureAwait(false);
                return new JObject { ["State"] = "MaintenanceCompleted", ["Outcomes"] = outcomes,
                    ["Failed"] = outcomes.OfType<JObject>().Count(x => !string.IsNullOrEmpty(x.Value<string>("LastErrorCode"))) };
            }
            catch (OperationCanceledException) when (!token.IsCancellationRequested)
            { return new JObject { ["State"] = "MaintenanceBudgetReached", ["Partial"] = true }; }
        }
    }
}
