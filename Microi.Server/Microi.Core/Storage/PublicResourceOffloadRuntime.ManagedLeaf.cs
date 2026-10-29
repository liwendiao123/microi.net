using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        // Called only after MicroAppController selected an authorized server-side
        // manifest entry. Not a V8 API and never accepts a client-selected owner.
        internal static Task<string> ResolveManagedLeafAsync(string tenant, string appKey, string version,
            string assetPath, JObject manifestAsset, bool originalStorage, CancellationToken token)
            => ResolveManagedLeafCoreAsync(tenant, appKey, version, assetPath, manifestAsset, originalStorage,
                token, ResolvePublicObjectsAsync);

        internal static async Task<string> ResolveManagedLeafCoreAsync(string tenant, string appKey, string version,
            string assetPath, JObject manifestAsset, bool originalStorage, CancellationToken token,
            Func<IReadOnlyCollection<string>, CancellationToken, Task<DosResult>> resolve)
        {
            try
            {
                if (originalStorage || token.IsCancellationRequested || resolve == null) return null;
                var candidate = ManagedLeafCandidate(tenant, appKey, version, assetPath, manifestAsset);
                if (candidate == null) return null;
                // Existing generic native selection rechecks signed durable Ready,
                // current source ACL/version/binding, target binding and health.
                var selected = await resolve(new[] { candidate.Value<string>("ObjectKey") }, token).ConfigureAwait(false);
                token.ThrowIfCancellationRequested();
                return ManagedLeafSelectedUrl(candidate, selected, DateTimeOffset.UtcNow.ToUnixTimeSeconds());
            }
            catch { return null; } // Preserve the existing managed-origin delivery.
        }

        internal static JObject ManagedLeafCandidate(string tenant, string appKey, string version,
            string assetPath, JObject manifestAsset)
        {
            if (!PublicResourceOffloadProtocol.Identifier(tenant, 64)
                || !PublicResourceOffloadProtocol.Identifier(appKey)
                || !PublicResourceOffloadProtocol.AssetPath(version) || version.Contains('/')
                || !PublicResourceOffloadProtocol.AssetPath(assetPath) || manifestAsset == null) return null;
            var extension = Path.GetExtension(assetPath);
            // HTML/scripts/styles and JSON entry/config documents stay on their
            // existing authority chain. GLB requires the generic verified closure.
            if (!(GenericLeafExtensions.Contains(extension) && !extension.Equals(".json", StringComparison.OrdinalIgnoreCase))
                && !extension.Equals(".glb", StringComparison.OrdinalIgnoreCase)) return null;
            string ExactAliases(params string[] names)
            {
                string value = null;
                foreach (var name in names)
                {
                    var item = manifestAsset[name];
                    if (item == null || item.Type == JTokenType.Null) continue;
                    if (item.Type != JTokenType.String || string.IsNullOrEmpty(item.Value<string>())) return null;
                    if (value != null && value != item.Value<string>()) return null;
                    value = item.Value<string>();
                }
                return value;
            }
            if (ExactAliases("Path", "path") != assetPath) return null;
            var key = ExactAliases("HdfsPath", "hdfsPath", "PublishHdfsPath", "publishHdfsPath",
                "FilePathName", "filePathName", "FilePath", "filePath");
            if (!PublicResourceOffloadProtocol.PublicObject(tenant, key)) return null;
            var legacy = tenant.ToLowerInvariant() + "/micro-app/" + appKey + "/";
            var v3 = "microi/application-assets/v3/tenants/" + tenant.ToLowerInvariant()
                + "/kinds/runtime/apps/" + appKey + "/releases/" + version + "/requests/";
            var exactLegacy = key == legacy + assetPath || key == legacy + version + "/" + assetPath;
            var exactV3 = key.StartsWith(v3, StringComparison.Ordinal)
                && key.Length > v3.Length + 64 && PublicResourceOffloadProtocol.Hash(key.Substring(v3.Length, 64))
                && key.Substring(v3.Length + 64) == "/assets/" + assetPath;
            if (!exactLegacy && !exactV3) return null;
            var hash = AssetSha256(manifestAsset);
            if (!PublicResourceOffloadProtocol.Hash(hash)) return null;
            long? size = null;
            foreach (var name in new[] { "Size", "size" })
            {
                var item = manifestAsset[name];
                if (item == null || item.Type == JTokenType.Null) continue;
                if (item.Type != JTokenType.Integer) return null;
                long value;
                try { value = item.Value<long>(); } catch { return null; }
                if (value <= 0 || size.HasValue && size.Value != value) return null;
                size = value;
            }
            return size.HasValue ? new JObject { ["ObjectKey"] = key, ["Sha256"] = hash, ["Size"] = size.Value } : null;
        }

        internal static string ManagedLeafSelectedUrl(JObject candidate, DosResult result, long now)
        {
            if (candidate == null || result?.Code != 1 || !(result.Data is JObject data)
                || data.Value<string>("Protocol") != "GenericPublicResourceRoutes/1"
                || data.Value<bool?>("BindingUnavailable") == true || !(data["Routes"] is JArray routes)
                || routes.Count != 1 || !(routes[0] is JObject row) || !(data["Binding"] is JObject binding)
                || row.Value<bool?>("UseBackup") != true || row.Value<string>("ObjectKey") != candidate.Value<string>("ObjectKey")
                || row.Value<string>("VerifiedSha256") != candidate.Value<string>("Sha256")
                || row["VerifiedSize"]?.Type != JTokenType.Integer || row.Value<long>("VerifiedSize") != candidate.Value<long>("Size")
                || row["ExpiresAtUtc"]?.Type != JTokenType.Integer
                || row.Value<long>("ExpiresAtUtc") <= now || row.Value<long>("ExpiresAtUtc") > now + 120) return null;
            var config = data.Value<string>("TargetConfigHash");
            var owner = binding.Value<string>("StorageOwnerTenant");
            var bucket = binding.Value<string>("PublicBucket");
            var origin = PublicResourceOffloadProtocol.HttpsOrigin(binding.Value<string>("BackupOrigin"));
            if (!PublicResourceOffloadProtocol.Hash(config) || config != binding.Value<string>("TargetConfigHash")
                || config != row.Value<string>("TargetConfigHash") || !PublicResourceOffloadProtocol.Identifier(owner, 64)
                || !PublicResourceOffloadProtocol.Identifier(bucket, 63) || origin == null
                || !PublicResourceOffloadProtocol.Hash(row.Value<string>("ResourceId"))
                || !PublicResourceOffloadProtocol.Hash(row.Value<string>("SourceRevision"))) return null;
            var prefix = origin + "/" + bucket + "/_microi-hotspot/public/v3/" + owner.ToLowerInvariant() + "/"
                + row.Value<string>("ResourceId") + "/" + row.Value<string>("SourceRevision") + "/";
            var url = row.Value<string>("Url");
            var suffix = "/" + string.Join("/", candidate.Value<string>("ObjectKey").Split('/').Select(Uri.EscapeDataString));
            if (url == null || !url.StartsWith(prefix, StringComparison.Ordinal) || url.Length != prefix.Length + 32 + suffix.Length
                || !url.Substring(prefix.Length, 32).All(c => c >= '0' && c <= '9' || c >= 'a' && c <= 'f')
                || url.Substring(prefix.Length + 32) != suffix) return null;
            return url;
        }
    }
}
