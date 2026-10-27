using System;
using System.Globalization;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    // Historical downloads are immutable application assets, not current runtime aliases or
    // generic leaf registrations. The whole committed manifest authenticates one exact path.
    internal static class HistoricalApplicationAssetProtocol
    {
        internal const long MaximumBytes = 2L * 1024 * 1024 * 1024;
        internal static void Identity(string tenant, string app, string versionId, string path)
        {
            if (!PublicResourceOffloadProtocol.Identifier(tenant, 64) || !PublicResourceOffloadProtocol.Identifier(app)
                || !PublicResourceOffloadProtocol.Identifier(versionId, 200) || !PublicResourceOffloadProtocol.AssetPath(path)
                || !new[] { ".exe", ".dmg", ".zip" }.Contains(Path.GetExtension(path).ToLowerInvariant()))
                throw new InvalidOperationException("HistoricalAssetIdentityInvalid");
        }
        internal static string Id(string tenant, string app, string versionId, string path)
        {
            Identity(tenant, app, versionId, path);
            return PublicResourceOffloadProtocol.Digest(tenant.ToLowerInvariant() + "\n" + app + "\n" + versionId + "\n" + path);
        }
        internal static JObject Snapshot(string tenant, string app, string versionId, string path, JObject application, JObject version)
        {
            Identity(tenant, app, versionId, path);
            if (application == null || version == null || application.Value<string>("AppKey") != app
                || application.Value<string>("Status") != "Published"
                || !new[] { "Web", "UniApp" }.Contains(application.Value<string>("ApplicationType"))
                || application.Value<int?>("IsDeleted") == 1 || version.Value<int?>("IsDeleted") == 1
                || application["IsPublic"] != null && application["IsPublic"].Type != JTokenType.Null && application.Value<int>("IsPublic") != 1
                || string.IsNullOrEmpty(application.Value<string>("Id")) || application.Value<string>("Id") != version.Value<string>("AppId")
                || version.Value<string>("Id") != versionId || version.Value<int?>("PublishProtocolVersion") != 3
                || version.Value<string>("PublishState") != "Completed")
                throw new InvalidOperationException("HistoricalCommittedPublicVersionRequired");
            var name = version.Value<string>("VersionNo");
            var request = version.Value<string>("RequestFingerprint");
            if (!PublicResourceOffloadProtocol.AssetPath(name) || name.Contains('/') || !PublicResourceOffloadProtocol.Hash(request))
                throw new InvalidOperationException("HistoricalVersionIdentityInvalid");
            var prefix = "microi/application-assets/v3/tenants/" + tenant.ToLowerInvariant()
                + "/kinds/runtime/apps/" + app + "/releases/" + name + "/requests/" + request;
            if (version.Value<string>("ReleasePrefix") != prefix) throw new InvalidOperationException("HistoricalReleasePrefixMismatch");
            var manifest = JArray.Parse(version.Value<string>("AssetManifestJson") ?? "[]");
            if (manifest.Count == 0 || manifest.Count > 10000 || manifest.Any(x => !(x is JObject)))
                throw new InvalidOperationException("HistoricalCompleteManifestRequired");
            var files = manifest.OfType<JObject>().ToArray();
            if (files.Any(x => !PublicResourceOffloadProtocol.AssetPath(x.Value<string>("Path"))
                || !PublicResourceOffloadProtocol.Hash(x.Value<string>("Sha256")) || x["Size"]?.Type != JTokenType.Integer
                || x.Value<long>("Size") < 0 || x["IsEntry"]?.Type != JTokenType.Boolean)
                || files.Select(x => x.Value<string>("Path")).Distinct(StringComparer.OrdinalIgnoreCase).Count() != files.Length
                || files.Count(x => x.Value<bool>("IsEntry")) != 1
                || files.Single(x => x.Value<bool>("IsEntry")).Value<string>("Path") != version.Value<string>("EntryPath"))
                throw new InvalidOperationException("HistoricalManifestInvalid");
            var raw = string.Join("\n", files.OrderBy(x => x.Value<string>("Path"), StringComparer.Ordinal)
                .Select(x => x.Value<string>("Path") + "\t" + x.Value<string>("Sha256") + "\t" + x.Value<long>("Size").ToString(CultureInfo.InvariantCulture)));
            if (PublicResourceOffloadProtocol.Digest(raw) != version.Value<string>("RuntimeManifestHash"))
                throw new InvalidOperationException("HistoricalManifestHashMismatch");
            var asset = files.SingleOrDefault(x => x.Value<string>("Path") == path);
            if (asset == null || asset.Value<long>("Size") <= 0 || asset.Value<long>("Size") > MaximumBytes)
                throw new InvalidOperationException("HistoricalAssetNotInBoundedManifest");
            return new JObject { ["ArchiveId"] = Id(tenant, app, versionId, path), ["SourceTenant"] = tenant.ToLowerInvariant(),
                ["AppKey"] = app, ["VersionId"] = versionId, ["VersionNo"] = name, ["RequestFingerprint"] = request,
                ["RuntimeManifestHash"] = version["RuntimeManifestHash"], ["AssetPath"] = path, ["ObjectKey"] = prefix + "/assets/" + path,
                ["Sha256"] = asset["Sha256"], ["Size"] = asset["Size"] };
        }
        internal static string Revision(JObject snapshot, PublicSourceObjectDescriptor source, string configuredSource)
        {
            if (source == null || !source.PublicReadVerified || source.ObjectKey != snapshot.Value<string>("ObjectKey")
                || source.Size != snapshot.Value<long>("Size") || !PublicResourceOffloadProtocol.Hash(configuredSource)
                || string.IsNullOrEmpty(source.SourceVersion) || string.IsNullOrEmpty(source.StorageBindingHash))
                throw new InvalidOperationException("HistoricalPublicSourceMismatch");
            return PublicResourceOffloadProtocol.Digest(snapshot.ToString(Formatting.None) + "\n" + configuredSource
                + "\n" + source.StorageBindingHash + "\n" + source.SourceVersion);
        }
        internal static string Prefix(string owner, JObject state)
        {
            var id = state.Value<string>("ArchiveId"); var revision = state.Value<string>("SourceRevision"); var run = state.Value<string>("RunId");
            if (!PublicResourceOffloadProtocol.Identifier(owner,64) || !PublicResourceOffloadProtocol.Hash(id)
                || !PublicResourceOffloadProtocol.Hash(revision) || run == null || run.Length != 32 || run.Any(x => !"0123456789abcdef".Contains(x)))
                throw new InvalidOperationException("HistoricalReplicaIdentityInvalid");
            return "_microi-hotspot/public/v3/" + owner.ToLowerInvariant() + "/" + id + "/" + revision + "/" + run + "/";
        }
        internal static bool Ready(JObject state, string sourceRevision, string sourceBinding, string target, long now) =>
            state?.Value<string>("State") == "Ready" && state.Value<bool?>("Enabled") == true
            && state.Value<bool?>("RevocationPending") != true && state.Value<string>("SourceRevision") == sourceRevision
            && state.Value<string>("ConfiguredSourceBinding") == sourceBinding && state.Value<string>("TargetConfigHash") == target
            && state.Value<long?>("HealthValidUntilUtc") > now;
    }
}
