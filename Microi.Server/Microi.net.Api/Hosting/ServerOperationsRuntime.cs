using System;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net.Api;

/// <summary>后台只向宿主执行器发送固定更新动作。API/Web 即使重启，宿主上的更新也能继续。</summary>
internal sealed class ServerOperationsRuntime : IPlatformApiRuntime, IDisposable
{
    private const string SocketPath = "/run/microi-platform-update/control.sock";
    private static readonly Regex Revision = new(@"\A[a-f0-9]{64}\z", RegexOptions.CultureInvariant);
    private static readonly Regex Version = new(@"\A[0-9]{1,8}(?:\.[0-9]{1,8}){2}\z", RegexOptions.CultureInvariant);
    private readonly HttpClient _client = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false,
        UseProxy = false,
        UseCookies = false,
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
        Timeout = TimeSpan.FromSeconds(5),
        MaxResponseContentBufferSize = 16 * 1024
    };

    public async Task<object> ExecuteAsync(string action, JObject parameters)
    {
        var auth = await McpRoleRequestAuthorization.GetCurrentAsync();
        if (auth?.IsAdministrator != true || UserAccessKeySecurity.IsSession(auth.Token.CurrentUser)
            || !string.Equals(Convert.ToString(auth.Token.OsClient), OsClientDefault.OsClient, StringComparison.OrdinalIgnoreCase))
            return new DosResult(0, null, "请使用当前服务器主租户的交互式管理员会话。");

        using var request = CreateRequest(action, parameters);
        if (request == null)
            return new DosResult(0, null, "操作或配置版本无效，请刷新。");

        try
        {
            using var response = await _client.SendAsync(request, DiyHttpContext.Current?.RequestAborted ?? CancellationToken.None);
            if (response.StatusCode == HttpStatusCode.Conflict)
                return new DosResult(0, null, "更新条件已改变，请刷新后查看最新状态。");
            if (!response.IsSuccessStatusCode)
                return new DosResult(0, null, "宿主执行器拒绝了该操作。");
            var snapshot = ProjectSnapshot(JObject.Parse(await response.Content.ReadAsStringAsync()));
            return snapshot == null
                ? new DosResult(0, null, "宿主更新回执无效。")
                : new DosResult(1, snapshot);
        }
        catch (Exception error) when (error is HttpRequestException or SocketException or OperationCanceledException
            or JsonException or PlatformNotSupportedException or ArgumentException or InvalidOperationException)
        {
            // 只有读取动作可回退旧入口。写入结果未知时不得重复提交。
            return action == "Inspect"
                ? new DosResult(1, new JObject { ["Configured"] = false })
                : new DosResult(0, null, "未取得宿主更新回执，请刷新状态再操作。");
        }
    }

    internal static HttpRequestMessage CreateRequest(string action, JObject parameters)
    {
        parameters ??= new JObject();
        if (action == "Inspect" && parameters.Count == 0)
            return new HttpRequestMessage(HttpMethod.Get, "v1/status");
        if (action == "CheckNow" && parameters.Count == 0)
            return new HttpRequestMessage(HttpMethod.Post, "v1/check");
        if (action != "SetPolicy" || parameters.Count != 2
            || parameters["Mode"]?.Type != JTokenType.String || parameters["ExpectedRevision"]?.Type != JTokenType.String
            || parameters.Value<string>("Mode") is not ("Notify" or "Automatic")
            || !Revision.IsMatch(parameters.Value<string>("ExpectedRevision") ?? ""))
            return null;
        return new HttpRequestMessage(HttpMethod.Put, "v1/policy")
        {
            Content = new StringContent(parameters.ToString(Formatting.None), Encoding.UTF8, "application/json")
        };
    }

    internal static JObject ProjectSnapshot(JObject value)
    {
        var revision = value.Value<string>("Revision");
        var mode = value.Value<string>("Mode");
        var phase = value.Value<string>("Phase");
        if (!Revision.IsMatch(revision ?? "") || mode is not ("Notify" or "Automatic")
            || phase is not ("Idle" or "Checking" or "Deferred" or "Updating" or "Succeeded" or "Failed")
            || value["AutomaticAvailable"]?.Type != JTokenType.Boolean)
            return null;
        var snapshot = new JObject
        {
            ["Configured"] = true, ["Revision"] = revision, ["Mode"] = mode, ["Phase"] = phase,
            ["AutomaticAvailable"] = value.Value<bool>("AutomaticAvailable")
        };
        if (DateTimeOffset.TryParse(value.Value<string>("LastCheckedAt"), out var checkedAt))
            snapshot["LastCheckedAt"] = checkedAt.ToUniversalTime().ToString("O");
        if (value["Products"] is JArray products)
            snapshot["Products"] = new JArray(products.OfType<JObject>()
                .Where(product => product.Value<string>("Key") is "official-platform" or "studio")
                .Select(product => new JObject
                {
                    ["Key"] = product.Value<string>("Key"),
                    ["CurrentVersion"] = FilterVersion(product, "CurrentVersion"),
                    ["CandidateVersion"] = FilterVersion(product, "CandidateVersion")
                }).Take(2));
        return snapshot;
    }

    private static string FilterVersion(JObject product, string field)
    {
        var version = product.Value<string>(field);
        return Version.IsMatch(version ?? "") ? version : "";
    }

    public void Dispose() => _client.Dispose();
}
