using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading.Tasks;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>只持久化 Quartz 已观测的运行时间；配置保存继续走表单引擎的事件、日志及版本链路。</summary>
    internal static class ScheduleRuntimeTimeWriter
    {
        private const string TimeFormat = "yyyy-MM-dd HH:mm:ss";
        private const string ReadProjection = "SELECT {0}Id{1},{0}JobName{1},{0}LastTime{1},{0}NextTime{1}";
        private const string ReadConfigurationProjection = ReadProjection + ",{0}CronExpression{1}";
        private const string FromScheduleTable = " FROM {0}diy_schedule_job{1} WHERE ";
        private const string ActiveRow = "{0}Status{1}=@status AND ({0}IsDeleted{1}=0 OR {0}IsDeleted{1} IS NULL)";
        private static readonly TimedPersistenceBatch<string, CompletionObservation> CompletionWrites =
            new(8, TimeSpan.FromMilliseconds(12), PersistExecutionBatchAsync);

        internal readonly record struct CompletionObservation(string JobName, string LastTime, string ScheduledTime,
            string NextTime, string CronExpression, Func<Task<string>> ReadCurrentNextTime = null);

        internal static string ReadTime(JToken value)
        {
            if (value == null || value.Type == JTokenType.Null) return null;
            return value.Type == JTokenType.Date
                ? value.Value<DateTime>().ToString(TimeFormat, CultureInfo.InvariantCulture)
                : value.Value<string>();
        }

        // 旧字段是没有时区标记的北京时间字符串；保留该格式供存量读取和新旧节点比较。
        internal static string FormatFireTime(DateTimeOffset? time) =>
            time?.ToOffset(TimeSpan.FromHours(8)).ToString(TimeFormat, CultureInfo.InvariantCulture) ?? "";

        internal static bool HasChanged(JObject observed, string lastTime, string nextTime)
        {
            return !string.Equals(ReadTime(observed["LastTime"]) ?? "", PreserveLastExecution(observed, lastTime), StringComparison.Ordinal)
                || nextTime != null && !string.Equals(ReadTime(observed["NextTime"]) ?? "", nextTime, StringComparison.Ordinal);
        }

        // 新建触发器暂时无 PreviousFireTime。周期校对也不能把已记下的手动执行或延迟执行
        // 覆盖成更早的计划时刻。只比较已知格式的历史值，允许修复未知旧值。
        internal static string PreserveLastExecution(JObject observed, string quartzLastTime)
            => LatestExecutionTime(ReadTime(observed["LastTime"]), quartzLastTime);

        internal static string LatestExecutionTime(string persisted, string quartzLastTime)
        {
            if (string.IsNullOrWhiteSpace(quartzLastTime)) return persisted ?? "";
            if (IsCanonicalTime(persisted) && IsCanonicalTime(quartzLastTime)
                && string.CompareOrdinal(persisted, quartzLastTime) > 0) return persisted;
            return quartzLastTime;
        }

        private static bool IsCanonicalTime(string value) => DateTime.TryParseExact(value, TimeFormat,
            CultureInfo.InvariantCulture, DateTimeStyles.None, out _);

        internal static async Task<JObject[]> ReadActiveAsync(string osClient)
        {
            // 定时校对只关心四个物理列，不需要表单元数据、权限缓存、用户 V8 或从库。
            var query = PrimaryDatabase(osClient).FromSql(ReadConfigurationProjection + FromScheduleTable + ActiveRow)
                .AddInParameter("status", "正常");
            query.SetCommandTimeout(5);
            return (await query.ToArrayAsync().ConfigureAwait(false))
                .Select(row => JObject.FromObject((object)row)).ToArray();
        }

        internal static async Task<JObject> ReadCompletedJobAsync(string osClient, string jobName)
        {
            var query = QueryJobsByName(PrimaryDatabase(osClient), ReadConfigurationProjection, [jobName], " AND " + ActiveRow);
            query.AddInParameter("status", "正常");
            // 历史库可能没有应用声明的唯一索引；同名多行时不任选一行写回。
            var rows = await query.ToArrayAsync().ConfigureAwait(false);
            return rows.Length == 1 ? JObject.FromObject((object)rows[0]) : null;
        }

        internal static async Task RecordRegularCompletionAsync(string osClient, CompletionObservation observation)
        {
            // 未被合批容量接纳才直接写；已尝试的批次交给周期校对，避免故障时放大流量。
            var confirmation = CompletionWrites.TryWriteAsync(osClient, observation)
                ?? PersistExecutionBatchAsync(osClient, [observation]);
            await confirmation.ConfigureAwait(false);
        }

        internal static Task RecordRegularCompletionAsync(string osClient, string jobName, string lastTime,
            string scheduledTime, string nextTime, string cronExpression) =>
            RecordRegularCompletionAsync(osClient, new CompletionObservation(jobName, lastTime, scheduledTime, nextTime, cronExpression));

        private static async Task<bool> PersistExecutionBatchAsync(string osClient, IReadOnlyList<CompletionObservation> batch)
        {
            // 同租户短窗口聚合读取。无需修改 Quartz 任务数据，主库不变时仍以两列 CAS 写回。
            var database = PrimaryDatabase(osClient);
            var names = batch.Select(item => item.JobName).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
            var query = QueryJobsByName(database, ReadConfigurationProjection, names, " AND " + ActiveRow);
            query.AddInParameter("status", "正常");
            var rows = (await query.ToArrayAsync().ConfigureAwait(false))
                .Select(row => JObject.FromObject((object)row))
                .GroupBy(row => row.Value<string>("JobName"), StringComparer.OrdinalIgnoreCase)
                .Where(group => group.Key != null && group.Count() == 1)
                .ToDictionary(group => group.Key, group => group.Single(), StringComparer.OrdinalIgnoreCase);
            var latest = batch.GroupBy(item => item.JobName, StringComparer.OrdinalIgnoreCase)
                .Select(group => group.MaxBy(item => item.LastTime, StringComparer.Ordinal));
            // 同批最多八个工作项。单条失败交给周期校对，其它任务仍可并行保存。
            await Task.WhenAll(latest.Select(item => PersistExecutionAsync(database, item, rows))).ConfigureAwait(false);
            return true;
        }

        private static async Task PersistExecutionAsync(DbSession database, CompletionObservation item,
            IReadOnlyDictionary<string, JObject> rows)
        {
            if (!rows.TryGetValue(item.JobName, out var row)) return;
            var nextTime = ObservedNextTime(row, item.ScheduledTime, item.NextTime, item.CronExpression);
            if (nextTime == null && item.ReadCurrentNextTime != null)
            {
                // 无快照、改时区/周期或并发推进时只读同名当前 Cron。此动作不改变触发器；
                // 若 Quartz 不可读，仍可写实测执行时间，保留计划供校对。
                try { nextTime = await item.ReadCurrentNextTime().ConfigureAwait(false); }
                catch (Exception) { }
            }
            try
            {
                if (HasChanged(row, item.LastTime, nextTime))
                    await WriteAsync(database, row, item.LastTime, nextTime).ConfigureAwait(false);
            }
            catch (Exception) { /* 不扩大调度失败，等待原周期校对。 */ }
        }

        internal static string ObservedNextTime(JObject row, string scheduledTime, string nextTime, string cronExpression) =>
            !string.IsNullOrEmpty(scheduledTime) && scheduledTime == ReadTime(row["NextTime"])
            && string.Equals(cronExpression, row.Value<string>("CronExpression"), StringComparison.Ordinal)
                ? nextTime : null;

        internal static async Task<IReadOnlyDictionary<string, string>> ReadLastExecutionsAsync(
            string osClient, IReadOnlyList<string> jobNames)
        {
            var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (jobNames.Count == 0) return result;
            // 诊断仅为当前返回页合并已持久化的手动执行时间，按有界 IN 一次读取。
            // 测试或未配置调度数据源时继续显示 Quartz 可用部分。
            if (!OsClientExtend.TryResolveUniqueLoadedClient(osClient, out _, out var client, out _)
                || client?.Db == null || !string.Equals(client.OsClient, osClient, StringComparison.OrdinalIgnoreCase))
                return result;
            foreach (var chunk in jobNames.Chunk(100))
            {
                var query = QueryJobsByName(client.Db, "SELECT {0}JobName{1},{0}LastTime{1}", chunk,
                    " AND ({0}IsDeleted{1}=0 OR {0}IsDeleted{1} IS NULL)");
                foreach (object row in await query.ToArrayAsync().ConfigureAwait(false))
                {
                    var projection = JObject.FromObject(row);
                    var name = projection.Value<string>("JobName");
                    var time = ReadTime(projection["LastTime"]);
                    if (!string.IsNullOrWhiteSpace(name) && !string.IsNullOrWhiteSpace(time))
                        result.TryAdd(name, time);
                }
            }
            return result;
        }

        private static SqlSection QueryJobsByName(DbSession database, string select, IReadOnlyList<string> names, string where)
        {
            var markers = string.Join(",", Enumerable.Range(0, names.Count).Select(index => "@job" + index));
            var query = database.FromSql(select + FromScheduleTable + "{0}JobName{1} IN (" + markers + ")" + where);
            for (var index = 0; index < names.Count; index++)
                query.AddInParameter("job" + index, names[index]);
            query.SetCommandTimeout(5);
            return query;
        }

        internal static Task<int> WriteAsync(string osClient, JObject observed, string lastTime, string nextTime) =>
            WriteAsync(PrimaryDatabase(osClient), observed, lastTime, nextTime);

        private static DbSession PrimaryDatabase(string osClient)
        {
            if (string.IsNullOrWhiteSpace(osClient)) throw new ArgumentException("运行状态写回必须指定租户。", nameof(osClient));
            // 查询与写回必须解析同一租户的主库，禁止默认租户回退、扩展库或从库写入。
            if (!OsClientExtend.TryResolveUniqueLoadedClient(osClient, out _, out var client, out _)
                || client?.Db == null || !string.Equals(client.OsClient, osClient, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("定时任务租户主库不可用。");
            return client.Db;
        }

        internal static async Task<int> WriteAsync(DbSession database, JObject observed, string lastTime, string nextTime)
        {
            if (database == null) throw new ArgumentNullException(nameof(database));
            if (observed == null || string.IsNullOrWhiteSpace(observed["Id"]?.Value<string>()))
                throw new ArgumentException("运行状态写回必须指定已读取的任务行。", nameof(observed));
            if (!HasChanged(observed, lastTime, nextTime)) return 0;
            lastTime = PreserveLastExecution(observed, lastTime);

            // 每分钟的运行态投影不是配置修改。通用 UptFormData 会无条件生成完整版本，
            // 并在每次写入前扫描历史版本号；此处只允许固定表、固定两列的参数化更新。
            // 原时间、任务名、状态与软删除条件组成 CAS：并行节点、暂停、重命名或删除后
            // 的陈旧观测不能覆盖新状态。0 行表示已变化/无需写入，不重放配置或业务执行。
            var sql = @"UPDATE {0}diy_schedule_job{1}
SET {0}LastTime{1}=@lastTime,{0}NextTime{1}=@nextTime
WHERE {0}Id{1}=@id AND {0}JobName{1}=@jobName AND " + ActiveRow + @"
AND ({0}LastTime{1}=@oldLastTime OR ({0}LastTime{1} IS NULL AND @oldLastTime IS NULL))
AND ({0}NextTime{1}=@oldNextTime OR ({0}NextTime{1} IS NULL AND @oldNextTime IS NULL))";
            var cron = observed["CronExpression"];
            if (cron != null)
                sql += "\nAND ({0}CronExpression{1}=@oldCron OR ({0}CronExpression{1} IS NULL AND @oldCron IS NULL))";
            var query = database.FromSql(sql)
                .AddInParameter("lastTime", lastTime ?? "")
                // null 代表未观测到计划（例如手动执行），空字符串代表已经确认周期结束。
                .AddInParameter("nextTime", (object)(nextTime ?? ReadTime(observed["NextTime"])) ?? DBNull.Value)
                .AddInParameter("id", observed["Id"].Value<string>())
                .AddInParameter("jobName", observed["JobName"]?.Value<string>())
                .AddInParameter("status", "正常")
                .AddInParameter("oldLastTime", (object)ReadTime(observed["LastTime"]) ?? DBNull.Value)
                .AddInParameter("oldNextTime", (object)ReadTime(observed["NextTime"]) ?? DBNull.Value);
            if (cron != null) query.AddInParameter("oldCron", (object)cron.Value<string>() ?? DBNull.Value);
            query.SetCommandTimeout(5);
            return await query.ExecuteNonQueryAsync().ConfigureAwait(false);
        }
    }
}
