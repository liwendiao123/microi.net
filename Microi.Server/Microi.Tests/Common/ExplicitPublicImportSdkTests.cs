using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using Microi.net;
using Minio;

namespace Microi.Tests.Common;

// 使用真实 MinIO SDK7 请求构造器及生产复制传输适配，不启动任何存储服务。
// 这些 HTTP 协议夹具不能证明 NAS 访问、桶策略或最终匿名交付已经通过。
public sealed class ExplicitPublicImportSdkTests
{
    private const string SourceBucket = "source-private";
    private const string SourceKey = "tenant/中文 clip.mp4";
    private const string TargetBucket = "explicit-public";
    private const string TargetKey = "itdos/import/clip.mp4";
    private const string VerifiedETag = "verified-source-etag";

    private static HttpClient Transport(HttpMessageHandler handler) => (HttpClient)typeof(MicroiHDFSMinIO)
        .GetMethod("CreateCopyHttpClient", BindingFlags.Static | BindingFlags.NonPublic)!.Invoke(null, [handler])!;
    private static IMinioClient Sdk(HttpClient http) => new MinioClient().WithEndpoint("minio.test", 9000)
        .WithCredentials("fixture-access", "fixture-secret").WithRegion("us-east-1").WithHttpClient(http).Build();
    private static ExplicitImportObject Source(string? version = null) => new()
        { Size = 19, ETag = VerifiedETag, VersionId = version!, Sha256 = new string('a', 64) };
    private static string Header(HttpRequestMessage request, string name) => string.Join(",",
        request.Headers.TryGetValues(name, out var values) ? values : request.Content!.Headers.GetValues(name));

