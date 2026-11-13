using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading.Tasks;
using Dos.Common;
using Microsoft.AspNetCore.Http;

namespace Microi.net
{

public sealed class PrivateFileAuditLinkService : IPrivateFileAuditLinkService
{
    private static readonly TimeSpan TicketLifetime = TimeSpan.FromMinutes(30);
    private readonly IHttpContextAccessor _httpContextAccessor;

    public PrivateFileAuditLinkService(IHttpContextAccessor httpContextAccessor) => _httpContextAccessor = httpContextAccessor;

    public Task<DosResult> WrapAsync(DosResult result, DiyUploadParam param)
        => WrapCoreAsync(result, param, null, null);

    public Task<DosResult> WrapDownloadAsync(DosResult result, DiyUploadParam param, string fileName, string contentType)
    {
        // 此入口仅供可信原生协议使用；名称不能注入路径或响应头，MIME不能携带参数或控制字符。
        if (string.IsNullOrWhiteSpace(fileName) || fileName.Length > 200 || fileName != Path.GetFileName(fileName)
            || fileName.Any(ch => char.IsControl(ch) || ch == '\\' || ch == '"' || ch == ':')
            || string.IsNullOrWhiteSpace(contentType) || !System.Text.RegularExpressions.Regex.IsMatch(contentType, @"^[a-z0-9.+-]+/[a-z0-9.+-]+$"))
            return Task.FromResult(new DosResult(0, null, "下载元信息无效。"));
        return WrapCoreAsync(result, param, fileName, contentType);
    }

    private async Task<DosResult> WrapCoreAsync(DosResult result, DiyUploadParam param, string attachmentName, string contentType)
    {
        if (result?.Code != 1 || result.Data == null || param == null || param.OsClient.DosIsNullOrWhiteSpace()) return result;
        try
        {
            var osClient = TenantConfigurationSecurity.NormalizeTenantId(param.OsClient);
            param.OsClient = osClient;
            var urls = result.Data is IEnumerable<string> many && !(result.Data is string)
                ? many.ToList()
                : new List<string> { result.Data.ToString() };
            var paths = param.FilePathNames?.ToList() ?? new List<string>();
            if (paths.Count == 0) paths.Add(param.FilePathName);
            var wrapped = new List<string>();
            for (var i = 0; i < urls.Count; i++)
            {
                var upstream = urls[i];
                if (!Uri.TryCreate(upstream, UriKind.Absolute, out var upstreamUri)
                    || (upstreamUri.Scheme != Uri.UriSchemeHttp && upstreamUri.Scheme != Uri.UriSchemeHttps))
                    continue;
                var ticketId = Base64Url(CreateRandomBytes(32));
                var path = i < paths.Count ? paths[i] : paths.FirstOrDefault();
                var ticket = new PrivateFileAuditTicket
                {
                    OsClient = osClient,
                    UpstreamUrl = upstream,
                    FilePath = path,
                    FileName = Path.GetFileName(path ?? upstreamUri.AbsolutePath),
                    AttachmentName = attachmentName,
                    DownloadContentType = contentType,
                    IssuedAt = DateTime.Now,
                    ExpiresAt = DateTime.Now.Add(TicketLifetime),
                    IssuerUserId = param._CurrentUser?["Id"]?.ToString(),
                    IssuerUserName = UserBehaviorAudit.FormatUser(param._CurrentUser)
                };
                var key = PrivateFileAuditTicket.CacheKey(osClient, ticketId);
                await MicroiEngine.CacheTenant.Cache(osClient).SetAsync(key, ticket, TicketLifetime).ConfigureAwait(false);
                wrapped.Add(await BuildProxyUrlAsync(osClient, ticketId).ConfigureAwait(false));
                UserBehaviorAudit.Track(param, "File", "PrivateFileUrlIssued", "私有附件", "PrivateFile", path,
                    $"获取了私有附件[{ticket.FileName}]的临时访问地址", new { FilePath = path, TicketExpiresAt = ticket.ExpiresAt },
                    true, null, "ServerFileGateway", eventId:
                    UserBehaviorAudit.DeterministicEventId($"private-file-issued|{osClient}|{ticketId}"));
            }
            if (wrapped.Count != urls.Count)
                return new DosResult(0, null, "私有文件审计代理未能生成完整访问地址，请稍后重试。");
            if (result.Data is string)
            {
                result.Data = wrapped[0];
            }
            else
            {
                result.Data = wrapped;
            }
            return result;
        }
        catch (Exception ex)
        {
            // 私有文件默认失败关闭，禁止在审计代理异常时把真实对象存储签名地址泄漏给客户端。
            MicroiEngine.QueueSysLog(new SysLogParam
            {
                OsClient = param.OsClient,
                Category = "File",
                Action = "PrivateFileProxyIssueFailed",
                Source = "ServerFileGateway",
                Type = "私有附件",
                Title = "私有附件审计代理地址生成失败",
                Content = ex.Message,
                Success = false,
                OccurredAt = DateTime.Now,
                Level = 2
            });
            return new DosResult(0, null, "私有文件审计通道暂时不可用，请稍后重试。");
        }
    }

    private async Task<string> BuildProxyUrlAsync(string osClient, string ticketId)
    {
        var request = _httpContextAccessor.HttpContext?.Request;
        string apiBase = null;
        // Tickets live in shared Redis and can be redeemed by every API node.
        // Prefer the tenant's canonical API address because Request.Host is often
        // localhost behind Nginx and must never leak into a browser-facing link.
        try
        {
            var config = await MicroiEngine.FormEngine.GetSysConfig(osClient).ConfigureAwait(false);
            apiBase = DynamicHelper.GetDynamicStringValue(config?.Data, "ApiBase");
        }
        catch { }
        if (!IsHttpBaseUrl(apiBase) && request != null)
        {
            apiBase = $"{request.Scheme}://{request.Host}{request.PathBase}";
        }
        if (apiBase.DosIsNullOrWhiteSpace()) return $"/api/HDFS/OpenPrivateFile?OsClient={Uri.EscapeDataString(osClient)}&t={ticketId}";
        return apiBase.TrimEnd('/') + $"/api/HDFS/OpenPrivateFile?OsClient={Uri.EscapeDataString(osClient)}&t={ticketId}";
    }

    private static bool IsHttpBaseUrl(string value)
    {
        return Uri.TryCreate(value, UriKind.Absolute, out var uri)
            && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
            && !string.IsNullOrWhiteSpace(uri.Host);
    }

    private static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static byte[] CreateRandomBytes(int length)
    {
        var bytes = new byte[length];
        using (var random = RandomNumberGenerator.Create())
        {
            random.GetBytes(bytes);
        }
        return bytes;
    }
}

public sealed class PrivateFileAuditTicket
{
    public string OsClient { get; set; }
    public string UpstreamUrl { get; set; }
    public string FilePath { get; set; }
    public string FileName { get; set; }
    public string AttachmentName { get; set; }
    public string DownloadContentType { get; set; }
    public DateTime IssuedAt { get; set; }
    public DateTime ExpiresAt { get; set; }
    public string IssuerUserId { get; set; }
    public string IssuerUserName { get; set; }

    public static string CacheKey(string osClient, string ticketId) => $"Microi:{osClient}:Audit:PrivateFile:{ticketId}";
}
}
