using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Aliyun.OSS;
using Aliyun.OSS.Common;

namespace Microi.net
{
    /// <summary>
    /// 只读当前 SaaS 公有 OSS 对象的原生能力。不会读取私有桶、跟随重定向或接受任意 URL；
    /// 不提供上传/修改 ACL，所有网络异常仅以固定错误码离开适配器。
    /// </summary>
    public sealed class AliyunPublicSourceObjectStore : IPublicSourceObjectStore, IPublicSourceObjectInventory
    {
        private static readonly HttpClient PublicHttp = new HttpClient(new HttpClientHandler
        { AllowAutoRedirect = false, UseCookies = false }) { Timeout = TimeSpan.FromSeconds(20) };
        private readonly Func<string, string, string, IOss> _create;
        private readonly HttpClient _anonymous;
        public AliyunPublicSourceObjectStore() : this((endpoint, key, secret) => new OssClient(endpoint, key, secret,
            new ClientConfiguration { Protocol = Protocol.Https, ConnectionTimeout = 20000, MaxErrorRetry = 0 }), PublicHttp) { }
        // 测试仅替换真实 SDK/HTTP 传输，不替换鉴权、请求条件或返回校验的生产逻辑。
        internal AliyunPublicSourceObjectStore(Func<string, string, string, IOss> create, HttpClient anonymous)
        { _create = create; _anonymous = anonymous; }

        private sealed class Binding
        {
            internal string Endpoint, PublicHost, Bucket, StorageHash, Key, Secret;
        }
        private sealed class SourceFailure : InvalidOperationException { internal SourceFailure(string code) : base(code) { } }
        private static SourceFailure Fail(string code) => new SourceFailure(code);
        private static void Require(bool ok, string code) { if (!ok) throw Fail(code); }

        public async Task<PublicSourceInventoryPage> ListCurrentPublicBucketAsync(OsClientSecret client,
            string marker, int maximumKeys, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Require(maximumKeys > 0 && maximumKeys <= 200 && ValidInventoryMarker(marker), "PublicInventoryRequestInvalid");
            var binding = Bind(client);
            try
            {
                // One bounded metadata page only: no object GET, private bucket,
                // credentials from parameters, automatic pagination or ACL writes.
                var page = await Task.Run(() => _create(binding.Endpoint, binding.Key, binding.Secret)
                    .ListObjects(new ListObjectsRequest(binding.Bucket) { Marker = marker ?? "", MaxKeys = maximumKeys }), cancellationToken).ConfigureAwait(false);
                cancellationToken.ThrowIfCancellationRequested();
                var rows = page.ObjectSummaries.ToArray();
                Require(rows.Length <= maximumKeys && rows.All(x => ValidInventoryMarker(x.Key) && !string.IsNullOrEmpty(x.Key)
                    && x.Size >= 0 && x.Size <= 9007199254740991L), "PublicInventoryResponseInvalid");
                Require(!page.IsTruncated || !string.IsNullOrEmpty(page.NextMarker) && ValidInventoryMarker(page.NextMarker)
                    && page.NextMarker != marker && rows.Length > 0 && page.NextMarker == rows.Last().Key, "PublicInventoryCursorInvalid");
                return new PublicSourceInventoryPage { Items = rows.Select(x => new PublicSourceInventoryItem { ObjectKey = x.Key, Size = x.Size }).ToArray(),
                    Truncated = page.IsTruncated, NextMarker = page.IsTruncated ? page.NextMarker : "" };
            }
            catch (OperationCanceledException) { throw; }
            catch (SourceFailure) { throw; }
            catch { throw Fail("PublicInventoryReadFailed"); }
        }

