using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

#nullable enable annotations

namespace Microi.net.Api;

/// <summary>将当前租户授权的明确操作发送到已登记面板。业务请求不能提供目标 URL 或机器凭据。</summary>
internal sealed class JavaWorkloadRelay : IJavaWorkloadRelay
{
    private const int MaxArtifactBytes = 64 * 1024 * 1024;
    private static readonly Regex Digest = new(@"\A[a-f0-9]{64}\z", RegexOptions.CultureInvariant);
    private static readonly Regex Key = new(@"\A[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?\z", RegexOptions.CultureInvariant);
    private static readonly Regex Version = new(@"\A(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}\z", RegexOptions.CultureInvariant);

    public async Task<DosResult<object>> Publish(HttpRequest request, string appKey, string version,
        string sourceSession, string sourceBindingHash, string sourceSha256, string artifactSha256, string requestId,
        long expectedGeneration, string? imageId = null, bool streamArchive = false, string? editId = null)
    {
        var imageReference = imageId == null ? null : Encoding.ASCII.GetBytes(imageId);
        if (!Key.IsMatch(appKey ?? "") || !Version.IsMatch(version ?? "") || !Digest.IsMatch(sourceSha256 ?? "")
            || !Digest.IsMatch(sourceBindingHash ?? "") || !Digest.IsMatch(artifactSha256 ?? "")
            || !Guid.TryParseExact(requestId, "D", out var operationId) || operationId == Guid.Empty
            || expectedGeneration < 0
            || (imageId != null && (imageId.Length != 71 || !imageId.StartsWith("sha256:", StringComparison.Ordinal)
                || !Digest.IsMatch(imageId[7..])))
            || (streamArchive
                ? imageId == null || request.ContentLength is null or <= 0 or > 268435456
                : imageReference == null
                    ? request.ContentLength is null or <= 0 or > MaxArtifactBytes
                    : Convert.ToHexStringLower(SHA256.HashData(imageReference)) != artifactSha256))
            return Fail("发布参数、私有源码回执或制品长度无效。");

        var auth = await McpRoleRequestAuthorization.GetCurrentAsync();
        if (auth?.IsAdministrator != true || UserAccessKeySecurity.IsSession(auth.Token.CurrentUser))
            return Fail("需使用当前租户的交互式管理员会话发布。");

        var tenant = Convert.ToString(auth.Token.OsClient);
        var cancellation = request.HttpContext.RequestAborted;
        if (expectedGeneration > 0 && !await V8McpLogic.CheckBackendWorkloadSourcePull(
            tenant, appKey, expectedGeneration, editId, auth.Token, recordPull: false))
            return Fail("SOURCE_EDIT_RECEIPT_REQUIRED：请先通过 MCP 完整拉取当前世代私有源码，再发布新的后端版本。");
        var source = await V8McpLogic.PrivateFileUpload(tenant, "Status", new JObject
        {
            ["OsClient"] = tenant, ["Target"] = "Primary", ["SessionId"] = sourceSession, ["StorageBindingHash"] = sourceBindingHash
        }, auth.Token, callerToken: cancellation);
        if (source.Code != 1 || source.Data is not JObject snapshot
            || snapshot.Value<string>("VerifiedSha256") != sourceSha256)
            return Fail("当前用户的私有源码快照尚未校验，或校验摘要已改变。");
        var sourceObject = snapshot.Value<string>("FilePathName");
        if (!V8McpLogic.IsActiveBackendWorkloadSourceObject(tenant, sourceObject) || sourceObject.Length > 512
            || sourceObject.Any(character => character < 32 || character > 126 || character is '?' or '#' or '\\'))
            return Fail("发布必须提供已完成上传的当前租户私有源码 ZIP。");

        return await Send(tenant, appKey, HttpMethod.Post, $"publish/{version}", msg =>
        {
            if (streamArchive)
            {
                msg.Content = new StreamContent(request.Body);
                msg.Content.Headers.ContentLength = request.ContentLength;
                msg.Content.Headers.ContentType = new MediaTypeHeaderValue("application/vnd.microi.image-tar");
                msg.Headers.Add("X-Microi-Image-Id", imageId!);
            }
            else
            {
                msg.Content = imageReference == null ? new StreamContent(request.Body) : new ByteArrayContent(imageReference);
                msg.Content.Headers.ContentLength = imageReference?.Length ?? request.ContentLength;
                msg.Content.Headers.ContentType = new MediaTypeHeaderValue(imageReference == null
                    ? "application/java-archive" : "application/vnd.microi.image-id");
            }
            msg.Headers.Add("X-Microi-Request-Id", operationId.ToString("D"));
            msg.Headers.Add("X-Microi-Expected-Generation", expectedGeneration.ToString(System.Globalization.CultureInfo.InvariantCulture));
            msg.Headers.Add("X-Microi-Source-Sha256", sourceSha256);
            msg.Headers.Add("X-Microi-Source-Object", sourceObject);
            msg.Headers.Add("X-Microi-Artifact-Sha256", artifactSha256);
        }, cancellation);
    }

