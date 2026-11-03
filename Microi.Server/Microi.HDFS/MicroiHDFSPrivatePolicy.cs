using System;
using System.Threading;
using System.Threading.Tasks;
using Aliyun.OSS;
using Aliyun.OSS.Common;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class MicroiHDFSAliyun : IPrivateStoragePolicyProbe
    {
        public async Task<DosResult> VerifyPrivateStoragePolicyAsync(OsClientSecret tenant, CancellationToken token)
        {
            try
            {
                var config = tenant?.OsClientModel ?? throw new InvalidOperationException();
                var bucket = config.Value<string>("AliOssPrivateBucketName");
                if (string.IsNullOrWhiteSpace(bucket) || bucket == config.Value<string>("AliOssPublicBucketName"))
                    return new DosResult(0, null, "PrivateUploadSeparatePrivateBucketRequired");
                var client = new OssClient(config.Value<string>("AliOssPrivateEndpoint"),
                    config.Value<string>("AliOssPrivateAccessKeyId"), config.Value<string>("AliOssPrivateAccessKeySecret"));
                var acl = await Task.Run(() => client.GetBucketAcl(bucket), token).ConfigureAwait(false);
                string policy;
                try { policy = (await Task.Run(() => client.GetBucketPolicy(bucket), token).ConfigureAwait(false))?.Policy; }
                catch (OssException exception) when (exception.ErrorCode == "NoSuchBucketPolicy") { policy = ""; }
                return acl?.ACL == CannedAccessControlList.Private && MicroiHDFSMinIO.IsPrivateUploadBucketPolicy(policy)
                    ? new DosResult(1, new { PrivateBucketPolicyVerified = true })
                    : new DosResult(0, null, "PrivateUploadPrivateBucketPolicyRequired");
            }
            catch (OperationCanceledException) { throw; }
            catch { return new DosResult(0, null, "PrivateUploadPrivateBucketPolicyUnavailable"); }
        }
    }

    public partial class MicroiHDFSAmazonS3 : IPrivateStoragePolicyProbe
    {
        public Task<DosResult> VerifyPrivateStoragePolicyAsync(OsClientSecret tenant, CancellationToken token)
            // S3 also has bucket/object ACLs and public-access-block rules. A MinIO
            // policy-only check is not evidence that an S3 bucket is private.
            => Task.FromResult(new DosResult(0, null, "PrivateUploadProviderPolicyProofUnsupported"));
    }
}