        private static bool ValidInventoryMarker(string value) => value == null || value.Length <= 1024
            && !value.Any(char.IsControl) && Encoding.UTF8.GetByteCount(value) <= 1024;
        private static string Digest(string value)
        {
            using var sha = SHA256.Create();
            return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-", "").ToLowerInvariant();
        }
        private static Binding Bind(OsClientSecret client)
        {
            var config = client?.OsClientModel;
            Require(config != null && config.Value<string>("HDFS") == "Aliyun", "PublicSourceProviderUnsupported");
            var endpoint = config.Value<string>("AliOssPublicEndpoint") ?? "";
            if (!endpoint.Contains("://")) endpoint = "https://" + endpoint;
            Require(Uri.TryCreate(endpoint, UriKind.Absolute, out var uri) && uri.Scheme == "https"
                && uri.IsDefaultPort && uri.AbsolutePath == "/" && uri.Query.Length == 0 && uri.Fragment.Length == 0
                && uri.UserInfo.Length == 0 && Regex.IsMatch(uri.DnsSafeHost,
                    "\\Aoss-[a-z0-9-]+(?:-internal)?\\.aliyuncs\\.com\\z"), "PublicSourceEndpointUnsupported");
            var bucket = config.Value<string>("AliOssPublicBucketName");
            Require(Regex.IsMatch(bucket ?? "", "\\A[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\\z")
                && bucket != config.Value<string>("AliOssPrivateBucketName"), "SeparatePublicSourceBucketRequired");
            var key = config.Value<string>("AliOssPublicAccessKeyId");
            var secret = config.Value<string>("AliOssPublicAccessKeySecret");
            Require(!string.IsNullOrWhiteSpace(key) && !string.IsNullOrWhiteSpace(secret), "PublicSourceCredentialsMissing");
            var normalized = uri.GetLeftPart(UriPartial.Authority);
            var publicHost = Regex.Replace(uri.DnsSafeHost, "-internal(?=\\.aliyuncs\\.com\\z)", "");
            return new Binding { Endpoint = normalized, Bucket = bucket, PublicHost = publicHost, Key = key, Secret = secret,
                StorageHash = Digest("Aliyun\n" + publicHost + "\n" + bucket) };
        }
        internal static string ValidateObjectKey(string key)
        {
            Require(!string.IsNullOrWhiteSpace(key) && key.Length <= 1000 && !key.Any(char.IsControl)
                && key.IndexOfAny(new[] { '\\', '%', '?', '#', ':' }) < 0, "InvalidPublicSourceObjectKey");
            try { new UTF8Encoding(false, true).GetBytes(key); } catch { throw Fail("InvalidPublicSourceObjectKey"); }
            foreach (var part in key.Split('/'))
                Require(part.Length > 0 && part != "." && part != ".." && !Regex.IsMatch(part,
                    "\\A(?:private|private-source|privatesource|source|_origin|\\.git|\\.env)\\z", RegexOptions.IgnoreCase),
                    "ForbiddenPublicSourceNamespace");
            Require(!key.EndsWith(".map", StringComparison.OrdinalIgnoreCase), "ForbiddenPublicSourceNamespace");
            return key;
        }
        private static string ETag(string value)
        {
            var tag = (value ?? "").Trim('"');
            Require(tag.Length > 0 && tag.Length <= 200 && !tag.Any(c => char.IsControl(c) || c == '"' || c == '\\'),
                "PublicSourceETagMissing");
            return tag;
        }
        private static string Version(string value)
        {
            if (string.IsNullOrEmpty(value) || value == "null") return null;
            Require(value.Length <= 512 && !value.Any(char.IsControl), "InvalidPublicSourceVersion");
            return value;
        }
        private static bool Same(PublicSourceObjectDescriptor a, PublicSourceObjectDescriptor b) =>
            a != null && b != null && a.PublicReadVerified && b.PublicReadVerified
            && a.ObjectKey == b.ObjectKey && a.StorageBindingHash == b.StorageBindingHash
            && a.SourceVersion == b.SourceVersion && a.Size == b.Size && a.ETag == b.ETag
            && a.VersionId == b.VersionId && a.ContentType == b.ContentType;

