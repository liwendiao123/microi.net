using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Minio.DataModel.Args;
using Minio.Exceptions;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class MicroiHDFSMinIO : IPrivateStoragePolicyProbe
    {
        public static bool IsPrivateUploadBucketPolicy(string policy)
        {
            if (string.IsNullOrWhiteSpace(policy)) return true;
            try
            {
                var document = JObject.Parse(policy);
                var statements = document["Statement"] as JArray;
                if (statements == null) return false;
                // 桶策略出现任意 Allow 都失败关闭，避免把条件授权或未知主体误认成私有。
                // 无资源策略不影响服务端凭据通过 IAM 正常读写。
                return statements.All(s => s.Type == JTokenType.Object && s.Value<string>("Effect") == "Deny");
            }
            catch { return false; }
        }

        public async Task<DosResult> VerifyPrivateStoragePolicyAsync(OsClientSecret tenant, CancellationToken token)
        {
            try
            {
                var c = tenant?.OsClientModel ?? throw new InvalidOperationException();
                var bucket = c.Value<string>("MinIOPrivateBucketName");
                if (string.IsNullOrWhiteSpace(bucket) || bucket == c.Value<string>("MinIOPublicBucketName"))
                    return new DosResult(0, null, "PrivateUploadSeparatePrivateBucketRequired");
                using var client = BuildMinioClient(c.Value<string>("MinIOEndPoint"), c.Value<int?>("MinIOPrivateEndPointSSL") == 1,
                    c.Value<string>("MinIOAccessKey"), c.Value<string>("MinIOSecretKey"), c.Value<string>("MinIORegion"));
                if (!await client.BucketExistsAsync(new BucketExistsArgs().WithBucket(bucket), token).ConfigureAwait(false))
                    return new DosResult(0, null, "PrivateUploadPrivateBucketMissing");
                string policy;
                try { policy = await client.GetPolicyAsync(new GetPolicyArgs().WithBucket(bucket), token).ConfigureAwait(false); }
                // MinIO 7 的真实 NoSuchBucketPolicy 会保留解析后的 Code，但不填 ServerResponse。
                // 仅识别此精确结构化错误码；AccessDenied、无桶及网络异常仍走失败关闭。
                catch (MinioException exception) when (exception.Response?.Code == "NoSuchBucketPolicy") { policy = ""; }
                return IsPrivateUploadBucketPolicy(policy)
                    ? new DosResult(1, new { PrivateBucketPolicyVerified = true })
                    : new DosResult(0, null, "PrivateUploadPrivateBucketPolicyRequired");
            }
            catch (OperationCanceledException) { throw; }
            catch { return new DosResult(0, null, "PrivateUploadPrivateBucketPolicyUnavailable"); }
        }
    }
}
