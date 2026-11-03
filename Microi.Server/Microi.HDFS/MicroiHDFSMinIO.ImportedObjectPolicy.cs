using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Minio;
using Minio.DataModel.Args;
using Minio.Exceptions;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class MicroiHDFSMinIO : IExplicitPublicObjectPolicyStore, IExplicitPublicObjectPolicyInspector
    {
        // 只在可信后端识别有限阶段/原因；SDK 的自由错误信息、策略与地址都不能进入响应。
        private sealed class ImportedPolicyDiagnostic
        {
            internal string Stage = "Scope";
            internal int? PolicyBytes, StatementCount, ResourceCount, DuplicateResourceCount, CompactPolicyBytes;
            internal bool AttemptedWrite;
            internal Exception WriteError;

            internal void ObservePolicy(string text)
            {
                if (text == null) return;
                PolicyBytes = Encoding.UTF8.GetByteCount(text);
                if (PolicyBytes <= 1048576) try {
                    var p = JObject.Parse(text, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
                    if (p["Statement"] is JArray statements) {
                        StatementCount = statements.Count; ResourceCount = 0; DuplicateResourceCount = 0;
                        foreach (var statement in statements.OfType<JObject>()) {
                            var resources = statement["Resource"] is JArray array ? array.OfType<JValue>().Where(x => x.Type == JTokenType.String).Select(x => x.Value<string>()).ToArray()
                                : statement["Resource"]?.Type == JTokenType.String ? new[] { statement.Value<string>("Resource") } : Array.Empty<string>();
                            ResourceCount += resources.Length; DuplicateResourceCount += resources.Length - resources.Distinct(StringComparer.Ordinal).Count();
                        }
                        CompactPolicyBytes = Encoding.UTF8.GetByteCount(p.ToString(Newtonsoft.Json.Formatting.None));
                    }
                } catch { /* 坏策略保留字节数，结构值未知；主校验仍失败关闭。 */ }
            }

            internal JObject Fields(bool readOnly) => new JObject {
                ["ReadOnly"] = readOnly, ["AttemptedWrite"] = AttemptedWrite,
                ["PolicyBytes"] = PolicyBytes, ["PolicyStatementCount"] = StatementCount,
                ["PolicyResourceCount"] = ResourceCount, ["PolicyDuplicateResourceCount"] = DuplicateResourceCount, ["CompactPolicyBytes"] = CompactPolicyBytes };

            internal JObject Failure(Exception exception, bool readOnly)
            {
                var stage = Stage;
                // SET 失败但回读正确时本方法不会执行；只有实际回读不一致才保留已知 SDK 拒绝原因。
                if (exception is InvalidOperationException && exception.Message == "BackupPublicPolicyReadbackMismatch" && WriteError != null)
                { exception = WriteError; stage = "WritePolicy"; }
                var reason = "Unknown"; string sdk = null;
                if (exception is OperationCanceledException) reason = "Cancelled";
                else if (exception is AuthorizationException) reason = "SignatureRejected";
                else if (exception is MinioException minio)
                {
                    switch (minio.Response?.Code)
                    {
                        case "AccessDenied": case "AllAccessDisabled": sdk = minio.Response.Code; reason = "AccessDenied"; break;
                        case "SignatureDoesNotMatch": case "InvalidAccessKeyId": case "InvalidToken": case "ExpiredToken": sdk = minio.Response.Code; reason = "SignatureRejected"; break;
                        case "NoSuchBucket": sdk = "NoSuchBucket"; reason = "NoSuchBucket"; break;
                        case "MalformedPolicy": case "InvalidArgument": case "InvalidRequest": sdk = minio.Response.Code; reason = "PolicyInvalid"; break;
                        case "PolicyTooLarge": sdk = "PolicyTooLarge"; reason = "PolicyCapacityReached"; break;
                    }
                    // SDK 7 的部分明确异常不保留 Response.Code；只按类型补充原因，不解析自由文本。
                    if (reason == "Unknown")
                    {
                        if (minio is AccessDeniedException) reason = "AccessDenied";
                        else if (minio is BucketNotFoundException) reason = "NoSuchBucket";
                        else if (minio is ConnectionException) reason = "TransportUnavailable";
                    }
                }
                else if (exception is HttpRequestException || exception is IOException || exception is System.Net.Sockets.SocketException)
                    reason = "TransportUnavailable";
                else if (stage.StartsWith("Lease", StringComparison.Ordinal)) reason = "LeaseLost";
                else if (exception is InvalidOperationException)
                {
                    switch (exception.Message)
                    {
                        case "PrivateUploadPublicPolicyObjectInvalid": case "PrivateUploadPublicPolicyScopeInvalid": case "PrivateUploadSeparatePrivateBucketRequired": reason = "ScopeInvalid"; break;
                        case "BackupPublicPolicyInvalid": reason = "PolicyInvalid"; break;
                        case "PrivateUploadPublicPolicyConflict": reason = "ManagedStatementConflict"; break;
                        case "PrivateUploadPublicPolicyCapacityReached": reason = "PolicyCapacityReached"; break;
                        case "BackupPublicPolicyChanged": reason = "PolicyChanged"; break;
                        case "BackupPublicPolicyReadbackMismatch": reason = "PolicyReadbackMismatch"; break;
                    }
                }
                var output = Fields(readOnly); output["FailureStage"] = stage; output["ReasonCode"] = reason;
                if (sdk != null) output["SdkCode"] = sdk;
                output["PolicyValidationPassed"] = false; return output;
            }
        }

        private static void RequireImportedScope(OsClientSecret owner, string tenant, string key)
        {
            if (!PublicReplicaPolicy.IsImportedFinalKey(tenant, key)
                || !string.Equals(owner?.OsClient, tenant, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("PrivateUploadPublicPolicyScopeInvalid");
            var config = owner.OsClientModel; var bucket = config.Value<string>("MinIOPublicBucketName");
            if (string.IsNullOrWhiteSpace(bucket) || bucket == config.Value<string>("MinIOPrivateBucketName"))
                throw new InvalidOperationException("PrivateUploadSeparatePrivateBucketRequired");
        }

        internal static async Task<string> ReadImportedObjectPolicyAsync(IMinioClient client, string bucket, CancellationToken token)
        {
            try { return await client.GetPolicyAsync(new GetPolicyArgs().WithBucket(bucket), token).ConfigureAwait(false); }
            catch (MinioException e) when (e.Response?.Code == "NoSuchBucketPolicy")
            { return "{\"Version\":\"2012-10-17\",\"Statement\":[]}"; }
        }

        public async Task<DosResult> InspectVerifiedImportedObjectReadAsync(OsClientSecret storageOwner, string tenant,
            string finalKey, CancellationToken token)
        {
            var diagnostic = new ImportedPolicyDiagnostic();
            try
            {
                RequireImportedScope(storageOwner, tenant, finalKey); diagnostic.Stage = "Client";
                var config = storageOwner.OsClientModel;
                using var client = BuildMinioClient(config.Value<string>("MinIOEndPoint"), config.Value<int?>("MinIOPrivateEndPointSSL") == 1,
                    config.Value<string>("MinIOAccessKey"), config.Value<string>("MinIOSecretKey"), config.Value<string>("MinIORegion"));
                return await InspectImportedObjectPolicyAsync(tenant, finalKey, config.Value<string>("MinIOPublicBucketName"),
                    () => ReadImportedObjectPolicyAsync(client, config.Value<string>("MinIOPublicBucketName"), token), token).ConfigureAwait(false);
            }
            catch (Exception e) { return new DosResult(0, diagnostic.Failure(e, true), "PrivateUploadPublicPolicyInspectionFailed"); }
        }

        internal static async Task<DosResult> InspectImportedObjectPolicyAsync(string tenant, string finalKey, string bucket,
            Func<Task<string>> read, CancellationToken token)
        {
            var diagnostic = new ImportedPolicyDiagnostic();
            try
            {
                // 无租约写入、Apply、SET 或撤权分支；此方法只验证从签名会话派生的一个最终对象。
                if (!PublicReplicaPolicy.IsImportedFinalKey(tenant, finalKey)) throw new InvalidOperationException("PrivateUploadPublicPolicyScopeInvalid");
                token.ThrowIfCancellationRequested(); diagnostic.Stage = "ReadPolicy";
                var text = await read().ConfigureAwait(false); diagnostic.ObservePolicy(text);
                token.ThrowIfCancellationRequested(); diagnostic.Stage = "ValidatePolicy";
                var change = PublicReplicaPolicy.PrepareImportedObject(text, bucket, tenant, finalKey, true);
                diagnostic.StatementCount = ((JArray)JObject.Parse(change.Before)["Statement"]).Count;
                var result = diagnostic.Fields(true); result["PolicyValidationPassed"] = true;
                result["GrantPresent"] = !change.Changed; return new DosResult(1, result);
            }
            catch (Exception e) { return new DosResult(0, diagnostic.Failure(e, true), "PrivateUploadPublicPolicyInspectionFailed"); }
        }

        public async Task<DosResult> SetVerifiedImportedObjectReadAsync(OsClientSecret storageOwner, string tenant,
            string finalKey, bool allow, IMicroiLockLease storageLease, CancellationToken token)
        {
            var diagnostic = new ImportedPolicyDiagnostic();
            try
            {
                if (storageLease == null) throw new InvalidOperationException("PrivateUploadPublicPolicyScopeInvalid");
                RequireImportedScope(storageOwner, tenant, finalKey); diagnostic.Stage = "Client";
                var config = storageOwner.OsClientModel; var bucket = config.Value<string>("MinIOPublicBucketName");
                using var client = BuildMinioClient(config.Value<string>("MinIOEndPoint"), config.Value<int?>("MinIOPrivateEndPointSSL") == 1,
                    config.Value<string>("MinIOAccessKey"), config.Value<string>("MinIOSecretKey"), config.Value<string>("MinIORegion"));
                return await UpdateImportedObjectPolicyAsync(tenant, finalKey, bucket, allow,
                    () => ReadImportedObjectPolicyAsync(client, bucket, token),
                    async value => {
                        if (((JArray)JObject.Parse(value)["Statement"]).Count == 0)
                            await client.RemovePolicyAsync(new RemovePolicyArgs().WithBucket(bucket), token).ConfigureAwait(false);
                        else await client.SetPolicyAsync(new SetPolicyArgs().WithBucket(bucket).WithPolicy(value), token).ConfigureAwait(false);
                    }, () => storageLease.EnsureHeldAsync(), token).ConfigureAwait(false);
            }
            catch (Exception e) { return new DosResult(0, diagnostic.Failure(e, false), "PrivateUploadPublicPolicyUnavailable"); }
        }

        internal static async Task<DosResult> UpdateImportedObjectPolicyAsync(string tenant, string finalKey, string bucket,
            bool allow, Func<Task<string>> read, Func<string, Task> write, Func<Task> ensureLease, CancellationToken token)
        {
            PublicReplicaPolicy.Revocation change = null; var diagnostic = new ImportedPolicyDiagnostic();
            try
            {
                diagnostic.Stage = "LeaseBeforeRead";
                await ensureLease().ConfigureAwait(false);
                diagnostic.Stage = "ReadPolicy"; var text = await read().ConfigureAwait(false); diagnostic.ObservePolicy(text);
                diagnostic.Stage = "ValidatePolicy";
                change = PublicReplicaPolicy.PrepareImportedObject(text, bucket, tenant, finalKey, allow);
                diagnostic.StatementCount = ((JArray)JObject.Parse(change.Before)["Statement"]).Count;
                await PublicReplicaPolicy.ApplyWithDiagnosticsAsync(change, read,
                    async value => {
                        diagnostic.AttemptedWrite = true;
                        try { await write(value).ConfigureAwait(false); }
                        catch (Exception e) { diagnostic.WriteError = e; throw; }
                    }, ensureLease, token, stage => diagnostic.Stage = stage).ConfigureAwait(false);
                var result = diagnostic.Fields(false); result["ExactObjectOnly"] = true; result["PolicyReadbackVerified"] = true;
                result["AnonymousGetObjectAllowed"] = allow; result["Changed"] = change.Changed;
                result["ListsAllowed"] = false; result["WritesAllowed"] = false; result["PolicyValidationPassed"] = true;
                return new DosResult(1, result);
            }
            catch (Exception e)
            {
                var failure = diagnostic.Failure(e, false);
                failure["MayHaveAddedGrant"] = allow && change?.Changed == true && diagnostic.AttemptedWrite;
                return new DosResult(0, failure, e is OperationCanceledException ? "PrivateUploadPublicPolicyCancelled" : "PrivateUploadPublicPolicyUpdateFailed");
            }
        }
    }
}
