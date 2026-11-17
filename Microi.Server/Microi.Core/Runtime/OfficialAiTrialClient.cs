using System;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>
    /// 安装和开库时调用固定官方接口引擎。此客户端不提供任意地址代理，也不记录凭据正文。
    /// </summary>
    internal static class OfficialAiTrialClient
    {
        private static readonly HttpClient Client = new HttpClient(
            new HttpClientHandler { AllowAutoRedirect = false })
        {
            Timeout = TimeSpan.FromSeconds(20)
        };

        internal static string CreateRequestId(string installationIdentity, string tenant)
        {
            if (string.IsNullOrWhiteSpace(installationIdentity) || string.IsNullOrWhiteSpace(tenant))
                throw new ArgumentException("领取请求需要稳定安装身份与目标租户。");
            using var sha = SHA256.Create();
            var bytes = Encoding.UTF8.GetBytes("microi-ai-trial-v1\n" + installationIdentity + "\n" + tenant);
            return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
        }

        internal static async Task<JObject> ApplyAsync(string requestId, string tenant)
        {
            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Post,
                    "https://api.microi.net/apiengine/platform-ai-trial-apply?OsClient=iTdos");
                request.Headers.Add("apiengine", "1");
                request.Content = new StringContent(new JObject
                {
                    ["RequestId"] = requestId, ["Source"] = "saas", ["TargetOsClient"] = tenant
                }.ToString(Newtonsoft.Json.Formatting.None), Encoding.UTF8, "application/json");
                using var response = await Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead)
                    .ConfigureAwait(false);
                if (!response.IsSuccessStatusCode) return Warning("OFFICIAL_SERVICE_UNAVAILABLE");
                await response.Content.LoadIntoBufferAsync(65536).ConfigureAwait(false);
                var result = JObject.Parse(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
                var data = result["Data"] as JObject;
                if (result.Value<int?>("Code") != 1)
                {
                    var reason = data?.Value<string>("ReasonCode");
                    return Warning(reason == "IP_DAILY_LIMIT" ? reason : "OFFICIAL_SERVICE_UNAVAILABLE");
                }
                var apiKey = data?.Value<string>("ApiKey");
                if (apiKey == null || !System.Text.RegularExpressions.Regex.IsMatch(apiKey,
                    @"\Ask-microi-trial-[0-9a-f]{64}\z")
                    || data.Value<int?>("GiftTokens") != 100000
                    || data.Value<string>("Endpoint") != "https://api.microi.net/v1")
                    return Warning("OFFICIAL_RESPONSE_INVALID");
                return new JObject { ["Configured"] = true, ["ApiKey"] = apiKey,
                    ["GiftTokens"] = 100000, ["ApplicationId"] = data["ApplicationId"] };
            }
            catch
            {
                // 超时后只允许使用原请求号恢复；不得换号自动重领或输出上游响应。
                return Warning("OFFICIAL_RESULT_UNKNOWN");
            }
        }

        internal static JObject Warning(string reason) => new JObject
        {
            ["Configured"] = false, ["ReasonCode"] = reason,
            ["Message"] = reason == "IP_DAILY_LIMIT"
                ? "此公网 IP 今天已领取免费额度，本库未取得新凭据；不影响核心系统开通。"
                : "本库的免费 AI 凭据尚未配置；请以原请求号稍后恢复领取，不影响核心系统开通。"
        };
    }
}