    public async Task<DosResult<object>> Control(HttpContext context, JObject input)
    {
        var auth = await McpRoleRequestAuthorization.GetCurrentAsync();
        if (auth?.IsAdministrator != true || UserAccessKeySecurity.IsSession(auth.Token.CurrentUser))
            return Fail("需使用当前租户的交互式管理员会话管理。");
        var tenant = Convert.ToString(auth.Token.OsClient);
        var appKey = input.Value<string>("AppKey");
        var action = input.Value<string>("Action");
        var generation = input.Value<long?>("ExpectedGeneration");
        return action switch
        {
            "List" => await Send(tenant, null, HttpMethod.Get, "status", null, context.RequestAborted),
            "Status" => await Send(tenant, appKey, HttpMethod.Get, "status", null, context.RequestAborted),
            "Rollback" when generation >= 1 => await Send(tenant, appKey, HttpMethod.Post,
                $"rollback/{generation}", null, context.RequestAborted),
            "DeployImage" when generation >= 0 => await Publish(context.Request, appKey, input.Value<string>("Version"),
                input.Value<string>("SourceSession"), input.Value<string>("SourceBindingHash"),
                input.Value<string>("SourceSha256"), input.Value<string>("ArtifactSha256"),
                input.Value<string>("RequestId"), generation.Value, imageId: input.Value<string>("ImageId") ?? "",
                editId: input.Value<string>("EditId")),
            "Invoke" => await Invoke(tenant, appKey, input, context.RequestAborted),
            _ => Fail("未知的后端服务管理动作或未提供目标环境基线。")
        };
    }

