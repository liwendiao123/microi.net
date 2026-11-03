using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    internal sealed class ExplicitImportObject
    {
        internal long Size;
        internal string ETag, VersionId, Sha256, ContentType;
    }

    // 此边界用于真实 SDK 与故障夹具，调用者不能提供自由存储提供商或目的端。
    internal interface IExplicitImportBackend
    {
        Task<bool> BucketExists(string bucket, CancellationToken token);
        Task CreateBucket(string bucket, CancellationToken token);
        Task<bool> BucketEmpty(string bucket, CancellationToken token);
        Task<string> ReadPolicy(string bucket, CancellationToken token);
        Task WritePolicy(string bucket, string policy, CancellationToken token);
        Task<ExplicitImportObject> HashObject(string bucket, string key, long expectedSize, CancellationToken token);
        Task Copy(string sourceBucket, string sourceKey, ExplicitImportObject source, string bucket, string key, CancellationToken token);
        Task<byte[]> ReadSmall(string bucket, string key, CancellationToken token);
        Task WriteSmall(string bucket, string key, byte[] value, CancellationToken token);
        Task DeleteOwnedStage(string bucket, string key, CancellationToken token);
    }

    /// <summary>专用桶公开发布状态机。私有意图先落盘；复制结果未知只回读，绝不盲目覆盖目标。</summary>
    internal sealed class ExplicitPublicImportProtocol
    {
        private readonly IExplicitImportBackend io;
        private readonly string tenant, user, sourceBinding, binding, sourceBucket, privateBucket, bucket, secret, root, session, publicKey, stageKey;
        private readonly JObject verified;
        private readonly Func<Task> ensure;
        private readonly long size;
        private readonly string sha;
        internal string Phase { get; private set; } = "Scope";
        internal bool CopyAttempted { get; private set; }

        internal ExplicitPublicImportProtocol(IExplicitImportBackend io, JObject config, string tenant, string user,
            string sourceBinding, string origin, JObject verified, Func<Task> ensure)
        {
            this.io = io; this.tenant = tenant; this.user = user; this.sourceBinding = sourceBinding;
            this.verified = (JObject)verified.DeepClone(); this.ensure = ensure;
            Need(!string.IsNullOrWhiteSpace(user) && user.Length <= 100 && ExplicitPublicImportScope.Hash(sourceBinding), "ScopeInvalid");
            bucket = ExplicitPublicImportScope.Bucket(config); binding = ExplicitPublicImportScope.Binding(tenant, config, origin);
            publicKey = ExplicitPublicImportScope.PublicKey(tenant, verified); session = verified.Value<string>("SessionId");
            size = verified.Value<long>("TotalSize"); sha = verified.Value<string>("Sha256");
            Need(size <= 2147483648L && verified.Value<bool?>("ReadbackVerifiedNow") == true, "SourceNotVerified");
            sourceBucket = config.Value<string>("MinIOPublicBucketName"); privateBucket = config.Value<string>("MinIOPrivateBucketName");
            secret = config.Value<string>("AuthSecret");
            root = tenant + "/" + ExplicitPublicImportScope.PrivateSegment + "/v1/" + binding + "/";
            stageKey = root + "staging/" + session + "/" + sha + "/" + verified.Value<string>("FileName");
        }

        private static void Need(bool value, string reason) { if (!value) throw new ExplicitImportFailure(reason); }
        internal sealed class ExplicitImportFailure : Exception
        { internal string Reason { get; } internal ExplicitImportFailure(string reason) { Reason = reason; } }
        private async Task Guard(string phase, CancellationToken token)
        { Phase = phase; token.ThrowIfCancellationRequested(); await ensure().ConfigureAwait(false); }
        private string Mac(JObject payload)
        {
            using var h = new HMACSHA256(Encoding.UTF8.GetBytes(secret));
            return ExplicitPublicImportScope.Hex(h.ComputeHash(Encoding.UTF8.GetBytes("ExplicitPublicImportProof/1\n" + payload.ToString(Formatting.None))));
        }
        private async Task<JObject> ReadProof(string key, CancellationToken token)
        {
            var bytes = await io.ReadSmall(privateBucket, key, token).ConfigureAwait(false); if (bytes == null) return null;
            Need(bytes.Length > 0 && bytes.Length <= 65536, "ProofInvalid");
            JObject envelope;
            try {
                // 签名正文中的 ISO 时间是字符串；禁止 JSON.NET 自动转换 Date 后改变规范化字节。
                using var reader = new JsonTextReader(new StringReader(Encoding.UTF8.GetString(bytes))) { DateParseHandling = DateParseHandling.None };
                envelope = JObject.Load(reader, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
            }
            catch { throw new ExplicitImportFailure("ProofInvalid"); }
            var body = envelope["Payload"] as JObject; var mac = envelope.Value<string>("Mac");
            Need(body != null && ExplicitPublicImportScope.Hash(mac), "ProofInvalid");
            var a = Encoding.ASCII.GetBytes(Mac(body)); var b = Encoding.ASCII.GetBytes(mac); var different = 0;
            for (var i = 0; i < a.Length; i++) different |= a[i] ^ b[i];
            Need(different == 0 && body.Value<string>("Protocol") == ExplicitPublicImportScope.Protocol
                && body.Value<string>("Tenant") == tenant && body.Value<string>("TargetBinding") == binding, "ProofInvalid");
            return body;
        }
        private async Task SaveProof(string key, JObject body, CancellationToken token)
        {
            await Guard("PersistIntent", token).ConfigureAwait(false);
            body["Protocol"] = ExplicitPublicImportScope.Protocol; body["Tenant"] = tenant; body["TargetBinding"] = binding;
            var bytes = Encoding.UTF8.GetBytes(new JObject { ["Payload"] = body, ["Mac"] = Mac(body) }.ToString(Formatting.None));
            Need(bytes.Length <= 65536, "ProofInvalid");
            await io.WriteSmall(privateBucket, key, bytes, token).ConfigureAwait(false);
            Need(JToken.DeepEquals(await ReadProof(key, token).ConfigureAwait(false), body), "ProofReadbackMismatch");
        }
        private string Policy() => new JObject {
            ["Version"] = "2012-10-17", ["Statement"] = new JArray(new JObject {
                ["Sid"] = "MicroiExplicitVerifiedNamespaceV1", ["Effect"] = "Allow",
                ["Principal"] = new JObject { ["AWS"] = new JArray("*") }, ["Action"] = new JArray("s3:GetObject"),
                ["Resource"] = new JArray("arn:aws:s3:::" + bucket + "/public/v1/" + tenant + "/*") }) }.ToString(Formatting.None);

        private async Task InitializeBucket(CancellationToken token)
        {
            var markerKey = root + "bucket.json";
            await Guard("InspectBucket", token).ConfigureAwait(false);
            var marker = await ReadProof(markerKey, token).ConfigureAwait(false);
            var exists = await io.BucketExists(bucket, token).ConfigureAwait(false);
            if (marker == null)
            {
                // 即使空桶，已有但无可信创建回执的桶也不能接管。
                Need(!exists, "UnknownExistingBucket");
                marker = new JObject { ["Phase"] = "Creating", ["Bucket"] = bucket };
                await SaveProof(markerKey, marker, token).ConfigureAwait(false);
            }
            if (marker.Value<string>("Phase") == "Creating" && !exists)
            {
                // 前次创建在发送前失败且桶仍不存在时，可沿原意图重试；响应未知且桶已存在时不接管。
                await Guard("CreateBucket", token).ConfigureAwait(false);
                await io.CreateBucket(bucket, token).ConfigureAwait(false);
                Need(await io.BucketExists(bucket, token).ConfigureAwait(false), "BucketCreateUnconfirmed");
                marker["Phase"] = "Created";
                await SaveProof(markerKey, marker, token).ConfigureAwait(false);
                exists = true;
            }
            Need(marker.Value<string>("Bucket") == bucket, "ProofInvalid");
            Need(exists && (marker.Value<string>("Phase") == "Created" || marker.Value<string>("Phase") == "Ready"), "BucketCreationNeedsReconciliation");
            if (marker.Value<string>("Phase") != "Ready")
            {
                await Guard("InspectBucket", token).ConfigureAwait(false);
                Need(await io.BucketEmpty(bucket, token).ConfigureAwait(false), "UnknownBucketObject");
            }
            await Guard("ReadPolicy", token).ConfigureAwait(false);
            var before = await io.ReadPolicy(bucket, token).ConfigureAwait(false); var expected = Policy();
            var parsed = ParsePolicy(before); var statements = (JArray)parsed["Statement"];
            Need(statements.Count == 0 || PublicReplicaPolicy.Matches(before, expected), "DedicatedPolicyChanged");
            Need(marker.Value<string>("Phase") != "Ready" || PublicReplicaPolicy.Matches(before, expected), "DedicatedPolicyChanged");
            if (!PublicReplicaPolicy.Matches(before, expected))
            {
                // 共享租约 + 写前比较 + 未知SET只读回核沿用同一原生控制流。
                await PublicReplicaPolicy.ApplyAsync(new PublicReplicaPolicy.Revocation { Before = before, After = expected, Changed = true },
                    () => io.ReadPolicy(bucket, token), value => io.WritePolicy(bucket, value, token),
                    () => Guard("PolicyLease", token), token).ConfigureAwait(false);
            }
            await Guard("ReadbackPolicy", token).ConfigureAwait(false);
            Need(PublicReplicaPolicy.Matches(await io.ReadPolicy(bucket, token).ConfigureAwait(false), expected), "DedicatedPolicyChanged");
            if (marker.Value<string>("Phase") != "Ready") { marker["Phase"] = "Ready"; await SaveProof(markerKey, marker, token).ConfigureAwait(false); }
        }
        private static JObject ParsePolicy(string value)
        {
            try
            {
                Need(value != null && Encoding.UTF8.GetByteCount(value) <= 20480, "DedicatedPolicyChanged");
                var p = JObject.Parse(value, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
                Need(p["Statement"] is JArray, "DedicatedPolicyChanged"); return p;
            }
            catch (ExplicitImportFailure) { throw; } catch { throw new ExplicitImportFailure("DedicatedPolicyChanged"); }
        }
        private void Same(ExplicitImportObject obj)
        { Need(obj != null && obj.Size == size && obj.Sha256 == sha && !string.IsNullOrWhiteSpace(obj.ETag), "ObjectBytesMismatch"); }
        private JObject SessionIntent() => new JObject { ["SessionId"] = session, ["OperatorId"] = user,
            ["SourceBinding"] = sourceBinding, ["SourceKey"] = verified["FilePathName"], ["PublicKey"] = publicKey,
            ["Sha256"] = sha, ["Size"] = size, ["Phase"] = "Prepared" };
        private void CheckIntent(JObject p)
        {
            var expected = SessionIntent();
            Need(expected.Properties().Where(x => x.Name != "Phase").All(x => JToken.DeepEquals(p[x.Name], x.Value)), "PublicationConflict");
        }
        private async Task<ExplicitImportObject> CopyOrRead(string fromBucket, string fromKey, ExplicitImportObject from,
            string toBucket, string toKey, CancellationToken token)
        {
            await Guard("InspectTarget", token).ConfigureAwait(false);
            var current = await io.HashObject(toBucket, toKey, size, token).ConfigureAwait(false);
            if (current != null) { Same(current); return current; }
            await Guard("ConditionalCopy", token).ConfigureAwait(false);
            CopyAttempted = true;
            try { await io.Copy(fromBucket, fromKey, from, toBucket, toKey, token).ConfigureAwait(false); }
            catch (OperationCanceledException) { throw; }
            catch { /* 请求可能已经落盘；只读目标，不在未知结果后再次COPY。 */ }
            await Guard("VerifyTarget", token).ConfigureAwait(false);
            var copied = await io.HashObject(toBucket, toKey, size, token).ConfigureAwait(false); Same(copied); return copied;
        }
        internal async Task<JObject> Publish(Func<JObject, CancellationToken, Task<JObject>> anonymousReadback, CancellationToken token)
        {
            await Guard("VerifySource", token).ConfigureAwait(false);
            var original = await io.HashObject(sourceBucket, verified.Value<string>("FilePathName"), size, token).ConfigureAwait(false); Same(original);
            var receiptKey = root + "sessions/" + session + ".json";
            var intent = await ReadProof(receiptKey, token).ConfigureAwait(false);
            if (intent == null) { intent = SessionIntent(); await SaveProof(receiptKey, intent, token).ConfigureAwait(false); }
            else CheckIntent(intent);
            if (intent.Value<string>("Phase") == "Published")
            {
                var replay = await Inspect(token).ConfigureAwait(false);
                return await FinishAnonymous(receiptKey, intent, replay, anonymousReadback, token).ConfigureAwait(false);
            }
            // 先拒绝未知目的桶，避免无意义地复制整段录像到私有暂存。此时公开前缀仍为空且普通写入口不能进入。
            await InitializeBucket(token).ConfigureAwait(false);
            // COPY源必须来自受保护私有暂存，不能拿普通可写来源在校验后直接公开。
            var stage = await CopyOrRead(sourceBucket, verified.Value<string>("FilePathName"), original, privateBucket, stageKey, token).ConfigureAwait(false);
            intent["Phase"] = "StageVerified"; await SaveProof(receiptKey, intent, token).ConfigureAwait(false);
            intent["Phase"] = "Publishing"; await SaveProof(receiptKey, intent, token).ConfigureAwait(false);
            await CopyOrRead(privateBucket, stageKey, stage, bucket, publicKey, token).ConfigureAwait(false);
            await Guard("VerifyPublished", token).ConfigureAwait(false);
            intent["Phase"] = "Published"; intent["VerifiedAt"] = DateTimeOffset.UtcNow.ToString("O");
            await SaveProof(receiptKey, intent, token).ConfigureAwait(false);
            return await FinishAnonymous(receiptKey, intent, Evidence(), anonymousReadback, token).ConfigureAwait(false);
        }
        private async Task<JObject> FinishAnonymous(string receiptKey, JObject intent, JObject evidence,
            Func<JObject, CancellationToken, Task<JObject>> readback, CancellationToken token)
        {
            Need(readback != null, "AnonymousReadbackUnavailable");
            await Guard("AnonymousReadback", token).ConfigureAwait(false);
            var observed = await readback((JObject)verified.DeepClone(), token).ConfigureAwait(false);
            // 回调仅由可信协调器提供；回执仍核对签名首块大小/摘要，不能把 HTTP 200 当公开完成。
            if (observed?.Value<bool?>("PublicReadbackVerified") != true) {
                evidence["PublicReadbackVerified"] = false; evidence["PublicReadbackError"] = "AnonymousReadbackFailed"; return evidence;
            }
            Need(observed.Value<long?>("PublicReadbackBytes") == verified.Value<long?>("FirstPartSize")
                && observed.Value<string>("PublicReadbackSha256") == verified.Value<string>("FirstPartSha256"), "AnonymousReadbackMismatch");
            await Guard("VerifyPublished", token).ConfigureAwait(false);
            intent["AnonymousReadbackVerified"] = true; intent["AnonymousReadbackAt"] = DateTimeOffset.UtcNow.ToString("O");
            await SaveProof(receiptKey, intent, token).ConfigureAwait(false);
            evidence.Merge(observed); evidence["PublicationProofVerified"] = true;
            evidence["PromotionStageCleanupComplete"] = await CleanupStage(token).ConfigureAwait(false); return evidence;
        }
        private async Task<bool> CleanupStage(CancellationToken token)
        {
            try { await Guard("CleanupStage", token).ConfigureAwait(false); await io.DeleteOwnedStage(privateBucket, stageKey, token).ConfigureAwait(false);
                return await io.HashObject(privateBucket, stageKey, size, token).ConfigureAwait(false) == null; }
            catch (OperationCanceledException) { throw; } catch { return false; }
        }
        internal async Task<JObject> Inspect(CancellationToken token)
        {
            // 此路径只有GET/HEAD，绝不初始化桶、SET策略或写私有回执。
            Phase = "ReadPublication";
            var marker = await ReadProof(root + "bucket.json", token).ConfigureAwait(false);
            Need(marker?.Value<string>("Phase") == "Ready" && marker.Value<string>("Bucket") == bucket, "PublicationNotReady");
            var intent = await ReadProof(root + "sessions/" + session + ".json", token).ConfigureAwait(false);
            Need(intent != null, "PublicationNotReady"); CheckIntent(intent);
            Need(new[] { "Publishing", "Published" }.Contains(intent.Value<string>("Phase")), "PublicationNotReady");
            Phase = "ReadPolicy"; Need(PublicReplicaPolicy.Matches(await io.ReadPolicy(bucket, token).ConfigureAwait(false), Policy()), "DedicatedPolicyChanged");
            Phase = "VerifyTarget"; Same(await io.HashObject(bucket, publicKey, size, token).ConfigureAwait(false));
            var evidence = Evidence(); evidence["PublicationProofVerified"] = intent.Value<bool?>("AnonymousReadbackVerified") == true;
            evidence["PublicationReadbackAt"] = intent["AnonymousReadbackAt"]; return evidence;
        }
        private JObject Evidence() => new JObject { ["PromotionProtocol"] = ExplicitPublicImportScope.Protocol,
            ["PromotionReadbackVerifiedNow"] = true, ["PublicStorageBindingHash"] = binding,
            ["PublicSourceBindingHash"] = sourceBinding, ["PublicBucket"] = bucket, ["PublicObjectKey"] = publicKey,
            ["PublishedSize"] = size, ["PublishedSha256"] = sha };
    }
}
