using System;
using System.Threading.Tasks;
using System.Text.RegularExpressions;
using Dos.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>运行日志必须等待 MongoDB 确认写入，不能把异步队列接收当成持久化成功。</summary>
    public static class OperationalLogStorage
    {
        private static readonly Regex SensitiveAssignment = new Regex(
            @"(?i)(?:password|pwd|token|authorization|cookie|api[-_]?key|access[-_]?key(?:id|secret)?|secret|smscode|smscaptcha|captchavalue|logincode|encodingaeskey|connectionstring)[\\""'\s]*[:=]",
            RegexOptions.Compiled | RegexOptions.CultureInvariant,
            TimeSpan.FromMilliseconds(100));
        private static readonly Regex SensitiveKey = new Regex(
            @"(?i)(password|pwd|token|authorization|cookie|api[-_]?key|access[-_]?key|secret|smscode|smscaptcha|captchavalue|logincode|encodingaeskey|connectionstring)",
            RegexOptions.Compiled | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));

        public static string SanitizeContent(string value)
        {
            if (string.IsNullOrEmpty(value)) return value;
            var bounded = value.Length <= 16384 ? value : value.Substring(0, 16384) + "…";
            try { return SanitizeValue(bounded, 0); }
            catch (RegexMatchTimeoutException) { return "日志内容因脱敏超时已隐藏。"; }
        }

        private static string SanitizeValue(string value, int depth)
        {
            if (depth < 5)
            {
                try
                {
                    var token = JToken.Parse(value);
                    RedactToken(token, depth + 1);
                    return token.ToString(Formatting.None);
                }
                catch (JsonException) { /* 非 JSON 日志仍必须失败关闭。 */ }
            }
            // 格式损坏、被截断或多层转义的片段不能用“到首个空格”为止的正则保留残余秘密。
            return SensitiveAssignment.IsMatch(value) ? "[含敏感赋值的日志片段已隐藏]" : value;
        }

        private static void RedactToken(JToken token, int depth)
        {
            if (token is JObject obj)
            {
                foreach (var property in obj.Properties())
                    if (SensitiveKey.IsMatch(property.Name)) property.Value = "***";
                    else RedactToken(property.Value, depth);
            }
            else if (token is JArray array)
                foreach (var item in array) RedactToken(item, depth);
            else if (token is JValue { Type: JTokenType.String } scalar && scalar.Value is string text)
                scalar.Value = SanitizeValue(text, depth);
        }

        public static async Task<bool> WriteAsync(SysLogParam log, Func<Task<DosResult>> writeMySql)
        {
            if (log == null || string.IsNullOrWhiteSpace(log.OsClient) || writeMySql == null) return false;
            if (string.IsNullOrWhiteSpace(log.EventId)) log.EventId = Guid.NewGuid().ToString("N");
            if (!log.OccurredAt.HasValue) log.OccurredAt = DateTime.Now;
            try
            {
                // AddSysLog only enqueues in a Web host. AddSysLogs performs an acknowledged,
                // idempotent MongoDB upsert and returns the actual persistence outcome.
                var mongo = MicroiEngine.TryGetService<IMongoDB>();
                var stored = mongo == null ? null : await mongo.AddSysLogs(new[] { log }).ConfigureAwait(false);
                if (stored?.Code == 1) return true;
            }
            catch { /* MongoDB is unavailable; try the tenant's relational log table. */ }

            try
            {
                var fallback = await writeMySql().ConfigureAwait(false);
                return fallback?.Code == 1;
            }
            catch { return false; }
        }
    }
}
