using System.Net;
using System.Collections.Concurrent;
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

// 使用真实 Current 动作和本机 HTTP 上游，替换的仅是已有主库 snapshot 读取边界。
[Collection("TenantContextGlobal")]
public sealed class MicroAppCanonicalEntryTests
{
    private const string Tenant = "canonical-fixture";
    private const string AppKey = "canonical-app";
    private const string EntryPath = "index.html";
    private const string Html = "<!doctype html><html><head><title>entry</title></head><body><a href='#/next'>next</a><script src='./Build/game.loader.js'></script></body></html>";

    public class ConfigProxy : DispatchProxy
    {
        public string FileServer = "";
        public JObject? Application;
        public JObject? Service;
        protected override object? Invoke(MethodInfo? method, object?[]? args)
        {
            if (method!.Name == nameof(IFormEngine.GetFormDataAsync))
            {
                var row = Assert.IsType<DiyTableRowParam>(args![0]);
                Assert.Equal(Tenant, row.OsClient);
                var value = row.FormEngineKey == "sys_microistore" ? Application
                    : row.FormEngineKey == "sys_microiservice" ? Service : throw new InvalidOperationException(row.FormEngineKey);
                return Task.FromResult(new DosResult<dynamic>(value == null ? 2 : 1, value));
            }
            Assert.Equal(nameof(IFormEngine.GetSysConfig), method!.Name);
            Assert.Equal(Tenant, args![0]);
            return Task.FromResult(new DosResult<dynamic>(1, new JObject { ["FileServer"] = FileServer }));
        }
    }

    private sealed class ConfigScope : IDisposable
    {
        private readonly FieldInfo field = typeof(MicroiEngine).GetField("_serviceProvider", BindingFlags.Static | BindingFlags.NonPublic)!;
        private readonly object? previous;
        private readonly ServiceProvider provider;
        public ConfigProxy Proxy { get; }
        public ConfigScope(string fileServer)
        {
            var forms = DispatchProxy.Create<IFormEngine, ConfigProxy>();
            Proxy = (ConfigProxy)forms;
            Proxy.FileServer = fileServer;
            provider = new ServiceCollection().AddSingleton(forms).BuildServiceProvider();
            previous = field.GetValue(null);
            field.SetValue(null, provider);
        }
        public void Dispose() { field.SetValue(null, previous); provider.Dispose(); }
    }

    private sealed class SnapshotController : MicroAppController
    {
        public required V8McpLogic.ApplicationAssetV3ResolverSnapshot Snapshot { get; init; }
        public string? BackupUrl { get; set; }
        public int SnapshotCode { get; set; } = 1;
        public int Reads { get; private set; }
        public int BackupReads { get; private set; }
        protected override DosResult<V8McpLogic.ApplicationAssetV3ResolverSnapshot> ReadCommittedApplicationSnapshot(
            string osClient, string appKey, string assetPath)
        {
            Assert.Equal(Tenant, osClient);
            Assert.Equal(AppKey, appKey);
            Reads++;
            if (SnapshotCode != 1) return new(SnapshotCode, null);
            if (assetPath == null) return new(1, Snapshot);
            var asset = JArray.Parse(Snapshot.Version.Value<string>("AssetManifestJson")!).OfType<JObject>()
                .SingleOrDefault(item => item.Value<string>("Path") == assetPath);
            if (asset == null) return new(0, null);
            return new(1, new()
            {
                App = Snapshot.App, Version = Snapshot.Version, Asset = asset,
                ReleaseAssetPath = Snapshot.Version.Value<string>("ReleasePrefix") + "/assets/" + assetPath,
                StableResolverPath = Snapshot.StableResolverPath[..(Snapshot.StableResolverPath.LastIndexOf("/assets/", StringComparison.Ordinal) + 8)] + assetPath,
                PublishFence = Snapshot.PublishFence
            });
        }
        protected override Task<string> ResolveApplicationAssetV3BackupUrl(string osClient, string appKey,
            V8McpLogic.ApplicationAssetV3ResolverSnapshot snapshot)
        { BackupReads++; return Task.FromResult(BackupUrl!); }
    }