    public async Task<IActionResult> DownloadSource(HttpContext context, string appKey, long expectedGeneration,
        string expectedSourceSha256, string editId)
    {
        var auth = await McpRoleRequestAuthorization.GetCurrentAsync();
        if (auth?.IsAdministrator != true || UserAccessKeySecurity.IsSession(auth.Token.CurrentUser))
            return new StatusCodeResult(StatusCodes.Status403Forbidden);
        if (!Key.IsMatch(appKey ?? "") || expectedGeneration < 1 || !Digest.IsMatch(expectedSourceSha256 ?? "")
            || !Guid.TryParseExact(editId, "D", out var downloadId) || downloadId == Guid.Empty)
            return new StatusCodeResult(StatusCodes.Status400BadRequest);
        var tenant = Convert.ToString(auth.Token.OsClient);
        var status = await Send(tenant, appKey, HttpMethod.Get, "status", null, context.RequestAborted);
        if (status.Code != 1 || status.Data is not JObject state)
            return new StatusCodeResult(StatusCodes.Status503ServiceUnavailable);
        var active = (state["active"] ?? state["Active"]) as JObject;
        var sourceSha256 = active?.GetValue("sourceSha256", StringComparison.OrdinalIgnoreCase)?.Value<string>();
        var objectPath = active?.GetValue("sourceObject", StringComparison.OrdinalIgnoreCase)?.Value<string>();
        if (state.GetValue("generation", StringComparison.OrdinalIgnoreCase)?.Value<long>() != expectedGeneration
            || sourceSha256 != expectedSourceSha256 || string.IsNullOrWhiteSpace(objectPath))
            return new StatusCodeResult(StatusCodes.Status409Conflict);
        context.Response.ContentType = "application/zip";
        context.Response.Headers.CacheControl = "no-store";
        context.Response.Headers.XContentTypeOptions = "nosniff";
        using var digest = SHA256.Create();
        await using var download = new CryptoStream(context.Response.Body, digest, CryptoStreamMode.Write, leaveOpen: true);
        var copied = await V8McpLogic.CopyActiveBackendWorkloadSource(tenant, objectPath, download, context.RequestAborted);
        await download.FlushFinalBlockAsync(context.RequestAborted);
        if (copied && Convert.ToHexStringLower(digest.Hash!) == expectedSourceSha256
            && await V8McpLogic.CheckBackendWorkloadSourcePull(tenant, appKey, expectedGeneration, editId, auth.Token, recordPull: true))
            return new EmptyResult();
        if (context.Response.HasStarted)
        {
            context.Abort();
            return new EmptyResult();
        }
        return new StatusCodeResult(StatusCodes.Status404NotFound);
    }

    private static Task<DosResult<object>> Invoke(string tenant, string appKey, JObject input, CancellationToken ct)
    {
        var operation = input.Value<string>("Operation");
        var query = (input["Query"] as JObject ?? new JObject()).Properties().ToArray();
        var method = input.Value<string>("Method") ?? "GET";
        var body = input["Body"]?.ToString(Formatting.None);
        if (!Key.IsMatch(operation ?? "") || method is not ("GET" or "POST") || query.Length > 16
            || query.Any(item => !Key.IsMatch(item.Name) || item.Value is not JValue || item.Value.ToString().Length > 128)
            || (method == "POST" ? string.IsNullOrEmpty(body) || Encoding.UTF8.GetByteCount(body) > 16384 : body != null))
            return Task.FromResult(Fail("业务请求参数无效。"));
        var requestQuery = QueryString.Create(query.Select(item =>
            new System.Collections.Generic.KeyValuePair<string, string?>(item.Name, item.Value.ToString())));
        return Send(tenant, appKey, new HttpMethod(method), $"invoke/{operation}{requestQuery}",
            body == null ? null : message => message.Content = new StringContent(body, Encoding.UTF8, "application/json"), ct, invoke: true);
    }

