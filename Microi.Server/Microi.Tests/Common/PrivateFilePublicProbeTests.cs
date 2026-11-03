using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public class PrivateFilePublicProbeTests
{
    private static readonly Uri PublicUri = new("https://backup.example.test/itdos/itdos/public-import-objects/fup1-" + new string('a', 40) + "/clip.mp4");
    private static string Digest(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
    private static JObject Evidence(byte[] first, long? total = null) => new() {
        ["Status"] = "Completed", ["Target"] = "BackupPublic", ["TotalSize"] = total ?? first.Length,
        ["FirstPartSize"] = first.Length, ["FirstPartSha256"] = Digest(first) };

    private sealed class Handler(Func<HttpRequestMessage, int, HttpResponseMessage> reply) : HttpMessageHandler
    {
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            Assert.Equal(PublicUri, request.RequestUri);
            Assert.Null(request.Headers.Authorization);
            Assert.False(request.Headers.Contains("Cookie"));
            return Task.FromResult(reply(request, ++Calls));
        }
    }
    private sealed class ObservedStream(byte[] bytes) : MemoryStream(bytes, writable: false)
    {
        public long ReadBytes;
        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken token)
        {
            var result = base.ReadAsync(buffer, offset, count, token);
            ReadBytes += result.Result; return result;
        }
    }
    private static HttpResponseMessage Head(long? size, HttpStatusCode status = HttpStatusCode.OK)
    {
        var result = new HttpResponseMessage(status) { Content = new StreamContent(new MemoryStream()) };
        if (size.HasValue) result.Content.Headers.ContentLength = size;
        return result;
    }
    private static HttpResponseMessage Body(Stream bytes, long total, long first, HttpStatusCode status = HttpStatusCode.PartialContent,
        bool includeLength = true)
    {
        var response = new HttpResponseMessage(status) { Content = new StreamContent(bytes) };
        if (includeLength) response.Content.Headers.ContentLength = first;
        if (status == HttpStatusCode.PartialContent) response.Content.Headers.ContentRange = new ContentRangeHeaderValue(0, first - 1, total);
        return response;
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task PublicHeadAndExactRange_OrSmallWholeResponse_ReturnVerifiedUrl(bool ignoreRange)
    {
        var bytes = "actual public bytes"u8.ToArray(); using var stream = new ObservedStream(bytes);
        using var handler = new Handler((request, number) => {
            if (number == 1) { Assert.Equal(HttpMethod.Head, request.Method); return Head(bytes.Length); }
            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal($"bytes=0-{bytes.Length - 1}", request.Headers.Range!.ToString());
            return Body(stream, bytes.Length, bytes.Length, ignoreRange ? HttpStatusCode.OK : HttpStatusCode.PartialContent);
        });
        using var client = new HttpClient(handler);
        var result = await PrivateFileUploadPublicReadback.ProbeAsync(client, PublicUri, Evidence(bytes), default);
        Assert.True(result.Value<bool>("PublicReadbackVerified")); Assert.Equal(PublicUri.AbsoluteUri, result.Value<string>("PublicUrl"));
        Assert.Equal(Digest(bytes), result.Value<string>("PublicReadbackSha256"));
        Assert.Equal(bytes.Length, result.Value<long>("PublicReadbackBytes")); Assert.Equal(2, handler.Calls);
        Assert.Equal(bytes.Length, stream.ReadBytes);
    }

    [Fact]
    public async Task LargeObjectIgnoringRange_IsRejectedFromHeadersWithoutReadingBody()
    {
        var first = new byte[PrivateFileUploadProtocol.ChunkBytes]; var total = 1_073_635_328L;
        using var stream = new ObservedStream("must never be read"u8.ToArray());
        using var handler = new Handler((_, number) => number == 1 ? Head(total) : Body(stream, total, total, HttpStatusCode.OK));
        using var client = new HttpClient(handler);
        var result = await PrivateFileUploadPublicReadback.ProbeAsync(client, PublicUri, Evidence(first, total), default);
        Assert.False(result.Value<bool>("PublicReadbackVerified")); Assert.Null(result["PublicUrl"]);
        Assert.Equal("RangeNotSupported", result.Value<string>("PublicReadbackError")); Assert.Equal(0, stream.ReadBytes);
    }

    [Theory]
    [InlineData(302)]
    [InlineData(403)]
    [InlineData(404)]
    public async Task NonPublicHeadOrRedirect_IsNotFollowedOrRead(int status)
    {
        using var handler = new Handler((_, _) => {
            var response = Head(3, (HttpStatusCode)status); response.Headers.Location = new Uri("https://untrusted.example.test/elsewhere"); return response;
        });
        using var client = new HttpClient(handler);
        var result = await PrivateFileUploadPublicReadback.ProbeAsync(client, PublicUri, Evidence([1, 2, 3]), default);
        Assert.False(result.Value<bool>("PublicReadbackVerified")); Assert.Null(result["PublicUrl"]); Assert.Equal(1, handler.Calls);
    }

    [Theory]
    [InlineData("range")]
    [InlineData("hash")]
    [InlineData("length")]
    [InlineData("truncated")]
    [InlineData("overlong")]
    [InlineData("get-redirect")]
    public async Task IncorrectPublicBytesOrHeaders_DoNotProduceUrl(string fault)
    {
        byte[] bytes = [1, 2, 3, 4];
        var body = fault == "hash" ? new byte[] { 9, 2, 3, 4 } : fault == "truncated" ? new byte[] { 1, 2, 3 }
            : fault == "overlong" ? new byte[] { 1, 2, 3, 4, 5, 6 } : bytes;
        using var stream = new ObservedStream(body);
        using var handler = new Handler((_, number) => {
            if (number == 1) return Head(bytes.Length);
            var response = Body(stream, bytes.Length, bytes.Length);
            if (fault == "range") response.Content.Headers.ContentRange = new ContentRangeHeaderValue(1, 3, bytes.Length);
            if (fault == "length") response.Content.Headers.ContentLength = 999;
            if (fault == "get-redirect") response.StatusCode = HttpStatusCode.Redirect;
            return response;
        });
        using var client = new HttpClient(handler);
        var result = await PrivateFileUploadPublicReadback.ProbeAsync(client, PublicUri, Evidence(bytes), default);
        Assert.False(result.Value<bool>("PublicReadbackVerified")); Assert.Null(result["PublicUrl"]);
        Assert.True(stream.ReadBytes <= bytes.Length + 1);
        if (fault is "range" or "length" or "get-redirect") Assert.Equal(0, stream.ReadBytes);
    }

    [Fact]
    public async Task ChunkedPublicRange_IsBoundedAndVerified_WithoutGetContentLength()
    {
        byte[] bytes = [1, 2, 3, 4];
        using var handler = new Handler((_, n) => n == 1 ? Head(bytes.Length) : Body(new NonSeekable(bytes), bytes.Length, bytes.Length, includeLength: false));
        using var client = new HttpClient(handler);
        var result = await PrivateFileUploadPublicReadback.ProbeAsync(client, PublicUri, Evidence(bytes), default);
        Assert.True(result.Value<bool>("PublicReadbackVerified"));
    }

    private sealed class NonSeekable(byte[] bytes) : MemoryStream(bytes, writable: false)
    { public override bool CanSeek => false; }

    [Fact]
    public async Task MissingHeadLength_OrInvalidEvidence_DoesNotIssueGet()
    {
        using var handler = new Handler((_, _) => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StreamContent(new NonSeekable([])) });
        using var client = new HttpClient(handler);
        var result = await PrivateFileUploadPublicReadback.ProbeAsync(client, PublicUri, Evidence([1, 2]), default);
        Assert.False(result.Value<bool>("PublicReadbackVerified")); Assert.Equal(1, handler.Calls);
        var invalid = Evidence([1, 2]); invalid["Target"] = "BackupPrivate";
        var rejected = await PrivateFileUploadPublicReadback.ProbeAsync(client, PublicUri, invalid, default);
        Assert.Equal("EvidenceInvalid", rejected.Value<string>("PublicReadbackError")); Assert.Equal(1, handler.Calls);
    }

    [Theory]
    [InlineData("http://backup.example.test", "itdos", "itdos", "BackupPublic")]
    [InlineData("https://user:secret@backup.example.test", "itdos", "itdos", "BackupPublic")]
    [InlineData("https://backup.example.test/a", "itdos", "itdos", "BackupPublic")]
    [InlineData("https://backup.example.test/?q=x", "itdos", "itdos", "BackupPublic")]
    [InlineData("https://backup.example.test", "../bucket", "itdos", "BackupPublic")]
    [InlineData("https://backup.example.test", "itdos", "other", "BackupPublic")]
    [InlineData("https://backup.example.test", "itdos", "itdos", "BackupPrivate")]
    public async Task UrlScopeFailure_PreservesCompletedEvidenceWithoutNetwork(string origin, string bucket, string tenant, string target)
    {
        var evidence = Evidence([1, 2]); var before = evidence.ToString();
        var key = "itdos/public-import-objects/fup1-" + new string('a', 40) + "/clip.mp4";
        var result = await PrivateFileUploadPublicReadback.ProbeConfiguredAsync(origin, bucket, tenant, target, key, evidence, default);
        Assert.False(result.Value<bool>("PublicReadbackVerified")); Assert.Null(result["PublicUrl"]);
        Assert.Equal("PublicUrlScopeInvalid", result.Value<string>("PublicReadbackError")); Assert.Equal(before, evidence.ToString());
    }

    [Fact]
    public void UrlIsOnlyTrustedOriginBucketAndCanonicalGeneratedObject()
    {
        var key = "itdos/public-import-objects/fup1-" + new string('a', 40) + "/客户原片.mp4";
        var url = PrivateFileUploadPublicReadback.BuildUrl("https://backup.example.test:1120", "itdos", "itdos", "BackupPublic", key);
        Assert.Equal("backup.example.test", url.Host); Assert.Equal(1120, url.Port);
        Assert.Equal("/itdos/" + key, Uri.UnescapeDataString(url.AbsolutePath));
    }
}