        public async Task<PublicSourceObjectDescriptor> DescribePublicObjectAsync(OsClientSecret client, string objectKey,
            CancellationToken token)
        {
            var binding = Bind(client); ValidateObjectKey(objectKey); token.ThrowIfCancellationRequested();
            try
            {
                var oss = _create(binding.Endpoint, binding.Key, binding.Secret);
                var metadata = await Task.Run(() => oss.GetObjectMetadata(binding.Bucket, objectKey), token).ConfigureAwait(false);
                Require(metadata != null && metadata.ContentLength >= 0 && metadata.ContentLength <= 9007199254740991,
                    "PublicSourceMetadataInvalid");
                Require(string.IsNullOrEmpty(metadata.ContentEncoding) || metadata.ContentEncoding == "identity",
                    "EncodedPublicSourceUnsupported");
                // 对象 ACL Default 才继承桶 ACL；公开写桶不作为可信不可变资源来源。
                var version = Version(metadata.VersionId);
                var acl = await Task.Run(() => oss.GetObjectAcl(new GetObjectAclRequest(binding.Bucket, objectKey)
                    { VersionId = version }), token).ConfigureAwait(false);
                var policy = acl?.ACL;
                if (policy == CannedAccessControlList.Default)
                    policy = (await Task.Run(() => oss.GetBucketAcl(binding.Bucket), token).ConfigureAwait(false))?.ACL;
                Require(policy == CannedAccessControlList.PublicRead, "CurrentPublicSourceAclRequired");
                var tag = ETag(metadata.ETag);
                var mime = (metadata.ContentType ?? "application/octet-stream").Split(';')[0].Trim().ToLowerInvariant();
                Require(mime.Length > 0 && mime.Length <= 150 && !mime.Any(char.IsControl), "PublicSourceContentTypeInvalid");
                var modified = metadata.LastModified.Kind == DateTimeKind.Unspecified
                    ? DateTime.SpecifyKind(metadata.LastModified, DateTimeKind.Utc) : metadata.LastModified.ToUniversalTime();
                var descriptor = new PublicSourceObjectDescriptor { ObjectKey = objectKey, StorageBindingHash = binding.StorageHash,
                    ETag = tag, VersionId = version, Size = metadata.ContentLength, ContentType = mime,
                    SourceVersion = Digest(tag + "\n" + (version ?? "") + "\n" + metadata.ContentLength.ToString(CultureInfo.InvariantCulture)
                        + "\n" + mime + "\n" + modified.Ticks.ToString(CultureInfo.InvariantCulture)),
                    ObservedAtUtc = DateTimeOffset.UtcNow };
                var url = "https://" + binding.Bucket + "." + binding.PublicHost + "/"
                    + string.Join("/", objectKey.Split('/').Select(Uri.EscapeDataString));
                using var head = new HttpRequestMessage(HttpMethod.Head, url);
                head.Headers.TryAddWithoutValidation("If-Match", "\"" + tag + "\"");
                using var response = await _anonymous.SendAsync(head, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
                Require(response.StatusCode == HttpStatusCode.OK && response.Content.Headers.ContentLength == descriptor.Size
                    && response.Headers.ETag != null && ETag(response.Headers.ETag.Tag) == tag
                    && !response.Headers.ETag.IsWeak, "PublicSourceAnonymousHeadNotConfirmed");
                descriptor.PublicReadVerified = true;
                return descriptor;
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
            catch (SourceFailure) { throw; }
            catch (Exception) { throw Fail("PublicSourceDescribeFailed"); }
        }

        public async Task<Stream> OpenPinnedPublicObjectAsync(OsClientSecret client, PublicSourceObjectDescriptor expected,
            CancellationToken token, long? offset = null, long? length = null)
        {
            Require(expected != null && expected.PublicReadVerified, "VerifiedPublicSourceRequired");
            Require(offset.HasValue == length.HasValue && (!offset.HasValue || offset.Value >= 0 && length.Value > 0
                && offset.Value <= expected.Size && length.Value <= expected.Size - offset.Value), "InvalidPublicSourceRange");
            // 每次复制/恢复都重新核实当前源授权，旧持久化描述不能绕过撤销 ACL 或源版本变化。
            var current = await DescribePublicObjectAsync(client, expected.ObjectKey, token).ConfigureAwait(false);
            Require(Same(expected, current), "PublicSourceChangedBeforeRead");
            var binding = Bind(client);
            OssObject result = null;
            try
            {
                token.ThrowIfCancellationRequested();
                var request = new GetObjectRequest(binding.Bucket, current.ObjectKey) { VersionId = current.VersionId };
                request.MatchingETagConstraints.Add(current.ETag);
                if (offset.HasValue) request.SetRange(offset.Value, checked(offset.Value + length.Value - 1));
                var oss = _create(binding.Endpoint, binding.Key, binding.Secret);
                result = await Task.Run(() => oss.GetObject(request), token).ConfigureAwait(false);
                var size = length ?? current.Size;
                Require(result?.Content != null && result.Metadata != null && result.Metadata.ContentLength == size
                    && ETag(result.Metadata.ETag) == current.ETag && Version(result.Metadata.VersionId) == current.VersionId,
                    "PinnedPublicSourceResponseMismatch");
                Require(result.HttpStatusCode == (offset.HasValue ? HttpStatusCode.PartialContent : HttpStatusCode.OK),
                    "PinnedPublicSourceStatusMismatch");
                if (offset.HasValue)
                {
                    // 不能只看 206：返回错误区间的提供商响应同样必须拒绝。
                    var range = result.Metadata.HttpMetadata.FirstOrDefault(p => string.Equals(p.Key, "Content-Range", StringComparison.OrdinalIgnoreCase)).Value?.ToString();
                    var exact = "bytes " + offset.Value.ToString(CultureInfo.InvariantCulture) + "-"
                        + (offset.Value + size - 1).ToString(CultureInfo.InvariantCulture) + "/" + current.Size.ToString(CultureInfo.InvariantCulture);
                    Require(range == exact, "PinnedPublicSourceRangeMismatch");
                }
                token.ThrowIfCancellationRequested();
                return new OwnedBoundedSourceStream(result, size, token);
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { result?.Dispose(); throw; }
            catch (SourceFailure) { result?.Dispose(); throw; }
            catch (Exception) { result?.Dispose(); throw Fail("PinnedPublicSourceReadFailed"); }
        }

        private sealed class OwnedBoundedSourceStream : Stream
        {
            private readonly OssObject _owner;
            private readonly long _expected;
            private readonly CancellationToken _token;
            private readonly CancellationTokenRegistration _cancel;
            private long _read;
            internal OwnedBoundedSourceStream(OssObject owner, long expected, CancellationToken token)
            { _owner = owner; _expected = expected; _token = token; _cancel = token.Register(() => owner.Dispose()); }
            public override bool CanRead => true;
            public override bool CanSeek => false;
            public override bool CanWrite => false;
            public override long Length => _expected;
            public override long Position { get => _read; set => throw new NotSupportedException(); }
            private int Validate(int count)
            {
                _read = checked(_read + count);
                if (_read > _expected || count == 0 && _read != _expected) throw Fail("PinnedPublicSourceLengthMismatch");
                return count;
            }
            public override int Read(byte[] buffer, int offset, int count)
            {
                _token.ThrowIfCancellationRequested(); if (count == 0) return 0;
                try { return Validate(_owner.Content.Read(buffer, offset, count)); }
                catch (Exception) when (_token.IsCancellationRequested) { throw new OperationCanceledException(_token); }
                catch (InvalidOperationException e) when (e.Message == "PinnedPublicSourceLengthMismatch") { throw; }
                catch { throw Fail("PinnedPublicSourceStreamFailed"); }
            }
            public override async Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
            {
                _token.ThrowIfCancellationRequested(); cancellationToken.ThrowIfCancellationRequested(); if (count == 0) return 0;
                using var linked = CancellationTokenSource.CreateLinkedTokenSource(_token, cancellationToken);
                try { return Validate(await _owner.Content.ReadAsync(buffer, offset, count, linked.Token).ConfigureAwait(false)); }
                catch (Exception) when (linked.IsCancellationRequested) { throw new OperationCanceledException(linked.Token); }
                catch (InvalidOperationException e) when (e.Message == "PinnedPublicSourceLengthMismatch") { throw; }
                catch { throw Fail("PinnedPublicSourceStreamFailed"); }
            }
            protected override void Dispose(bool disposing) { if (disposing) { _cancel.Dispose(); _owner.Dispose(); } base.Dispose(disposing); }
            public override void Flush() { }
            public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
            public override void SetLength(long value) => throw new NotSupportedException();
            public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        }
    }
}
