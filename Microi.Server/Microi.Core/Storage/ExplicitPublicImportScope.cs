using System;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>专用公开导入的固定范围。字段空时保持旧协议，公开目标与旧 Completed 来源分别绑定。</summary>
    public static class ExplicitPublicImportScope
    {
        public const string BucketField = "MinIOExplicitPublicBucketName";
        public const string PrivateSegment = "microi-explicit-publication";
        public const string Protocol = "ExplicitPublicImportPromotion/1";
        public static bool OrdinaryWriteDenied(HDFSParam param)
        {
            if (param == null || ReservedPrivatePath(param.FileFullPath) || ReservedPrivatePath(param.DestPath)) return true;
            var config = param.ClientModel?.OsClientModel;
            if (!Configured(config)) return false;
            var reserved = config.Value<string>(BucketField);
            var selected = config.Value<string>(param.Limit == true ? "MinIOPrivateBucketName" : "MinIOPublicBucketName");
            return string.Equals(reserved, selected, StringComparison.OrdinalIgnoreCase);
        }
        public static bool Configured(JObject config) => !string.IsNullOrWhiteSpace(config?.Value<string>(BucketField));
        public static bool ReservedPrivatePath(string key)
        {
            // 普通路径不能通过编码、大小写或反斜线写入提升暂存/私有回执。
            var value = key ?? "";
            for (var i = 0; i < 2; i++) { try { value = Uri.UnescapeDataString(value); } catch { return true; } }
            return value.Replace('\\', '/').Split('/').Any(p => string.Equals(p, PrivateSegment, StringComparison.OrdinalIgnoreCase));
        }
        public static string Bucket(JObject config)
        {
            var bucket = config?.Value<string>(BucketField);
            if (!Regex.IsMatch(bucket ?? "", @"\A[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\z") || bucket.Contains("..")
                || Regex.IsMatch(bucket, @"\A\d+\.\d+\.\d+\.\d+\z")
                || bucket == config.Value<string>("MinIOPublicBucketName") || bucket == config.Value<string>("MinIOPrivateBucketName"))
                throw new InvalidOperationException("PrivateUploadExplicitBucketInvalid");
            return bucket;
        }
        public static string Origin(string text)
        {
            if (!Uri.TryCreate(text, UriKind.Absolute, out var uri) || uri.Scheme != "https" || uri.UserInfo.Length != 0
                || uri.AbsolutePath != "/" || uri.Query.Length != 0 || uri.Fragment.Length != 0)
                throw new InvalidOperationException("PrivateUploadExplicitOriginInvalid");
            return uri.GetLeftPart(UriPartial.Authority).ToLowerInvariant();
        }
        public static string Binding(string tenant, JObject config, string origin)
        {
            var value = new JObject { ["Protocol"] = Protocol, ["Tenant"] = tenant.ToLowerInvariant(),
                ["Bucket"] = Bucket(config), ["Origin"] = Origin(origin) };
            foreach (var field in new[] { "MinIOEndPoint", "MinIOEndPointInternet", "MinIOEndPointSSL", "MinIOPrivateEndPointSSL",
                "MinIORegion", "MinIOAccessKey", "MinIOSecretKey", "MinIOPrivateBucketName", "MinIOPublicBucketName" }) value[field] = config[field];
            var secret = config.Value<string>("AuthSecret");
            if (secret == null || secret.Length < 16) throw new InvalidOperationException("PrivateUploadSigningConfigurationMissing");
            using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret));
            return Hex(hmac.ComputeHash(Encoding.UTF8.GetBytes(value.ToString(Formatting.None))));
        }
        public static bool Hash(string value) => Regex.IsMatch(value ?? "", @"\A[a-f0-9]{64}\z");
        public static string Hex(byte[] bytes) => BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
        public static string PublicKey(string tenant, JObject verified)
        {
            var session = verified?.Value<string>("SessionId"); var sha = verified?.Value<string>("Sha256");
            var file = verified?.Value<string>("FileName");
            if (!Regex.IsMatch(tenant ?? "", @"\A[a-z0-9_-]{1,64}\z") || !Regex.IsMatch(session ?? "", @"\Afup1-[a-f0-9]{40}\z")
                || !Hash(sha) || string.IsNullOrWhiteSpace(file) || file != file.Trim() || file == "." || file == ".."
                || file.EndsWith(".", StringComparison.Ordinal) || Encoding.UTF8.GetByteCount(file) > 240
                || file.Any(c => c < 32 || "<>:\"/\\|?*%$".Contains(c))
                || verified.Value<string>("Status") != "Completed" || verified.Value<string>("Target") != "BackupPublic"
                || verified.Value<bool?>("PublishPublic") != true || verified.Value<long>("TotalSize") <= 0
                || verified.Value<string>("FilePathName") != tenant + "/public-import-objects/" + session + "/" + file)
                throw new InvalidOperationException("PrivateUploadExplicitSourceInvalid");
            return "public/v1/" + tenant + "/" + session + "/" + sha + "/" + file;
        }
        public static Uri PublicUrl(string origin, string bucket, string tenant, JObject verified)
        {
            if (!Regex.IsMatch(bucket ?? "", @"\A[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\z") || bucket.Contains(".."))
                throw new InvalidOperationException("PrivateUploadExplicitBucketInvalid");
            return new Uri(Origin(origin) + "/" + Uri.EscapeDataString(bucket) + "/"
                + string.Join("/", PublicKey(tenant, verified).Split('/').Select(Uri.EscapeDataString)));
        }
    }
}
