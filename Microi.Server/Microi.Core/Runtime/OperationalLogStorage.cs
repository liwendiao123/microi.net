using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Text.RegularExpressions;
using Dos.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using System.IO;

namespace Microi.net
{
    /// <summary>运行日志必须等待 MongoDB 确认写入，不能把异步队列接收当成持久化成功。</summary>
    public static class OperationalLogStorage
    {
        private const int MaximumInputLength = 16384;
        private const int MaximumJsonDepth = 32;
        private const int MaximumEncodedJsonDepth = 5;
        private const string SensitiveKeyPattern = @"password|pwd|token|authorization|cookie|api[-_]?key|api[-_]?v3[-_]?key|access[-_]?key(?:id|secret)?|secret|private[-_]?key(?:[-_]?pem)?|upload[-_]?proof|jwt|smscode|smscaptcha|captchavalue|logincode|encodingaeskey|connectionstring";
        private static readonly Regex SensitiveAssignment = new Regex(
            @"(?i)(?:" + SensitiveKeyPattern + @")[\\""'\s]*[:=]",
            RegexOptions.Compiled | RegexOptions.CultureInvariant,
            TimeSpan.FromMilliseconds(100));
        private static readonly Regex SensitiveKey = new Regex(
            @"(?i)(?:" + SensitiveKeyPattern + @")",
            RegexOptions.Compiled | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));
        private static readonly Regex CredentialMaterial = new Regex(
            @"-----BEGIN[ A-Z0-9-]{0,80}PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+/=-]{8,}|(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])",
            RegexOptions.Compiled | RegexOptions.CultureInvariant | RegexOptions.IgnoreCase, TimeSpan.FromMilliseconds(100));
        private static readonly Regex SignedPrivateAccess = new Regex(
            @"[?&](?:X-Amz-(?:Credential|Signature|Security-Token)|X-Oss-(?:Credential|Signature|Security-Token)|OSSAccessKeyId|Signature)=|/api/HDFS/OpenPrivateFile\?(?:[^#\s]*&)?t=",
            RegexOptions.Compiled | RegexOptions.CultureInvariant | RegexOptions.IgnoreCase, TimeSpan.FromMilliseconds(100));
        private readonly record struct ScheduleLogPartition(IMongoDB Store, string Tenant, int Month);
        private static readonly TimedPersistenceBatch<ScheduleLogPartition, SysLogParam> ScheduleLogs =
            new(64, TimeSpan.FromMilliseconds(18), (partition, logs) => WriteMongoAsync(partition.Store, logs));

        public static string SanitizeContent(string value) => SanitizeContent(value, MaximumInputLength);

        /// <summary>先完整脱敏再有界输出；超长、畸形或过深内容只保留安全长度统计，绝不输出半截秘密。</summary>
        public static string SanitizeContent(string value, int maximumOutputLength)
        {
            if (string.IsNullOrEmpty(value)) return value;
            if (value.Length > MaximumInputLength) return Suppressed("InputTooLong", value.Length);
            try
            {
                var safe = SanitizeValue(value, 0);
                return safe.Length <= Math.Max(256, maximumOutputLength) ? safe : Suppressed("OutputTooLong", value.Length);
            }
            catch (RegexMatchTimeoutException) { return Suppressed("SanitizeTimeout", value.Length); }
            catch (JsonException) { return Suppressed("InvalidOrDeepJson", value.Length); }
            catch (InvalidOperationException) { return Suppressed("EncodedJsonTooDeep", value.Length); }
        }

        private static string Suppressed(string reason, int inputLength) => new JObject
        {
            ["LogContentSuppressed"] = true, ["Reason"] = reason, ["InputLength"] = inputLength
        }.ToString(Formatting.None);

