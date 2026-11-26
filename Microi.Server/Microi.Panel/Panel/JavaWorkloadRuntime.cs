using System.Buffers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Microi.Panel.Panel;

internal sealed record JavaWorkloadNode(
    string Tenant, string AppKey, string PublisherKeySha256, string CallerKeySha256,
    string RuntimeImage, string NetworkId, string HostDataDirectory, string ControllerContainer,
    Dictionary<string, JavaWorkloadOperation> Operations,
    Dictionary<string, string>? ImageVersions = null,
    bool Grpc = false,
    bool AllowImageArchive = false,
    bool PublicHttps = false);

internal sealed record JavaWorkloadOperation(string Method, string Path, string[] QueryKeys);

internal sealed record JavaWorkloadState(long Generation, JavaWorkloadRelease? Active, JavaWorkloadRelease? Previous);

/// <summary>使用已登记的单节点工作负载和 SQLite 活动指针。只有成功探测的候选才接收后续调用。</summary>
internal sealed class JavaWorkloadRuntime(OpsOptions options, OpsStore store, DockerEngine docker, WorkloadHttpsListener https) : IDisposable
{
    private const string ArtifactDirectory = "java-workload-artifacts";
    internal const long MaxArtifactBytes = 64 * 1024 * 1024;
    private readonly HttpClient probe = new(new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false, UseProxy = false })
    {
        Timeout = TimeSpan.FromSeconds(3),
        MaxResponseContentBufferSize = 128 * 1024
    };

    private JavaWorkloadNode ReadNode(string tenant, string appKey)
    {
        if (!JavaWorkloadRelease.IsKey(tenant) || !JavaWorkloadRelease.IsKey(appKey))
            throw new OpsException("租户或应用无效。", 400);
        var registry = Path.Combine(options.DataDir, "managed-java");
        var config = Path.Combine(registry, $"{tenant}.{appKey}.json");
        if (!File.Exists(config))
            throw new OpsException("此节点尚未登记 Java 后端微服务。", 404);
        var attributes = File.GetAttributes(config);
        if (attributes.HasFlag(FileAttributes.ReparsePoint)
            || File.GetAttributes(registry).HasFlag(FileAttributes.ReparsePoint)
            || (!OperatingSystem.IsWindows() && (File.GetUnixFileMode(config) & ~(UnixFileMode.UserRead | UnixFileMode.UserWrite)) != 0))
            throw new OpsException("Java 节点登记文件权限无效。", 503);

        var node = JsonSerializer.Deserialize<JavaWorkloadNode>(File.ReadAllBytes(config), JsonDefaults.Options);
        if (node == null || node.Tenant != tenant || node.AppKey != appKey)
            throw new OpsException("工作负载节点登记与请求范围不一致。", 403);
        return node;
    }

    internal JavaWorkloadNode Authorize(HttpContext context, string tenant, string appKey, bool publish)
    {
        var node = ReadNode(tenant, appKey);
        var authorization = context.Request.Headers.Authorization.ToString();
        var expected = publish ? node.PublisherKeySha256 : node.CallerKeySha256;
        if (!context.Request.IsHttps
            || !authorization.StartsWith("Bearer ", StringComparison.Ordinal) || authorization.Length != 71
            || expected?.Length != 64
            || !CryptographicOperations.FixedTimeEquals(
                SHA256.HashData(Encoding.ASCII.GetBytes(authorization[7..])), Convert.FromHexString(expected)))
            throw new OpsException("应用部署或调用授权无效。", 403);
        return node;
    }

    internal JavaWorkloadState Status(JavaWorkloadNode node) =>
        store.Get<JavaWorkloadState>(StateKey(node)) ?? new JavaWorkloadState(0, null, null);

    internal async Task<object> Inspect(JavaWorkloadNode node, CancellationToken ct)
    {
        var state = Status(node);
        var status = state.Active == null ? "Pending" : "Unavailable";
        if (state.Active != null)
        {
            try
            {
                var uri = await CandidateUri(node, state.Active, ct);
                if (await Ready(uri, state.Active, ct)) status = "Running";
            }
            catch (OpsException) { }
        }
        return new { state.Generation, state.Active, state.Previous, RuntimeStatus = status, PublicHttps = https.Describe(node) };
    }

    internal JavaWorkloadNode PublicNode(string tenant, string appKey)
    {
        var node = ReadNode(tenant, appKey);
        if (!node.PublicHttps || !https.Enabled)
            throw new OpsException("工作负载未登记 HTTPS 测试入口。", 404);
        return node;
    }

    internal async Task<IResult> PublicReadiness(string tenant, string appKey, CancellationToken ct)
    {
        var node = PublicNode(tenant, appKey);
        var release = Status(node).Active;
        if (release != null)
        {
            try
            {
                var uri = await CandidateUri(node, release, ct);
                if (await Ready(uri, release, ct))
                    return Results.Ok(new { status = "ready", version = release.Version });
            }
            catch (OpsException) { }
        }
        return Results.Json(new { status = "unavailable" }, statusCode: 503);
    }

    internal async Task<JavaWorkloadState> Publish(JavaWorkloadNode node, JavaWorkloadRelease release, Stream body, long length, CancellationToken ct)
    {
        release.Validate();
        if (release.Tenant != node.Tenant || release.AppKey != node.AppKey)
            throw new OpsException("发布任务与节点登记的租户和应用不一致。", 403);
        if (node.PublicHttps && !https.Enabled)
            throw new OpsException("登记要求 HTTPS 测试入口，请先启用面板的工作负载 HTTPS 监听。", 409);
        var maxBytes = release.ImageArchive ? WorkloadImageArchive.MaxBytes : MaxArtifactBytes;
        if (length <= 0 || length > maxBytes || (release.ImageId != null && !release.ImageArchive && length != 71))
            throw new OpsException("部署制品必须提供有效的 Content-Length。", 413);
        if (release.ImageId == null && (node.ImageVersions != null || node.AllowImageArchive))
            throw new OpsException("此应用登记为镜像部署。", 409);

        using var mutation = await docker.HostOperations.Enter(ct);
        var state = Status(node);
        var requestKey = StateKey(node) + ":request:" + release.RequestId.ToString("N");
        var existingRequest = store.Get<JavaWorkloadRelease>(requestKey);
        if (existingRequest != null && existingRequest != release)
            throw new OpsException("请求编号已经绑定到另一份发布内容。", 409);
        if (state.Active?.RequestId == release.RequestId)
        {
            if (state.Active == release) return state;
            throw new OpsException("请求编号已经绑定到另一份发布内容。", 409);
        }
        if (state.Generation != release.ExpectedGeneration)
            throw new OpsException("当前运行版本已变化，请回读后重新预检。", 409);

        await CheckNode(node, ct);
        var versionKey = StateKey(node) + ":version:" + release.Version;
        var registered = store.Get<JavaWorkloadRelease>(versionKey);
        if (registered != null && (registered.SourceSha256 != release.SourceSha256 || registered.ArtifactSha256 != release.ArtifactSha256
            || registered.ImageId != release.ImageId || registered.Grpc != release.Grpc
            || registered.ImageArchive != release.ImageArchive))
            throw new OpsException("已登记的版本不能绑定不同源码或制品。", 409);

        if (release.ImageId == null)
            await SaveArtifact(release, body, length, ct);
        else if (release.ImageArchive)
        {
            RequireRegisteredImage(node, release);
            var imageId = await WorkloadImageArchive.Import(body, length, release, options.DataDir, docker, ct);
            store.Set(ArtifactImageKey(node, release), imageId);
        }
        else
        {
            var imageReference = new byte[71];
            await body.ReadExactlyAsync(imageReference, ct);
            if (!imageReference.AsSpan().SequenceEqual(Encoding.ASCII.GetBytes(release.ImageId))
                || Convert.ToHexStringLower(SHA256.HashData(imageReference)) != release.ArtifactSha256)
                throw new OpsException("镜像标识与发布摘要不匹配。", 409);
            RequireRegisteredImage(node, release);
        }
        store.Set(requestKey, release);
        store.Set(versionKey, release);
        var previous = state.Active?.ContainerName() == release.ContainerName() ? state.Previous : state.Active;
        try { await EnsureCandidate(node, release, ct); }
        catch
        {
            if (state.Active?.ContainerName() != release.ContainerName() && state.Previous?.ContainerName() != release.ContainerName())
                await StopInactive(node, release);
            throw;
        }
        var committed = new JavaWorkloadState(checked(state.Generation + 1), release, previous);
        store.Set(StateKey(node), committed);
        if (state.Previous != null && state.Previous.ContainerName() != previous?.ContainerName()
            && state.Previous.ContainerName() != release.ContainerName())
            await StopInactive(node, state.Previous);
        return committed;
    }

    internal async Task<JavaWorkloadState> Rollback(JavaWorkloadNode node, long expectedGeneration, CancellationToken ct)
    {
        if (node.PublicHttps && !https.Enabled)
            throw new OpsException("登记要求 HTTPS 测试入口，请先启用面板的工作负载 HTTPS 监听。", 409);
        using var mutation = await docker.HostOperations.Enter(ct);
        var state = Status(node);
        if (state.Generation != expectedGeneration || state.Previous == null)
            throw new OpsException("运行基线已变化，或没有可回滚的版本。", 409);
        await CheckNode(node, ct);
        await EnsureCandidate(node, state.Previous, ct);
        var committed = new JavaWorkloadState(checked(state.Generation + 1), state.Previous, state.Active);
        store.Set(StateKey(node), committed);
        return committed;
    }

    internal async Task<IResult> Invoke(JavaWorkloadNode node, string operation, HttpRequest request, CancellationToken ct)
    {
        if (!JavaWorkloadRelease.IsKey(operation) || node.Operations == null
            || !node.Operations.TryGetValue(operation, out var declared) || declared == null
            || declared.Method != request.Method || declared.QueryKeys == null || declared.QueryKeys.Length > 16)
            throw new OpsException("未登记的调用操作。", 404);
        var release = Status(node).Active ?? throw new OpsException("此应用尚未部署。", 503);
        if (release.Grpc)
        {
            if (!HttpMethods.IsPost(request.Method) || request.Query.Count != 0 || !GrpcWorkload.IsMethodPath(declared.Path))
                throw new OpsException("gRPC 操作必须登记完整方法路径并使用 POST。", 400);
            var grpcTarget = new UriBuilder(await CandidateUri(node, release, ct)) { Path = declared.Path }.Uri;
            return await GrpcWorkload.Invoke(probe, grpcTarget, request, ct);
        }
        if (!Regex.IsMatch(declared.Path ?? "", @"\A/[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*\z", RegexOptions.CultureInvariant))
            throw new OpsException("未登记的 HTTP 操作路径。", 404);
        if (request.Query.Count > declared.QueryKeys.Length || request.Query.Any(item =>
                !declared.QueryKeys.Contains(item.Key, StringComparer.Ordinal) || item.Value.Count != 1 || item.Value.ToString().Length > 128))
            throw new OpsException("业务请求参数无效。", 400);
        var readiness = await CandidateUri(node, release, ct);
        var target = new UriBuilder(readiness) { Path = declared.Path, Query = QueryString.Create(
            request.Query.Select(item => new KeyValuePair<string, string?>(item.Key, item.Value.ToString()))).Value };
        using var message = new HttpRequestMessage(new HttpMethod(declared.Method), target.Uri);
        if (HttpMethods.IsPost(request.Method))
        {
            if (request.ContentLength is not (>= 1 and <= 16384))
                throw new OpsException("业务 JSON 正文大小无效。", 413);
            using var body = await JsonDocument.ParseAsync(request.Body, cancellationToken: ct);
            message.Content = new StringContent(body.RootElement.GetRawText(), Encoding.UTF8, "application/json");
        }
        using var response = await probe.SendAsync(message, ct);
        if (response.Content.Headers.ContentType?.MediaType != "application/json" || (int)response.StatusCode is not (200 or 400))
            throw new OpsException("后端微服务返回无效的接口响应。", 502);
        using var parsed = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(ct));
        return Results.Json(parsed.RootElement.Clone(), statusCode: (int)response.StatusCode);
    }

    private async Task CheckNode(JavaWorkloadNode node, CancellationToken ct)
    {
        var network = await docker.Json(HttpMethod.Get, "/networks/" + Uri.EscapeDataString(node.NetworkId), ct: ct);
        var controller = await docker.Inspect(node.ControllerContainer, ct);
        var mount = (controller?["Mounts"] as JsonArray)?.SingleOrDefault(item =>
            item?["Destination"]?.GetValue<string>() == options.DataDir);
        if (network?["Id"]?.GetValue<string>() != node.NetworkId || network?["Internal"]?.GetValue<bool>() != true
            || network?["Driver"]?.GetValue<string>() != "bridge"
            || network?["Labels"]?["io.microi.panel.java.scope"]?.GetValue<string>() != $"{node.Tenant}:{node.AppKey}"
            || mount?["Source"]?.GetValue<string>() != node.HostDataDirectory
            || controller?["State"]?["Running"]?.GetValue<bool>() != true || NetworkAddress(controller, node.NetworkId) == null)
            throw new OpsException("请先登记隔离内网、面板容器和制品挂载，端点当前不可部署。", 409);
    }

    private async Task SaveArtifact(JavaWorkloadRelease release, Stream body, long length, CancellationToken ct)
    {
        var directory = Path.Combine(options.DataDir, ArtifactDirectory);
        Directory.CreateDirectory(directory);
        if (File.GetAttributes(directory).HasFlag(FileAttributes.ReparsePoint))
            throw new OpsException("制品目录必须是面板独有的真实目录。", 409);
        if (!OperatingSystem.IsWindows())
            File.SetUnixFileMode(directory, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        var artifact = Path.Combine(directory, release.ArtifactSha256 + ".jar");
        if (!File.Exists(artifact) && Directory.EnumerateFiles(directory, "*.jar").Sum(path => new FileInfo(path).Length) + length > 512L * 1024 * 1024)
            throw new OpsException("面板 Java 制品容量已满。", 409);
        var staged = Path.Combine(directory, ".upload-" + Guid.NewGuid().ToString("N"));
        try
        {
            await using (var writer = new FileStream(staged, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 65536, true))
            {
                var buffer = ArrayPool<byte>.Shared.Rent(65536);
                try
                {
                    var remaining = length;
                    while (remaining > 0)
                    {
                        var count = await body.ReadAsync(buffer.AsMemory(0, (int)Math.Min(remaining, buffer.Length)), ct);
                        if (count == 0) throw new OpsException("Java 制品上传提前结束。", 400);
                        await writer.WriteAsync(buffer.AsMemory(0, count), ct);
                        remaining -= count;
                    }
                }
                finally { ArrayPool<byte>.Shared.Return(buffer); }
                await JavaWorkloadRelease.VerifyArtifact(writer, length, release.ArtifactSha256, ct);
                writer.Flush(flushToDisk: true);
            }
            if (File.Exists(artifact))
            {
                if (File.GetAttributes(artifact).HasFlag(FileAttributes.ReparsePoint))
                    throw new OpsException("同名制品路径无效。", 409);
                await using var existing = File.OpenRead(artifact);
                await JavaWorkloadRelease.VerifyArtifact(existing, length, release.ArtifactSha256, ct);
                return;
            }
            if (!OperatingSystem.IsWindows())
                File.SetUnixFileMode(staged, UnixFileMode.UserRead | UnixFileMode.GroupRead | UnixFileMode.OtherRead);
            File.Move(staged, artifact);
        }
        finally { if (File.Exists(staged)) File.Delete(staged); }
    }

    private async Task EnsureCandidate(JavaWorkloadNode node, JavaWorkloadRelease release, CancellationToken ct)
    {
        if (release.ImageId != null)
            RequireRegisteredImage(node, release);
        var imageId = ResolvedImageId(node, release);
        var name = release.ContainerName();
        var candidate = await docker.Inspect(name, ct);
        if (candidate == null)
        {
            if (release.ImageId == null)
            {
                var artifact = Path.Combine(options.DataDir, ArtifactDirectory, release.ArtifactSha256 + ".jar");
                if (!File.Exists(artifact) || File.GetAttributes(artifact).HasFlag(FileAttributes.ReparsePoint))
                    throw new OpsException("候选制品缺失。", 409);
                await using (var stream = File.OpenRead(artifact))
                    await JavaWorkloadRelease.VerifyArtifact(stream, stream.Length, release.ArtifactSha256, ct);
                if (await docker.Image(node.RuntimeImage, ct) == null)
                    await docker.Pull(node.RuntimeImage, _ => { }, ct);
            }
            else
            {
                var image = await docker.Image(imageId!, ct);
                if (image?["Id"]?.GetValue<string>() != imageId
                    || image?["Os"]?.GetValue<string>() != "linux"
                    || image?["Config"]?["Volumes"] is JsonObject { Count: > 0 })
                    throw new OpsException("候选 Linux 镜像尚未导入，或声明了不受管的卷。", 409);
            }
            var hostArtifact = node.HostDataDirectory.TrimEnd('/') + "/" + ArtifactDirectory + "/" + release.ArtifactSha256 + ".jar";
            await docker.Json(HttpMethod.Post, "/containers/create?name=" + name,
                release.CreateContainer(node.RuntimeImage, node.NetworkId, hostArtifact, imageId), ct);
            candidate = await docker.Inspect(name, ct);
        }
        AssertOwned(candidate, node, release);
        var id = candidate!["Id"]!.GetValue<string>();
        if (candidate["State"]?["Running"]?.GetValue<bool>() != true)
            await docker.Json(HttpMethod.Post, $"/containers/{id}/start", ct: ct);

        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(40));
        try
        {
            while (true)
            {
                var uri = await CandidateUri(node, release, deadline.Token);
                try
                {
                    if (await Ready(uri, release, deadline.Token)) return;
                }
                catch (Exception error) when (!deadline.IsCancellationRequested && error is HttpRequestException or OperationCanceledException or JsonException)
                {
                    // 候选正在启动。活动指针只在探测拿到候选版本后切换。
                }
                await Task.Delay(500, deadline.Token);
            }
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new OpsException("候选服务未在时限内返回预期版本。", 502);
        }
    }

    private async Task<bool> Ready(Uri uri, JavaWorkloadRelease release, CancellationToken ct)
    {
        try
        {
            if (release.Grpc) return await GrpcWorkload.Ready(probe, uri, ct);
            using var response = await probe.GetAsync(uri, ct);
            if (response.StatusCode != System.Net.HttpStatusCode.OK) return false;
            var value = JsonNode.Parse(await response.Content.ReadAsByteArrayAsync(ct));
            return value?["status"]?.GetValue<string>() == "ready" && value["version"]?.GetValue<string>() == release.Version;
        }
        catch (Exception error) when (!ct.IsCancellationRequested && error is HttpRequestException or OperationCanceledException or JsonException or InvalidOperationException or OpsException)
        {
            return false;
        }
    }

    private async Task StopInactive(JavaWorkloadNode node, JavaWorkloadRelease release)
    {
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(25));
        var existing = await docker.Inspect(release.ContainerName(), limit.Token);
        if (existing == null) return;
        AssertOwned(existing, node, release);
        if (existing["State"]?["Running"]?.GetValue<bool>() != true) return;
        var id = existing["Id"]!.GetValue<string>();
        await docker.Json(HttpMethod.Post, $"/containers/{id}/stop?t=5", ct: limit.Token);
    }

    private async Task<Uri> CandidateUri(JavaWorkloadNode node, JavaWorkloadRelease release, CancellationToken ct)
    {
        if (release.ImageId != null)
            RequireRegisteredImage(node, release);
        var candidate = await docker.Inspect(release.ContainerName(), ct);
        AssertOwned(candidate, node, release);
        if (candidate?["State"]?["Running"]?.GetValue<bool>() != true)
            throw new OpsException("后端微服务实例当前未运行。", 503);
        return JavaWorkloadRelease.ReadinessUri(NetworkAddress(candidate, node.NetworkId) ?? "");
    }

    private void AssertOwned(JsonNode? candidate, JavaWorkloadNode node, JavaWorkloadRelease release)
    {
        var imageId = ResolvedImageId(node, release);
        var labels = candidate?["Config"]?["Labels"];
        if (labels?["io.microi.panel.java.tenant"]?.GetValue<string>() != node.Tenant
            || labels?["io.microi.panel.java.application"]?.GetValue<string>() != node.AppKey
            || labels?["io.microi.panel.java.artifact"]?.GetValue<string>() != release.ArtifactSha256
            || labels?["io.microi.panel.java.source"]?.GetValue<string>() != release.SourceSha256
            || labels?["io.microi.panel.java.version"]?.GetValue<string>() != release.Version
            || candidate?["Config"]?["Image"]?.GetValue<string>() != (imageId ?? node.RuntimeImage)
            || (imageId != null && candidate?["Image"]?.GetValue<string>() != imageId))
            throw new OpsException("候选容器身份或版本与发布记录不一致。", 409);
    }

    private static void RequireRegisteredImage(JavaWorkloadNode node, JavaWorkloadRelease release)
    {
        var registered = node.ImageVersions?.GetValueOrDefault(release.Version);
        if (node.Grpc != release.Grpc || (registered != null && registered != release.ImageId)
            || (release.ImageArchive ? !node.AllowImageArchive : registered == null))
            throw new OpsException("此版本的镜像和协议未完成节点登记。", 409);
    }

    private static string? NetworkAddress(JsonNode? container, string networkId) =>
        (container?["NetworkSettings"]?["Networks"] as JsonObject)?.Select(pair => pair.Value).SingleOrDefault(value =>
            value?["NetworkID"]?.GetValue<string>() == networkId)?["IPAddress"]?.GetValue<string>();

    private static string StateKey(JavaWorkloadNode node) => $"managed-java:{node.Tenant}:{node.AppKey}";

    private static string ArtifactImageKey(JavaWorkloadNode node, JavaWorkloadRelease release) =>
        StateKey(node) + ":image:" + release.ContainerName();

    private string? ResolvedImageId(JavaWorkloadNode node, JavaWorkloadRelease release)
    {
        if (!release.ImageArchive) return release.ImageId;
        var imageId = store.Get<string>(ArtifactImageKey(node, release));
        if (!JavaWorkloadRelease.IsImageId(imageId))
            throw new OpsException("镜像归档导入回执缺失。", 409);
        return imageId;
    }

    public void Dispose() => probe.Dispose();
}
