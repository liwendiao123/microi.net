using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;

namespace Microi.net
{
    /// <summary>标准 TLS 握手被旧版重协商策略拒绝时，才按当前租户配置重试初始连接。</summary>
    internal sealed class LegacyTlsFallbackHandler : DelegatingHandler
    {
        private readonly HttpMessageInvoker _compatibility;

        internal LegacyTlsFallbackHandler(HttpMessageHandler primary, HttpMessageHandler compatibility = null)
            : base(primary)
        {
            _compatibility = new HttpMessageInvoker(compatibility ?? new LegacyTlsHttpHandler());
        }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            try
            {
                return await base.SendAsync(request, cancellationToken).ConfigureAwait(false);
            }
            catch (HttpRequestException error) when (IsLegacyHandshakeError(error) && !cancellationToken.IsCancellationRequested)
            {
                // 只接受初始 TLS 连接错误。没有收到 HTTP 响应或发送请求体的情况下才走兼容传输，
                // 普通连接超时、证书错误、读响应失败及 HTTP 状态均不触发业务请求重放。
                if (!LegacyTlsHttpHandler.AppliesTo(request.RequestUri))
                    throw;
                return await _compatibility.SendAsync(request, cancellationToken).ConfigureAwait(false);
            }
        }

        internal static bool IsLegacyHandshakeError(HttpRequestException error)
        {
            if (error.HttpRequestError != HttpRequestError.SecureConnectionError
                || error.InnerException is not AuthenticationException)
                return false;

            for (var cause = error.InnerException; cause != null; cause = cause.InnerException)
            {
                if (cause.Message.Contains("unsafe legacy renegotiation disabled", StringComparison.OrdinalIgnoreCase))
                    return true;
            }
            return false;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
                _compatibility.Dispose();
            base.Dispose(disposing);
        }
    }

    /// <summary>
    /// 在当前 V8 租户及 HTTPS 出站策略约束下执行旧服务端握手。
    /// </summary>
    internal sealed class LegacyTlsHttpHandler : HttpMessageHandler
    {
        internal const string OriginsField = "HttpLegacyTlsOrigins";
        private const int MaxBodyBytes = 32 * 1024 * 1024;
        private static readonly SemaphoreSlim WorkerSlots = new(4, 4);
        private static readonly Lazy<string> WorkerScript = new(() =>
        {
            using var resource = typeof(LegacyTlsHttpHandler).Assembly
                .GetManifestResourceStream("Microi.LegacyTlsHttpWorker.cjs");
            using var reader = new StreamReader(resource
                ?? throw new InvalidOperationException("旧版 TLS 传输资源缺失。"));
            return reader.ReadToEnd();
        });

        internal static bool AppliesTo(Uri uri)
        {
            // 租户快照缺失时无法确认配置。已加载的存量租户没有该字段时使用默认兼容策略。
            var tenant = V8TenantContext.Current?.OsClient;
            return OsClientExtend.TryResolveUniqueLoadedClient(tenant, out _, out var client, out _)
                && client.OsClientModel != null
                && MatchesOrigin(uri, client.OsClientModel[OriginsField]?.ToString());
        }

        internal static bool MatchesOrigin(Uri uri, string origins)
        {
            if (!IsHttpsUri(uri) || origins?.Length > 8192)
                return false;
            if (string.IsNullOrWhiteSpace(origins))
                return true;

            return origins.Split(new[] { '\r', '\n', ',', ';' }, StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
                .Any(value => Uri.TryCreate(value, UriKind.Absolute, out var origin)
                    && IsHttpsUri(origin)
                    && origin.AbsolutePath == "/"
                    && origin.Query.Length == 0
                    && origin.Port == uri.Port
                    && string.Equals(origin.IdnHost, uri.IdnHost, StringComparison.OrdinalIgnoreCase));
        }

        private static bool IsHttpsUri(Uri uri) =>
            uri is { IsAbsoluteUri: true }
            && uri.Scheme == Uri.UriSchemeHttps
            && uri.UserInfo.Length == 0
            && uri.Fragment.Length == 0
            && (uri.HostNameType is UriHostNameType.IPv4 or UriHostNameType.IPv6
                || (uri.HostNameType == UriHostNameType.Dns
                    && uri.IdnHost.IndexOf('.') > 0
                    && !uri.IdnHost.EndsWith(".", StringComparison.Ordinal)
                    && !uri.IdnHost.Contains('*')));

        internal static bool IsPublicAddress(IPAddress address)
        {
            if (!V8Method.IsPublicIdentityDirectoryAddress(address))
                return false;

            // 旧模式依然只连接公网单播。排除 IPv6 隧道及嵌入其它目标的地址。
            if (address.IsIPv4MappedToIPv6 || address.AddressFamily == AddressFamily.InterNetwork)
                return true;

            var bytes = address.GetAddressBytes();
            return (bytes[0] & 0xe0) == 0x20
                && !(bytes[0] == 0x20 && bytes[1] == 0x02)
                && !(bytes[0] == 0x20 && bytes[1] == 0x01 && bytes[2] == 0);
        }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var uri = request.RequestUri;
            if (!AppliesTo(uri))
                throw new HttpRequestException("旧版 TLS 目标未获当前租户授权。");

            if (!await WorkerSlots.WaitAsync(0, cancellationToken).ConfigureAwait(false))
                throw new HttpRequestException("旧版 TLS 传输繁忙，请稍后重试。");

            try
            {
                // 校验全部解析结果，连接只使用这些已校验的地址，避免子进程再次解析。
                var addresses = await Dns.GetHostAddressesAsync(uri.IdnHost, cancellationToken).ConfigureAwait(false);
                if (addresses.Length == 0 || addresses.Any(address => !IsPublicAddress(address)))
                    throw new HttpRequestException("旧版 TLS 仅允许解析到公网地址的目标。");

                var headers = request.Headers.ToDictionary(header => header.Key, header => header.Value.ToArray(), StringComparer.OrdinalIgnoreCase);
                byte[] body = null;
                if (request.Content != null)
                {
                    await request.Content.LoadIntoBufferAsync(MaxBodyBytes, cancellationToken).ConfigureAwait(false);
                    body = await request.Content.ReadAsByteArrayAsync(cancellationToken).ConfigureAwait(false);
                    foreach (var header in request.Content.Headers)
                        headers[header.Key] = header.Value.ToArray();
                }

                // 使用 RestSharp 已完成的请求报文，保留表单、JSON、文件与现有响应契约。
                var message = new WorkerRequest(uri.AbsoluteUri, request.Method.Method, headers, body,
                    addresses.Select(address => address.ToString()).ToArray(), MaxBodyBytes);
                var result = await SendWithWorkerAsync(message, cancellationToken).ConfigureAwait(false);
                if (result.StatusCode is < 100 or > 599)
                    throw new HttpRequestException("旧版 TLS 请求失败（" + SafeErrorCode(result.ErrorCode) + "）。");

                var response = new HttpResponseMessage((HttpStatusCode)result.StatusCode)
                {
                    RequestMessage = request,
                    Version = HttpVersion.Version11,
                    Content = new ByteArrayContent(result.Body ?? Array.Empty<byte>())
                };
                foreach (var header in result.Headers ?? Array.Empty<string[]>())
                {
                    if (!response.Headers.TryAddWithoutValidation(header[0], header[1]))
                        response.Content.Headers.TryAddWithoutValidation(header[0], header[1]);
                }
                return response;
            }
            finally
            {
                WorkerSlots.Release();
            }
        }

        private static async Task<WorkerResponse> SendWithWorkerAsync(WorkerRequest message, CancellationToken cancellationToken)
        {
            var start = new ProcessStartInfo("node")
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            start.Environment.Remove("NODE_OPTIONS");
            start.Environment.Remove("NODE_TLS_REJECT_UNAUTHORIZED");
            start.ArgumentList.Add(OperatingSystem.IsWindows() ? "--use-system-ca" : "--use-openssl-ca");
            start.ArgumentList.Add("-e");
            start.ArgumentList.Add(WorkerScript.Value);

            using var process = new Process { StartInfo = start };
            try
            {
                process.Start();
            }
            catch (Win32Exception ex)
            {
                throw new HttpRequestException("旧版 TLS 传输无法启动 Node.js 运行时。", ex);
            }

            try
            {
                // 业务正文和鉴权头只走子进程标准输入，命令行与日志均不携带这些值。
                var write = WriteRequestAsync(process, message, cancellationToken);
                var read = JsonSerializer.DeserializeAsync(process.StandardOutput.BaseStream,
                    LegacyTlsHttpJsonContext.Default.WorkerResponse, cancellationToken).AsTask();
                var drain = process.StandardError.BaseStream.CopyToAsync(Stream.Null, cancellationToken);
                await Task.WhenAll(write, read, drain, process.WaitForExitAsync(cancellationToken)).ConfigureAwait(false);
                return process.ExitCode == 0 && read.Result != null
                    ? read.Result
                    : throw new HttpRequestException("旧版 TLS 传输运行时未返回完整结果。");
            }
            catch (Exception ex) when (ex is IOException or JsonException)
            {
                throw new HttpRequestException("旧版 TLS 传输运行时通信失败。", ex);
            }
            finally
            {
                if (!process.HasExited)
                {
                    try { process.Kill(); }
                    catch (InvalidOperationException) { /* 进程可能恰好在取消时正常退出。 */ }
                }
            }
        }

        private static async Task WriteRequestAsync(Process process, WorkerRequest request, CancellationToken cancellationToken)
        {
            await using var input = process.StandardInput.BaseStream;
            await JsonSerializer.SerializeAsync(input, request, LegacyTlsHttpJsonContext.Default.WorkerRequest,
                cancellationToken).ConfigureAwait(false);
        }

        private static string SafeErrorCode(string code) =>
            code is { Length: > 0 and <= 80 } && code.All(character => char.IsAsciiLetterUpper(character)
                || char.IsAsciiDigit(character) || character == '_')
                ? code
                : "TRANSPORT_ERROR";

        internal sealed record WorkerRequest(string Url, string Method, Dictionary<string, string[]> Headers,
            byte[] Body, string[] Addresses, int MaxBodyBytes);

        internal sealed record WorkerResponse(int StatusCode, byte[] Body, string[][] Headers, string ErrorCode);
    }

    [JsonSerializable(typeof(LegacyTlsHttpHandler.WorkerRequest))]
    [JsonSerializable(typeof(LegacyTlsHttpHandler.WorkerResponse))]
    internal partial class LegacyTlsHttpJsonContext : JsonSerializerContext { }
}
