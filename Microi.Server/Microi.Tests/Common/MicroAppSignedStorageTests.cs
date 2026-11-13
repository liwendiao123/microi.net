using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using Dos.Common;
using Microi.net;
using Microi.net.Api;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

[Collection("TenantContextGlobal")]
public sealed class MicroAppSignedStorageTests
{
    private const string Tenant = "signed-runtime-fixture", App = "signed-app";
    private const string Html = "<!doctype html><html><head><title>signed</title></head><body>signed fixture</body></html>";
    private const string Secret = "fixture-secret", Access = "fixture-access";
    private static string Sha(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    public class ConfigProxy : DispatchProxy
    {
        public string Origin = "";
        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            Assert.Equal(nameof(IFormEngine.GetSysConfig), method!.Name);
            return Task.FromResult(new DosResult<dynamic>(1, new JObject { ["FileServer"] = Origin + "/public" }));
        }
    }
    private sealed class Factory(string kind) : IHDFSFactory
    {
        public IMicroiHDFS Create(HDFSType type) => kind == "S3" ? new MicroiHDFSAmazonS3() : new MicroiHDFSMinIO();
    }
    private sealed class SnapshotController : MicroAppController
    {
        public required V8McpLogic.ApplicationAssetV3ResolverSnapshot Snapshot;
        protected override DosResult<V8McpLogic.ApplicationAssetV3ResolverSnapshot> ReadCommittedApplicationSnapshot(
            string osClient, string appKey, string assetPath)
        {
            Assert.Equal(Tenant, osClient); Assert.Equal(App, appKey);
            return assetPath == null || assetPath == Snapshot.Asset.Value<string>("Path")
                ? new(1, Snapshot) : new(0, null);
        }
        protected override Task<string> ResolveApplicationAssetV3BackupUrl(string tenant, string app,
            V8McpLogic.ApplicationAssetV3ResolverSnapshot snapshot) => Task.FromResult<string>(null!);
    }
    private sealed class Fixture : IAsyncDisposable
    {
        private readonly WebApplication host;
        private readonly FieldInfo providerField = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.Static | BindingFlags.NonPublic)!;
        private readonly object? oldProvider;
        private readonly OsClientSecret? oldClient;
        private readonly ServiceProvider provider;
        public readonly List<(string Path, bool Signed, string Method)> ObjectReads = [];
        public readonly HashSet<string> AdditionalObjectPaths = new(StringComparer.Ordinal);
        public V8McpLogic.ApplicationAssetV3ResolverSnapshot Snapshot;
        public byte[] Bytes;
        public int Status = 200;
        public string Mime;
        public bool Corrupt;
        public long? VirtualLength;
        public readonly TaskCompletionSource<bool> BodyStarted = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public readonly TaskCompletionSource<bool> BodyCancelled = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public string Origin => host.Urls.Single();
        public string Url => Origin + $"/micro-app/{Tenant}/{App}/index.html";
        public Fixture(WebApplication host, string kind, string relative, byte[] bytes)
        {
            this.host = host; Bytes = bytes;
            Mime = relative.EndsWith("html") ? "text/html" : "application/octet-stream";
            var identity = new V8McpLogic.ApplicationAssetV3ReleaseIdentity
            { Tenant = Tenant, Kind = "runtime", AppKey = App, Version = "v1.0.0", RequestFingerprint = new string('c', 64) };
            var asset = new JObject { ["Path"] = relative, ["Size"] = bytes.LongLength, ["Sha256"] = Sha(bytes), ["IsEntry"] = true };
            var manifest = new JArray(asset.DeepClone());
            var version = new JObject { ["VersionNo"] = identity.Version, ["EntryPath"] = relative,
                ["RequestFingerprint"] = identity.RequestFingerprint, ["ReleasePrefix"] = V8McpLogic.BuildApplicationAssetV3ReleasePrefix(identity),
                ["AssetManifestJson"] = manifest.ToString(Newtonsoft.Json.Formatting.None),
                ["RuntimeManifestHash"] = V8McpLogic.ComputeMicroServiceManifestHash(manifest) };
            Snapshot = new() { App = new JObject { ["AppKey"] = App }, Version = version, Asset = asset,
                ReleaseAssetPath = V8McpLogic.BuildApplicationAssetV3ReleaseEntryPath(identity, relative), PublishFence = "7" };
            var forms = DispatchProxy.Create<IFormEngine, ConfigProxy>(); ((ConfigProxy)forms).Origin = Origin;
            provider = new ServiceCollection().AddSingleton(forms).AddSingleton<IHDFSFactory>(new Factory(kind)).BuildServiceProvider();
            oldProvider = providerField.GetValue(null); providerField.SetValue(null, provider);
            OsClientExtend.ClientList.TryGetValue(Tenant, out oldClient);
            var unusedDb = new Dos.ORM.DbSession(Dos.ORM.DatabaseType.MySql,
                "Server=127.0.0.1;Database=unused_fixture;User Id=fixture;Password=fixture");
            OsClientExtend.ClientList[Tenant] = new OsClientSecret { OsClient = Tenant, Db = unusedDb, DbRead = unusedDb, OsClientModel = new JObject
            {
                ["HDFS"] = kind, ["MinIOEndPoint"] = Origin.Replace("http://", ""),
                ["MinIOEndPointInternet"] = "unreachable.invalid:9", ["MinIOAccessKey"] = Access,
                ["MinIOSecretKey"] = Secret, ["MinIORegion"] = "us-east-1",
                ["MinIOPublicBucketName"] = "public", ["MinIOPrivateBucketName"] = "private"
            } };
        }
        public static async Task<Fixture> Start(string kind = "MinIO", string relative = "index.html", byte[]? bytes = null)
        {
            var builder = WebApplication.CreateBuilder(); builder.Logging.ClearProviders(); builder.Services.AddControllers();
            builder.WebHost.UseUrls("http://127.0.0.1:0"); var host = builder.Build(); Fixture? fixture = null;
            host.Run(context => fixture!.Serve(context)); await host.StartAsync();
            return fixture = new Fixture(host, kind, relative, bytes ?? Encoding.UTF8.GetBytes(Html));
        }
        public void SetLength(long size)
        {
            VirtualLength = size; Snapshot.Asset["Size"] = size;
            var manifest = new JArray(Snapshot.Asset.DeepClone());
            Snapshot.Version["AssetManifestJson"] = manifest.ToString(Newtonsoft.Json.Formatting.None);
            Snapshot.Version["RuntimeManifestHash"] = V8McpLogic.ComputeMicroServiceManifestHash(manifest);
        }
        private async Task Serve(HttpContext context)
        {
            if (context.Request.Path.StartsWithSegments("/public") || context.Request.Path.StartsWithSegments("/private"))
            {
                if (context.Request.Query.ContainsKey("location"))
                { context.Response.ContentType = "application/xml"; await context.Response.WriteAsync("<LocationConstraint>us-east-1</LocationConstraint>"); return; }
                var signed = ValidSignature(context.Request);
                ObjectReads.Add((context.Request.Path.Value!, signed, context.Request.Method));
                if (!signed) { context.Response.StatusCode = 403; await context.Response.WriteAsync("<Error><Code>AccessDenied</Code></Error>"); return; }
                // Match the real publishing writer: an immutable object is stored at its
                // exact release key, without a second tenant directory prepended.
                var objectPath = context.Request.Path.Value!;
                if (!string.Equals(objectPath, "/public/" + Snapshot.ReleaseAssetPath, StringComparison.Ordinal)
                    && !AdditionalObjectPaths.Contains(objectPath))
                { context.Response.StatusCode = 404; return; }
                context.Response.StatusCode = Status; context.Response.ContentType = Mime;
                if (Status != 200) return;
                var total = VirtualLength ?? Bytes.LongLength;
                long from = 0, to = total - 1;
                if (context.Request.Headers.Range.Count > 0)
                {
                    var range = System.Net.Http.Headers.RangeHeaderValue.Parse(context.Request.Headers.Range.ToString()).Ranges.Single();
                    from = range.From!.Value; to = range.To!.Value;
                    context.Response.StatusCode = 206; context.Response.Headers.ContentRange = $"bytes {from}-{to}/{total}";
                }
                context.Response.ContentLength = to - from + 1;
                if (VirtualLength.HasValue && context.Request.Headers.Range.Count == 0)
                {
                    try
                    {
                        for (var i = 0; i < 4; i++) await context.Response.Body.WriteAsync(Bytes, context.RequestAborted);
                        await context.Response.Body.FlushAsync(context.RequestAborted); BodyStarted.TrySetResult(true);
                        await Task.Delay(Timeout.Infinite, context.RequestAborted);
                    }
                    catch (OperationCanceledException) { BodyCancelled.TrySetResult(true); }
                    return;
                }
                var output = Enumerable.Range(0, checked((int)(to - from + 1))).Select(i => Bytes[(int)((from + i) % Bytes.LongLength)]).ToArray();
                if (Corrupt) output[0] ^= 1;
                await context.Response.Body.WriteAsync(output, context.RequestAborted); return;
            }
            var controller = new SnapshotController { Snapshot = Snapshot, ControllerContext = new ControllerContext { HttpContext = context } };
            IActionResult result;
            if (context.Request.Path.StartsWithSegments("/typed"))
                result = await controller.CurrentV3(Tenant, "runtime", App, context.Request.Path.Value![7..]);
            else result = await controller.Current(Tenant, App);
            await result.ExecuteResultAsync(new ActionContext(context, new RouteData(), new ActionDescriptor()));
        }
        public async ValueTask DisposeAsync()
        {
            await host.DisposeAsync(); providerField.SetValue(null, oldProvider); provider.Dispose();
            if (oldClient != null) OsClientExtend.ClientList[Tenant] = oldClient;
            else OsClientExtend.ClientList.TryRemove(Tenant, out _);
        }
    }
    private static bool ValidSignature(HttpRequest request)
    {
        var q = request.Query; if (!q.ContainsKey("X-Amz-Signature")) return false;
        var scope = q["X-Amz-Credential"].ToString().Split('/');
        if (scope.Length != 5 || scope[0] != Access || q["X-Amz-SignedHeaders"] != "host") return false;
        var query = string.Join("&", q.Where(p => p.Key != "X-Amz-Signature")
            .SelectMany(p => p.Value.Select(v => (Key: Uri.EscapeDataString(p.Key), Value: Uri.EscapeDataString(v ?? ""))))
            .OrderBy(p => p.Key, StringComparer.Ordinal).ThenBy(p => p.Value, StringComparer.Ordinal).Select(p => p.Key + "=" + p.Value));
        var path = string.Join("/", request.Path.Value!.Split('/').Select(Uri.EscapeDataString));
        var canonical = "GET\n" + path + "\n" + query + "\nhost:" + request.Host.Value + "\n\nhost\nUNSIGNED-PAYLOAD";
        var toSign = "AWS4-HMAC-SHA256\n" + q["X-Amz-Date"] + "\n" + string.Join('/', scope.Skip(1)) + "\n" + Sha(Encoding.UTF8.GetBytes(canonical));
        static byte[] Hmac(byte[] key, string value) => HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(value));
        var key = Hmac(Encoding.UTF8.GetBytes("AWS4" + Secret), scope[1]);
        key = Hmac(Hmac(Hmac(key, scope[2]), scope[3]), scope[4]);
        return string.Equals(Convert.ToHexString(Hmac(key, toSign)).ToLowerInvariant(), q["X-Amz-Signature"], StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("MinIO", false)] [InlineData("MinIO", true)]
    [InlineData("S3", false)] [InlineData("S3", true)]
    public async Task RestrictedPublicBucketUsesRealProviderSignedGetForCanonicalGetAndHead(string kind, bool head)
    {
        await using var f = await Fixture.Start(kind); using var client = new HttpClient();
        using var anonymous = await client.GetAsync(f.Origin + "/public/" + f.Snapshot.ReleaseAssetPath);
        Assert.Equal(HttpStatusCode.Forbidden, anonymous.StatusCode); f.ObjectReads.Clear();
        using var response = await client.SendAsync(new HttpRequestMessage(head ? HttpMethod.Head : HttpMethod.Get, f.Url));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode); Assert.Equal(f.Bytes.Length, response.Content.Headers.ContentLength);
        Assert.Null(response.Headers.Location); Assert.Equal(head ? [] : f.Bytes, await response.Content.ReadAsByteArrayAsync());
        var read = Assert.Single(f.ObjectReads); Assert.True(read.Signed); Assert.Equal("GET", read.Method);
        Assert.Equal("/public/" + f.Snapshot.ReleaseAssetPath, read.Path); Assert.DoesNotContain("X-Amz", response.Headers.ToString());
    }
    [Theory]
    [InlineData("MinIO")] [InlineData("S3")]
    public async Task SignedProviderReadsWriterExactKeyAndRejectsExtraTenantPrefix(string kind)
    {
        await using var f = await Fixture.Start(kind);
        var hdfs = kind == "S3" ? (IMicroiHDFS)new MicroiHDFSAmazonS3() : new MicroiHDFSMinIO();
        using var client = new HttpClient();
        foreach (var prefix in new[] { "", Tenant + "/" })
        {
            var signed = await hdfs.GetPrivateFileUrl(new HDFSParam
            { ClientModel = OsClientExtend.ClientList[Tenant], Limit = false, ReturnFileType = "Url", NetworkIsInternet = false,
                FileFullPath = prefix + f.Snapshot.ReleaseAssetPath });
            Assert.Equal(1, signed.Code);
            using var response = await client.GetAsync(Convert.ToString(signed.Data));
            Assert.Equal(prefix.Length == 0 ? HttpStatusCode.OK : HttpStatusCode.NotFound, response.StatusCode);
            var request = f.ObjectReads.Last(); Assert.True(request.Signed);
            Assert.Equal("/public/" + prefix + f.Snapshot.ReleaseAssetPath, request.Path);
        }
        f.ObjectReads.Clear();
        using var actual = await client.GetAsync(f.Url);
        Assert.Equal(HttpStatusCode.OK, actual.StatusCode);
        Assert.Equal(f.Bytes, await actual.Content.ReadAsByteArrayAsync());
        Assert.Equal("/public/" + f.Snapshot.ReleaseAssetPath, Assert.Single(f.ObjectReads).Path);
    }

    [Theory]
    [InlineData("MinIO")] [InlineData("S3")]
    public async Task ByteRangesKeepLongOffsetsAndPartialLengthWithoutWholeObjectBuffer(string kind)
    {
        await using var f = await Fixture.Start(kind, "video.bin", Encoding.UTF8.GetBytes("0123456789abcdef"));
        const long size = 3L * 1024 * 1024 * 1024 + 123; f.SetLength(size);
        using var client = new HttpClient(); using var request = new HttpRequestMessage(HttpMethod.Get, f.Url);
        request.Headers.Range = new(size - 32, size - 1); using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.PartialContent, response.StatusCode); Assert.Equal(32, response.Content.Headers.ContentLength);
        Assert.Equal(size, response.Content.Headers.ContentRange!.Length); Assert.Equal(size - 32, response.Content.Headers.ContentRange.From);
        Assert.Equal(32, (await response.Content.ReadAsByteArrayAsync()).Length); Assert.True(Assert.Single(f.ObjectReads).Signed);
    }
    [Theory]
    [InlineData("bytes=99-100")] [InlineData("bytes=0-1,3-4")] [InlineData("items=0-1")]
    public async Task InvalidRangeIsRejectedBeforeAnyStorageRead(string range)
    {
        await using var f = await Fixture.Start(relative: "asset.bin", bytes: [1, 2, 3]); using var client = new HttpClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, f.Url); request.Headers.TryAddWithoutValidation("Range", range);
        using var response = await client.SendAsync(request); Assert.Equal(HttpStatusCode.RequestedRangeNotSatisfiable, response.StatusCode);
        Assert.Equal("bytes */3", response.Content.Headers.ContentRange!.ToString()); Assert.Empty(f.ObjectReads);
    }
    [Theory]
    [InlineData("private/secret.ts")] [InlineData("source/main.ts")] [InlineData("not-committed.js")]
    public async Task UncommittedPrivateAndSourcePathsNeverReachProvider(string path)
    {
        await using var f = await Fixture.Start(); using var client = new HttpClient();
        using var response = await client.GetAsync(f.Origin + "/typed/" + path);
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode); Assert.Empty(f.ObjectReads);
    }
    [Theory]
    [InlineData("private")] [InlineData("source")] [InlineData("other-tenant")] [InlineData("uncommitted")]
    public async Task SnapshotCoordinateTamperingIsRejectedBeforeSigning(string kind)
    {
        await using var f = await Fixture.Start();
        if (kind == "uncommitted") f.Snapshot.Asset["Path"] = "not-in-manifest.html";
        else f.Snapshot.ReleaseAssetPath = (kind == "other-tenant" ? "different" : Tenant) + "/" + kind + "/secret.ts";
        await Assert.ThrowsAsync<InvalidDataException>(() => V8McpLogic.OpenApplicationAssetV3StorageResponseAsync(
            Tenant, f.Snapshot, null!, TestContext.Current.CancellationToken));
        Assert.Empty(f.ObjectReads);
    }
    [Fact]
    public async Task ObjectServerRejectsARealProviderUrlWithAnAlteredSignature()
    {
        await using var f = await Fixture.Start("S3");
        var result = await new MicroiHDFSAmazonS3().GetPrivateFileUrl(new HDFSParam
        { ClientModel = OsClientExtend.ClientList[Tenant], Limit = false, ReturnFileType = "Url", FileFullPath = Tenant + "/object.bin" });
        Assert.Equal(1, result.Code); var uri = Convert.ToString(result.Data)!;
        var tampered = System.Text.RegularExpressions.Regex.Replace(uri, "X-Amz-Signature=[a-fA-F0-9]+", "X-Amz-Signature=" + new string('0', 64));
        using var client = new HttpClient(); using var response = await client.GetAsync(tampered);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode); Assert.False(Assert.Single(f.ObjectReads).Signed);
    }
    [Theory]
    [InlineData(403, "text/html", false)] [InlineData(404, "text/html", false)]
    [InlineData(200, "application/xml", false)] [InlineData(200, "text/html", true)]
    public async Task SignedStorageFailureWrongMimeAndCorruptHtmlStayClosed(int status, string mime, bool corrupt)
    {
        await using var f = await Fixture.Start(); f.Status = status; f.Mime = mime; f.Corrupt = corrupt;
        using var client = new HttpClient(); using var response = await client.GetAsync(f.Url);
        Assert.Equal(status == 200 ? 502 : status, (int)response.StatusCode); Assert.True(Assert.Single(f.ObjectReads).Signed);
    }
    [Fact]
    public async Task CorruptCompiledScriptCannotCompleteAFullSuccessfulResponse()
    {
        await using var f = await Fixture.Start(relative: "app.js", bytes: Encoding.UTF8.GetBytes("window.expected=true;"));
        f.Corrupt = true; using var client = new HttpClient(); using var response = await client.GetAsync(f.Url);
        Assert.Equal(HttpStatusCode.BadGateway, response.StatusCode); Assert.True(Assert.Single(f.ObjectReads).Signed);
    }
    [Fact]
    public async Task MultiGiBResponseStartsStreamingAndClientCancellationStopsProviderBody()
    {
        await using var f = await Fixture.Start(relative: "large.bin", bytes: new byte[65536]);
        f.SetLength(3L * 1024 * 1024 * 1024); using var client = new HttpClient(); using var cancel = new CancellationTokenSource();
        using var response = await client.SendAsync(new HttpRequestMessage(HttpMethod.Get, f.Url), HttpCompletionOption.ResponseHeadersRead, cancel.Token);
        Assert.Equal(3L * 1024 * 1024 * 1024, response.Content.Headers.ContentLength);
        await using var body = await response.Content.ReadAsStreamAsync(cancel.Token); var bytes = new byte[1024];
        Assert.True(await body.ReadAsync(bytes, cancel.Token) > 0); await f.BodyStarted.Task.WaitAsync(TimeSpan.FromSeconds(10));
        cancel.Cancel(); await body.DisposeAsync(); response.Dispose();
        await f.BodyCancelled.Task.WaitAsync(TimeSpan.FromSeconds(10)); Assert.True(Assert.Single(f.ObjectReads).Signed);
    }
    [Theory]
    [InlineData(false)] [InlineData(true)] [InlineData(null)]
    public async Task S3UrlProviderHonorsExplicitPublicAndKeepsPrivateDefault(bool? isPrivate)
    {
        await using var f = await Fixture.Start("S3"); var secret = OsClientExtend.ClientList[Tenant];
        var result = await new MicroiHDFSAmazonS3().GetPrivateFileUrl(new HDFSParam
        { ClientModel = secret, Limit = isPrivate, ReturnFileType = "Url", FileFullPath = Tenant + "/object.bin" });
        Assert.Equal(1, result.Code); var uri = new Uri(Convert.ToString(result.Data)!);
        Assert.Equal("/" + (isPrivate == false ? "public" : "private") + "/" + Tenant + "/object.bin", uri.AbsolutePath);
        f.AdditionalObjectPaths.Add(uri.AbsolutePath);
        using var client = new HttpClient(); using var response = await client.GetAsync(uri); Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(Assert.Single(f.ObjectReads).Signed);
    }
}