    private static V8McpLogic.ApplicationAssetV3ResolverSnapshot Snapshot(string html = Html, string entryPath = EntryPath,
        IReadOnlyDictionary<string, string>? files = null)
    {
        var bytes = Encoding.UTF8.GetBytes(html);
        var identity = new V8McpLogic.ApplicationAssetV3ReleaseIdentity
        {
            Tenant = Tenant, Kind = "runtime", AppKey = AppKey,
            Version = "v1.0.0", RequestFingerprint = new string('a', 64)
        };
        var manifest = new JArray((files ?? new Dictionary<string, string> { [entryPath] = html }).Select(pair =>
            new JObject { ["Path"] = pair.Key, ["Size"] = Encoding.UTF8.GetByteCount(pair.Value),
                ["Sha256"] = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(pair.Value))).ToLowerInvariant(),
                ["IsEntry"] = pair.Key == entryPath }));
        var version = new JObject
        {
            ["VersionNo"] = identity.Version, ["EntryPath"] = entryPath,
            ["RequestFingerprint"] = identity.RequestFingerprint,
            ["ReleasePrefix"] = V8McpLogic.BuildApplicationAssetV3ReleasePrefix(identity),
            ["AssetManifestJson"] = manifest.ToString(Newtonsoft.Json.Formatting.None),
            ["RuntimeManifestHash"] = V8McpLogic.ComputeMicroServiceManifestHash(manifest)
        };
        return new()
        {
            App = new JObject { ["AppKey"] = AppKey }, Version = version,
            Asset = (JObject)manifest.OfType<JObject>().Single(item => item.Value<bool>("IsEntry")).DeepClone(),
            ReleaseAssetPath = V8McpLogic.BuildApplicationAssetV3ReleaseEntryPath(identity, entryPath),
            StableResolverPath = V8McpLogic.BuildApplicationAssetV3StableResolverPath(identity, entryPath),
            PublishFence = "7"
        };
    }

    private static WebApplication NewHost()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.Services.AddControllers();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        return builder.Build();
    }

    private sealed class ProtocolFixture : IAsyncDisposable
    {
        private const string CompletionHeader = "X-Microi-Fixture-Request";
        private readonly WebApplication host;
        private readonly ConfigScope scope;
        private readonly ConcurrentDictionary<string, TaskCompletionSource<bool>> completions = new();
        public string Origin => host.Urls.Single();
        public string Canonical => Origin + $"/v2/micro-app/{Tenant}/{AppKey}/index.html";
        public string Prefix => Origin + $"/v2/micro-app/{Tenant}/{AppKey}/";
        public ConfigProxy Metadata => scope.Proxy;
        public required V8McpLogic.ApplicationAssetV3ResolverSnapshot Snapshot { get; init; }
        public required Dictionary<string, string> Files { get; init; }
        public string? BackupUrl;
        public bool SnapshotAvailable = true;
        public string? BodyOverride;
        public int UpstreamStatus = 200;
        public int Reads;
        public int BackupReads;
        public readonly List<string> Upstream = [];
        public Func<Task>? BeforeStatistics;
        private ProtocolFixture(WebApplication app) { host = app; scope = new ConfigScope(app.Urls.Single() + "/public"); }
        public static async Task<ProtocolFixture> Start(string html = Html, string entryPath = EntryPath)
        {
            var files = new Dictionary<string, string>
            {
                [entryPath] = html,
                ["Build/game.loader.js"] = "window.loaderLoaded=true;",
                ["Build/game.wasm"] = "wasm-fixture",
                ["static/app.js"] = "export const value=1;",
                ["assets/app.css"] = "body{color:blue}",
                ["favicon.ico"] = "icon-fixture"
            };
            if (entryPath.Contains('/')) files[entryPath[..(entryPath.LastIndexOf('/') + 1)] + "Build/game.loader.js"] = "window.nestedLoader=true;";
            var app = NewHost();
            ProtocolFixture? fixture = null;
            app.Run(context => fixture!.Serve(context));
            try
            {
                await app.StartAsync();
                fixture = new ProtocolFixture(app) { Files = files,
                    Snapshot = MicroAppCanonicalEntryTests.Snapshot(html, entryPath, files) };
                return fixture;
            }
            catch { await app.DisposeAsync(); throw; }
        }
        public async Task Serve(HttpContext context)
        {
            var identity = Guid.NewGuid().ToString("N");
            var completed = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            Assert.True(completions.TryAdd(identity, completed));
            context.Response.Headers[CompletionHeader] = identity;
            try
            {
                await ServeCore(context);
                completed.TrySetResult(true);
            }
            catch (Exception error)
            {
                // 流式正文可能已到达客户端；完成票据仍必须传播处理器的迟到异常。
                completed.TrySetException(error);
                throw;
            }
        }

        public async Task WaitForRequestCompletion(HttpResponseMessage response)
        {
            var identity = Assert.Single(response.Headers.GetValues(CompletionHeader));
            Assert.True(completions.TryGetValue(identity, out var completed));
            await completed.Task.WaitAsync(TimeSpan.FromSeconds(10), TestContext.Current.CancellationToken);
        }

        public async Task<HttpResponseMessage> SendAsync(HttpClient client, HttpRequestMessage request)
        {
            var response = await client.SendAsync(request, TestContext.Current.CancellationToken);
            try
            {
                // Content-Length 正文接收完成不代表服务端 await 后的统计已发布。
                // 所有夹具响应统一等待真实处理器完成，不依赖延时或全套测试的调度速度。
                await WaitForRequestCompletion(response);
                return response;
            }
            catch { response.Dispose(); throw; }
        }

        public Task<HttpResponseMessage> GetAsync(HttpClient client, string url)
            => SendAsync(client, new HttpRequestMessage(HttpMethod.Get, url));

        public async Task<string> GetStringAsync(HttpClient client, string url)
        {
            using var response = await GetAsync(client, url);
            response.EnsureSuccessStatusCode();
            return await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        }

        private async Task ServeCore(HttpContext context)
        {
            if (context.Request.Path.StartsWithSegments("/public"))
            {
                Upstream.Add(context.Request.Method + " " + context.Request.Path);
                context.Response.StatusCode = UpstreamStatus;
                var prefix = "/public/" + Snapshot.Version.Value<string>("ReleasePrefix") + "/assets/";
                var path = context.Request.Path.Value!.StartsWith(prefix, StringComparison.Ordinal)
                    ? context.Request.Path.Value[prefix.Length..] : "";
                if (!Files.TryGetValue(path, out var source)) { context.Response.StatusCode = 404; return; }
                var body = Encoding.UTF8.GetBytes(BodyOverride ?? source);
                context.Response.ContentType = path.EndsWith(".html") ? "text/html" : path.EndsWith(".js") ? "text/javascript"
                    : path.EndsWith(".css") ? "text/css" : "application/octet-stream";
                context.Response.ContentLength = body.Length;
                if (context.Request.Method != "HEAD") await context.Response.Body.WriteAsync(body);
                return;
            }
            var requested = context.Request.Path.Value!;
            context.Request.PathBase = "/v2";
            context.Request.Path = requested.StartsWith("/v2/", StringComparison.Ordinal) ? requested[3..] : requested;
            var controller = new SnapshotController { Snapshot = Snapshot, BackupUrl = BackupUrl,
                SnapshotCode = SnapshotAvailable ? 1 : 0,
                ControllerContext = new ControllerContext { HttpContext = context } };
            IActionResult result;
            var canonical = $"/micro-app/{Tenant}/{AppKey}/";
            var typed = $"/micro-app/v3/tenants/{Tenant}/kinds/runtime/apps/{AppKey}/assets/";
            var pathOnly = context.Request.Path.Value!;
            if (pathOnly.StartsWith(typed, StringComparison.Ordinal))
                result = await controller.CurrentV3(Tenant, "runtime", AppKey, pathOnly[typed.Length..]);
            else if (pathOnly == canonical || pathOnly == canonical + "index.html")
                result = await controller.Current(Tenant, AppKey);
            else if (pathOnly.StartsWith(canonical, StringComparison.Ordinal))
            {
                var segments = pathOnly[canonical.Length..].Split('/', 2);
                result = await controller.Asset(Tenant, AppKey, segments[0], segments.Length == 1 ? null! : segments[1]);
            }
            else { context.Response.StatusCode = 404; return; }
            if (BeforeStatistics != null) await BeforeStatistics();
            Interlocked.Add(ref Reads, controller.Reads);
            Interlocked.Add(ref BackupReads, controller.BackupReads);
            await result.ExecuteResultAsync(new ActionContext(context, new RouteData(), new ActionDescriptor()));
        }
        public async ValueTask DisposeAsync() { await host.DisposeAsync(); scope.Dispose(); }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task CanonicalGetAndHeadServeHtmlWithoutChangingTheRequestedUrl(bool head)
    {
        var snapshot = Snapshot();
        var original = Encoding.UTF8.GetBytes(Html);
        var upstreamRequests = new List<string>();
        await using var host = NewHost();
        host.Run(async context =>
        {
            if (context.Request.Path.StartsWithSegments("/public"))
            {
                upstreamRequests.Add(context.Request.Method + " " + context.Request.Path);
                context.Response.ContentType = "text/html";
                context.Response.ContentLength = original.Length;
                if (context.Request.Method != "HEAD") await context.Response.Body.WriteAsync(original);
                return;
            }
            context.Request.PathBase = "/v2";
            context.Request.Path = $"/micro-app/{Tenant}/{AppKey}/index.html";
            var controller = new SnapshotController { Snapshot = snapshot,
                ControllerContext = new ControllerContext { HttpContext = context } };
            var result = await controller.Current(Tenant, AppKey);
            await result.ExecuteResultAsync(new ActionContext(context, new RouteData(), new ActionDescriptor()));
        });
        await host.StartAsync();
        using var scope = new ConfigScope(host.Urls.Single() + "/public");
        using var handler = new HttpClientHandler { AllowAutoRedirect = false };
        using var client = new HttpClient(handler);
        var requested = host.Urls.Single() + $"/v2/micro-app/{Tenant}/{AppKey}/index.html?mode=demo";
        using var response = await client.SendAsync(new HttpRequestMessage(head ? HttpMethod.Head : HttpMethod.Get, requested));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Null(response.Headers.Location);
        Assert.Equal(requested, response.RequestMessage!.RequestUri!.AbsoluteUri);
        Assert.Equal("no-store", response.Headers.CacheControl!.ToString());
        Assert.Contains("text/html", response.Content.Headers.ContentType!.ToString());
        Assert.Equal("3", response.Headers.GetValues("X-Microi-Application-Asset-Protocol").Single());
        Assert.Equal("7", response.Headers.GetValues("X-Microi-Application-Publish-Fence").Single());
        var body = await response.Content.ReadAsByteArrayAsync();
        if (head) Assert.Empty(body);
        else
        {
            Assert.Equal(original, body);
            Assert.DoesNotContain("/micro-app/v3/", Encoding.UTF8.GetString(body));
            Assert.Equal(body.LongLength, response.Content.Headers.ContentLength);
            Assert.Equal("\"" + Convert.ToHexString(SHA256.HashData(body)).ToLowerInvariant() + "\"", response.Headers.ETag!.ToString());
        }
        Assert.Single(upstreamRequests);
        Assert.Contains(snapshot.ReleaseAssetPath, upstreamRequests[0]);
    }

    [Theory]
    [InlineData("Build/game.loader.js", false)]
    [InlineData("Build/game.loader.js", true)]
    [InlineData("Build/game.wasm", false)]
    [InlineData("static/app.js", false)]
    [InlineData("assets/app.css", false)]
    [InlineData("favicon.ico", false)]
    public async Task CanonicalRelativeAssetsUseOneCommittedManifestInsteadOfTreatingTheirFirstDirectoryAsAVersion(string path, bool head)
    {
        await using var fixture = await ProtocolFixture.Start();
        using var handler = new HttpClientHandler { AllowAutoRedirect = false };
        using var client = new HttpClient(handler);
        using var response = await fixture.SendAsync(client, new HttpRequestMessage(head ? HttpMethod.Head : HttpMethod.Get, fixture.Prefix + path));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Null(response.Headers.Location);
        Assert.Equal(head ? "" : fixture.Files[path], await response.Content.ReadAsStringAsync());
        Assert.Equal(1, fixture.Reads);
        Assert.Equal(1, fixture.BackupReads);
        Assert.Contains("/releases/v1.0.0/requests/", Assert.Single(fixture.Upstream));
        Assert.EndsWith("/assets/" + path, fixture.Upstream[0]);
    }

    [Fact]
    public async Task ReadyBackupRedirectsResourcesButNeverTheCanonicalHtml()
    {
        await using var fixture = await ProtocolFixture.Start();
        fixture.BackupUrl = "https://backup.example.test/verified/app/Build/game.loader.js";
        using var handler = new HttpClientHandler { AllowAutoRedirect = false };
        using var client = new HttpClient(handler);
        using var entry = await fixture.GetAsync(client, fixture.Canonical);
        Assert.Equal(HttpStatusCode.OK, entry.StatusCode);
        Assert.Null(entry.Headers.Location);
        Assert.Equal(Html, await entry.Content.ReadAsStringAsync());
        Assert.Equal(0, fixture.BackupReads);
        using var leaf = await fixture.GetAsync(client, fixture.Prefix + "Build/game.loader.js");
        Assert.Equal(HttpStatusCode.Found, leaf.StatusCode);
        Assert.Equal(fixture.BackupUrl, leaf.Headers.Location!.AbsoluteUri);
        Assert.Equal(1, fixture.BackupReads);
        Assert.Single(fixture.Upstream); // 没有下载 NAS 游戏包来代理；仅入口原文件读取了一次。
    }

    [Fact]
    public async Task OriginalStorageLeafKeepsTheExistingOffloadBypass()
    {
        await using var fixture = await ProtocolFixture.Start();
        fixture.BackupUrl = "https://backup.example.test/verified/app/Build/game.wasm";
        using var handler = new HttpClientHandler { AllowAutoRedirect = false };
        using var client = new HttpClient(handler);
        using var response = await fixture.GetAsync(client, fixture.Prefix + "Build/game.wasm?OriginalStorage=1");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Null(response.Headers.Location);
        Assert.Equal(fixture.Files["Build/game.wasm"], await response.Content.ReadAsStringAsync());
        Assert.Single(fixture.Upstream);
    }

    [Theory]
    [InlineData("source/main.cs")]
    [InlineData("private/source.zip")]
    [InlineData("unknown/file.js")]
    [InlineData("v0.9.0/static/app.js")]
    public async Task UnknownPrivateSourceAndHistoricalPathsNeverFallBackToLegacyRuntime(string path)
    {
        await using var fixture = await ProtocolFixture.Start();
        using var client = new HttpClient();
        using var response = await fixture.GetAsync(client, fixture.Prefix + path);
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Empty(fixture.Upstream);
        Assert.Equal(0, fixture.BackupReads);
        Assert.Equal(1, fixture.Reads);
    }

    [Fact]
    public async Task AnExplicitCurrentVersionRetainsItsLegacyCompatibleAssetAddress()
    {
        await using var fixture = await ProtocolFixture.Start();
        using var client = new HttpClient();
        using var response = await fixture.GetAsync(client, fixture.Prefix + "v1.0.0/static/app.js");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(fixture.Files["static/app.js"], await response.Content.ReadAsStringAsync());
        Assert.Equal(1, fixture.Reads);
    }

    [Fact]
    public async Task ExactCurrentManifestPathWinsOverVersionLookingDirectory()
    {
        await using var fixture = await ProtocolFixture.Start();
        var manifest = JArray.Parse(fixture.Snapshot.Version.Value<string>("AssetManifestJson")!);
        var path = "v1.0.0/static/app.js";
        var body = "version-looking-directory";
        fixture.Files[path] = body;
        manifest.Add(new JObject { ["Path"] = path, ["Size"] = Encoding.UTF8.GetByteCount(body),
            ["Sha256"] = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(body))).ToLowerInvariant(), ["IsEntry"] = false });
        fixture.Snapshot.Version["AssetManifestJson"] = manifest.ToString(Newtonsoft.Json.Formatting.None);
        fixture.Snapshot.Version["RuntimeManifestHash"] = V8McpLogic.ComputeMicroServiceManifestHash(manifest);
        using var client = new HttpClient();
        Assert.Equal(body, await fixture.GetStringAsync(client, fixture.Prefix + path));
    }

    [Fact]
    public async Task AChangedManifestCannotSelectAFileFromAnUnverifiedProjection()
    {
        await using var fixture = await ProtocolFixture.Start();
        fixture.Snapshot.Version["RuntimeManifestHash"] = new string('0', 64);
        using var client = new HttpClient();
        using var response = await fixture.GetAsync(client, fixture.Prefix + "static/app.js");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Empty(fixture.Upstream);
    }

    [Theory]
    [InlineData("pages/main.html")]
    [InlineData("screens/player/index.html")]
    public async Task NestedEntryAliasKeepsCanonicalResourceAndFragmentNavigation(string entryPath)
    {
        await using var fixture = await ProtocolFixture.Start(entryPath: entryPath);
        using var handler = new HttpClientHandler { AllowAutoRedirect = false };
        using var client = new HttpClient(handler);
        using var response = await fixture.GetAsync(client, fixture.Canonical + "?mode=demo");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Null(response.Headers.Location);
        var bytes = await response.Content.ReadAsByteArrayAsync();
        var html = Encoding.UTF8.GetString(bytes);
        var actualEntry = new Uri(fixture.Prefix + entryPath + "?mode=demo");
        Assert.Contains("<base href=\"" + actualEntry.PathAndQuery + "\">", html);
        Assert.DoesNotContain("/micro-app/v3/", html);
        Assert.DoesNotContain("/releases/", html);
        Assert.Equal(bytes.Length, response.Content.Headers.ContentLength);
        Assert.Equal("\"" + Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant() + "\"", response.Headers.ETag!.ToString());

        // Vue 后插入的 fragment anchor 与静态 anchor 使用相同文档基址，均保持短路由。
        Assert.Equal(actualEntry.AbsolutePath, new Uri(actualEntry, "#/next").AbsolutePath);
        Assert.Equal("?mode=demo", new Uri(actualEntry, "#/next").Query);
        var loader = new Uri(actualEntry, "./Build/game.loader.js");
        using var loaderResponse = await fixture.GetAsync(client, loader.AbsoluteUri);
        Assert.Equal(HttpStatusCode.OK, loaderResponse.StatusCode);
        Assert.Contains("nestedLoader", await loaderResponse.Content.ReadAsStringAsync());
        using var canonicalPage = await fixture.GetAsync(client, actualEntry.AbsoluteUri);
        Assert.Contains("<base href=\"" + actualEntry.PathAndQuery + "\">", await canonicalPage.Content.ReadAsStringAsync());
        using var head = await fixture.SendAsync(client, new HttpRequestMessage(HttpMethod.Head, fixture.Canonical + "?mode=demo"));
        Assert.Null(head.Headers.Location);
        Assert.Equal(response.Headers.ETag, head.Headers.ETag);
        Assert.Equal(bytes.Length, head.Content.Headers.ContentLength);
        Assert.Empty(await head.Content.ReadAsByteArrayAsync());
    }

    [Theory]
    [InlineData("<base target='_blank'>", "<base href=\"/v2/micro-app/canonical-fixture/canonical-app/pages/main.html\" target='_blank'>")]
    [InlineData("<base href='./' target='_self'>", "<base href=\"/v2/micro-app/canonical-fixture/canonical-app/pages/main.html\" target='_self'>")]
    [InlineData("<base href='https://cdn.example.test/app/' target='_blank'>", "<base href='https://cdn.example.test/app/' target='_blank'>")]
    [InlineData("<base href='/shared/' target='_self'>", "<base href='/shared/' target='_self'>")]
    public async Task NestedEntryPreservesExistingBaseTargetsAndExternalSemantics(string element, string expected)
    {
        var original = Html.Replace("<head>", "<head>" + element);
        await using var fixture = await ProtocolFixture.Start(original, "pages/main.html");
        using var client = new HttpClient();
        var html = await fixture.GetStringAsync(client, fixture.Canonical);
        Assert.Contains(expected, html);
        Assert.Equal(1, System.Text.RegularExpressions.Regex.Matches(html, "<base\\b").Count);
        Assert.DoesNotContain("addEventListener", html);
    }

    [Fact]
    public async Task RootHtmlWithAnExistingBaseCspAndIntegrityRemainsByteExact()
    {
        var original = Html.Replace("<head>", "<head><base href='./'><meta http-equiv='Content-Security-Policy' content=\"script-src 'sha256-original'\">")
            .Replace("<script src=", "<script integrity='sha256-loader' src=");
        await using var fixture = await ProtocolFixture.Start(original);
        using var client = new HttpClient();
        Assert.Equal(original, await fixture.GetStringAsync(client, fixture.Canonical));
        Assert.Equal(original, await fixture.GetStringAsync(client, fixture.Prefix));
        var anchor = new Uri(new Uri(fixture.Prefix), "#/next");
        Assert.Equal(new Uri(fixture.Prefix).AbsolutePath, anchor.AbsolutePath);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task CanonicalHtmlStillRejectsUpstreamStatusAndHashErrors(bool hashMismatch)
    {
        await using var fixture = await ProtocolFixture.Start();
        if (hashMismatch) fixture.BodyOverride = Html.Replace("entry", "other");
        else fixture.UpstreamStatus = 503;
        using var handler = new HttpClientHandler { AllowAutoRedirect = false };
        using var client = new HttpClient(handler);
        using var response = await fixture.GetAsync(client, fixture.Canonical);
        Assert.Equal(hashMismatch ? HttpStatusCode.BadGateway : HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Null(response.Headers.Location);
        Assert.DoesNotContain("game.loader.js", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task TypedResolverKeepsItsOriginalBytesAndNasRedirectContract()
    {
        await using var fixture = await ProtocolFixture.Start(entryPath: "pages/main.html");
        using var handler = new HttpClientHandler { AllowAutoRedirect = false };
        using var client = new HttpClient(handler);
        var typed = fixture.Origin + $"/v2/micro-app/v3/tenants/{Tenant}/kinds/runtime/apps/{AppKey}/assets/pages/main.html";
        using var original = await fixture.GetAsync(client, typed);
        Assert.Equal(Html, await original.Content.ReadAsStringAsync());
        Assert.Equal("\"" + fixture.Snapshot.Asset.Value<string>("Sha256") + "\"", original.Headers.ETag!.ToString());
        fixture.BackupUrl = "https://backup.example.test/verified/pages/main.html";
        using var redirected = await fixture.GetAsync(client, typed);
        Assert.Equal(HttpStatusCode.Found, redirected.StatusCode);
        Assert.Equal(fixture.BackupUrl, redirected.Headers.Location!.AbsoluteUri);
    }

    [Theory]
    [InlineData("..", "private/source.zip")]
    [InlineData("assets", "../source.zip")]
    [InlineData("assets", "%2e%2e/source.zip")]
    [InlineData("assets", "app.js?url=https://external.example.test")]
    public async Task InvalidCanonicalPathsAreRejectedBeforeAnyStorageOrLegacyCall(string first, string rest)
    {
        var controller = new SnapshotController { Snapshot = Snapshot(),
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() } };
        Assert.IsType<NotFoundObjectResult>(await controller.Asset(Tenant, AppKey, first, rest));
        Assert.Equal(1, controller.Reads);
        Assert.Equal(0, controller.BackupReads);
    }

    [Fact]
    public async Task CanonicalEntryRefusesToBufferALargeApplicationDisguisedAsHtml()
    {
        var original = Html.Replace("</body>", new string('x', 5 * 1024 * 1024) + "</body>");
        await using var fixture = await ProtocolFixture.Start(original);
        using var handler = new HttpClientHandler { AllowAutoRedirect = false };
        using var client = new HttpClient(handler);
        using var response = await fixture.GetAsync(client, fixture.Canonical);
        Assert.Equal(HttpStatusCode.BadGateway, response.StatusCode);
        Assert.Null(response.Headers.Location);
        Assert.Contains("bounded HTML limit", await response.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData(3, "file", HttpStatusCode.NotFound)]
    [InlineData(3, "db", HttpStatusCode.OK)]
    [InlineData(2, "file", HttpStatusCode.OK)]
    public async Task InvalidV3NeverReopensAStaleFileProjectionButKeepsDatabaseOnlyAndLegacyRecovery(int protocol, string storage, HttpStatusCode expected)
    {
        await using var fixture = await ProtocolFixture.Start();
        fixture.SnapshotAvailable = false;
        fixture.Metadata.Application = new JObject { ["AppKey"] = AppKey, ["PublishProtocolVersion"] = protocol };
        fixture.Metadata.Service = new JObject
        {
            ["Id"] = "legacy-service", ["MsKey"] = AppKey, ["IsEnable"] = 1,
            ["StorageMode"] = storage, ["MsUrl"] = storage, ["EntryPath"] = "index.html", ["BuildVersion"] = "v0.9.0",
            ["AssetsJson"] = new JArray(new JObject { ["path"] = "index.html", ["contentType"] = "text/html",
                ["contentBase64"] = Convert.ToBase64String(Encoding.UTF8.GetBytes(Html)), ["size"] = Encoding.UTF8.GetByteCount(Html),
                ["sha256"] = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Html))).ToLowerInvariant() }).ToString(Newtonsoft.Json.Formatting.None)
        };
        fixture.Metadata.Service["AssetManifestJson"] = fixture.Metadata.Service["AssetsJson"]!.DeepClone();
        using var handler = new HttpClientHandler { AllowAutoRedirect = false };
        using var client = new HttpClient(handler);
        using var response = await fixture.GetAsync(client, fixture.Prefix + "v0.9.0/index.html");
        Assert.Equal(expected, response.StatusCode);
        Assert.Null(response.Headers.Location);
        Assert.Empty(fixture.Upstream);
        if (expected == HttpStatusCode.OK) Assert.Equal(Html, await response.Content.ReadAsStringAsync());
        else Assert.Contains("v3 pointer", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task CompletionWaitPublishesStatisticsWhenTheClientReceivesTheStreamBeforeTheHandlerReturns()
    {
        await using var fixture = await ProtocolFixture.Start();
        var reached = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        fixture.BeforeStatistics = async () =>
        {
            reached.TrySetResult(true);
            await release.Task.WaitAsync(TimeSpan.FromSeconds(10), TestContext.Current.CancellationToken);
        };
        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
        try
        {
            // 故意使用原始客户端，固定复现“正文已收完、服务端统计尚未发布”的顺序。
            using var response = await client.GetAsync(fixture.Prefix + "static/app.js", TestContext.Current.CancellationToken);
            Assert.Equal(fixture.Files["static/app.js"], await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
            await reached.Task.WaitAsync(TimeSpan.FromSeconds(10), TestContext.Current.CancellationToken);
            Assert.Equal(0, fixture.Reads);
            var completed = fixture.WaitForRequestCompletion(response);
            Assert.False(completed.IsCompleted);
            release.TrySetResult(true);
            await completed;
            Assert.Equal(1, fixture.Reads);
            Assert.Equal(1, fixture.BackupReads);
            Assert.Single(fixture.Upstream);
        }
        finally { release.TrySetResult(true); }
    }

    [Fact]
    public async Task CompletionWaitPropagatesHandlerFailureAfterACompleteStreamedBody()
    {
        await using var fixture = await ProtocolFixture.Start();
        var reached = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        fixture.BeforeStatistics = async () =>
        {
            reached.TrySetResult(true);
            await release.Task.WaitAsync(TimeSpan.FromSeconds(10), TestContext.Current.CancellationToken);
            throw new InvalidOperationException("FixtureCompletionFailure");
        };
        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
        try
        {
            using var response = await client.GetAsync(fixture.Prefix + "static/app.js", TestContext.Current.CancellationToken);
            Assert.Equal(fixture.Files["static/app.js"], await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
            await reached.Task.WaitAsync(TimeSpan.FromSeconds(10), TestContext.Current.CancellationToken);
            var completed = fixture.WaitForRequestCompletion(response);
            Assert.False(completed.IsCompleted);
            release.TrySetResult(true);
            var error = await Assert.ThrowsAsync<InvalidOperationException>(() => completed);
            Assert.Equal("FixtureCompletionFailure", error.Message);
        }
        finally { release.TrySetResult(true); }
    }
}
