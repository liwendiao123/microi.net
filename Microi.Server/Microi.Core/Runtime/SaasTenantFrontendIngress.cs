using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net;

/// <summary>开通租户提交后，通过本机专用端点登记 Web 反代。传入的访问地址只作为数据。</summary>
internal static class SaasTenantFrontendIngress
{
    private const string SocketPath = "/run/microi-tenant-ingress/control.sock";

    private static readonly HttpClient Client = new(new SocketsHttpHandler
    {
        UseProxy = false,
        UseCookies = false,
        AllowAutoRedirect = false,
        ConnectTimeout = TimeSpan.FromSeconds(2),
        ConnectCallback = async (_, cancellationToken) =>
        {
            var socket = new Socket(AddressFamily.Unix, SocketType.Stream, ProtocolType.Unspecified);
            try
            {
                await socket.ConnectAsync(new UnixDomainSocketEndPoint(SocketPath), cancellationToken);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch
            {
                socket.Dispose();
                throw;
            }
        }
    })
    {
        BaseAddress = new Uri("http://localhost/"),
        Timeout = TimeSpan.FromSeconds(8),
        MaxResponseContentBufferSize = 4096
    };

    internal static bool UseLocalGateway(string value)
    {
        if (string.IsNullOrWhiteSpace(value)) return false;
        var address = value.Contains("://", StringComparison.Ordinal) ? value : "https://" + value;
        return Uri.TryCreate(address, UriKind.Absolute, out var uri)
            && uri.Scheme is "http" or "https"
            && uri.AbsolutePath == "/" && uri.UserInfo.Length == 0 && uri.Query.Length == 0 && uri.Fragment.Length == 0
            && uri.HostNameType is UriHostNameType.Dns or UriHostNameType.IPv4
            && !string.Equals(uri.IdnHost, "microi.net", StringComparison.OrdinalIgnoreCase)
            && !uri.IdnHost.EndsWith(".microi.net", StringComparison.OrdinalIgnoreCase);
    }

    internal static async Task<JObject> EnsureAsync(string tenantKey, string address)
    {
        var pending = new JObject { ["Status"] = "Unavailable" };
        if (!UseLocalGateway(address)) return new JObject { ["Status"] = "NotApplicable" };
        if (!OperatingSystem.IsLinux() || !Directory.Exists(Path.GetDirectoryName(SocketPath))) return pending;

        try
        {
            using var body = new StringContent(
                JsonConvert.SerializeObject(new { tenantKey, authority = address }), Encoding.UTF8, "application/json");
            using var response = await Client.PostAsync("v1/tenant-frontend", body);
            if (response.StatusCode == HttpStatusCode.Conflict) return new JObject { ["Status"] = "NeedsReview" };
            if (!response.IsSuccessStatusCode) return pending;
            var receipt = JObject.Parse(await response.Content.ReadAsStringAsync());
            var state = receipt.Value<string>("state");
            if (state == "Configured") return new JObject { ["Status"] = state };
            if ((state is "Queued" or "Running" or "Succeeded") && Guid.TryParse(receipt.Value<string>("operationId"), out var id))
                return new JObject { ["Status"] = state, ["OperationId"] = id.ToString("N") };
            return new JObject { ["Status"] = "NeedsReview" };
        }
        catch (Exception error) when (error is HttpRequestException or SocketException or OperationCanceledException or JsonException)
        {
            // 数据库已创建成功。回执不明时不重开租户，也不把代理排队当作外部地址可达。
            return pending;
        }
    }
}
