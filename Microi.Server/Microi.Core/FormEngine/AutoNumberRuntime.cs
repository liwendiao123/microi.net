using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Dos.ORM;
using Newtonsoft.Json;

namespace Microi.net
{
    internal sealed class AutoNumberConfigurationException : InvalidOperationException
    {
        internal AutoNumberConfigurationException() : base("自动编号包含前缀或补零位数，数值字段无法原样保存；请将字段类型调整为 varchar 后再试。") { }
    }
    internal sealed class AutoNumberReservation
    {
        public long Number { get; set; }
        public DateTime LeaseUntilUtc { get; set; }
    }

    internal static class AutoNumberRuntime
    {
        // 安装事务内可能已经写入下一张单据的编号。只允许服务端导入器保留原号，
        // 不从 HTTP、包内控制字段或调用者自报的接口名获取授权。后续仍校验字段唯一性。
        internal static string PackageNumber(string tenant, bool trusted, bool inTransaction, object value)
        {
            var context = V8TenantContext.Current;
            if (!trusted || !inTransaction || context == null
                || !string.Equals(context.ApiEngineKey, "import-microi-store-package", StringComparison.OrdinalIgnoreCase)
                || !string.Equals(context.OsClient, tenant, StringComparison.OrdinalIgnoreCase))
                return null;
            var original = Convert.ToString(value, CultureInfo.InvariantCulture);
            return string.IsNullOrWhiteSpace(original) ? null : original;
        }

        // 租约仅标记需要核查的未完成事务，过期不能证明事务已回滚。
        // 不设置 Redis TTL，避免仍活跃或结果未知的事务编号被自动复用。
        internal static readonly TimeSpan ReservationLease = TimeSpan.FromMinutes(30);

        internal static string ContextKey(string osClient, string table, string field)
        {
            // 同一物理列共享所有未完成预留，不能因规则、前缀或分组配置改变而隔离。
            // 对标识做保守大小写折叠；分组值的比较仍由数据库负责，避免误判 collation。
            var bytes = Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(new object[]
                { (table ?? "").ToUpperInvariant(), (field ?? "").ToUpperInvariant() }));
            using var sha = SHA256.Create();
            return "Microi:" + (osClient ?? "").ToUpperInvariant() + ":AutoNumber:Pending:v2:" + BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
        }

        internal static long Reserve(IMicroiCache cache, string key, Func<long> readDatabaseFactor, DbTrans transaction, DateTime utcNow, Func<long, bool> occupied = null)
        {
            if (transaction == null) throw new ArgumentNullException(nameof(transaction));
            if (readDatabaseFactor == null) throw new ArgumentNullException(nameof(readDatabaseFactor));
            var pending = cache.HashGetAllValues<AutoNumberReservation>(key) ?? new List<AutoNumberReservation>();
            if (pending.Any(item => item == null || item.Number <= 0 || item.LeaseUntilUtc <= utcNow))
                throw new InvalidOperationException("自动编号存在结果未确认的事务预留，请等待事务完成或由管理员核查；不会自动复用该编号。");
            // 先拍下预留，再读主库：外层事务可能在表锁之外提交并删除自己的预留。
            // 若反过来，旧 DB 因子与已删除的预留会同时漏掉刚提交的编号。
            var databaseFactor = readDatabaseFactor();
            var next = NextAvailable(Math.Max(Math.Max(0, databaseFactor), pending.Select(item => item.Number).DefaultIfEmpty(0).Max()), occupied);
            var id = Guid.NewGuid().ToString("N");
            transaction.RegisterAfterCompletion(outcome =>
            {
                if (outcome != DbTransactionCompletion.Unknown) cache.HashDelete(key, id);
            });
            if (!cache.HashSet(key, id, new AutoNumberReservation { Number = next, LeaseUntilUtc = utcNow.Add(ReservationLease) }))
                throw new InvalidOperationException("自动编号事务预留未成功，已停止保存。");
            return next;
        }

        internal static long NextAvailable(long factor, Func<long, bool> occupied = null)
        {
            var next = checked(Math.Max(0, factor) + 1);
            for (var attempts = 0; occupied?.Invoke(next) == true; attempts++)
            {
                if (attempts >= 63) throw new InvalidOperationException("自动编号候选连续冲突，请检查记录数量规则或改用最大值规则；未复用已有编号。");
                next = checked(next + 1);
            }
            return next;
        }

        internal static string Format(string prefix, long number, int? length)
        {
            var digits = Math.Max(1, Math.Min(200, length ?? 1));
            return (prefix ?? "") + number.ToString(CultureInfo.InvariantCulture).PadLeft(digits, '0');
        }

        internal static void ValidateStorageType(string type, string prefix, int? length)
        {
            var name = (type ?? "").Trim().ToLowerInvariant();
            var numeric = new[] { "int", "bigint", "smallint", "tinyint", "decimal", "numeric", "number", "float", "double" }
                .Any(value => name == value || name.StartsWith(value + "(", StringComparison.Ordinal));
            if (numeric && (!string.IsNullOrEmpty(prefix) || (length ?? 1) > 1)) throw new AutoNumberConfigurationException();
        }
    }
}