        private static string SanitizeValue(string value, int depth)
        {
            // 仅精确接受系统既有的三个无变量脱敏常量；跨TS/MCP/队列重复脱敏时保持幂等。
            // 不按前缀或包含关系放行，追加任何内容仍执行原JSON/凭据失败关闭规则。
            if (value == "[敏感凭据内容已隐藏]" || value == "[含敏感赋值的日志片段已隐藏]"
                || value == "[敏感凭据或临时访问地址已隐藏]") return value;
            var trimmed = value.TrimStart();
            var jsonLike = trimmed.StartsWith("{", StringComparison.Ordinal)
                || trimmed.StartsWith("[", StringComparison.Ordinal) || trimmed.StartsWith("\"", StringComparison.Ordinal);
            if (jsonLike)
            {
                if (depth >= MaximumEncodedJsonDepth) throw new InvalidOperationException("EncodedJsonTooDeep");
                using var text = new StringReader(value);
                using var reader = new JsonTextReader(text) { MaxDepth = MaximumJsonDepth, DateParseHandling = DateParseHandling.None };
                var token = JToken.ReadFrom(reader);
                if (reader.Read()) throw new JsonReaderException("TrailingJsonContent");
                RedactToken(token, depth + 1);
                return token.ToString(Formatting.None);
            }
            // 自由文本可能本身就是PEM/Bearer/JWT；在JSON投影之后检查标量，保留外层非敏感业务标识。
            // 临时私有媒体URL也是bearer凭据；只识别签名查询及固定私有文件路由的t，不删除普通URL。
            if (CredentialMaterial.IsMatch(value) || SignedPrivateAccess.IsMatch(value)) return "[敏感凭据内容已隐藏]";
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
            if (!PrepareLog(log, writeMySql)) return false;
            if (await WriteMongoAsync(FindMongo(), new[] { log }).ConfigureAwait(false))
                return true;
            return await WriteRelationalAsync(writeMySql).ConfigureAwait(false);
        }

        internal static async Task<bool> WriteScheduleAsync(SysLogParam log, Func<Task<DosResult>> writeMySql)
        {
            if (!PrepareLog(log, writeMySql)) return false;
            var mongo = FindMongo();
            if (mongo != null)
            {
                var time = log.OccurredAt.Value;
                // AddSysLogs 以租户与月份返回确认。保持写入分区一致，避免某租户失败导致其它租户进入关系库兜底。
                var key = new ScheduleLogPartition(mongo, log.OsClient.ToLowerInvariant(), time.Year * 100 + time.Month);
                var receipt = ScheduleLogs.TryWriteAsync(key, log) ?? WriteMongoAsync(mongo, new[] { log });
                if (await receipt.ConfigureAwait(false)) return true;
            }
            return await WriteRelationalAsync(writeMySql).ConfigureAwait(false);
        }

        private static bool PrepareLog(SysLogParam log, Func<Task<DosResult>> writeMySql)
        {
            if (log == null || string.IsNullOrWhiteSpace(log.OsClient) || writeMySql == null) return false;
            if (string.IsNullOrWhiteSpace(log.EventId)) log.EventId = Guid.NewGuid().ToString("N");
            if (!log.OccurredAt.HasValue) log.OccurredAt = DateTime.Now;
            return true;
        }

        private static IMongoDB FindMongo()
        {
            try { return MicroiEngine.TryGetService<IMongoDB>(); }
            catch { return null; } // 依赖创建失败时仍尝试原关系库。
        }

        private static async Task<bool> WriteMongoAsync(IMongoDB mongo, IReadOnlyCollection<SysLogParam> logs)
        {
            try
            {
                // 使用已确认的 EventId 幂等写入，不能以宿主接收异步日志的回执代替存储确认。
                var stored = mongo == null ? null : await mongo.AddSysLogs(logs).ConfigureAwait(false);
                return stored?.Code == 1;
            }
            catch { return false; }
        }

        private static async Task<bool> WriteRelationalAsync(Func<Task<DosResult>> writeMySql)
        {
            try
            {
                var fallback = await writeMySql().ConfigureAwait(false);
                return fallback?.Code == 1;
            }
            catch { return false; }
        }
    }
}