    private sealed class CopyWire(string mime, string? version, bool changed = false) : HttpMessageHandler
    {
        public int Requests { get; private set; }
        public int Copies { get; private set; }
        public string? Condition { get; private set; }
        public string? CopySource { get; private set; }
        public string? Mime { get; private set; }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            token.ThrowIfCancellationRequested(); Requests++;
            if (request.Method == HttpMethod.Head)
            {
                var response = new HttpResponseMessage(HttpStatusCode.OK) { RequestMessage = request, Content = new ByteArrayContent([]) };
                response.Content.Headers.ContentType = MediaTypeHeaderValue.Parse(mime);
                response.Content.Headers.ContentLength = 19;
                response.Content.Headers.LastModified = DateTimeOffset.Parse("2026-11-03T00:00:00Z", CultureInfo.InvariantCulture);
                response.Headers.ETag = new EntityTagHeaderValue("\"" + (changed ? "replaced-source-etag" : VerifiedETag) + "\"");
                if (version is not null) response.Headers.TryAddWithoutValidation("x-amz-version-id", version);
                return Task.FromResult(response);
            }
            Assert.Equal(HttpMethod.Put, request.Method);
            Assert.Equal("/" + TargetBucket + "/" + TargetKey, request.RequestUri!.AbsolutePath);
            Copies++; Condition = Header(request, "x-amz-copy-source-if-match"); CopySource = Header(request, "x-amz-copy-source");
            Mime = Header(request, "Content-Type");
            Assert.Equal(VerifiedETag, Condition.Trim('"'));
            Assert.Equal(mime, Mime); Assert.Single(request.Content!.Headers.GetValues("Content-Type"));
            Assert.Contains("x-amz-copy-source-if-match", Header(request, "Authorization"));
            Assert.False(request.Headers.Contains("x-amz-metadata-directive"));
            var copyPath = CopySource.Split('?')[0].TrimStart('/');
            Assert.Equal(SourceBucket + "/" + SourceKey, Uri.UnescapeDataString(copyPath));
            Assert.DoesNotContain(" ", CopySource);
            if (string.IsNullOrWhiteSpace(version) || version == "null") Assert.DoesNotContain("?", CopySource);
            else Assert.Equal("versionId=" + Uri.EscapeDataString(version), CopySource.Split('?')[1]);
            var body = changed
                ? "<Error><Code>PreconditionFailed</Code><Message>Source no longer matches</Message><Resource>/source-private/object</Resource><RequestId>fixture</RequestId></Error>"
                : "<CopyObjectResult><LastModified>2026-11-03T00:00:00Z</LastModified><ETag>\"copied-object\"</ETag></CopyObjectResult>";
            return Task.FromResult(new HttpResponseMessage(changed ? HttpStatusCode.PreconditionFailed : HttpStatusCode.OK)
            { RequestMessage = request, Content = new StringContent(body, Encoding.UTF8, "application/xml") });
        }
    }

    [Theory]
    [InlineData("video/mp4", null)]
    [InlineData("video/mp4", "null")]
    [InlineData("application/octet-stream", "version-123")]
    [InlineData("text/plain; charset=utf-8", "117ab09b-7426-4d13-ae37-25c8e0d75d1c")]
    public async Task VerifiedSourceConditionVersionAndMimeReachRealSdkCopy(string mime, string? version)
    {
        var wire = new CopyWire(mime, version); using var http = Transport(wire); using var sdk = Sdk(http);
        await MicroiHDFSMinIO.CopyExplicitImportObjectAsync(sdk, SourceBucket, SourceKey, Source(version), TargetBucket, TargetKey, default);
        Assert.Equal(1, wire.Copies); Assert.Equal(mime, wire.Mime);
    }

    [Fact]
    public async Task SourceChangedBetweenVerificationAndCopyDoesNotBecomeUnconditionalCopy()
    {
        var wire = new CopyWire("video/mp4", "source-version", changed: true); using var http = Transport(wire); using var sdk = Sdk(http);
        await Assert.ThrowsAnyAsync<Exception>(() => MicroiHDFSMinIO.CopyExplicitImportObjectAsync(sdk,
            SourceBucket, SourceKey, Source("source-version"), TargetBucket, TargetKey, default));
        Assert.Equal(1, wire.Copies); Assert.Equal(VerifiedETag, wire.Condition!.Trim('"'));
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    public async Task UnverifiedSourceETagFailsBeforeAnySdkRequest(string etag)
    {
        var wire = new CopyWire("video/mp4", null); using var http = Transport(wire); using var sdk = Sdk(http); var source = Source(); source.ETag = etag;
        await Assert.ThrowsAsync<InvalidOperationException>(async () => await MicroiHDFSMinIO.CopyExplicitImportObjectAsync(sdk,
            SourceBucket, SourceKey, source, TargetBucket, TargetKey, default));
        Assert.Equal(0, wire.Requests);
    }

    [Fact]
    public async Task CancelledCopyDoesNotSendAnyRequest()
    {
        var wire = new CopyWire("video/mp4", null); using var http = Transport(wire); using var sdk = Sdk(http);
        using var cancel = new CancellationTokenSource(); cancel.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => MicroiHDFSMinIO.CopyExplicitImportObjectAsync(sdk,
            SourceBucket, SourceKey, Source(), TargetBucket, TargetKey, cancel.Token));
        Assert.Equal(0, wire.Requests);
    }

    // SDK7 将版本直接拼入复制头；不透明特殊字符版本必须明确拒绝，不能错读或降级成无版本复制。
    [Theory]
    [InlineData("version/with+plus=fixture")]
    [InlineData("%2F")]
    [InlineData("with space")]
    public async Task UnsupportedOpaqueVersionFailsClosedBeforeAnyRequest(string version)
    {
        var wire = new CopyWire("video/mp4", version); using var http = Transport(wire); using var sdk = Sdk(http);
        await Assert.ThrowsAsync<InvalidOperationException>(async () => await MicroiHDFSMinIO.CopyExplicitImportObjectAsync(sdk,
            SourceBucket, SourceKey, Source(version), TargetBucket, TargetKey, default));
        Assert.Equal(0, wire.Requests);
    }

    [Fact]
    public async Task OversizedVersionFailsClosedBeforeAnyRequest()
    {
        var version = new string('v', 257);
        var wire = new CopyWire("video/mp4", version); using var http = Transport(wire); using var sdk = Sdk(http);
        await Assert.ThrowsAsync<InvalidOperationException>(async () => await MicroiHDFSMinIO.CopyExplicitImportObjectAsync(sdk,
            SourceBucket, SourceKey, Source(version), TargetBucket, TargetKey, default));
        Assert.Equal(0, wire.Requests);
    }

    // 合成源只按请求块返回零字节；计数和固定摘要独立断言，绝不分配整个512MiB原片。
    private sealed class BoundedZeroStream(long size, int maxRead = 65536) : Stream
    {
        private long position;
        public long BytesRead => position;
        public int MaximumReadRequest { get; private set; }
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => size;
        public override long Position { get => position; set => throw new NotSupportedException(); }
        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));
        public override int Read(Span<byte> buffer)
        {
            MaximumReadRequest = Math.Max(MaximumReadRequest, buffer.Length);
            Assert.True(buffer.Length <= maxRead, "实际流读取请求不得超过约定缓冲上限");
            var count = (int)Math.Min(buffer.Length, size - position);
            buffer[..count].Clear(); position += count; return count;
        }
        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken token)
        { token.ThrowIfCancellationRequested(); return Task.FromResult(Read(buffer, offset, count)); }
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken token = default)
        { token.ThrowIfCancellationRequested(); return ValueTask.FromResult(Read(buffer.Span)); }
        public override void Flush() => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    private sealed class DirectStreamContent(BoundedZeroStream source) : HttpContent
    {
        protected override bool TryComputeLength(out long length) { length = source.Length; return true; }
        // SDK 的 ContentStream 使用同步 ReadAsStream；同步入口也直接返回同一有界流。
        protected override Stream CreateContentReadStream(CancellationToken token)
        { token.ThrowIfCancellationRequested(); return source; }
        protected override Task<Stream> CreateContentReadStreamAsync() => Task.FromResult<Stream>(source);
        protected override Task<Stream> CreateContentReadStreamAsync(CancellationToken token)
        { token.ThrowIfCancellationRequested(); return Task.FromResult<Stream>(source); }
        // 如果 SDK 误走整体响应缓冲，立即失败；不让测试自身制造512MiB内存分配。
        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context)
            => throw new InvalidOperationException("测试禁止整体缓冲原片响应");
        protected override void SerializeToStream(Stream stream, TransportContext? context, CancellationToken token)
            => throw new InvalidOperationException("测试禁止同步整体缓冲原片响应");
    }

    private sealed class HashWire(long size) : HttpMessageHandler
    {
        public readonly BoundedZeroStream Source = new(size);
        public int Gets { get; private set; }
        public int Heads { get; private set; }
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            HttpContent content;
            if (request.Method == HttpMethod.Head) { Heads++; content = new ByteArrayContent([]); }
            else
            {
                Assert.Equal(HttpMethod.Get, request.Method); Gets++;
                Assert.Equal("/source-private/large.bin", request.RequestUri!.AbsolutePath);
                Assert.Equal("hash-etag", Header(request, "If-Match").Trim('"'));
                Assert.Equal("?versionId=immutable-hash-v1", request.RequestUri.Query);
                Assert.False(request.Headers.Contains("Range"));
                content = new DirectStreamContent(Source);
            }
            content.Headers.ContentLength = size;
            content.Headers.ContentType = new MediaTypeHeaderValue("video/mp4");
            content.Headers.LastModified = DateTimeOffset.Parse("2026-11-03T00:00:00Z", CultureInfo.InvariantCulture);
            var response = new HttpResponseMessage(HttpStatusCode.OK) { RequestMessage = request, Content = content };
            response.Headers.ETag = new EntityTagHeaderValue("\"hash-etag\"");
            response.Headers.TryAddWithoutValidation("x-amz-version-id", "immutable-hash-v1");
            return Task.FromResult(response);
        }
    }

    [Fact]
    public async Task HashObjectStreams512MiBPlus17WithActualConditionalSdkGetAndBoundedReads()
    {
        const long size = 512L * 1024 * 1024 + 17;
        // 用独立 Python hashlib 分64KiB增量计算出的全零输入固定摘要，不调用被测实现生成期望值。
        const string expectedSha = "9dce4ad832cc87d8f4300ad0eb66416831d7ef8d043fc7834c975a883eb0c6ce";
        var wire = new HashWire(size); using var http = Transport(wire); using var sdk = Sdk(http);
        var actual = await new MicroiHDFSMinIO.ExplicitImportSdk(sdk).HashObject(SourceBucket, "large.bin", size, default);
        Assert.NotNull(actual); Assert.Equal(size, actual.Size); Assert.Equal(expectedSha, actual.Sha256);
        Assert.Equal("hash-etag", actual.ETag); Assert.Equal("immutable-hash-v1", actual.VersionId);
        Assert.Equal(1, wire.Gets); Assert.True(wire.Heads >= 2);
        Assert.Equal(size, wire.Source.BytesRead); Assert.Equal(65536, wire.Source.MaximumReadRequest);
    }

    private sealed class MultipartTransferWire(long size, bool rejectSource = false) : HttpMessageHandler
    {
        public readonly BoundedZeroStream Source = new(size, 64 * 1024 * 1024);
        public int Gets, Parts, Completed, Initiated, Copies;
        public long UploadedBytes;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            HttpResponseMessage Xml(string value) => new(HttpStatusCode.OK)
                { RequestMessage = request, Content = new StringContent(value, Encoding.UTF8, "application/xml") };
            if (request.Method == HttpMethod.Head || request.Method == HttpMethod.Get)
            {
                if (request.Method == HttpMethod.Get)
                {
                    Gets++; Assert.Equal(VerifiedETag, Header(request, "If-Match").Trim('"'));
                    Assert.Equal("?versionId=immutable-stream-v1", request.RequestUri!.Query);
                    if (rejectSource) return new(HttpStatusCode.PreconditionFailed) { RequestMessage = request,
                        Content = new StringContent("<Error><Code>PreconditionFailed</Code><Message>fixture</Message></Error>") };
                }
                var content = request.Method == HttpMethod.Get ? (HttpContent)new DirectStreamContent(Source) : new ByteArrayContent([]);
                content.Headers.ContentLength = size; content.Headers.ContentType = new MediaTypeHeaderValue("video/mp4");
                content.Headers.LastModified = DateTimeOffset.Parse("2026-11-03T00:00:00Z", CultureInfo.InvariantCulture);
                var response = new HttpResponseMessage(HttpStatusCode.OK) { RequestMessage = request, Content = content };
                response.Headers.ETag = new EntityTagHeaderValue("\"" + VerifiedETag + "\"");
                response.Headers.TryAddWithoutValidation("x-amz-version-id", "immutable-stream-v1"); return response;
            }
            Assert.Equal("/" + TargetBucket + "/" + TargetKey, request.RequestUri!.AbsolutePath);
            if (request.Method == HttpMethod.Post && request.RequestUri.Query.Contains("uploads"))
            {
                Initiated++; Assert.Equal("video/mp4", Header(request, "Content-Type"));
                return Xml("<InitiateMultipartUploadResult><Bucket>explicit-public</Bucket><Key>itdos/import/clip.mp4</Key><UploadId>fixture-upload</UploadId></InitiateMultipartUploadResult>");
            }
            if (request.Method == HttpMethod.Put)
            {
                if (request.Headers.Contains("x-amz-copy-source")) Copies++;
                Assert.Contains("partNumber=", request.RequestUri.Query); Assert.False(request.Headers.Contains("x-amz-copy-source"));
                Assert.InRange(request.Content!.Headers.ContentLength!.Value, 1, 64L * 1024 * 1024);
                UploadedBytes += request.Content.Headers.ContentLength.Value; Parts++;
                await request.Content.CopyToAsync(Stream.Null, token);
                var result = new HttpResponseMessage(HttpStatusCode.OK) { RequestMessage = request };
                result.Headers.ETag = new EntityTagHeaderValue("\"part-" + Parts + "\""); return result;
            }
            Assert.Equal(HttpMethod.Post, request.Method); Assert.Contains("uploadId=", request.RequestUri.Query); Completed++;
            return Xml("<CompleteMultipartUploadResult><Location>fixture</Location><Bucket>explicit-public</Bucket><Key>itdos/import/clip.mp4</Key><ETag>\"finished\"</ETag></CompleteMultipartUploadResult>");
        }
    }

    [Fact]
    public async Task LargeTransferUsesConditionalVersionedGetAndBoundedMultipartInsteadOfLongCopy()
    {
        const long size = 128L * 1024 * 1024 + 17;
        var wire = new MultipartTransferWire(size); using var http = Transport(wire); using var sdk = Sdk(http);
        var source = Source("immutable-stream-v1"); source.Size = size; source.ContentType = "video/mp4";
        await MicroiHDFSMinIO.CopyExplicitImportObjectAsync(sdk, SourceBucket, SourceKey, source, TargetBucket, TargetKey, default);
        Assert.Equal(1, wire.Gets); Assert.Equal(1, wire.Initiated); Assert.True(wire.Parts > 1); Assert.Equal(1, wire.Completed);
        Assert.Equal(0, wire.Copies); Assert.Equal(size, wire.UploadedBytes); Assert.Equal(size, wire.Source.BytesRead);
    }

    [Fact]
    public async Task LargeTransferSourcePreconditionFailureMakesNoDestinationUpload()
    {
        var wire = new MultipartTransferWire(128L * 1024 * 1024 + 17, rejectSource: true); using var http = Transport(wire); using var sdk = Sdk(http);
        var source = Source("immutable-stream-v1"); source.Size = wire.Source.Length; source.ContentType = "video/mp4";
        await Assert.ThrowsAnyAsync<Exception>(() => MicroiHDFSMinIO.CopyExplicitImportObjectAsync(sdk, SourceBucket, SourceKey, source, TargetBucket, TargetKey, default));
        Assert.Equal(0, wire.Initiated); Assert.Equal(0, wire.Parts); Assert.Equal(0, wire.Completed);
    }

    [Fact]
    public async Task ExactLengthWrapperRejectsShortStreamForBothSdkReadPaths()
    {
        using var a = new BoundedReadStream(new MemoryStream([1, 2]), 3, default, requireFullLength: true);
        var bytes = new byte[3]; Assert.Equal(2, a.Read(bytes, 0, 3)); Assert.Throws<EndOfStreamException>(() => a.Read(bytes, 0, 1));
        using var b = new BoundedReadStream(new MemoryStream([1, 2]), 3, default, requireFullLength: true);
        Assert.Equal(2, await b.ReadAsync(bytes, 0, 3)); await Assert.ThrowsAsync<EndOfStreamException>(() => b.ReadAsync(bytes, 0, 1));
    }

    // 第一页只有普通文件，保留证明放第二页；必须先完整枚举，任何删除都不能提前发生。
    private sealed class DeleteWire(bool containsReserved) : HttpMessageHandler
    {
        public int Lists { get; private set; }
        public readonly List<string> Deleted = [];
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            if (request.Method == HttpMethod.Delete)
            {
                Assert.Equal(2, Lists);
                Deleted.Add(Uri.UnescapeDataString(request.RequestUri!.AbsolutePath));
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NoContent) { RequestMessage = request });
            }
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal("/source-private", request.RequestUri!.AbsolutePath.TrimEnd('/'));
            Assert.Contains("list-type=2", request.RequestUri.Query);
            var second = request.RequestUri.Query.Contains("continuation-token=page2", StringComparison.Ordinal);
            Assert.Equal(Lists == 1, second); Lists++;
            var key = second ? (containsReserved ? "itdos/microi-explicit-publication/v1/binding/sessions/proof.json" : "itdos/b.txt") : "itdos/a.txt";
            var next = second ? "" : "<NextContinuationToken>page2</NextContinuationToken>";
            var body = "<ListBucketResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><Name>source-private</Name><Prefix>itdos/</Prefix>"
                + "<MaxKeys>1000</MaxKeys><KeyCount>1</KeyCount><IsTruncated>" + (second ? "false" : "true") + "</IsTruncated>" + next
                + "<Contents><Key>" + key + "</Key><LastModified>2026-11-03T00:00:00Z</LastModified><ETag>\"fixture\"</ETag><Size>1</Size><StorageClass>STANDARD</StorageClass></Contents></ListBucketResult>";
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            { RequestMessage = request, Content = new StringContent(body, Encoding.UTF8, "application/xml") });
        }
    }

    [Fact]
    public async Task AncestorDirectoryContainingReservedProofOnSecondPageMakesZeroDeletes()
    {
        var wire = new DeleteWire(true); using var http = Transport(wire); using var sdk = Sdk(http);
        var result = await MicroiHDFSMinIO.DeleteObjectWithBudgetAsync(sdk, SourceBucket, "itdos/", 30, default);
        Assert.Equal(0, result.Code); Assert.Equal("ExplicitPublicImportReservedStorage", result.Msg);
        Assert.Equal(2, wire.Lists); Assert.Empty(wire.Deleted);
    }

    [Fact]
    public async Task NormalDirectoryDeletesOnlyItsFullyEnumeratedOrdinaryObjects()
    {
        var wire = new DeleteWire(false); using var http = Transport(wire); using var sdk = Sdk(http);
        var result = await MicroiHDFSMinIO.DeleteObjectWithBudgetAsync(sdk, SourceBucket, "itdos/", 30, default);
        Assert.Equal(1, result.Code); Assert.Equal(2, wire.Lists);
        Assert.Equal(new[] { "/source-private/itdos/a.txt", "/source-private/itdos/b.txt" }, wire.Deleted);
    }
}
