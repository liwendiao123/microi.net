using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>由本租户 SaaS 控制面授权的导演模型；真实记录 Id 仅供可信后端解析。</summary>
    public sealed class VideoFlowDirectorModelSelection
    {
        public string Alias { get; internal set; }
        public string ModelId { get; internal set; }
        public string Label { get; internal set; }
        public int ContextWindow { get; internal set; }
        public int MaxOutputTokens { get; internal set; }
        public string AliasOf { get; internal set; }

        /// <summary>创作端只获得别名和预算，不获得模型记录、Endpoint 或供应商材料。</summary>
        public JObject SafeProjection(bool isDefault)
        {
            var projection = new JObject
            {
                ["Alias"] = Alias, ["Label"] = Label, ["ContextWindow"] = ContextWindow,
                ["MaxOutputTokens"] = MaxOutputTokens, ["IsDefault"] = isDefault
            };
            // 只公开可信控制面确认的别名关系；不能把真实模型Id交给脚本/浏览器自行猜测去重。
            if (AliasOf != null) projection["AliasOf"] = AliasOf;
            return projection;
        }
    }

    /// <summary>管理配置与导演调用共用的严格目录合同，不能用客户端模型 Id 扩大权限。</summary>
    public static class VideoFlowDirectorModelPolicy
    {
        public const int MaximumModels = 16;
        private static readonly string[] ModelKeys =
            { "Alias", "ModelId", "Label", "ContextWindow", "MaxOutputTokens" };

        /// <summary>检查并规范物理 JSON 列；空值兼容旧租户，损坏的非空配置失败关闭。</summary>
        public static JArray Normalize(JToken stored)
        {
            if (stored == null || stored.Type == JTokenType.Null
                || stored.Type == JTokenType.String && string.IsNullOrWhiteSpace(stored.Value<string>()))
                return new JArray();
            JArray entries;
            try
            {
                if (Encoding.UTF8.GetByteCount(stored.ToString(Formatting.None)) > 32 * 1024)
                    throw new ArgumentException();
                entries = stored is JArray array ? array : stored.Type == JTokenType.String
                    ? JArray.Parse(stored.Value<string>()) : throw new ArgumentException();
            }
            catch (JsonException) { throw new ArgumentException("VideoFlowDirectorModelsInvalid"); }
            if (entries.Count > MaximumModels) throw new ArgumentException("VideoFlowDirectorModelsInvalid");
            var aliases = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var result = new JArray();
            foreach (var value in entries)
            {
                var entry = value as JObject;
                if (entry == null || entry.Properties().Count() != ModelKeys.Length
                    || entry.Properties().Any(p => !ModelKeys.Contains(p.Name, StringComparer.Ordinal)))
                    throw new ArgumentException("VideoFlowDirectorModelsInvalid");
                var alias = Text(entry, "Alias", 64);
                var id = Text(entry, "ModelId", 50);
                var label = Text(entry, "Label", 80);
                if (!Regex.IsMatch(alias, "^director:[a-z0-9][a-z0-9_-]{0,47}$")
                    || !Regex.IsMatch(id, "^[A-Za-z0-9_-]{1,50}$")
                    || !aliases.Add(alias) || !ids.Add(id)
                    || entry["ContextWindow"]?.Type != JTokenType.Integer
                    || entry["MaxOutputTokens"]?.Type != JTokenType.Integer)
                    throw new ArgumentException("VideoFlowDirectorModelsInvalid");
                var context = entry.Value<long>("ContextWindow");
                var output = entry.Value<long>("MaxOutputTokens");
                if (context < 2048 || context > 262144 || output < 128 || output > 32768 || output >= context)
                    throw new ArgumentException("VideoFlowDirectorModelsInvalid");
                result.Add(new JObject
                {
                    ["Alias"] = alias, ["ModelId"] = id, ["Label"] = label,
                    ["ContextWindow"] = context, ["MaxOutputTokens"] = output
                });
            }
            return result;
        }

        private static string Text(JObject value, string name, int maximum)
        {
            if (value[name]?.Type != JTokenType.String) throw new ArgumentException("VideoFlowDirectorModelsInvalid");
            var text = value.Value<string>(name);
            if (string.IsNullOrWhiteSpace(text) || text.Length > maximum || text != text.Trim() || text.Any(char.IsControl))
                throw new ArgumentException("VideoFlowDirectorModelsInvalid");
            return text;
        }

        /// <summary>总是显式列出旧 director 别名；历史预算是旧客户端兼容值，不代表供应商能力实测。</summary>
        public static IReadOnlyList<VideoFlowDirectorModelSelection> Selections(JObject saas)
        {
            var entries = Normalize(saas?["AiVideoFlowModels"]);
            var selections = entries.Select(entry => new VideoFlowDirectorModelSelection
            {
                Alias = entry.Value<string>("Alias"), ModelId = entry.Value<string>("ModelId"),
                Label = entry.Value<string>("Label"), ContextWindow = entry.Value<int>("ContextWindow"),
                MaxOutputTokens = entry.Value<int>("MaxOutputTokens")
            }).ToList();
            var legacy = saas?.Value<string>("AiVideoFlowModelId");
            if (!string.IsNullOrWhiteSpace(legacy) && Regex.IsMatch(legacy, "^[A-Za-z0-9_-]{1,100}$"))
            {
                var configuredDefault = selections.SingleOrDefault(item => string.Equals(item.ModelId, legacy, StringComparison.Ordinal));
                // 保留命名别名供已有对话执行，仅标记它和历史director为同一实际模型，供选择器折叠。
                if (configuredDefault != null) configuredDefault.AliasOf = "director";
                selections.Insert(0, new VideoFlowDirectorModelSelection
                {
                    Alias = "director", ModelId = legacy, Label = configuredDefault?.Label ?? "默认导演",
                    ContextWindow = configuredDefault?.ContextWindow ?? 131072,
                    MaxOutputTokens = configuredDefault?.MaxOutputTokens ?? 4096
                });
            }
            return selections;
        }

        /// <summary>director 仍指向旧默认；其它别名必须精确出现在本租户许可目录中。</summary>
        public static VideoFlowDirectorModelSelection Resolve(JObject saas, string alias)
        {
            var entries = Selections(saas);
            alias = alias ?? "director";
            if (alias == "director")
            {
                var selected = entries.SingleOrDefault(item => item.Alias == "director");
                if (selected != null) return selected;
            }
            else
            {
                var selected = entries.SingleOrDefault(item => item.Alias == alias);
                if (selected != null) return selected;
            }
            throw new InvalidOperationException("VideoFlowModelAliasNotAllowed");
        }

        /// <summary>
        /// 无鉴权仅限管理员明确命名的 Ollama、受 SaaS 许可的记录与受控内网根地址。
        /// 这不是通用 Chat 的免 Key 开关，也不允许创作端指定目的地。
        /// </summary>
        public static bool IsLocalOllama(string name, string model, string endpoint)
            => string.Equals(name, "Ollama", StringComparison.OrdinalIgnoreCase)
                && IsLocalOllamaEndpoint(model, endpoint);

        /// <summary>
        /// CPU 是服务端受管 mic_ai 记录的独立供应商合同，不接收网页设备标记。
        /// 运维必须将此记录绑定到无 GPU 设备的独立 Ollama 服务，不能改名复用 GPU 进程。
        /// </summary>
        public static bool IsLocalOllamaCpu(string name, string model, string endpoint)
            => string.Equals(name, "OllamaCpu", StringComparison.OrdinalIgnoreCase)
                && IsLocalOllamaEndpoint(model, endpoint)
                && (new Uri(endpoint).AbsolutePath == "/v1" || new Uri(endpoint).AbsolutePath == "/v1/");

        private static bool IsLocalOllamaEndpoint(string model, string endpoint)
        {
            if (!Regex.IsMatch(model ?? "", "^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$")
                || !Uri.TryCreate(endpoint, UriKind.Absolute, out var uri)
                || uri.Scheme != "http" && uri.Scheme != "https"
                || uri.UserInfo.Length != 0 || uri.Query.Length != 0 || uri.Fragment.Length != 0
                || uri.AbsolutePath.TrimEnd('/') != "/v1") return false;
            var host = uri.DnsSafeHost;
            if (IPAddress.TryParse(host, out var ip))
            {
                if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
                if (IPAddress.IsLoopback(ip)) return true;
                var bytes = ip.GetAddressBytes();
                return ip.AddressFamily == AddressFamily.InterNetwork
                    ? bytes[0] == 10 || bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31
                        || bytes[0] == 192 && bytes[1] == 168
                    : ip.AddressFamily == AddressFamily.InterNetworkV6 && (bytes[0] & 0xfe) == 0xfc;
            }
            // Docker 内部服务名不包含域名点；带公网域名的目标不能通过免鉴权分支。
            return Regex.IsMatch(host, "^[A-Za-z][A-Za-z0-9-]{0,62}$");
        }
    }
}
