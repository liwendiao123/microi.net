using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        private const string GenericHistoricalSelectionMode = "ExplicitCurrentPublicObjectSelection/1";

        private static bool GenericHistoricalSelectionMatches(Binding b, JObject state, PublicSourceObjectDescriptor entry = null)
        {
            var selection = state?["PendingHistoricalObjectSelection"] as JObject;
            return selection?.Value<string>("Mode") == GenericHistoricalSelectionMode
                && selection.Value<string>("ObjectKey") == state.Value<string>("ObjectKey")
                && selection.Value<string>("ConfiguredSourceBinding") == GenericSourceBinding(b)
                && (entry == null || entry.PublicReadVerified
                    && selection.Value<string>("ObjectKey") == entry.ObjectKey
                    && selection.Value<string>("StorageBindingHash") == entry.StorageBindingHash
                    && selection.Value<string>("SourceVersion") == entry.SourceVersion
                    && selection.Value<long>("Size") == entry.Size);
        }

        // Only the fixed Managed entry and current platform administrator can reach this
        // atom. A historical choice is separate from collected traffic and never is Ready.
        private static async Task<DosResult> GenericPinHistoricalAsync(Binding b, string key, CancellationToken callerToken)
        {
            key = GenericPublicResourcePlanner.ObjectKey(key);
            JObject outcome = null;
            var locked = await MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam
            {
                OsClient = b.Owner, Key = "PublicResourceOffload:storage:" + b.ConfigHash,
                Expiry = TimeSpan.FromSeconds(30), AcquireTimeout = TimeSpan.FromSeconds(2),
                AutoRenew = true, MaxLeaseDuration = TimeSpan.FromMinutes(1), CancellationToken = callerToken
            }, async lease =>
            {
                using var lifetime = new PublicResourceLeaseCancellation(lease, callerToken);
                var token = lifetime.Token;
                var source = MicroiEngine.GetService<IPublicSourceObjectStore>();
                var entry = await GenericAwaitBudgetAsync(source.DescribePublicObjectAsync(b.Client, key, token), token).ConfigureAwait(false);
                if (!entry.PublicReadVerified || entry.ObjectKey != key) throw new InvalidOperationException("CurrentPublicSourceAclRequired");
                if (entry.Size <= 0 || entry.Size > GenericObjectByteLimit) throw new InvalidOperationException("GenericObjectSizeLimitExceeded");
                var extension = Path.GetExtension(key);
                if (!GenericLeafExtensions.Contains(extension) && !extension.Equals(".glb", StringComparison.OrdinalIgnoreCase)
                    && !extension.Equals(".gltf", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("GenericCommittedDependencyManifestRequired");
                var state = await GenericAwaitBudgetAsync(GenericReadAsync(b, key), token).ConfigureAwait(false);
                state ??= new JObject { ["ObjectKey"] = key, ["State"] = "AwaitingTraffic", ["Enabled"] = true,
                    ["ConfiguredSourceBinding"] = GenericSourceBinding(b) };
                var selection = new JObject { ["Mode"] = GenericHistoricalSelectionMode, ["ObjectKey"] = key,
                    ["ConfiguredSourceBinding"] = GenericSourceBinding(b), ["StorageBindingHash"] = entry.StorageBindingHash,
                    ["SourceVersion"] = entry.SourceVersion, ["Size"] = entry.Size };
                var previous = state["HistoricalObjectSelection"] as JObject;
                if (HasPersistentPreference(b, state) && previous != null
                    && JToken.DeepEquals(SelectionIdentity(previous), selection))
                { outcome = GenericSafe(state); return; }
                previous = state["PendingHistoricalObjectSelection"] as JObject;
                if (previous != null && JToken.DeepEquals(SelectionIdentity(previous), selection))
                    selection["SelectedAtUtc"] = previous["SelectedAtUtc"]?.DeepClone();
                else selection["SelectedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                // Never relabel an old Ready receipt as belonging to a newly configured source.
                // The worker re-describes this exact selection before retiring/replacing it.
                state["PendingHistoricalObjectSelection"] = selection;
                state["HealthValidUntilUtc"] = 0; state["RetryAtUtc"] = 0;
                // An explicit pause remains effective; EnablePublicObject is a separate action.
                await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
                outcome = GenericSafe(state);
            }).ConfigureAwait(false);
            return locked.Code == 1 && outcome != null ? new DosResult(1, outcome) : new DosResult(0, null, "GenericQueueBusy");
        }

        private static JObject SelectionIdentity(JObject selection)
        {
            var identity = (JObject)selection.DeepClone(); identity.Remove("SelectedAtUtc"); return identity;
        }
    }
}
