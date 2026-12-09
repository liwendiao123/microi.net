using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Microi.Panel.Panel;

public sealed record TenantFrontendIngressOptions(string ResourceId, string FrontendSiteId);
public sealed record TenantFrontendIngressRequest(string TenantKey, string Authority);

/// <summary>只允许向安装者指定的 Web 反代添加别名，上游、证书及端口均来自已有受管站点。</summary>
public sealed class TenantFrontendIngress(OpsOptions options, NginxService nginx)
{
    public const string SocketPath = "/run/microi-tenant-ingress/control.sock";
    public const string Route = "/v1/tenant-frontend";

    public object Ensure(TenantFrontendIngressRequest request)
    {
        var settings = options.Deployment.TenantFrontendIngress
            ?? throw new OpsException("部署尚未登记 SaaS 前端反代站点。", 503);
        var tenantKey = request.TenantKey ?? "";
        if (!Regex.IsMatch(tenantKey, @"\A[A-Za-z][A-Za-z0-9_-]{0,49}\z", RegexOptions.CultureInvariant))
            throw new OpsException("租户标识无效。");

        var resource = nginx.Resource(settings.ResourceId);
        var clone = JsonSerializer.Deserialize<NginxConfiguration>(
            JsonSerializer.Serialize(resource.Websites, JsonDefaults.Options), JsonDefaults.Options)!;
        var modified = AttachAlias(clone, settings.FrontendSiteId, request, options.Deployment.PlatformApiBase, resource.Ports);
        if (!modified)
            return new { state = "Configured", revision = resource.ConfigRevision };

        // 针对同一个租户、访问地址和源修订复用任务，丢失响应后重试不会重复修改配置。
        var operationKey = $"{resource.Id}\0{resource.ConfigRevision}\0{tenantKey.ToLowerInvariant()}\0{request.Authority.ToLowerInvariant()}";
        var requestId = new Guid(SHA256.HashData(Encoding.UTF8.GetBytes(operationKey)).AsSpan(0, 16)).ToString("D");
        var task = nginx.Publish(resource.Id,
            new NginxPublishRequest(requestId, resource.Id, resource.ConfigRevision, clone),
            "SaaS:" + request.TenantKey);
        return new { state = task.State, operationId = task.Id };
    }

    internal static bool AttachAlias(NginxConfiguration config, string siteId, TenantFrontendIngressRequest request, string apiBase,
        IReadOnlyDictionary<string, int> mappedPorts)
    {
        var raw = request.Authority?.Trim() ?? "";
        var explicitScheme = raw.Contains("://", StringComparison.Ordinal);
        var address = explicitScheme ? raw : "https://" + raw;
        if (raw.Length > 300 || raw.Any(char.IsWhiteSpace) || raw.Contains('\\') || raw.Contains('@')
            || !Uri.TryCreate(address, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https")
            || uri.HostNameType is not (UriHostNameType.Dns or UriHostNameType.IPv4)
            || uri.UserInfo.Length > 0 || uri.Query.Length > 0 || uri.Fragment.Length > 0 || uri.AbsolutePath != "/")
            throw new OpsException("租户反代入口必须是域名或 IPv4:端口，且不含路径、查询或账号。");

        var site = config.Sites.SingleOrDefault(item => item.Id == siteId && item.Enabled && item.Kind == "Proxy")
            ?? throw new OpsException("指定的 Web 反代不存在或未启用。", 409);
        if (site.Routes.Count(item => item.Prefix == "/") != 1)
            throw new OpsException("指定 Web 反代须有唯一的根路径上游。", 409);
        var portName = !explicitScheme && raw.IndexOf(':') >= 0
            && mappedPorts.TryGetValue("http", out var inferredPort) && inferredPort == uri.Port
                ? "http" : uri.Scheme;
        if (!mappedPorts.TryGetValue(portName, out var exposedPort) || uri.Port != exposedPort
            || (portName == "https" && string.IsNullOrWhiteSpace(site.CertificateId))
            || (portName == "http" && site.RedirectHttps))
            throw new OpsException("入口端口或协议与已登记的 Web 反代监听不符。请先登记正确的监听和证书。", 409);

        var host = NginxConfig.Domain(uri.IdnHost);
        static bool Covers(string configured, string candidate)
        {
            var name = NginxConfig.Domain(configured);
            return name == candidate
                || (name.StartsWith("*.", StringComparison.Ordinal)
                    && candidate.EndsWith(name[1..], StringComparison.Ordinal));
        }
        if (config.Sites.Any(item => item.Id != siteId && item.Domains.Any(name => Covers(name, host))))
            throw new OpsException("该入口域名已被其它网站使用。", 409);
        var current = site.TenantLaunches.SingleOrDefault(launch => NginxConfig.Domain(launch.Host) == host);
        if (current != null && string.Equals(current.TenantKey, request.TenantKey, StringComparison.OrdinalIgnoreCase)
            && string.Equals(current.ApiBase, apiBase, StringComparison.Ordinal)) return false;
        if (site.Domains.Any(name => NginxConfig.Domain(name) == host))
            throw new OpsException("该精确地址已绑定另一个入口，请在面板内核对归属。", 409);
        site.Domains = [.. site.Domains, host];
        site.TenantLaunches.Add(new NginxTenantLaunch(host, request.TenantKey, apiBase));
        return true;
    }
}
