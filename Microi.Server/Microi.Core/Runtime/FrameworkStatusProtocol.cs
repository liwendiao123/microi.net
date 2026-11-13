using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>框架常驻区域只消费有限声明，不执行 schema 内的脚本、URL、SQL 或 HTML。</summary>
    public static class FrameworkStatusProtocol
    {
        public const string EngineKey = "platform-framework-status";
        public const string LiveEngineKey = "platform-framework-status-live";
        public const string ConfigKey = "Framework.StatusWidgets.v1";
        public const string FieldName = "FrameworkStatusWidgets";
        public const int SampleIntervalMs = 15000;
        public const int StaleAfterMs = 30000;
        private static readonly Regex Identifier = new Regex("^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$", RegexOptions.CultureInvariant);
        // 只有未存配置才继承新的设备轮播；历史显式布局保持原样，每个 widget/section 不超过24项。
        private const string DefaultJson = "{\"schemaVersion\":1,\"enabled\":true,\"top\":{\"enabled\":true,\"metricIds\":[\"memory.usedPercent\",\"cpu.usedPercent\",\"gpu.0.usedPercent\",\"gpu.0.memory.usedPercent\",\"disk.usedPercent\",\"disk.1.usedPercent\",\"disk.2.usedPercent\",\"disk.3.usedPercent\"],\"collapseAtPx\":840},\"sidebar\":{\"enabled\":true,\"metricIds\":[\"memory.usedPercent\",\"disk.usedPercent\"],\"maxRows\":3},\"sections\":[{\"id\":\"resources\",\"label\":\"运行资源\",\"metricIds\":[\"cpu.usedPercent\",\"memory.usedPercent\",\"memory.usedBytes\",\"cpu.temperature\",\"gpu.0.usedPercent\",\"gpu.0.memory.usedPercent\",\"gpu.1.usedPercent\",\"gpu.1.memory.usedPercent\",\"gpu.2.usedPercent\",\"gpu.2.memory.usedPercent\",\"gpu.3.usedPercent\",\"gpu.3.memory.usedPercent\",\"gpu.4.usedPercent\",\"gpu.4.memory.usedPercent\",\"gpu.5.usedPercent\",\"gpu.5.memory.usedPercent\",\"gpu.6.usedPercent\",\"gpu.6.memory.usedPercent\",\"gpu.7.usedPercent\",\"gpu.7.memory.usedPercent\"]},{\"id\":\"devices\",\"label\":\"磁盘与温度\",\"metricIds\":[\"disk.0.usedPercent\",\"disk.1.usedPercent\",\"disk.2.usedPercent\",\"disk.3.usedPercent\",\"disk.4.usedPercent\",\"disk.5.usedPercent\",\"disk.6.usedPercent\",\"disk.7.usedPercent\",\"disk.8.usedPercent\",\"disk.9.usedPercent\",\"disk.10.usedPercent\",\"disk.11.usedPercent\",\"disk.12.usedPercent\",\"disk.13.usedPercent\",\"disk.14.usedPercent\",\"disk.15.usedPercent\",\"gpu.0.temperature\",\"gpu.1.temperature\",\"gpu.2.temperature\",\"gpu.3.temperature\",\"gpu.4.temperature\",\"gpu.5.temperature\",\"gpu.6.temperature\",\"gpu.7.temperature\"]}],\"widgets\":[{\"id\":\"platform-resources\",\"providerId\":\"platform.node\",\"metricIds\":[\"cpu.usedPercent\",\"memory.usedPercent\",\"memory.usedBytes\",\"disk.usedPercent\",\"cpu.temperature\",\"gpu.0.usedPercent\",\"gpu.0.memory.usedPercent\",\"gpu.1.usedPercent\",\"gpu.1.memory.usedPercent\",\"gpu.2.usedPercent\",\"gpu.2.memory.usedPercent\",\"gpu.3.usedPercent\",\"gpu.3.memory.usedPercent\",\"gpu.4.usedPercent\",\"gpu.4.memory.usedPercent\",\"gpu.5.usedPercent\",\"gpu.5.memory.usedPercent\",\"gpu.6.usedPercent\",\"gpu.6.memory.usedPercent\",\"gpu.7.usedPercent\",\"gpu.7.memory.usedPercent\"]},{\"id\":\"platform-devices\",\"providerId\":\"platform.node\",\"metricIds\":[\"disk.0.usedPercent\",\"disk.1.usedPercent\",\"disk.2.usedPercent\",\"disk.3.usedPercent\",\"disk.4.usedPercent\",\"disk.5.usedPercent\",\"disk.6.usedPercent\",\"disk.7.usedPercent\",\"disk.8.usedPercent\",\"disk.9.usedPercent\",\"disk.10.usedPercent\",\"disk.11.usedPercent\",\"disk.12.usedPercent\",\"disk.13.usedPercent\",\"disk.14.usedPercent\",\"disk.15.usedPercent\",\"gpu.0.temperature\",\"gpu.1.temperature\",\"gpu.2.temperature\",\"gpu.3.temperature\",\"gpu.4.temperature\",\"gpu.5.temperature\",\"gpu.6.temperature\",\"gpu.7.temperature\"]}]}";

        public static JObject DefaultConfig() => JObject.Parse(DefaultJson);
        public static string ConfigurationHash(string trustedRecordId,string raw)
        {Need(Identifier.IsMatch(trustedRecordId??""),"TrustedStatusConfigRecordRequired");return Hash(ConfigKey+"\n"+trustedRecordId+"\n"+(raw??""));}
        public static string Hash(string value)
        {
            using var sha = SHA256.Create();
            return string.Concat(sha.ComputeHash(Encoding.UTF8.GetBytes(value ?? "")).Select(b => b.ToString("x2", CultureInfo.InvariantCulture)));
        }
        public static string Canonical(JToken value) => Sorted(value).ToString(Formatting.None);
        private static JToken Sorted(JToken value) => value is JObject o
            ? new JObject(o.Properties().OrderBy(p => p.Name, StringComparer.Ordinal).Select(p => new JProperty(p.Name, Sorted(p.Value))))
            : value is JArray a ? new JArray(a.Select(Sorted)) : value.DeepClone();

        public static JObject ParseObject(string text)
        {
            Need(text != null && Encoding.UTF8.GetByteCount(text) <= 32768, "StatusJsonBudgetExceeded");
            using var reader = new JsonTextReader(new StringReader(text)) { MaxDepth = 12, DateParseHandling = DateParseHandling.None, FloatParseHandling = FloatParseHandling.Decimal };
            var value = JObject.Load(reader, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
            Need(!reader.Read(), "TrailingStatusJsonRejected"); return value;
        }

        public static JObject ValidateConfig(JObject source, string[] allowedProviders, string[] allowedMetrics)
        {
            Need(source != null, "StatusConfigRequired");
            Keys(source, "schemaVersion", "enabled", "top", "sidebar", "sections", "widgets");
            Integer(source["schemaVersion"], 1, 1); Boolean(source["enabled"]);
            // 顶栏为单个轮播状态球；允许最多8个已登记指标，历史1/2项或显式空布局继续保持。
            var top = Object(source["top"]); Keys(top, "enabled", "metricIds", "collapseAtPx"); Boolean(top["enabled"]); MetricIds(top["metricIds"], 8, allowedMetrics); Integer(top["collapseAtPx"], 640, 1200);
            var side = Object(source["sidebar"]); Keys(side, "enabled", "metricIds", "maxRows"); Boolean(side["enabled"]); MetricIds(side["metricIds"], 3, allowedMetrics); Integer(side["maxRows"], 1, 3);
            var widgets = Array(source["widgets"], 8); UniqueIds(widgets);
            foreach (var item in widgets) { var w = Object(item); Keys(w, "id", "providerId", "metricIds"); Id(w["id"]); Need(allowedProviders.Contains(Text(w["providerId"], 100)), "UnregisteredStatusProvider"); MetricIds(w["metricIds"], 24, allowedMetrics); }
            var sections = Array(source["sections"], 8); UniqueIds(sections);
            foreach (var item in sections) { var s = Object(item); Keys(s, "id", "label", "metricIds"); Id(s["id"]); Text(s["label"], 48); MetricIds(s["metricIds"], 24, allowedMetrics); }
            Need(Encoding.UTF8.GetByteCount(Canonical(source)) <= 24576, "StatusConfigBudgetExceeded");
            // widgets=[] 是有效显式隐藏；绝不用 || default 把它改回启用。
            return (JObject)source.DeepClone();
        }

        public static JObject ReadEnvelope(string raw, string[] providers, string[] metrics)
        {
            if (raw == null) return new JObject { ["revision"] = 0, ["hash"] = Hash(""), ["source"] = "builtin", ["config"] = DefaultConfig() };
            var row = ParseObject(raw); Keys(row, "revision", "config"); Integer(row["revision"], 1, 9007199254740990L);
            var config = ValidateConfig(Object(row["config"]), providers, metrics);
            return new JObject { ["revision"] = row["revision"].DeepClone(), ["hash"] = Hash(raw), ["source"] = "tenant", ["config"] = config };
        }

        public static JObject ValidateSnapshot(JObject source)
        {
            Need(source != null, "StatusSnapshotRequired");
            Keys(source, "schemaVersion", "resource", "observedAtUtc", "staleAfterMs", "transport", "metrics", "sections");
            Integer(source["schemaVersion"], 1, 1); Integer(source["staleAfterMs"], 15000, 60000); Utc(source["observedAtUtc"], false);
            Need(new[] { "ws", "http" }.Contains(Text(source["transport"], 4)), "InvalidStatusTransport");
            var r = Object(source["resource"]); Keys(r, "id", "sourceScope", "label"); Id(r["id"]); Scope(r["sourceScope"]); Text(r["label"], 80);
            var metrics = Array(source["metrics"], 48); UniqueIds(metrics);
            foreach (var item in metrics)
            {
                var m = Object(item); Keys(m, "id", "label", "unit", "value", "total", "status", "sourceScope", "resourceId", "mountPoint", "observedAtUtc");
                Id(m["id"]); Text(m["label"], 48); Id(m["resourceId"]); Scope(m["sourceScope"]); Utc(m["observedAtUtc"], true);
                var unit = Text(m["unit"], 10); Need(new[] { "percent", "bytes", "count", "celsius" }.Contains(unit), "InvalidStatusUnit");
                var status = Text(m["status"], 16); Need(new[] { "ok", "warning", "critical", "unavailable", "stale" }.Contains(status), "InvalidStatusState");
                var number = Number(m["value"], unit == "celsius"); var total = Number(m["total"]);
                if (unit == "percent" && number.HasValue) Need(number <= 100, "StatusPercentOutOfRange");
                if (status == "unavailable") Need(!number.HasValue, "UnavailableStatusCannotClaimZero");
                if (!number.HasValue) Need(status == "unavailable", "UnknownStatusRequiresUnavailable");
                if (number.HasValue) Need(m["observedAtUtc"]?.Type == JTokenType.String, "KnownStatusRequiresObservation");
                if ((unit == "bytes" || unit == "count") && number.HasValue) Need(decimal.Truncate(number.Value) == number.Value, "StatusCounterMustBeIntegral");
                if ((unit == "bytes" || unit == "count") && total.HasValue) Need(decimal.Truncate(total.Value) == total.Value, "StatusCounterMustBeIntegral");
                if (m["mountPoint"]?.Type != JTokenType.Null) Text(m["mountPoint"], 128);
            }
            var ids = metrics.Select(m => m["id"].ToString()).ToArray(); var sections = Array(source["sections"], 8); UniqueIds(sections);
            foreach (var item in sections) { var s = Object(item); Keys(s, "id", "label", "metricIds"); Id(s["id"]); Text(s["label"], 48); MetricIds(s["metricIds"], 24, ids); }
            Need(Encoding.UTF8.GetByteCount(Canonical(source)) <= 32768, "StatusSnapshotBudgetExceeded");
            return (JObject)source.DeepClone();
        }

        public static JObject Stale(JObject previous)
        {
            var copy = (JObject)previous.DeepClone();
            foreach (var metric in (JArray)copy["metrics"]) if (metric["value"].Type != JTokenType.Null) metric["status"] = "stale";
            return copy; // 故障时不刷新旧观测时间，防止失败样本被显示成新鲜数据。
        }
        private static void Scope(JToken v) => Need(new[] { "host", "container", "service" }.Contains(Text(v, 10)), "InvalidStatusScope");
        private static void Utc(JToken value, bool nullable) { if (nullable && value?.Type == JTokenType.Null) return; Need(value?.Type == JTokenType.String && value.ToString().EndsWith("Z", StringComparison.Ordinal) && DateTimeOffset.TryParse(value.ToString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out _), "StatusUtcRequired"); }
        private static decimal? Number(JToken value, bool temperature = false) { if (value?.Type == JTokenType.Null) return null; Need(value?.Type == JTokenType.Integer || value?.Type == JTokenType.Float, "StatusNumberRequired"); Need(decimal.TryParse(value.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) && d >= (temperature ? -40 : 0) && d <= (temperature ? 200 : 9007199254740991m), "StatusNumberOutOfRange"); return d; }
        private static void Integer(JToken value, long min, long max)
        {
            // JS整数经真实Jint->JsonHelper桥是CLR double/JToken.Float；按数值整性校验，不误拒合法1.0。
            var number = Number(value); Need(number.HasValue && number.Value == decimal.Truncate(number.Value) && number >= min && number <= max, "StatusIntegerRequired");
        }
        private static void Boolean(JToken value) => Need(value?.Type == JTokenType.Boolean, "StatusBooleanRequired");
        private static void Id(JToken value) => Need(Identifier.IsMatch(Text(value, 100)), "StatusIdentifierRequired");
        private static string Text(JToken value, int max) { Need(value?.Type == JTokenType.String && value.ToString().Length > 0 && value.ToString().Length <= max && !value.ToString().Any(char.IsControl), "StatusTextRequired"); return value.ToString(); }
        private static JObject Object(JToken value) { Need(value is JObject, "StatusObjectRequired"); return (JObject)value; }
        private static JArray Array(JToken value, int max) { Need(value is JArray a && a.Count <= max, "StatusArrayRequired"); return (JArray)value; }
        private static void Keys(JObject value, params string[] keys) => Need(value.Count == keys.Length && keys.All(k => value.Property(k) != null), "UnexpectedStatusProperty");
        private static void UniqueIds(JArray values) { var ids = values.Select(v => Text(Object(v)["id"], 100)).ToArray(); Need(ids.Distinct(StringComparer.Ordinal).Count() == ids.Length, "DuplicateStatusId"); }
        private static void MetricIds(JToken value, int maximum, string[] allowed) { var ids = Array(value, maximum).Select(v => Text(v, 100)).ToArray(); Need(ids.Distinct(StringComparer.Ordinal).Count() == ids.Length && ids.All(allowed.Contains), "UnregisteredStatusMetric"); }
        private static void Need(bool value, string reason) { if (!value) throw new InvalidOperationException(reason); }
    }
}
