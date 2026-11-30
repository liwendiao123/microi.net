using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>后台资源样本与框架投影的固定协议；原始样本不受单个 UI 的 48 项预算裁剪。</summary>
    public static class FrameworkResourceTelemetry
    {
        public const int FastIntervalSeconds = 5;
        public const int SlowIntervalSeconds = 30;
        public const int HistoryIntervalSeconds = 30;
        public const int RetentionDays = 30;
        public const int MaximumGpus = 8;
        public const int MaximumDisks = 32;
        public const int MaximumHistoryRows = 720;
        public const int MaximumSampleBytes = 65536;
        // 同一台宿主上的 API 进程独立写桶。重启后旧节点仍可通过 Mongo 节点目录追溯。
        public static readonly string NodeId = "api-" + FrameworkStatusProtocol.Hash(Environment.MachineName + ":" + ExecutionObservation.BootId).Substring(0, 16);
        private static readonly Regex NodePattern = new Regex("^api-[a-f0-9]{16}$", RegexOptions.CultureInvariant);

        /// <summary>宿主数据仅对部署配置的主租户管理员开放；子租户管理员不能借此读物理主机。</summary>
        public static bool CanReadHost(string currentTenant, string configuredPrimaryTenant, bool trustedAdministrator)
            => trustedAdministrator && !string.IsNullOrWhiteSpace(configuredPrimaryTenant)
                && string.Equals(currentTenant, configuredPrimaryTenant, StringComparison.OrdinalIgnoreCase);

        /// <summary>历史时间严格为 UTC，防止未带时区的客户端日期随主机时区改变范围。</summary>
        public static DateTime ParseUtc(string value)
        {
            if (string.IsNullOrEmpty(value) || !value.EndsWith("Z", StringComparison.Ordinal)
                || !DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var date))
                throw new ArgumentException("TelemetryUtcRequired");
            return date.UtcDateTime;
        }

        public static void ValidateHistory(DateTime fromUtc, DateTime toUtc, int take, DateTime nowUtc)
        {
            if (fromUtc.Kind != DateTimeKind.Utc || toUtc.Kind != DateTimeKind.Utc || toUtc <= fromUtc
                || fromUtc < nowUtc.AddDays(-RetentionDays) || toUtc > nowUtc.AddSeconds(5)
                || toUtc - fromUtc > TimeSpan.FromDays(RetentionDays) || take < 1 || take > MaximumHistoryRows)
                throw new ArgumentException("TelemetryHistoryRangeRejected");
        }

        /// <summary>Jint 数字经 CLR 可成为 double/Float；只接受数值型精确整数，绝不让 Value&lt;int&gt;截断小数。</summary>
        public static int HistoryTake(JToken value)
        {
            if (value == null || (value.Type != JTokenType.Integer && value.Type != JTokenType.Float)
                || !decimal.TryParse(value.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed)
                || parsed != decimal.Truncate(parsed) || parsed < 1 || parsed > MaximumHistoryRows)
                throw new ArgumentException("TelemetryHistoryTakeRejected");
            return decimal.ToInt32(parsed);
        }

        public static JObject ValidateSample(JObject value)
            => ValidateSample(value, NodeId);

        private static JObject ValidateSample(JObject value, string expectedNodeId)
        {
            if (!IsNodeId(expectedNodeId) || value == null || value.Value<int?>("schemaVersion") != 1 || value.Value<string>("nodeId") != expectedNodeId
                || !new[] { "host", "container", "service" }.Contains(value.Value<string>("sourceScope"))
                || !(value["gpus"] is JArray gpus) || gpus.Count > MaximumGpus
                || !(value["disks"] is JArray disks) || disks.Count > MaximumDisks
                || !(value["cpu"] is JObject) || !(value["memory"] is JObject)
                || !(value["capabilities"] is JObject) || Encoding.UTF8.GetByteCount(value.ToString(Formatting.None)) > MaximumSampleBytes)
                throw new ArgumentException("TelemetrySampleRejected");
            ParseUtc(value.Value<string>("observedAtUtc"));
            return (JObject)value.DeepClone();
        }

        internal static void BoundDiagnostics(JObject sample)
        {
            if (!(sample?["runtimeDiagnostics"] is JObject diagnostics)
                || Encoding.UTF8.GetByteCount(sample.ToString(Formatting.None)) <= MaximumSampleBytes) return;
            // 极多设备时，先去掉引擎榜单和进程榜单。硬件与连接失败证据仍有机会入库。
            diagnostics.Remove("apiEngines");
            diagnostics.Remove("processes");
            diagnostics["truncated"] = true;
            if (Encoding.UTF8.GetByteCount(sample.ToString(Formatting.None)) > MaximumSampleBytes)
            {
                sample.Remove("runtimeDiagnostics");
                sample["capabilities"]["runtimeDiagnosticsTruncated"] = true;
            }
        }

        public static JObject ParseSample(string json)
            => ParseSample(json, NodeId);

        public static bool IsNodeId(string value)
            => value?.Length == 20 && NodePattern.IsMatch(value);

        public static JObject ParseSample(string json, string expectedNodeId)
        {
            if (json == null || Encoding.UTF8.GetByteCount(json) > MaximumSampleBytes) throw new ArgumentException("TelemetrySampleBudgetExceeded");
            // 保留 UTC 文本，不能让 JSON.NET 自动转成 DateTime 后按主机文化重新格式化日期。
            using var reader = new JsonTextReader(new StringReader(json)) { DateParseHandling = DateParseHandling.None, FloatParseHandling = FloatParseHandling.Decimal, MaxDepth = 12 };
            var value = JObject.Load(reader, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
            if (reader.Read()) throw new ArgumentException("TelemetryTrailingJsonRejected");
            return ValidateSample(value, expectedNodeId);
        }

        /// <summary>只能返回后台预先保存的受限 DTO；存量 raw 缺失该字段时失败关闭，不能泄漏原始宿主数据。</summary>
        public static JObject RestrictedSnapshot(JObject sample)
        {
            var restricted = sample?["restrictedSnapshot"] as JObject;
            if (restricted == null) throw new InvalidOperationException("RestrictedTelemetryUnavailable");
            var value = FrameworkStatusProtocol.ValidateSnapshot(restricted);
            if (value["resource"]?.Value<string>("sourceScope") == "host" || ((JArray)value["metrics"]).Any(x => x.Value<string>("sourceScope") == "host"))
                throw new InvalidOperationException("RestrictedTelemetryCannotContainHost");
            return value;
        }

        /// <summary>Mongo 样本投影为有限声明；保留各设备实际采样时间，不能把慢指标伪装成刚刚采到。</summary>
        public static JObject ToStatusSnapshot(JObject sample)
        {
            sample = ValidateSample(sample);
            var scope = sample.Value<string>("sourceScope");
            var at = sample.Value<string>("observedAtUtc");
            var memory = (JObject)sample["memory"];
            var cpu = (JObject)sample["cpu"];
            var disks = (JArray)sample["disks"];
            var system = disks.OfType<JObject>().FirstOrDefault(x => x.Value<bool?>("system") == true);
            var metrics = new JArray();
            Add(metrics, "cpu.usedPercent", scope == "host" ? "系统CPU" : "容器CPU", "percent", cpu["usedPercent"], null, scope, null, at);
            Add(metrics, "memory.usedPercent", scope == "host" ? "物理内存已用" : "容器内存已用", "percent", memory["usedPercent"], memory["totalBytes"], scope, null, at);
            Add(metrics, "memory.usedBytes", "内存用量", "bytes", memory["usedBytes"], memory["totalBytes"], scope, null, at);
            var diskAt = system?.Value<string>("observedAtUtc");
            var mount = system?.Value<string>("mountPoint");
            Add(metrics, "disk.usedPercent", "系统盘占用", "percent", system?["usedPercent"], system?["totalBytes"], scope, mount, diskAt);
            Add(metrics, "disk.availablePercent", "系统盘剩余", "percent", AvailablePercent(system), system?["totalBytes"], scope, mount, diskAt);
            Add(metrics, "disk.availableBytes", "系统盘可用空间", "bytes", system?["availableBytes"], system?["totalBytes"], scope, mount, diskAt);
            if (cpu["temperatureCelsius"]?.Type != JTokenType.Null && cpu["temperatureCelsius"] != null)
                Add(metrics, "cpu.temperature", "CPU温度", "celsius", cpu["temperatureCelsius"], null, scope, null, cpu.Value<string>("temperatureObservedAtUtc"));
            foreach (var gpu in ((JArray)sample["gpus"]).OfType<JObject>())
            {
                var index = gpu.Value<int>("index");
                var prefix = "gpu." + index + ".";
                var label = "GPU" + index;
                var gpuAt = gpu.Value<string>("observedAtUtc");
                Add(metrics, prefix + "usedPercent", label + "使用率", "percent", gpu["usedPercent"], null, "host", null, gpuAt);
                Add(metrics, prefix + "memory.usedPercent", label + "显存占用", "percent", gpu["memoryUsedPercent"], gpu["memoryTotalBytes"], "host", null, gpuAt);
                if (gpu["temperatureCelsius"]?.Type != JTokenType.Null && gpu["temperatureCelsius"] != null)
                    Add(metrics, prefix + "temperature", label + "温度", "celsius", gpu["temperatureCelsius"], null, "host", null, gpuAt);
            }
            foreach (var disk in disks.OfType<JObject>())
            {
                Add(metrics, "disk." + disk.Value<int>("index") + ".usedPercent", disk.Value<string>("mountPoint") + " 占用", "percent", disk["usedPercent"], disk["totalBytes"], scope, disk.Value<string>("mountPoint"), disk.Value<string>("observedAtUtc"));
            }
            foreach (var disk in disks.OfType<JObject>().Where(x => x.Value<int>("index") < 16 && x["temperatureCelsius"]?.Type != JTokenType.Null && x["temperatureCelsius"] != null))
                Add(metrics, "disk." + disk.Value<int>("index") + ".temperature", disk.Value<string>("mountPoint") + " 温度", "celsius", disk["temperatureCelsius"], null, scope, disk.Value<string>("mountPoint"), disk.Value<string>("observedAtUtc"));
            // 原始样本保留所有有界设备；框架快照裁到 48，并按每节 24 项拆分，防止预算彼此冲突。
            var sections = new JArray();
            for (var offset = 0; offset < metrics.Count; offset += 24)
                sections.Add(new JObject { ["id"] = "resources" + offset / 24, ["label"] = offset == 0 ? "运行资源" : "更多设备", ["metricIds"] = new JArray(metrics.Skip(offset).Take(24).Select(x => x["id"].DeepClone())) });
            return FrameworkStatusProtocol.ValidateSnapshot(new JObject
            {
                ["schemaVersion"] = 1, ["resource"] = new JObject { ["id"] = NodeId, ["sourceScope"] = scope, ["label"] = scope == "host" ? "API宿主机" : "API容器" },
                ["observedAtUtc"] = at, ["staleAfterMs"] = 60000, ["transport"] = "http", ["metrics"] = metrics, ["sections"] = sections
            });
        }

        private static JToken AvailablePercent(JObject disk) => disk?["usedPercent"]?.Type == JTokenType.Null || disk?["usedPercent"] == null ? JValue.CreateNull() : new JValue(100m - disk.Value<decimal>("usedPercent"));
        private static void Add(JArray metrics, string id, string label, string unit, JToken value, JToken total, string scope, string mount, string at)
        {
            if (metrics.Count >= 48) return;
            var number = value?.Type == JTokenType.Null || value == null ? (decimal?)null : value.Value<decimal>();
            var capacity = total?.Type == JTokenType.Null || total == null ? (decimal?)null : total.Value<decimal>();
            label = string.Concat((label ?? id).Where(x => !char.IsControl(x))); if (label.Length > 48) label = label.Substring(0, 48);
            // 原始样本保留完整挂载点；框架声明有128字符限制，超长/控制字符路径不能破坏整份快照。
            if (mount != null && (mount.Length > 128 || mount.Any(char.IsControl))) mount = null;
            metrics.Add(FrameworkStatusNodeProvider.Metric(id, label, unit, number, capacity, scope, mount, at));
        }
    }
}
