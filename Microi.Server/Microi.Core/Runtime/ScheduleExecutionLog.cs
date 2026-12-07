using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>任务日志优先确认写入 MongoDB，失败时写入租户关系库。</summary>
    public static class ScheduleExecutionLog
    {
        public const string TargetType = "ScheduledJob";
        private const int MaximumResultCharacters = 16384;

        // MongoDB 的 BSON Date 存的是 UTC 时间点；兼容旧版日志接口丢掉了时区的 UTC 游标。
        internal static DateTime AsMongoUtc(DateTime time) => time.Kind == DateTimeKind.Unspecified
            ? DateTime.SpecifyKind(time, DateTimeKind.Utc)
            : time.ToUniversalTime();

        // 使用含偏移的文本保留 BSON 毫秒；空格使旧 HTTP JSON 绑定不会将游标自动转换成 JValue 日期。
        internal static string FormatMongoCursor(DateTime time) =>
            AsMongoUtc(time).ToString("yyyy-MM-dd HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

        public static bool? Success(object result)
        {
            try
            {
                // 读取标准回包的 Code 无需复制整份业务数据。其它返回形状继续按无业务状态记录。
                if (result is JObject json)
                    return json.TryGetValue("Code", out var token) ? token.ToString() == "1" : (bool?)null;
                var code = result switch
                {
                    IDictionary<string, object> values when values.TryGetValue("Code", out var value) => value,
                    _ => result?.GetType().GetProperty("Code", BindingFlags.Public | BindingFlags.Instance)?.GetValue(result)
                };
                return code == null ? (bool?)null : Convert.ToString(code, CultureInfo.InvariantCulture) == "1";
            }
            catch { return null; }
        }

        private static string FormatContent(object result)
        {
            if (result is string text) return OperationalLogStorage.SanitizeContent(text);
            using var buffer = new ResultWriter();
            try
            {
                // 保留正常大小的历史日志格式。序列化超限立即退出，不遍历剩余数据，也不保存未脱敏片段。
                using var writer = new ResultJsonWriter(buffer);
                JsonSerializer.CreateDefault().Serialize(writer, result);
                return OperationalLogStorage.SanitizeContent(buffer.ToString());
            }
            catch (Exception error) when (buffer.LimitExceeded || error is ResultLimitException)
            {
                return "{\"LogContentSuppressed\":true,\"Reason\":\"ResultBudgetExceeded\"}";
            }
            catch
            {
                // 即使第三方返回对象无法序列化，任务状态和执行耗时仍应有持久回执。
                return "{\"LogContentSuppressed\":true,\"Reason\":\"ResultSerializationFailed\"}";
            }
        }

        private sealed class ResultLimitException : Exception { }

        private sealed class ResultJsonWriter : JsonTextWriter
        {
            internal ResultJsonWriter(TextWriter writer) : base(writer) => AutoCompleteOnClose = false;

            public override void WriteStartObject()
            {
                CheckDepth();
                base.WriteStartObject();
            }

            public override void WriteStartArray()
            {
                CheckDepth();
                base.WriteStartArray();
            }

            private void CheckDepth()
            {
                // 与脱敏解析器的深度上限保持一致，避免深层回包先耗尽序列化栈。
                if (Top >= 32) throw new ResultLimitException();
            }
        }

        private sealed class ResultWriter : StringWriter
        {
            internal ResultWriter() : base(new StringBuilder(), CultureInfo.InvariantCulture) { }
            internal bool LimitExceeded { get; private set; }

            private void Check(int count)
            {
                if (count > MaximumResultCharacters - GetStringBuilder().Length)
                {
                    LimitExceeded = true;
                    throw new ResultLimitException();
                }
            }

            public override void Write(char value)
            {
                Check(1);
                base.Write(value);
            }

            public override void Write(string value)
            {
                Check(value?.Length ?? 0);
                base.Write(value);
            }

            public override void Write(char[] buffer, int index, int count)
            {
                Check(count);
                base.Write(buffer, index, count);
            }

            public override void Write(ReadOnlySpan<char> buffer)
            {
                Check(buffer.Length);
                base.Write(buffer);
            }
        }

        // 日志存储双失败时的节点告警，仅后端运维使用。时钟窗口固定，不按任务名增加常驻缓存。
        private static long _nextStorageWarning;
        private static void WarnUnavailable()
        {
            var now = DateTime.UtcNow.Ticks;
            var next = Volatile.Read(ref _nextStorageWarning);
            if (now >= next && Interlocked.CompareExchange(
                ref _nextStorageWarning, now + TimeSpan.TicksPerMinute, next) == next)
                Console.Error.WriteLine("Microi：任务日志写入 MongoDB 与关系库均失败，请检查日志存储。");
        }

        public static async Task<bool> WriteAsync(string tenant, string jobName, string eventId, string action,
            object result, bool? success, double durationMs, DateTime occurredAt)
        {
            try
            {
                var content = FormatContent(result);
                var duration = Math.Max(0, durationMs);
                var saved = await OperationalLogStorage.WriteScheduleAsync(new SysLogParam
                {
                    OsClient = tenant, EventId = eventId, OccurredAt = occurredAt,
                    Category = "JobExecution", Type = "Job", Source = "Quartz",
                    TargetType = TargetType, TargetId = jobName, Action = action,
                    Title = jobName, Content = content, Success = success,
                    Level = success == false ? 2 : 1, DurationMs = duration
                }, () => MicroiEngine.FormEngine.AddFormDataAsync("diy_schedule_job_log", new
                {
                    OsClient = tenant, Id = eventId, JobName = jobName, Message = content,
                    CreateTime = occurredAt, LogTime = occurredAt.ToString("yyyy-MM-dd HH:mm:ss"),
                    Status = success == false ? 0 : success == true ? 1 : 2,
                    Duration = (int)Math.Min(int.MaxValue, duration), IsDeleted = 0
                })).ConfigureAwait(false);
                if (!saved) WarnUnavailable();
                return saved;
            }
            catch
            {
                // 日志故障不能改变任务业务结果。
                return false;
            }
        }
    }
}
