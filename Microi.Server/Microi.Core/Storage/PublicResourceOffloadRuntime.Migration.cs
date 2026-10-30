using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        private const string LegacyMigrationKey = "control:legacy-migration-v1";

        private static async Task<bool> LegacyControlMigrationCompleteAsync(Binding binding)
        {
            var marker = await ReadDurableAsync(binding, LegacyMigrationKey).ConfigureAwait(false);
            if (marker == null) return false;
            if (marker.Value<string>("Contract") != "PublicOffloadLegacyMetadataMigration/1"
                || marker.Value<string>("State") != "Completed") throw new InvalidOperationException("OffloadLegacyMigrationInvalid");
            return true;
        }

        // 新宿主在 handoff 早退以前只迁移已签名元数据，不复制/授权文件或运行暂停的任务。
        // 升级前须保留旧 Redis 和索引，且全部节点升级后才允许旧协议退役；不能还原已丢失的历史事实。
        private static async Task MigrateLegacyControlStateAsync(Binding binding, IMicroiLockLease pumpLease, CancellationToken token)
        {
            if (await GenericAwaitBudgetAsync(LegacyControlMigrationCompleteAsync(binding), token).ConfigureAwait(false)) return;
            await GenericAwaitBudgetAsync(pumpLease.EnsureHeldAsync(), token).ConfigureAwait(false);
            var appMembers = await GenericAwaitBudgetAsync(binding.Redis.SetMembersAsync(RootKey(binding) + "groups"), token).ConfigureAwait(false);
            var apps = UniqueGroups(binding, appMembers).ToArray();
            var objects = (await GenericAwaitBudgetAsync(binding.Redis.SetMembersAsync(GenericRoot(binding) + "entries"), token).ConfigureAwait(false))
                .Select(x => GenericPublicResourcePlanner.ObjectKey(x.ToString())).Distinct(StringComparer.Ordinal).ToArray();
            // 留出控制行余量；超过预算不置 Completed，后续必须由受信迁移流程显式处置。
            if (apps.Length + objects.Length > 1800) throw new InvalidOperationException("OffloadLegacyMigrationCapacityReached");
            var appCount = 0; var objectCount = 0;
            var locked = await MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam
            {
                OsClient = binding.Owner, Key = "PublicResourceOffload:storage:" + binding.ConfigHash,
                Expiry = TimeSpan.FromSeconds(30), AcquireTimeout = TimeSpan.FromSeconds(1), AutoRenew = true,
                MaxLeaseDuration = TimeSpan.FromMinutes(5), CancellationToken = token
            }, async storageLease =>
            {
                using var lifetime = new PublicResourceLeaseCancellation(storageLease, token);
                foreach (var group in apps)
                {
                    lifetime.Token.ThrowIfCancellationRequested();
                    await GenericAwaitBudgetAsync(pumpLease.EnsureHeldAsync(), lifetime.Token).ConfigureAwait(false);
                    var key = AppDurableKey(group.Tenant, group.App);
                    if (await GenericAwaitBudgetAsync(ReadDurableAsync(binding, key), lifetime.Token).ConfigureAwait(false) != null) continue;
                    var wire = await GenericAwaitBudgetAsync(binding.Redis.StringGetAsync(StateKey(binding, group.Tenant, group.App)), lifetime.Token).ConfigureAwait(false);
                    if (!wire.HasValue) continue; // 仅资格索引可以没有复制状态。
                    var state = PublicResourceOffloadProtocol.Open(wire.ToString(), binding.Owner, binding.SigningSecret);
                    var tenant = state?.Value<string>("SourceTenant"); var app = state?.Value<string>("AppKey");
                    if (!PublicResourceOffloadProtocol.Identifier(tenant,64) || !PublicResourceOffloadProtocol.Identifier(app)
                        || AppDurableKey(tenant,app) != key || state["DurableRevision"] != null)
                        throw new InvalidOperationException("OffloadLegacyMigrationInvalid");
                    // 不增补源绑定、Pin、Ready、Enabled 或公开前缀；只将原签名事实提交主库 CAS。
                    await GenericAwaitBudgetAsync(WriteDurableAsync(binding, key, state, storageLease, lifetime.Token), lifetime.Token).ConfigureAwait(false);
                    appCount++;
                }
                foreach (var objectKey in objects)
                {
                    lifetime.Token.ThrowIfCancellationRequested();
                    await GenericAwaitBudgetAsync(pumpLease.EnsureHeldAsync(), lifetime.Token).ConfigureAwait(false);
                    var key = ObjectDurableKey(objectKey);
                    if (await GenericAwaitBudgetAsync(ReadDurableAsync(binding, key), lifetime.Token).ConfigureAwait(false) != null) continue;
                    var wire = await GenericAwaitBudgetAsync(binding.Redis.StringGetAsync(GenericStateKey(binding, objectKey)), lifetime.Token).ConfigureAwait(false);
                    if (!wire.HasValue) continue;
                    var state = PublicResourceOffloadProtocol.Open(wire.ToString(), binding.Owner, binding.SigningSecret);
                    if (state?.Value<string>("ObjectKey") != objectKey || state["DurableRevision"] != null)
                        throw new InvalidOperationException("OffloadLegacyMigrationInvalid");
                    await GenericAwaitBudgetAsync(WriteDurableAsync(binding, key, state, storageLease, lifetime.Token), lifetime.Token).ConfigureAwait(false);
                    objectCount++;
                }
            }).ConfigureAwait(false);
            if (locked.Code != 1) throw new InvalidOperationException("OffloadLegacyMigrationIncomplete");
            token.ThrowIfCancellationRequested();
            await GenericAwaitBudgetAsync(pumpLease.EnsureHeldAsync(), token).ConfigureAwait(false);
            var handoff = await GenericAwaitBudgetAsync(ReadDurableAsync(binding,"control:scheduler-handoff"),token).ConfigureAwait(false);
            if (handoff == null)
            {
                var wire = await GenericAwaitBudgetAsync(binding.Redis.StringGetAsync(RootKey(binding)+"scheduler-handoff"),token).ConfigureAwait(false);
                if (wire.HasValue)
                {
                    handoff = PublicResourceOffloadProtocol.Open(wire.ToString(),binding.Owner,binding.SigningSecret);
                    if (handoff?.Value<string>("JobName") != ScheduledJobId || handoff["DurableRevision"] != null)
                        throw new InvalidOperationException("OffloadLegacyMigrationInvalid");
                    // 已暂停或删除的调度仍保留接管事实；这里不要求任务处于正常状态。
                    await GenericAwaitBudgetAsync(WriteDurableAsync(binding,"control:scheduler-handoff",handoff,pumpLease,token),token).ConfigureAwait(false);
                }
            }
            else if (handoff.Value<string>("JobName") != ScheduledJobId) throw new InvalidOperationException("OffloadLegacyMigrationInvalid");
            var completed = new JObject { ["Contract"] = "PublicOffloadLegacyMetadataMigration/1", ["State"] = "Completed",
                ["CompletedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds(), ["AppStatesMigrated"] = appCount,
                ["ObjectStatesMigrated"] = objectCount, ["SchedulerHandoffPreserved"] = handoff != null,
                ["AllIndexedReceiptsExamined"] = true, ["SourceBindingInferred"] = false };
            await GenericAwaitBudgetAsync(WriteDurableAsync(binding,LegacyMigrationKey,completed,pumpLease,token),token).ConfigureAwait(false);
        }

        private static async Task<JObject> ObserveConfiguredSourceAsync(Binding binding, IMicroiLockLease collectorLease, CancellationToken token)
        {
            const string key = "control:source-observation-v1";
            var previous = await GenericAwaitBudgetAsync(ReadDurableAsync(binding,key),token).ConfigureAwait(false);
            var current = GenericSourceBinding(binding);
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            var state = new JObject { ["ConfiguredSourceBinding"] = current,
                ["ObservedSinceUtc"] = previous?.Value<string>("ConfiguredSourceBinding") == current
                    ? previous.Value<long>("ObservedSinceUtc") : now, ["LastObservedAtUtc"] = now };
            PreservePersistentState(previous,state);
            PreserveCloudAliasLedger(previous,state,binding.ConfigHash);
            if (previous?.Value<string>("ConfiguredSourceBinding") == current && previous["LargeObjectInventory"] is JObject sizeInventory)
                state["LargeObjectInventory"] = sizeInventory.DeepClone();
            await GenericAwaitBudgetAsync(WriteDurableAsync(binding,key,state,collectorLease,token),token).ConfigureAwait(false);
            return state;
        }

        private static bool CloudWindowSourceMatches(Binding binding, JObject observation, DateTimeOffset windowStart) =>
            observation?.Value<string>("ConfiguredSourceBinding") == GenericSourceBinding(binding)
            && observation.Value<long>("ObservedSinceUtc") > 0
            && observation.Value<long>("ObservedSinceUtc") <= windowStart.ToUnixTimeSeconds();
    }
}
