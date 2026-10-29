using System;
using System.Buffers.Binary;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        // 只在原生完整日达标/已持久偏好/显式历史选择之后调用；不增加注册即复制旁路。
        private static async Task GenericCaptureLargeAssetAsync(Binding b, JObject state, JObject asset,
            IMicroiHDFS target, IMicroiLockLease lease, CancellationToken token)
        {
            var d = asset["Descriptor"].ToObject<PublicSourceObjectDescriptor>();
            var capture = asset["LargeCapture"] as JObject;
            if (capture?.Value<bool?>("Abandoned") == true) throw new InvalidOperationException("LargeTransferAbandoned");
            while (capture?.Value<bool?>("Complete") != true)
            {
                token.ThrowIfCancellationRequested();
                capture = await PublicResourceLargeAssetTransfer.CaptureAsync(b.Client, b.Client, d, b.ConfigHash,
                    state.Value<string>("RunId"), capture, lease, async p =>
                    {
                        asset["LargeCapture"] = p;
                        state["CopiedBytes"] = ((JArray)state["Assets"]).OfType<JObject>().Sum(a => a["LargeCapture"] is JObject c
                            ? c.Value<long>("StagedBytes") : ((JArray)a["Chunks"]).OfType<JObject>().Sum(x => x.Value<long>("Length")));
                        await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false);
                    }, token).ConfigureAwait(false);
            }
            PublicResourceLargeAssetTransfer.RequireCapture(d, b.ConfigHash, state.Value<string>("RunId"), capture);
            // 字节摘要来自同一 pinned source 的已回读私有块；不是客户端或 ETag 声明。
            asset["Sha256"] = capture["CapturedSha256"];
        }

        private static async Task<byte[]> GenericReadCapturedRangeAsync(Binding b, JObject asset, IMicroiHDFS target,
            long offset, int length, CancellationToken caller)
        {
            var size = asset.SelectToken("Descriptor.Size").Value<long>();
            if (offset < 0 || length <= 0 || length > 4 * 1024 * 1024 || offset > size - length)
                throw new InvalidOperationException("GenericDependencyReadBudgetExceeded");
            using var step = CancellationTokenSource.CreateLinkedTokenSource(caller); step.CancelAfter(TimeSpan.FromSeconds(120));
            var token = step.Token; var result = new byte[length]; var copied = 0;
            foreach (var chunk in ((JArray)asset["LargeCapture"]["Chunks"]).OfType<JObject>())
            {
                var start = chunk.Value<long>("Offset"); var count = chunk.Value<long>("Length");
                if (start >= offset + length || start + count <= offset) continue;
                using var bytes = new MemoryStream((int)count);
                using var bound = new PublicResourceBoundedWriteStream(bytes, count);
                var read = await target.CopyObjectToStream(new HDFSParam { ClientModel = b.Client, Limit = true,
                    FileFullPath = chunk.Value<string>("TargetKey"), FileStream = bound, CancellationToken = token, TimeoutSeconds = 120 }).ConfigureAwait(false);
                token.ThrowIfCancellationRequested(); bytes.Position = 0;
                using var sha = SHA256.Create();
                if (read.Code != 1 || bytes.Length != count || PublicResourceOffloadProtocol.Hex(sha.ComputeHash(bytes)) != chunk.Value<string>("Sha256"))
                    throw new InvalidOperationException("GenericStagedObjectChanged");
                var from = Math.Max(offset, start); var take = (int)(Math.Min(offset + length, start + count) - from);
                bytes.Position = from - start; var n = await bytes.ReadAsync(result, (int)(from - offset), take, token).ConfigureAwait(false);
                if (n != take) throw new InvalidOperationException("GenericStagedObjectTruncated"); copied += n;
            }
            if (copied != length) throw new InvalidOperationException("GenericStagedObjectTruncated");
            return result;
        }

        private static async Task GenericInspectLargeDependenciesAsync(Binding b, JObject asset, IMicroiHDFS target, CancellationToken token)
        {
            var key = asset.Value<string>("ObjectKey"); var extension = Path.GetExtension(key).ToLowerInvariant();
            IReadOnlyList<string> dependencies = Array.Empty<string>();
            if (extension == ".gltf") throw new InvalidOperationException("GenericDependencyManifestTooLarge");
            if (extension == ".glb")
            {
                // 已完整校验原始字节后，仅取 GLB 头和至多 4 MiB JSON；大 binary 不整读到临时文件。
                var size = asset.SelectToken("Descriptor.Size").Value<long>();
                var header = await GenericReadCapturedRangeAsync(b, asset, target, 0, 12, token).ConfigureAwait(false);
                if (BinaryPrimitives.ReadUInt32LittleEndian(header) != 0x46546C67 || BinaryPrimitives.ReadUInt32LittleEndian(header.AsSpan(4)) != 2
                    || BinaryPrimitives.ReadUInt32LittleEndian(header.AsSpan(8)) != size) throw new InvalidOperationException("InvalidGlbHeader");
                long at = 12; byte[] json = null; var binary = false; var index = 0;
                while (at < size)
                {
                    if (size - at < 8) throw new InvalidOperationException("TruncatedGlbChunkHeader");
                    var chunk = await GenericReadCapturedRangeAsync(b, asset, target, at, 8, token).ConfigureAwait(false);
                    var length = BinaryPrimitives.ReadUInt32LittleEndian(chunk); var type = BinaryPrimitives.ReadUInt32LittleEndian(chunk.AsSpan(4)); at += 8;
                    if (length % 4 != 0 || length > size - at || index == 0 && type != 0x4E4F534A) throw new InvalidOperationException("InvalidGlbChunkLength");
                    if (type == 0x4E4F534A && json == null && length > 0 && length <= 4 * 1024 * 1024)
                        json = await GenericReadCapturedRangeAsync(b, asset, target, at, (int)length, token).ConfigureAwait(false);
                    else if (type == 0x004E4942 && !binary) binary = true;
                    else throw new InvalidOperationException("UnsupportedGlbChunk");
                    at += length; index++;
                }
                if (json == null) throw new InvalidOperationException("GlbJsonMissing");
                dependencies = GenericPublicResourceDependencies.Gltf(key, json, binary);
            }
            asset["Dependencies"] = new JArray(dependencies); asset["DependenciesComplete"] = true;
        }

        private static async Task GenericPublishLargeAssetAsync(Binding b, JObject state, JObject asset, IMicroiLockLease lease, CancellationToken token)
        {
            var progress = asset["LargeTransfer"] as JObject;
            while (progress?.Value<bool?>("Complete") != true)
            {
                token.ThrowIfCancellationRequested();
                progress = await PublicResourceLargeAssetTransfer.AdvanceCapturedAsync(b.Client, b.Client,
                    asset["Descriptor"].ToObject<PublicSourceObjectDescriptor>(), state.Value<string>("TargetPrefix") + asset.Value<string>("ObjectKey"),
                    b.ConfigHash, state.Value<string>("RunId"), (JObject)asset["LargeCapture"], progress, lease,
                    async p => { asset["LargeTransfer"] = p; await GenericWriteAsync(b, state, lease, token).ConfigureAwait(false); }, token).ConfigureAwait(false);
            }
        }

        private static async Task GenericAbandonLargeAssetAsync(Binding b, JObject state, JObject asset, IMicroiLockLease lease, CancellationToken token)
        {
            // 公开策略撤销成功以后只清理本签名任务拥有的 MPU/私有块；不删除 OSS 或公开对象。
            var progress = asset["LargeTransfer"] as JObject ?? asset["LargeCapture"] as JObject;
            if (progress == null) return;
            while (progress.Value<bool?>("AbandonComplete") != true)
            {
                token.ThrowIfCancellationRequested();
                await PublicResourceLargeAssetTransfer.AbandonAsync(b.Client, b.ConfigHash, progress, lease,
                    p => GenericWriteAsync(b, state, lease, token), token).ConfigureAwait(false);
            }
        }

        private static async Task GenericVerifyLargeDeliveryAsync(Binding b, JObject state, JObject asset, IMicroiLockLease lease, CancellationToken caller)
        {
            var transfer = asset["LargeTransfer"] as JObject; var size = asset.SelectToken("Descriptor.Size").Value<long>();
            if (transfer?.Value<bool?>("Complete") != true || transfer.Value<string>("VerifiedSha256") != asset.Value<string>("Sha256")
                || transfer.Value<long>("VerifiedSize") != size) throw new InvalidOperationException("LargeTransferCompleteReceiptInvalid");
            using var lifetime = new PublicResourceLeaseCancellation(lease, caller); caller = lifetime.Token;
            var url = GenericUrl(b, state, asset.Value<string>("ObjectKey"));
            var origin = PublicResourceOffloadProtocol.HttpsOrigin(b.Config.Value<string>("ApiBase"));
            if (origin == null) throw new InvalidOperationException("GenericBrowserOriginMissing");
            var mime = ObjectStorageContentTypes.GetContentType(asset.Value<string>("ObjectKey")).Split(';')[0];
            var http = ReferenceEquals(b.DeliveryHttp, PublicHttp) ? LargeDeliveryHttp : b.DeliveryHttp;
            var check = asset["LargePublicVerification"] as JObject;
            async Task Save() => await GenericWriteAsync(b, state, lease, caller).ConfigureAwait(false);
            async Task<HttpResponseMessage> Request(HttpMethod method, long? offset, long length, string etag, CancellationToken token)
            {
                using var request = new HttpRequestMessage(method, url); request.Headers.TryAddWithoutValidation("Origin", origin);
                request.Headers.TryAddWithoutValidation("Accept-Encoding", "identity");
                if (offset.HasValue) { request.Headers.Range = new RangeHeaderValue(offset.Value, offset.Value + length - 1); request.Headers.TryAddWithoutValidation("If-Match", etag); }
                return await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
            }
            void Headers(HttpResponseMessage response, int status, long length)
            {
                if ((int)response.StatusCode != status || response.Content.Headers.ContentLength != length || response.Content.Headers.ContentEncoding.Any()
                    || !string.Equals(response.Content.Headers.ContentType?.MediaType, mime, StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("BackupContentTypeMismatch");
                var cors = response.Headers.TryGetValues("Access-Control-Allow-Origin", out var values) ? values.SingleOrDefault() : null;
                if (cors != "*" && cors != origin) throw new InvalidOperationException("BackupCorsNotConfirmed");
            }
            using (var budget = CancellationTokenSource.CreateLinkedTokenSource(caller))
            {
                budget.CancelAfter(TimeSpan.FromSeconds(30)); using var head = await Request(HttpMethod.Head, null, 0, null, budget.Token).ConfigureAwait(false);
                Headers(head, 200, size); var etag = head.Headers.ETag?.ToString();
                if (string.IsNullOrEmpty(etag) || head.Headers.ETag.IsWeak) throw new InvalidOperationException("LargeTransferPublicETagRequired");
                if (check?.Value<string>("ETag") != etag) { check = new JObject { ["ETag"] = etag, ["VerifiedChunks"] = 0 }; asset["LargePublicVerification"] = check; await Save().ConfigureAwait(false); }
            }
            var chunks = (JArray)transfer["Chunks"];
            if (chunks.Count != (size + PublicResourceLargeAssetTransfer.ChunkBytes - 1) / PublicResourceLargeAssetTransfer.ChunkBytes
                || check.Value<int>("VerifiedChunks") < 0 || check.Value<int>("VerifiedChunks") > chunks.Count)
                throw new InvalidOperationException("LargeTransferChunkSequenceInvalid");
            while (check.Value<int>("VerifiedChunks") < chunks.Count)
            {
                caller.ThrowIfCancellationRequested(); await lease.EnsureHeldAsync().ConfigureAwait(false);
                var index = check.Value<int>("VerifiedChunks"); var chunk = chunks[index]; var offset = chunk.Value<long>("Offset"); var length = chunk.Value<long>("Length");
                if (index < 0 || chunk.Value<int>("Index") != index || offset != (long)index * PublicResourceLargeAssetTransfer.ChunkBytes
                    || length != Math.Min(PublicResourceLargeAssetTransfer.ChunkBytes, size - offset)) throw new InvalidOperationException("LargeTransferChunkSequenceInvalid");
                using var budget = CancellationTokenSource.CreateLinkedTokenSource(caller); budget.CancelAfter(TimeSpan.FromSeconds(120));
                using var response = await Request(HttpMethod.Get, offset, length, check.Value<string>("ETag"), budget.Token).ConfigureAwait(false);
                Headers(response, 206, length);
                if (response.Content.Headers.ContentRange?.ToString() != $"bytes {offset}-{offset + length - 1}/{size}"
                    || response.Headers.ETag?.ToString() != check.Value<string>("ETag")) throw new InvalidOperationException("LargeTransferPublicRangeMismatch");
                using var raw = await response.Content.ReadAsStreamAsync().ConfigureAwait(false); using var hash = new PublicResourceHashSink();
                using var bounded = new PublicResourceBoundedWriteStream(hash, length); await raw.CopyToAsync(bounded, 65536, budget.Token).ConfigureAwait(false);
                if (hash.Bytes != length || hash.Finish() != chunk.Value<string>("Sha256")) throw new InvalidOperationException("LargeTransferPublicChunkMismatch");
                check["VerifiedChunks"] = index + 1; await Save().ConfigureAwait(false);
            }
            using (var budget = CancellationTokenSource.CreateLinkedTokenSource(caller))
            {
                budget.CancelAfter(TimeSpan.FromSeconds(30)); using var range = await Request(HttpMethod.Get, 0, 1, check.Value<string>("ETag"), budget.Token).ConfigureAwait(false);
                Headers(range, 206, 1);
                if (range.Content.Headers.ContentRange?.ToString() != $"bytes 0-0/{size}" || range.Headers.ETag?.ToString() != check.Value<string>("ETag"))
                    throw new InvalidOperationException("BackupRangeNotConfirmed");
                using var raw = await range.Content.ReadAsStreamAsync().ConfigureAwait(false); using var sink = new PublicResourceHashSink();
                using var bound = new PublicResourceBoundedWriteStream(sink, 1);
                await raw.CopyToAsync(bound, 65536, budget.Token).ConfigureAwait(false);
                if (sink.Bytes != 1) throw new InvalidOperationException("BackupRangeNotConfirmed");
            }
            asset["PublicDeliveryVerified"] = true; await Save().ConfigureAwait(false);
        }
    }
}
