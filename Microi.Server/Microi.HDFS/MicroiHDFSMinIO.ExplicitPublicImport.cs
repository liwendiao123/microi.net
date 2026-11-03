using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Minio;
using Minio.DataModel;
using Minio.DataModel.Args;
using Minio.Exceptions;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class MicroiHDFSMinIO : IExplicitPublicImportPromotionStore
    {
        // SDK7可能先调用GET流回调、再解析失败状态。条件读取失败必须在回调前截断，
        // 避免把412/403等XML错误正文作为新对象开始上传。错误不携带URL或供应商正文。
        private sealed class ExplicitImportConditionalReadHandler : System.Net.Http.DelegatingHandler
        {
            internal ExplicitImportConditionalReadHandler(System.Net.Http.HttpMessageHandler transport) { InnerHandler = transport; }
            protected override async Task<System.Net.Http.HttpResponseMessage> SendAsync(System.Net.Http.HttpRequestMessage request, CancellationToken token)
            {
                var response = await base.SendAsync(request, token).ConfigureAwait(false);
                if (request.Method == System.Net.Http.HttpMethod.Get && request.Headers.Contains("If-Match") && !response.IsSuccessStatusCode)
                {
                    response.Dispose(); throw new InvalidOperationException("PrivateUploadConditionalSourceReadRejected");
                }
                return response;
            }
        }

        public Task<DosResult> PromoteVerifiedPublicImportAsync(OsClientSecret storage, string tenant, string operatorId,
            string sourceBinding, string publicOrigin, JObject verified, IMicroiLockLease lease,
            Func<Task> revalidate, Func<JObject, CancellationToken, Task<JObject>> anonymousReadback, CancellationToken token)
            => RunExplicitImport(storage, tenant, operatorId, sourceBinding, publicOrigin, verified, lease, revalidate, anonymousReadback, false, token);

        public Task<DosResult> InspectPromotedPublicImportAsync(OsClientSecret storage, string tenant, string operatorId,
            string sourceBinding, string publicOrigin, JObject verified, CancellationToken token)
            => RunExplicitImport(storage, tenant, operatorId, sourceBinding, publicOrigin, verified, null, null, null, true, token);

        private async Task<DosResult> RunExplicitImport(OsClientSecret storage, string tenant, string user, string sourceBinding,
            string origin, JObject verified, IMicroiLockLease lease, Func<Task> revalidate, Func<JObject, CancellationToken, Task<JObject>> anonymousReadback, bool readOnly, CancellationToken token)
        {
            ExplicitPublicImportProtocol protocol = null;
            try
            {
                if (storage == null || !string.Equals(storage.OsClient, tenant, StringComparison.OrdinalIgnoreCase)
                    || !readOnly && (lease == null || revalidate == null)) throw new InvalidOperationException();
                var privatePolicy = await VerifyPrivateStoragePolicyAsync(storage, token).ConfigureAwait(false);
                if (privatePolicy.Code != 1) return new DosResult(0, null, "PrivateUploadExplicitPrivateStorageUnavailable");
                var c = storage.OsClientModel;
                using var transport = CreateCopyHttpClient(new System.Net.Http.HttpClientHandler { AllowAutoRedirect = false });
                using var client = BuildMinioClient(c.Value<string>("MinIOEndPoint"), c.Value<int?>("MinIOPrivateEndPointSSL") == 1,
                    c.Value<string>("MinIOAccessKey"), c.Value<string>("MinIOSecretKey"), c.Value<string>("MinIORegion"), transport);
                async Task Guard()
                {
                    if (readOnly) return;
                    await revalidate().ConfigureAwait(false); await lease.EnsureHeldAsync().ConfigureAwait(false);
                }
                protocol = new ExplicitPublicImportProtocol(new ExplicitImportSdk(client), c, tenant.ToLowerInvariant(), user,
                    sourceBinding, origin, verified, Guard);
                var result = readOnly ? await protocol.Inspect(token).ConfigureAwait(false) : await protocol.Publish(anonymousReadback, token).ConfigureAwait(false);
                return new DosResult(1, result);
            }
            catch (Exception error)
            {
                // 只有本状态机创建的封闭错误类型能带出原因；SDK Message/URL/凭据永不透出。
                var reason = error is ExplicitPublicImportProtocol.ExplicitImportFailure own ? own.Reason
                    : error is OperationCanceledException ? "Cancelled" : "StorageUnavailable";
                return new DosResult(0, new JObject { ["PromotionDiagnostics"] = new JObject {
                    ["FailureStage"] = protocol?.Phase ?? "Scope", ["ReasonCode"] = reason, ["ReadOnly"] = readOnly,
                    ["CopyAttempted"] = protocol?.CopyAttempted ?? false } }, "PrivateUploadExplicitPublicationFailed");
            }
        }

        // 独立测试调用同一 SDK 条件 COPY，验证条件头/版本与真实传输行为；不模拟另一个复制实现。
        internal static Task CopyExplicitImportObjectAsync(IMinioClient client, string sourceBucket, string sourceKey,
            ExplicitImportObject source, string bucket, string key, CancellationToken token)
        {
            if (source == null || string.IsNullOrWhiteSpace(source.ETag)) throw new InvalidOperationException("PrivateUploadExplicitCopySourceInvalid");
            // SDK 7 内部重建 CopySource 参数时只保留 CopyConditions；仅 WithMatchETag 会丢失真实 COPY 条件。
            var conditions = new CopyConditions(); conditions.SetMatchETag(source.ETag);
            var from = new CopySourceObjectArgs().WithBucket(sourceBucket).WithObject(sourceKey).WithCopyConditions(conditions);
            // SDK 7 直接拼接 COPY 的 versionId；拒绝需转义值，不能先编码后让其 HEAD 再次编码，也不能静默丢版本。
            if (!string.IsNullOrWhiteSpace(source.VersionId) && source.VersionId != "null"
                && !System.Text.RegularExpressions.Regex.IsMatch(source.VersionId, @"\A[A-Za-z0-9._~-]{1,256}\z"))
                throw new InvalidOperationException("PrivateUploadExplicitVersionUnsupported");
            if (!string.IsNullOrWhiteSpace(source.VersionId) && source.VersionId != "null") from.WithVersionId(source.VersionId);
            // 大录像不依赖一次长时间无响应的服务端COPY；固定源版本条件GET，交给SDK有界multipart PUT。
            // 这是预先选择的传输路径，绝不在COPY响应未知后自动覆盖重试；原状态机仍全量验目标SHA。
            return source.Size > 128L * 1024 * 1024
                ? StreamExplicitImportObjectAsync(client, sourceBucket, sourceKey, source, bucket, key, token)
                : client.CopyObjectAsync(new CopyObjectArgs().WithBucket(bucket).WithObject(key).WithCopyObjectSource(from), token);
        }

        /// <summary>按已核实ETag/版本流式传输大对象；短源在multipart提交前抛出，整片不进入内存。</summary>
        private static Task StreamExplicitImportObjectAsync(IMinioClient client, string sourceBucket, string sourceKey,
            ExplicitImportObject source, string bucket, string key, CancellationToken token)
        {
            var mime = string.IsNullOrWhiteSpace(source.ContentType) ? "application/octet-stream" : source.ContentType;
            if (!System.Net.Http.Headers.MediaTypeHeaderValue.TryParse(mime, out _))
                throw new InvalidOperationException("PrivateUploadExplicitSourceMimeInvalid");
            var get = new GetObjectArgs().WithBucket(sourceBucket).WithObject(sourceKey).WithMatchETag(source.ETag)
                .WithHeaders(new Dictionary<string, string> { ["If-Match"] = source.ETag })
                .WithCallbackStream(async (stream, cancellation) => {
                    using var bounded = new BoundedReadStream(stream, source.Size, cancellation, requireFullLength: true);
                    await client.PutObjectAsync(new PutObjectArgs().WithBucket(bucket).WithObject(key)
                        .WithObjectSize(source.Size).WithStreamData(bounded).WithContentType(mime), cancellation).ConfigureAwait(false);
                    if (bounded.BytesRead != source.Size) throw new InvalidOperationException("PrivateUploadExplicitSourceShortRead");
                });
            if (!string.IsNullOrWhiteSpace(source.VersionId) && source.VersionId != "null") get.WithVersionId(source.VersionId);
            return client.GetObjectAsync(get, token);
        }

        internal sealed class ExplicitImportSdk : IExplicitImportBackend
        {
            private readonly IMinioClient client;
            internal ExplicitImportSdk(IMinioClient client) { this.client = client; }
            private static bool Missing(Exception e) => e is ObjectNotFoundException
                || e is MinioException minio && minio.Response?.Code == "NoSuchKey";
            private async Task<ObjectStat> Stat(string bucket, string key, CancellationToken token)
            {
                try { return await client.StatObjectAsync(new StatObjectArgs().WithBucket(bucket).WithObject(key), token).ConfigureAwait(false); }
                catch (Exception e) when (Missing(e)) { return null; }
            }
            public Task<bool> BucketExists(string bucket, CancellationToken token) => client.BucketExistsAsync(new BucketExistsArgs().WithBucket(bucket), token);
            public Task CreateBucket(string bucket, CancellationToken token) => client.MakeBucketAsync(new MakeBucketArgs().WithBucket(bucket), token);
            public async Task<bool> BucketEmpty(string bucket, CancellationToken token)
            {
                await using var rows = client.ListObjectsEnumAsync(new ListObjectsArgs().WithBucket(bucket).WithRecursive(true), token).GetAsyncEnumerator(token);
                return !await rows.MoveNextAsync().ConfigureAwait(false);
            }
            public Task<string> ReadPolicy(string bucket, CancellationToken token) => ReadImportedObjectPolicyAsync(client, bucket, token);
            public Task WritePolicy(string bucket, string policy, CancellationToken token) => client.SetPolicyAsync(new SetPolicyArgs().WithBucket(bucket).WithPolicy(policy), token);
            public async Task<ExplicitImportObject> HashObject(string bucket, string key, long expectedSize, CancellationToken token)
            {
                var stat = await Stat(bucket, key, token).ConfigureAwait(false); if (stat == null) return null;
                var value = new ExplicitImportObject { Size = stat.Size, ETag = stat.ETag, VersionId = stat.VersionId, ContentType = stat.ContentType };
                if (stat.Size != expectedSize || string.IsNullOrWhiteSpace(stat.ETag)) return value;
                using var hash = SHA256.Create(); long count = 0;
                // SDK 7 的 GetObjectArgs.BuildRequest 不调用父类条件头构建，显式 Headers 才进入实际 GET 签名。
                // WithMatchETag 仍保留给 SDK 内部 HEAD，两个请求都必须绑定同一个已核实版本。
                var args = new GetObjectArgs().WithBucket(bucket).WithObject(key).WithMatchETag(stat.ETag)
                    .WithHeaders(new Dictionary<string, string> { ["If-Match"] = stat.ETag })
                    .WithCallbackStream(async (stream, cancellation) => {
                        var buffer = new byte[65536];
                        while (true) {
                            var read = await stream.ReadAsync(buffer, 0, (int)Math.Min(buffer.Length, expectedSize + 1 - count), cancellation).ConfigureAwait(false);
                            if (read == 0) break; count += read;
                            if (count > expectedSize) throw new InvalidOperationException("PrivateUploadExplicitReadTooLarge");
                            hash.TransformBlock(buffer, 0, read, null, 0);
                        }
                    });
                if (!string.IsNullOrWhiteSpace(stat.VersionId) && stat.VersionId != "null") args.WithVersionId(stat.VersionId);
                await client.GetObjectAsync(args, token).ConfigureAwait(false); hash.TransformFinalBlock(Array.Empty<byte>(), 0, 0);
                var after = await Stat(bucket, key, token).ConfigureAwait(false);
                if (count != expectedSize || after == null || after.Size != stat.Size || after.ETag != stat.ETag || after.VersionId != stat.VersionId)
                    throw new InvalidOperationException("PrivateUploadExplicitObjectChanged");
                value.Sha256 = ExplicitPublicImportScope.Hex(hash.Hash); return value;
            }
            public Task Copy(string sourceBucket, string sourceKey, ExplicitImportObject source, string bucket, string key, CancellationToken token)
                => CopyExplicitImportObjectAsync(client, sourceBucket, sourceKey, source, bucket, key, token);
            public async Task<byte[]> ReadSmall(string bucket, string key, CancellationToken token)
            {
                var stat = await Stat(bucket, key, token).ConfigureAwait(false); if (stat == null) return null;
                if (stat.Size <= 0 || stat.Size > 65536) throw new InvalidOperationException("PrivateUploadExplicitProofTooLarge");
                using var output = new MemoryStream();
                await client.GetObjectAsync(new GetObjectArgs().WithBucket(bucket).WithObject(key).WithMatchETag(stat.ETag)
                    .WithHeaders(new Dictionary<string, string> { ["If-Match"] = stat.ETag })
                    .WithCallbackStream(async (stream, cancellation) => {
                        var buffer = new byte[4096]; int read;
                        while ((read = await stream.ReadAsync(buffer, 0, buffer.Length, cancellation).ConfigureAwait(false)) != 0) {
                            if (output.Length + read > 65536) throw new InvalidOperationException("PrivateUploadExplicitProofTooLarge");
                            await output.WriteAsync(buffer, 0, read, cancellation).ConfigureAwait(false);
                        }
                    }), token).ConfigureAwait(false);
                if (output.Length != stat.Size) throw new InvalidOperationException("PrivateUploadExplicitProofChanged");
                return output.ToArray();
            }
            public async Task WriteSmall(string bucket, string key, byte[] value, CancellationToken token)
            {
                if (value.Length > 65536 || !ExplicitPublicImportScope.ReservedPrivatePath(key)) throw new InvalidOperationException();
                using var source = new MemoryStream(value, false);
                await client.PutObjectAsync(new PutObjectArgs().WithBucket(bucket).WithObject(key).WithObjectSize(value.Length)
                    .WithStreamData(source).WithContentType("application/json"), token).ConfigureAwait(false);
            }
            public async Task DeleteOwnedStage(string bucket, string key, CancellationToken token)
            {
                if (!ExplicitPublicImportScope.ReservedPrivatePath(key) || !key.Contains("/staging/")) throw new InvalidOperationException();
                await client.RemoveObjectAsync(new RemoveObjectArgs().WithBucket(bucket).WithObject(key), token).ConfigureAwait(false);
            }
        }
    }
}
