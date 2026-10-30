using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        private static async Task<JObject> SourceSnapshotAsync(Binding binding, string tenant, string appKey, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            try { return SourceSnapshot(binding, tenant, appKey); }
            catch (InvalidOperationException error) when (error.Message == "PublishedPublicApplicationRequired")
            {
                // SourceSnapshot has already checked current provider/owner binding.
                // Keep its general public-app gate unchanged. Only the native installed
                // public-build proof may admit a private catalog application's dist set.
                var provider = MicroiEngine.GetService<IInstalledPublicBuildOffloadAuthority>();
                if (provider == null) throw new InvalidOperationException("InstalledPublicBuildAuthorityRequired");
                var proof = await provider.ReadAsync(tenant, appKey, token).ConfigureAwait(false);
                var currentStorage = OsClientExtend.GetClient(tenant).OsClientModel;
                foreach (var field in new[] { "AliOssPublicEndpoint", "AliOssPublicBucketName" })
                    if (currentStorage.Value<string>(field) != binding.Client.OsClientModel.Value<string>(field))
                        throw new InvalidOperationException("PublicStorageOwnerMismatch");
                if (currentStorage.Value<string>("HDFS") != "Aliyun")
                    throw new InvalidOperationException("PublicSourceProviderUnsupported");
                return InstalledPublicBuildSnapshot(tenant, appKey, proof, GenericSourceBinding(binding));
            }
        }

        internal static JObject InstalledPublicBuildSnapshot(string tenant, string appKey, JObject proof, string sourceBinding)
        {
            if (proof?.Value<string>("Contract") != "InstalledPublicBuild/1"
                || !PublicResourceOffloadProtocol.Identifier(tenant, 64) || !PublicResourceOffloadProtocol.Identifier(appKey)
                || proof.Value<string>("SourceTenant") != tenant.ToLowerInvariant() || proof.Value<string>("AppKey") != appKey
                || proof.Value<string>("ApplicationVisibility") != "Private" || proof.Value<string>("PublishState") != "LegacyUnverified"
                || !new int?[] { 0, 1, 2 }.Contains(proof.Value<int?>("PublishProtocolVersion"))
                || string.IsNullOrWhiteSpace(proof.Value<string>("ApplicationId")) || string.IsNullOrWhiteSpace(proof.Value<string>("VersionId"))
                || !PublicResourceOffloadProtocol.Hash(proof.Value<string>("AuthorityHash")) || !PublicResourceOffloadProtocol.Hash(sourceBinding))
                throw new InvalidOperationException("InstalledPublicBuildAuthorityRequired");
            var version = proof.Value<string>("Version");
            var assets = proof["Assets"] as JArray;
            if (!PublicResourceOffloadProtocol.AssetPath(version) || version.Contains('/') || assets == null || assets.Count == 0 || assets.Count > 10000)
                throw new InvalidOperationException("InstalledPublicBuildAuthorityRequired");
            var prefix = tenant.ToLowerInvariant() + "/micro-app/" + appKey + "/" + version + "/";
            if (assets.OfType<JObject>().Count() != assets.Count
                || assets.Any(a => !PublicResourceOffloadProtocol.AssetPath(a.Value<string>("Path"))
                    || a.Value<string>("ObjectKey") != prefix + a.Value<string>("Path")
                    || !PublicResourceOffloadProtocol.Hash(a.Value<string>("Sha256")) || a.Value<long>("Size") <= 0 || a.Value<long>("Size") > 2L * 1024 * 1024 * 1024)
                || assets.Select(a => a.Value<string>("Path")).Distinct(StringComparer.OrdinalIgnoreCase).Count() != assets.Count)
                throw new InvalidOperationException("InstalledPublicBuildAuthorityRequired");
            var sorted = new JArray(assets.OrderBy(a => a.Value<string>("Path"), StringComparer.Ordinal).Select(a => a.DeepClone()));
            var identity = "InstalledPublicBuild/1\n" + tenant.ToLowerInvariant() + "\n" + appKey + "\n" + version + "\n"
                + proof.Value<string>("ApplicationId") + "\n" + proof.Value<string>("VersionId") + "\n" + proof.Value<string>("AuthorityHash")
                + "\n" + sorted.ToString(Formatting.None);
            return new JObject { ["SourceTenant"] = tenant, ["AppKey"] = appKey, ["Version"] = version,
                ["SourceAuthority"] = "InstalledPublicBuild/1", ["AuthorityHash"] = proof["AuthorityHash"].DeepClone(),
                ["ApplicationVisibility"] = "Private", ["PublishState"] = "LegacyUnverified", ["PublishProtocolVersion"] = proof["PublishProtocolVersion"].DeepClone(),
                ["SourceRevision"] = PublicResourceOffloadProtocol.Digest(identity), ["Assets"] = sorted,
                ["ConfiguredSourceBinding"] = sourceBinding };
        }

        // Revalidate every member before public prefix activation and on health renewal.
        // Copy receipts, current source ACL/version and the same run must all agree.
        private static async Task RequireInstalledPublicBuildAclAsync(Binding binding, JObject state, CancellationToken token, string selectedPath = null)
        {
            if (state?.Value<string>("SourceAuthority") != "InstalledPublicBuild/1") return;
            var source = MicroiEngine.GetService<IPublicSourceObjectStore>() ?? throw new InvalidOperationException("LargeTransferCapabilityMissing");
            var sourceClient = OsClientExtend.GetClient(state.Value<string>("SourceTenant"));
            await ProbeHealthAssetsAsync(((JArray)state["Assets"]).OfType<JObject>().Where(a => selectedPath == null || a.Value<string>("Path") == selectedPath), async (asset, ct) =>
            {
                ct.ThrowIfCancellationRequested();
                var progress = state["LargeTransfers"]?[PublicResourceOffloadProtocol.Digest(asset.Value<string>("Path"))] as JObject;
                var current = await source.DescribePublicObjectAsync(sourceClient, asset.Value<string>("ObjectKey"), ct).ConfigureAwait(false);
                ValidateInstalledPublicBuildReplicaMember(state, asset, progress, current, binding.ConfigHash);
            }, token).ConfigureAwait(false);
        }

        // The same completion path is used by Prepare and RefreshHealth. A successful
        // last NAS response is not authority to publish or renew a source which changed
        // while the response was in flight. All commits follow the final current check.
        internal static async Task CompletePublicBuildDeliveryAsync(JObject state,
            Func<CancellationToken, Task> probe, Func<CancellationToken, Task<JObject>> readSource,
            Func<CancellationToken, Task> requireAcl, Func<Task> ensureHeld,
            Func<Task> commit, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            await probe(token).ConfigureAwait(false);
            if (state?.Value<string>("SourceAuthority") == "InstalledPublicBuild/1")
            {
                var current = await readSource(token).ConfigureAwait(false);
                if (current?.Value<string>("SourceRevision") != state.Value<string>("SourceRevision")
                    || current.Value<string>("ConfiguredSourceBinding") != state.Value<string>("ConfiguredSourceBinding"))
                    throw new InvalidOperationException("PublicSourceChangedDuringCopy");
                await requireAcl(token).ConfigureAwait(false);
            }
            token.ThrowIfCancellationRequested();
            await ensureHeld().ConfigureAwait(false);
            token.ThrowIfCancellationRequested();
            await commit().ConfigureAwait(false);
        }

        private static readonly SemaphoreSlim InstalledPublicBuildRouteMetadataGate = new SemaphoreSlim(4, 4);

        // Synchronous primary/cache setup and the existing async SQL provider both sit
        // behind a fixed route deadline. Cancellation stops starting subsequent reads;
        // the semaphore remains held until the already-started provider request ends.
        internal static Task<JObject> ReadPublicBuildAuthorityWithinBudgetAsync(
            Func<CancellationToken, Task<JObject>> read, CancellationToken token)
        {
            async Task<JObject> Work()
            {
                await InstalledPublicBuildRouteMetadataGate.WaitAsync(token).ConfigureAwait(false);
                try
                {
                    token.ThrowIfCancellationRequested();
                    return await Task.Run(() => read(token), token).ConfigureAwait(false);
                }
                finally { InstalledPublicBuildRouteMetadataGate.Release(); }
            }
            return GenericAwaitBudgetAsync(Work(), token);
        }

        internal static void ValidateInstalledPublicBuildReplicaMember(JObject state, JObject asset, JObject progress,
            PublicSourceObjectDescriptor current, string targetConfigHash)
        {
            var prior = progress?["SourceDescriptor"]?.ToObject<PublicSourceObjectDescriptor>();
            if (progress?.Value<bool?>("Complete") != true || progress.Value<string>("RunId") != state.Value<string>("RunId")
                || progress.Value<string>("TargetConfigHash") != targetConfigHash
                || progress.Value<string>("TargetKey") != state.Value<string>("TargetPrefix") + asset.Value<string>("Path")
                || progress.Value<string>("VerifiedSha256") != asset.Value<string>("Sha256") || progress.Value<long>("VerifiedSize") != asset.Value<long>("Size")
                || prior == null || !prior.PublicReadVerified || prior.ObjectKey != asset.Value<string>("ObjectKey") || prior.Size != asset.Value<long>("Size"))
                throw new InvalidOperationException("InstalledPublicBuildReplicaProofRequired");
            if (current == null || !current.PublicReadVerified || current.ObjectKey != prior.ObjectKey || current.Size != prior.Size
                || current.StorageBindingHash != prior.StorageBindingHash || current.SourceVersion != prior.SourceVersion)
                throw new InvalidOperationException("CurrentPublicSourceAclRequired");
        }
    }
}
