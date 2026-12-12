using System;
using System.Data;
using System.Globalization;
using System.Threading;
using Dos.ORM;

namespace Microi.net
{
    internal static class BackgroundTaskBinlogHealth
    {
        private static readonly ProbeWindow Window = new ProbeWindow();
        private const long WarningBytes = 64L * 1024 * 1024 * 1024;

        internal static void Schedule(OsClientSecret client, string osClient)
        {
            try
            {
                var session = client?.Db;
                if (session?.Db?.DbProvider?.DatabaseType != DatabaseType.MySql
                    || !CanInspect(osClient, client.OsClient, OsClientDefault.OsClient)
                    || !Window.TryEnter(Environment.TickCount64)) return;
                ThreadPool.UnsafeQueueUserWorkItem(static work =>
                {
                    Inspect(() => Convert.ToInt32(
                            work.Session.FromSql("SELECT @@GLOBAL.log_bin").SetCommandTimeout(3).ToScalar(),
                            CultureInfo.InvariantCulture) == 1,
                        () => work.Session.FromSql("SHOW BINARY LOGS").SetCommandTimeout(3).ToDataReader(),
                        (action, title, detail) => MicroiEngine.QueueSystemLog(
                            work.Owner, "BackgroundTask", action, title, detail, 2, false));
                }, (Session: session, Owner: osClient), preferLocal: false);
            }
            catch { }
        }

        internal static bool CanInspect(string tenant, string connectionOwner, string configuredOwner)
            => !string.IsNullOrWhiteSpace(tenant)
               && string.Equals(tenant, connectionOwner, StringComparison.OrdinalIgnoreCase)
               && string.Equals(tenant, configuredOwner, StringComparison.OrdinalIgnoreCase);

        internal static void Inspect(Func<bool> enabled, Func<IDataReader> open, Action<string, string, string> report)
        {
            string action;
            string title;
            string detail;
            try
            {
                if (!enabled()) return;
                long total = 0;
                int count = 0;
                using (var reader = open())
                {
                    int sizeColumn = reader.GetOrdinal("File_size");
                    while (reader.Read())
                    {
                        var bytes = Convert.ToInt64(reader.GetValue(sizeColumn), CultureInfo.InvariantCulture);
                        if (bytes < 0) throw new InvalidOperationException();
                        total = checked(total + bytes);
                        count++;
                    }
                }
                if (total < WarningBytes) return;
                var gib = (total / 1073741824m).ToString("0.00", CultureInfo.InvariantCulture);
                action = "BinlogSizeWarning";
                title = "MySQL 实例二进制日志已达容量提醒线";
                detail = $"实例共 {count} 个日志文件，合计 {gib} GiB。请核对可用空间、备份、复制消费位点和过期策略。"
                    + "旧日志仍按数据库自身的保留策略处理。";
            }
            catch
            {
                action = "BinlogInspectionUnavailable";
                title = "无法读取 MySQL 实例二进制日志统计";
                detail = "请检查当前连接的读取权限。后台任务继续运行。";
            }
            try { report(action, title, detail); }
            catch { }
        }

        internal sealed class ProbeWindow
        {
            private long next;

            internal bool TryEnter(long now)
            {
                var expected = Volatile.Read(ref next);
                return now >= expected
                    && Interlocked.CompareExchange(ref next, now + 3_600_000, expected) == expected;
            }
        }
    }
}
