using System;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        // 只读取当前租户主库的元数据，不读取源码、对象正文或私有凭据。
        private sealed class CurrentRuntimeMetadata
        {
            internal JObject Storage;
            internal JArray Applications;
            internal JArray Services;
            internal JArray Versions;
        }

        private static CurrentRuntimeMetadata ReadCurrentRuntimeMetadata(Binding binding, string tenant, string appKey)
        {
            var source = OsClientExtend.GetClient(tenant);
            // 保持原取数顺序：归属/提供商不匹配时，不读取另一存储租户的应用元数据。
            foreach (var field in new[] { "AliOssPublicEndpoint", "AliOssPublicBucketName" })
                if (source.OsClientModel.Value<string>(field) != binding.Client.OsClientModel.Value<string>(field))
                    throw new InvalidOperationException("PublicStorageOwnerMismatch");
            if (source.OsClientModel.Value<string>("HDFS") != "Aliyun")
                throw new InvalidOperationException("PublicSourceProviderUnsupported");
            var applications = JArray.FromObject(source.Db.FromSql("SELECT Id,AppId,AppKey,ApplicationType,IsPublic,IsDeleted,Status,BuildStatus,PublishProtocolVersion,PublishState,PublishFence,CommittedPublishVersionId,CommittedRuntimeManifestHash FROM sys_microistore WHERE (AppKey=@app OR AppId=@app) AND (IsDeleted IS NULL OR IsDeleted=0)")
                .AddInParameter("@app", appKey).ToArray());
            var application = applications.Count == 1 ? applications[0] as JObject : null;
            var key = application == null ? appKey : CurrentPublicApplicationLookupKey(application, appKey);
            var services = JArray.FromObject(source.Db.FromSql("SELECT BuildVersion,StorageMode,AssetManifestJson,AssetsJson FROM sys_microiservice WHERE MsKey=@app AND IsEnable=1 AND (IsDeleted IS NULL OR IsDeleted=0)")
                .AddInParameter("@app", key).ToArray());
            var versions = new JArray();
            var committedId = application?.Value<string>("CommittedPublishVersionId");
            if (!string.IsNullOrWhiteSpace(committedId))
                versions = JArray.FromObject(source.Db.FromSql("SELECT Id,AppId,IsDeleted,PublishProtocolVersion,PublishState,FencingToken,VersionNo,RequestFingerprint,ReleasePrefix,AssetManifestJson,RuntimeManifestHash FROM mci_ai_app_version WHERE Id=@id AND AppId=@application AND (IsDeleted IS NULL OR IsDeleted=0)")
                    .AddInParameter("@id", committedId).AddInParameter("@application", application.Value<string>("Id")).ToArray());
            return new CurrentRuntimeMetadata
            {
                Storage = new JObject
                {
                    ["HDFS"] = source.OsClientModel.Value<string>("HDFS"),
                    ["AliOssPublicEndpoint"] = source.OsClientModel.Value<string>("AliOssPublicEndpoint"),
                    ["AliOssPublicBucketName"] = source.OsClientModel.Value<string>("AliOssPublicBucketName")
                },
                Applications = applications, Services = services, Versions = versions
            };
        }

        /// <summary>
        /// Changed 只表示私有草稿变化；只有当前完整 Completed V3 仍可独立证明时才复用旧运行副本。
        /// 不能把缺少提交证明、Failed/Building 或私有应用当成“可回退到旧公开版本”。
        /// 返回不可变提交清单；调用方还必须逐项比对当前微服务投影，防止提前发布的新清单混入。
        /// </summary>
        internal static JArray ValidatePublicBuildAuthority(string tenant, string appKey, JObject application, JObject version)
        {
            var status = application?.Value<string>("BuildStatus");
            if (status == "Success") return null; // 保持旧成功/Legacy 的原有后续校验路径。
            if (status != "Changed") throw new InvalidOperationException("PublishedPublicApplicationRequired");
            var canonicalKey = application.Value<string>("AppKey");
            var type = application.Value<string>("ApplicationType");
            if (version == null || !PublicResourceOffloadProtocol.Identifier(tenant, 64)
                || !PublicResourceOffloadProtocol.Identifier(canonicalKey)
                || !string.Equals(canonicalKey, appKey, StringComparison.OrdinalIgnoreCase)
                || !(type == "MicroService" || type == "Web" || type == "UniApp")
                || application.Value<string>("Status") != "Published"
                || (application.Value<int?>("IsDeleted") ?? 0) != 0 || (version.Value<int?>("IsDeleted") ?? 0) != 0
                || (application["IsPublic"] != null && application["IsPublic"].Type != JTokenType.Null && application.Value<int>("IsPublic") != 1)
                || application.Value<int?>("PublishProtocolVersion") != 3 || version.Value<int?>("PublishProtocolVersion") != 3
                || application.Value<string>("PublishState") != "Completed" || version.Value<string>("PublishState") != "Completed"
                || string.IsNullOrWhiteSpace(application.Value<string>("Id"))
                || application.Value<string>("Id") != version.Value<string>("AppId")
                || string.IsNullOrWhiteSpace(version.Value<string>("Id"))
                || application.Value<string>("CommittedPublishVersionId") != version.Value<string>("Id"))
                throw new InvalidOperationException("CommittedRuntimeRequired");
            var fence = Number(application, "PublishFence");
            if (fence <= 0 || fence != Number(version, "FencingToken"))
                throw new InvalidOperationException("CommittedRuntimeRequired");
            var name = version.Value<string>("VersionNo");
            var fingerprint = version.Value<string>("RequestFingerprint");
            var expectedHash = application.Value<string>("CommittedRuntimeManifestHash");
            if (!PublicResourceOffloadProtocol.AssetPath(name) || name.Contains('/')
                || !PublicResourceOffloadProtocol.Hash(fingerprint) || !PublicResourceOffloadProtocol.Hash(expectedHash)
                || expectedHash != version.Value<string>("RuntimeManifestHash"))
                throw new InvalidOperationException("CommittedRuntimeManifestMismatch");
            var prefix = "microi/application-assets/v3/tenants/" + tenant.ToLowerInvariant()
                + "/kinds/runtime/apps/" + canonicalKey + "/releases/" + name + "/requests/" + fingerprint;
            if (version.Value<string>("ReleasePrefix") != prefix)
                throw new InvalidOperationException("CommittedRuntimeManifestMismatch");
            var assets = JArray.Parse(version.Value<string>("AssetManifestJson") ?? "[]");
            if (assets.Count == 0 || assets.Count > 10000)
                throw new InvalidOperationException("CompletePublicManifestRequired");
            var selected = new JArray();
            foreach (var asset in assets.OfType<JObject>())
            {
                var path = Text(asset, "Path", "path");
                var hash = AssetSha256(asset);
                var size = Number(asset, "Size", "size");
                if (!PublicResourceOffloadProtocol.AssetPath(path) || !PublicResourceOffloadProtocol.Hash(hash) || size <= 0)
                    throw new InvalidOperationException("AuthoritativePublicAssetRequired");
                selected.Add(new JObject { ["Path"] = path, ["ObjectKey"] = prefix + "/assets/" + path, ["Sha256"] = hash, ["Size"] = size });
            }
            if (selected.Count != assets.Count || selected.Select(a => a.Value<string>("Path")).Distinct(StringComparer.Ordinal).Count() != selected.Count)
                throw new InvalidOperationException("CompleteUniquePublicManifestRequired");
            var sorted = new JArray(selected.OrderBy(a => a.Value<string>("Path"), StringComparer.Ordinal));
            var actual = string.Join("\n", sorted.Select(a => a.Value<string>("Path") + "\t" + a.Value<string>("Sha256") + "\t" + a.Value<long>("Size").ToString(CultureInfo.InvariantCulture)));
            if (PublicResourceOffloadProtocol.Digest(actual) != expectedHash)
                throw new InvalidOperationException("CommittedRuntimeManifestMismatch");
            return sorted;
        }
    }
}