    private static async Task<DosResult<object>> Send(string tenant, string appKey, HttpMethod method, string route,
        Action<HttpRequestMessage> prepare, CancellationToken ct, bool invoke = false)
    {
        try
        {
            var settings = TenantSystemSettingsSecurity.LoadSnapshot(tenant);
            var scopedBinding = Key.IsMatch(appKey ?? "")
                ? TenantSystemSettingsSecurity.WorkloadBindingKeyPrefix + appKey : string.Empty;
            if (!settings.TryGetValue(scopedBinding, out var entry))
                settings.TryGetValue(TenantSystemSettingsSecurity.JavaWorkloadBindingKey, out entry);
            if (entry == null || !entry.IsEnabled || !entry.IsSecret || entry.IsPublic)
                return appKey == null && route == "status"
                    ? new DosResult<object>(1, new JObject { ["Configured"] = false })
                    : Fail("此租户尚未绑定服务器运维面板。");
            var binding = JObject.Parse(TenantSystemSettingsSecurity.GetText(settings, entry.Key));
            if (!Key.IsMatch(tenant ?? "") || binding.Value<string>("Tenant") != tenant)
                return Fail("运维面板租户登记无效。");
            var application = SelectApplication(binding, ref appKey);
            if (application == null)
                return Fail("该租户和应用尚未登记到运维面板。");
            var machineKey = application.Value<string>(invoke ? "CallerKey" : "PublisherKey");
            var certificateSha = binding.Value<string>("CertificateSha256");
            if (!Digest.IsMatch(machineKey ?? "") || !Digest.IsMatch(certificateSha ?? "")
                || !Uri.TryCreate(binding.Value<string>("PanelOrigin"), UriKind.Absolute, out var origin)
                || origin.Scheme != Uri.UriSchemeHttps || origin.UserInfo.Length != 0 || origin.AbsolutePath != "/"
                || origin.Query.Length != 0 || origin.Fragment.Length != 0
                || !IPAddress.TryParse(origin.IdnHost, out var address) || !IsPublicV4(address))
                return Fail("运维面板登记范围或 HTTPS 证书指纹无效。");

            var expectedCertificate = Convert.FromHexString(certificateSha);
            using var handler = new SocketsHttpHandler
            {
                AllowAutoRedirect = false, UseCookies = false, UseProxy = false, ConnectTimeout = TimeSpan.FromSeconds(5),
                SslOptions = new SslClientAuthenticationOptions
                {
                    // 面板可能使用独立安装生成的证书。显式固定叶证书和地址，拒绝默认代理和重定向。
                    RemoteCertificateValidationCallback = (_, certificate, _, _) => certificate != null
                        && CryptographicOperations.FixedTimeEquals(SHA256.HashData(certificate.GetRawCertData()), expectedCertificate)
                },
                MaxResponseHeadersLength = 16
            };
            using var client = new HttpClient(handler) { Timeout = TimeSpan.FromMinutes(3), MaxResponseContentBufferSize = 128 * 1024 };
            using var message = new HttpRequestMessage(method, new Uri(origin, $"/java-workload/v1/{tenant}/{appKey}/{route}"));
            message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", machineKey);
            prepare?.Invoke(message);
            using var response = await client.SendAsync(message, ct);
            if (!response.IsSuccessStatusCode)
                return Fail($"运维面板拒绝或未完成操作（HTTP {(int)response.StatusCode}），请回读运行状态。");
            var data = JObject.Parse(await response.Content.ReadAsStringAsync(ct));
            if (route == "status")
            {
                data["Configured"] = true;
                data["AppKey"] = appKey;
            }
            return new DosResult<object>(1, data);
        }
        catch (Exception exception) when (exception is HttpRequestException or OperationCanceledException
            or Newtonsoft.Json.JsonException or CryptographicException or IOException or FormatException)
        {
            return Fail("运维面板连接或回执无效，请先回读原操作状态。");
        }
    }

    internal static JObject? SelectApplication(JObject binding, ref string? appKey)
    {
        var legacyAppKey = binding["AppKey"]?.Type == JTokenType.String ? binding.Value<string>("AppKey") : null;
        var applications = binding["Applications"] as JObject;
        appKey ??= legacyAppKey ?? (binding["DefaultAppKey"]?.Type == JTokenType.String
            ? binding.Value<string>("DefaultAppKey") : null);
        if (!Key.IsMatch(appKey ?? ""))
            return null;
        if (applications != null && applications.TryGetValue(appKey!, StringComparison.Ordinal, out var application))
            return application as JObject;
        return appKey == legacyAppKey ? binding : null;
    }

    private static bool IsPublicV4(IPAddress address)
    {
        if (address.AddressFamily != AddressFamily.InterNetwork) return false;
        var bytes = address.GetAddressBytes();
        return bytes[0] is > 0 and < 224 and not (10 or 127)
            && !(bytes[0] == 100 && bytes[1] is >= 64 and <= 127)
            && !(bytes[0] == 169 && bytes[1] == 254)
            && !(bytes[0] == 172 && bytes[1] is >= 16 and <= 31)
            && !(bytes[0] == 192 && bytes[1] is 0 or 168)
            && !(bytes[0] == 198 && bytes[1] is 18 or 19);
    }

    private static DosResult<object> Fail(string message) => new(0, null, message);
}
