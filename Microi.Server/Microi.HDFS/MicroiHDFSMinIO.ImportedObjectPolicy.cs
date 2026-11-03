using System;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Minio.DataModel.Args;
using Minio.Exceptions;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class MicroiHDFSMinIO : IExplicitPublicObjectPolicyStore
    {
        public async Task<DosResult> SetVerifiedImportedObjectReadAsync(OsClientSecret storageOwner, string tenant,
            string finalKey, bool allow, IMicroiLockLease storageLease, CancellationToken token)
        {
            if (storageLease == null || !PublicReplicaPolicy.IsImportedFinalKey(tenant, finalKey)
                || !string.Equals(storageOwner?.OsClient, tenant, StringComparison.OrdinalIgnoreCase))
                return new DosResult(0, null, "PrivateUploadPublicPolicyScopeInvalid");
            try
            {
                var config = storageOwner.OsClientModel; var bucket = config.Value<string>("MinIOPublicBucketName");
                if (string.IsNullOrWhiteSpace(bucket) || bucket == config.Value<string>("MinIOPrivateBucketName"))
                    return new DosResult(0, null, "PrivateUploadSeparatePrivateBucketRequired");
                using var client = BuildMinioClient(config.Value<string>("MinIOEndPoint"), config.Value<int?>("MinIOPrivateEndPointSSL") == 1,
                    config.Value<string>("MinIOAccessKey"), config.Value<string>("MinIOSecretKey"), config.Value<string>("MinIORegion"));
                async Task<string> Read()
                {
                    try { return await client.GetPolicyAsync(new GetPolicyArgs().WithBucket(bucket), token).ConfigureAwait(false); }
                    catch (MinioException e) when (e.Response?.Code == "NoSuchBucketPolicy")
                    { return "{\"Version\":\"2012-10-17\",\"Statement\":[]}"; }
                }
                return await UpdateImportedObjectPolicyAsync(tenant, finalKey, bucket, allow, Read,
                    async value => {
                        if (((JArray)JObject.Parse(value)["Statement"]).Count == 0)
                            await client.RemovePolicyAsync(new RemovePolicyArgs().WithBucket(bucket), token).ConfigureAwait(false);
                        else await client.SetPolicyAsync(new SetPolicyArgs().WithBucket(bucket).WithPolicy(value), token).ConfigureAwait(false);
                    }, () => storageLease.EnsureHeldAsync(), token).ConfigureAwait(false);
            }
            catch { return new DosResult(0, null, "PrivateUploadPublicPolicyUnavailable"); }
        }

        internal static async Task<DosResult> UpdateImportedObjectPolicyAsync(string tenant, string finalKey, string bucket,
            bool allow, Func<Task<string>> read, Func<string, Task> write, Func<Task> ensureLease, CancellationToken token)
        {
            PublicReplicaPolicy.Revocation change = null; var attemptedWrite = false;
            try
            {
                await ensureLease().ConfigureAwait(false);
                change = PublicReplicaPolicy.PrepareImportedObject(await read().ConfigureAwait(false), bucket, tenant, finalKey, allow);
                await PublicReplicaPolicy.ApplyAsync(change, read,
                    async value => { attemptedWrite = true; await write(value).ConfigureAwait(false); }, ensureLease, token).ConfigureAwait(false);
                return new DosResult(1, new { ExactObjectOnly = true, PolicyReadbackVerified = true, AnonymousGetObjectAllowed = allow,
                    Changed = change.Changed, ListsAllowed = false, WritesAllowed = false });
            }
            catch (OperationCanceledException)
            { return new DosResult(0, new { MayHaveAddedGrant = allow && change?.Changed == true && attemptedWrite }, "PrivateUploadPublicPolicyCancelled"); }
            catch { return new DosResult(0, new { MayHaveAddedGrant = allow && change?.Changed == true && attemptedWrite }, "PrivateUploadPublicPolicyUpdateFailed"); }
        }
    }
}
