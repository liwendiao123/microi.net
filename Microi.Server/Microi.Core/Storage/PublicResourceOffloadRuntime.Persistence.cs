using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        private const string PersistentPreferenceMode = "PersistentAfterVerifiedThreshold";
        private static string AppDurableKey(string tenant, string app) => "app:" + GroupIndexEntry(tenant, app);
        private static string ObjectDurableKey(string key) => "object:" + GenericId(key);

        // Redis 只是可丢失的索引/旧协议迁移来源。当前主库的签名回执保存首次达标、
        // 显式停用和全部自有公开前缀；普通目录表中的 Enabled/Ready 不是授权来源。
        private static async Task<JObject> ReadDurableAsync(Binding binding, string key)
        {
            var row = await Task.Run(() => binding.DurableStore.Read(key)).ConfigureAwait(false);
            if (row == null) return null;
            var state = PublicResourceOffloadProtocol.Open(row.Receipt, binding.Owner, binding.SigningSecret);
            if (state == null || state.Value<string>("DurableKey") != key || row.StateKey != key
                || state.Value<string>("DurableRevision") != row.Revision)
                throw new InvalidOperationException("OffloadDurableStateInvalid");
            return state;
        }

        private static async Task WriteDurableAsync(Binding binding, string key, JObject state,
            IMicroiLockLease lease, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            await lease.EnsureHeldAsync().ConfigureAwait(false);
            var previous = state.Value<string>("DurableRevision") ?? "";
            var next = Guid.NewGuid().ToString("N");
            var receipt = (JObject)state.DeepClone();
            receipt["DurableKey"] = key; receipt["DurableRevision"] = next;
            var wire = PublicResourceOffloadProtocol.Seal(receipt, binding.Owner, binding.SigningSecret);
            // 精确旧 revision 的主库 CAS 还保护 Redis 重启后租约计数归零的情形。
            // 结果未知不盲写；存储适配器只允许独立回读到同一 next+wire 才确认成功。
            var acknowledged = await Task.Run(() => binding.DurableStore.CompareExchange(key, previous, next, wire)).ConfigureAwait(false);
            if (!acknowledged) throw new InvalidOperationException("OffloadDurableStateConflict");
            state["DurableKey"] = key; state["DurableRevision"] = next;
            token.ThrowIfCancellationRequested();
            await lease.EnsureHeldAsync().ConfigureAwait(false);
        }

        private static bool HasPersistentPreference(Binding binding, JObject state)
        {
            var preference = state?["OffloadPreference"] as JObject;
            return SourceBindingMatches(binding, state) && preference?.Value<string>("Mode") == PersistentPreferenceMode
                && preference.Value<string>("SourceBinding") == GenericSourceBinding(binding)
                && (preference["FirstQualification"] is JObject || preference.Value<bool?>("ExplicitHistoricalSelection") == true
                    || PublicResourceSizePolicy.ValidAdmission(preference["FirstSizeQualification"] as JObject, GenericSourceBinding(binding)));
        }

        private static void AdmitPersistentSizePreference(Binding binding, JObject state, JObject proof)
        {
            if (HasPersistentPreference(binding, state)) return;
            if (!SourceBindingMatches(binding, state) || !PublicResourceSizePolicy.ValidAdmission(proof, GenericSourceBinding(binding)))
                throw new InvalidOperationException("VerifiedSizeThresholdRequired");
            state["OffloadPreference"] = new JObject { ["Mode"] = PersistentPreferenceMode,
                ["SourceBinding"] = GenericSourceBinding(binding), ["AdmittedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
                ["SizeMiBAtAdmission"] = binding.Config[PublicResourceSizePolicy.Field]?.DeepClone(),
                ["FirstSizeQualification"] = proof.DeepClone(), ["LowTrafficRevokesPreference"] = false };
        }

        private static void AdmitPersistentPreference(Binding binding, JObject state, JObject qualification, bool explicitHistorical = false)
        {
            if (HasPersistentPreference(binding, state)) return;
            if (state?.Value<string>("ConfiguredSourceBinding") != GenericSourceBinding(binding))
                throw new InvalidOperationException("PublicSourceBindingRequired");
            if (!explicitHistorical && !QualificationSourceMatches(binding, qualification))
                throw new InvalidOperationException("VerifiedDayThresholdRequired");
            state["OffloadPreference"] = new JObject { ["Mode"] = PersistentPreferenceMode,
                ["SourceBinding"] = GenericSourceBinding(binding), ["AdmittedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
                ["ThresholdGiBAtAdmission"] = binding.Config["FileServerBakThresholdGiB"]?.DeepClone(),
                ["FirstQualification"] = qualification?.DeepClone(), ["ExplicitHistoricalSelection"] = explicitHistorical,
                ["LowTrafficRevokesPreference"] = false };
        }

        private static void AdoptSignedLegacyPreference(Binding binding,JObject state)
        {
            if (state == null || HasPersistentPreference(binding,state)) return;
            var proof = state["Qualification"] as JObject;
            var historical = state.Value<string>("Eligibility") == "ExplicitHistoricalHotspotSelection";
            // v2 应用回执没有桶/端点，SourceRevision 也未包含它们。缺字段不代表当前来源。
            // 更旧的资格/SDK 统计同样不能补上当前绑定后变成新授权。
            if (!SourceBindingMatches(binding, state)) return;
            // 只迁移原生签名状态中已经存在的完整日正向证据；普通表投影不进入这里。
            if (!historical && (!QualificationSourceMatches(binding, proof) || proof.Value<long>("WindowEndUtc") - proof.Value<long>("WindowStartUtc") != 86400
                || !PublicResourceOffloadProtocol.ReachedThreshold(proof.Value<long?>("ConfirmedBytesLowerBound"),binding.Config.Value<decimal?>("FileServerBakThresholdGiB")))) return;
            AdmitPersistentPreference(binding,state,proof,historical);
        }

        private static bool SourceBindingMatches(Binding binding, JObject state)
        {
            var expected = GenericSourceBinding(binding);
            var preference = state?["OffloadPreference"] as JObject;
            return state?.Value<string>("ConfiguredSourceBinding") == expected
                && (preference == null || preference.Value<string>("SourceBinding") == expected);
        }

        private static bool QualificationSourceMatches(Binding binding, JObject proof) =>
            proof?.Value<string>("ConfiguredSourceBinding") == GenericSourceBinding(binding);

        private static bool CanReaffirmLegacyReplica(Binding binding, JObject state, JObject snapshot)
        {
            // 仅管理员新的明确选择能进入此兼容分支；不是从旧签名推断源身份。
            // 已绑定其它来源永不复用；内容、权威版本、目标及完整资产清单均须原样一致。
            var previousBinding = state?.Value<string>("ConfiguredSourceBinding");
            var preferenceBinding = (state?["OffloadPreference"] as JObject)?.Value<string>("SourceBinding");
            return string.IsNullOrEmpty(previousBinding) && (preferenceBinding == null || preferenceBinding == GenericSourceBinding(binding))
                && state?.Value<string>("State") == "Ready"
                && state.Value<string>("TargetConfigHash") == binding.ConfigHash
                && state.Value<string>("Version") == snapshot?.Value<string>("Version")
                && state.Value<string>("SourceRevision") == snapshot?.Value<string>("SourceRevision")
                && snapshot?.Value<string>("ConfiguredSourceBinding") == GenericSourceBinding(binding)
                && state["Assets"] is JArray oldAssets && oldAssets.Count > 0
                && JToken.DeepEquals(oldAssets, snapshot["Assets"]);
        }

        private static bool PendingHistoricalSelectionMatches(Binding binding, JObject state, JObject snapshot)
        {
            var selection = state?["PendingSourceSelection"] as JObject;
            return selection?.Value<string>("Mode") == "ExplicitCurrentHistoricalSelection"
                && selection.Value<string>("ConfiguredSourceBinding") == GenericSourceBinding(binding)
                && selection.Value<string>("SourceRevision") == snapshot?.Value<string>("SourceRevision");
        }

        private static void SelectCurrentHistoricalSource(Binding binding, JObject state, JObject snapshot)
        {
            if (SourceBindingMatches(binding, state) || CanReaffirmLegacyReplica(binding, state, snapshot))
            {
                var reaffirmed = !SourceBindingMatches(binding, state);
                state["ConfiguredSourceBinding"] = GenericSourceBinding(binding);
                // 这是新的人工热点选择；不能把旧未绑定统计写成新自动阈值证明。
                if (reaffirmed) state["OffloadPreference"] = null;
                AdmitPersistentPreference(binding, state, null, true);
                if (reaffirmed) state["SourceBindingReaffirmedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                state["PendingSourceSelection"] = null;
            }
            else state["PendingSourceSelection"] = new JObject { ["Mode"] = "ExplicitCurrentHistoricalSelection",
                ["ConfiguredSourceBinding"] = GenericSourceBinding(binding), ["SourceRevision"] = snapshot["SourceRevision"]?.DeepClone(),
                ["SelectedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds() };
            state["HealthValidUntilUtc"] = 0;
        }

        private static void PreservePersistentState(JObject previous, JObject next)
        {
            if (previous == null) return;
            next["DurableKey"] = previous["DurableKey"]?.DeepClone();
            next["DurableRevision"] = previous["DurableRevision"]?.DeepClone();
            next["OffloadPreference"] = previous["OffloadPreference"]?.DeepClone();
        }

        private static async Task RestoreDurableIndexesAsync(Binding binding, CancellationToken token)
        {
            var rows = await GenericAwaitBudgetAsync(Task.Run(() => binding.DurableStore.List(token), token), token).ConfigureAwait(false);
            foreach (var row in rows)
            {
                token.ThrowIfCancellationRequested();
                var state = PublicResourceOffloadProtocol.Open(row.Receipt, binding.Owner, binding.SigningSecret);
                if (state == null || state.Value<string>("DurableKey") != row.StateKey
                    || state.Value<string>("DurableRevision") != row.Revision) throw new InvalidOperationException("OffloadDurableStateInvalid");
                if (row.StateKey.StartsWith("app:", StringComparison.Ordinal))
                {
                    var tenant = state.Value<string>("SourceTenant"); var app = state.Value<string>("AppKey");
                    if (!PublicResourceOffloadProtocol.Identifier(tenant,64) || !PublicResourceOffloadProtocol.Identifier(app)
                        || AppDurableKey(tenant,app) != row.StateKey) throw new InvalidOperationException("OffloadDurableStateInvalid");
                    await binding.Redis.SetAddAsync(RootKey(binding)+"groups", GroupIndexEntry(tenant,app)).ConfigureAwait(false);
                }
                else if (row.StateKey.StartsWith("archive:", StringComparison.Ordinal))
                {
                    var id=state.Value<string>("ArchiveId");
                    if(ArchiveDurableKey(id)!=row.StateKey) throw new InvalidOperationException("OffloadDurableStateInvalid");
                    await binding.Redis.SetAddAsync(ArchiveRoot(binding)+"entries",id).ConfigureAwait(false);
                }
                else if (row.StateKey.StartsWith("object:", StringComparison.Ordinal))
                {
                    var key = GenericPublicResourcePlanner.ObjectKey(state.Value<string>("ObjectKey"));
                    if (ObjectDurableKey(key) != row.StateKey) throw new InvalidOperationException("OffloadDurableStateInvalid");
                    await binding.Redis.SetAddAsync(GenericRoot(binding)+"entries", key).ConfigureAwait(false);
                }
            }
        }
    }
}
