using System;
using System.Collections.Generic;
using System.Linq;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>
    /// 老备份的 COMPACT/REDUNDANT 行会内联每个 TEXT 的 768 字节前缀；覆盖应用数据
    /// 无法解除 8126 字节限制。只变更平台表的物理行格式，保留列定义、索引及数据。
    /// </summary>
    internal static class RuntimeTableStorageFormat
    {
        private static readonly HashSet<string> Tables = new HashSet<string>(
            RuntimeColumnNullability.StartupTables, StringComparer.OrdinalIgnoreCase);

        private static List<string> ReadLegacyTables(OsClientSecret client)
        {
            if (client?.Db == null) throw new InvalidOperationException("行格式检查缺少租户数据库。");
            if (client.Db.Db.DbProvider.DatabaseType != DatabaseType.MySql) return new List<string>();
            return client.Db.FromSql(@"SELECT TABLE_NAME AS TableName FROM information_schema.TABLES
                WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'
                AND ENGINE='InnoDB' AND UPPER(ROW_FORMAT) IN ('COMPACT','REDUNDANT')")
                .ToList<dynamic>()
                .Select(row => JObject.FromObject((object)row)["TableName"]?.ToString())
                .Where(name => name != null && Tables.Contains(name)).ToList();
        }

        internal static bool Ready(OsClientSecret client) => ReadLegacyTables(client).Count == 0;

        internal static int EnsureUnderLease(OsClientSecret client)
        {
            UpgradeExecutionLeaseContext.ThrowIfLost();
            var tables = ReadLegacyTables(client);
            foreach (var table in tables)
            {
                UpgradeExecutionLeaseContext.ConfirmOwnership();
                // Table names can only originate from the fixed platform allowlist.
                if (!Tables.Contains(table)) throw new InvalidOperationException("未授权的行格式变更。");
                client.Db.FromSql("ALTER TABLE `" + table.Replace("`", "``") + "` ROW_FORMAT=DYNAMIC")
                    .ExecuteNonQuery();
                UpgradeProgress.WriteLine($"Microi：【自动升级状态】【{client.OsClient}】【平台表行格式】{table}：已转换为 DYNAMIC，保留列、索引和业务数据。");
            }
            UpgradeExecutionLeaseContext.ThrowIfLost();
            if (!Ready(client)) throw new InvalidOperationException("平台表 DYNAMIC 行格式强回读失败。");
            return tables.Count;
        }
    }
}
