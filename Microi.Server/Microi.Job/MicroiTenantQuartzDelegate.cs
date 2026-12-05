using System;
using System.Collections;
using System.Collections.Generic;
using System.Data;
using System.Data.Common;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Quartz.Impl.AdoJobStore;

namespace Microi.net
{
    internal interface IMicroiLegacyQuartzOwners
    {
        Task<Dictionary<string, string>> ReadLegacyOwners(
            ConnectionAndTransactionHolder connection, string schedulerName, CancellationToken cancellationToken);
    }

    /// <summary>
    /// 在数据库抢占前限定节点已加载的租户，避免不同网络/租户集合的节点共享
    /// Quartz 库时抢走无法执行的任务。不得等执行后再 Veto，否则 Cron 已经前移。
    /// </summary>
    internal static class MicroiTenantQuartzFilter
    {
        internal const string LegacyOwnerQuery =
            "SELECT JOB_NAME, JOB_DATA FROM {0}JOB_DETAILS WHERE SCHED_NAME = @schedulerName AND JOB_GROUP = @jobGroup";

        internal static async Task<Dictionary<string, string>> ReadLegacyOwners(
            StdAdoDelegate driver, ConnectionAndTransactionHolder connection, string sql, string schedulerName,
            Func<DbDataReader, Task<IDictionary>> readJobData, CancellationToken cancellationToken)
        {
            // 同一轮只读一次旧组目录，逐行读取 JobDataMap，避免每个任务单独开一条查询。
            using var command = driver.PrepareCommand(connection, sql);
            driver.AddCommandParameter(command, "schedulerName", schedulerName);
            driver.AddCommandParameter(command, "jobGroup", "default_group");
            using var reader = await command.ExecuteReaderAsync(CommandBehavior.SequentialAccess, cancellationToken)
                .ConfigureAwait(false);
            var owners = new Dictionary<string, string>(StringComparer.Ordinal);
            while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
            {
                var name = reader.GetString(0);
                try
                {
                    var data = await reader.IsDBNullAsync(1, cancellationToken).ConfigureAwait(false)
                        ? null
                        : await readJobData(reader).ConfigureAwait(false);
                    var value = data != null && data.Contains(MicroiJobConst.OsClient)
                        ? data[MicroiJobConst.OsClient]
                        : null;
                    owners[name] = value switch
                    {
                        null => OsClientDefault.OsClient,
                        string tenant when string.IsNullOrWhiteSpace(tenant) => OsClientDefault.OsClient,
                        string tenant => tenant,
                        _ => null
                    };
                }
                catch (InvalidCastException)
                {
                    // 旧版使用属性字典记录时，由原 Quartz 路径逐条执行兼容反序列化。
                    owners[name] = null;
                }
            }
            return owners;
        }

        internal static string Apply(string sql, bool acquisition)
        {
            var selection = MicroiTaskSchedulingPolicy.Current.Value;
            if (selection != null) return AppendPredicate(sql, selection.Predicate(acquisition));
            var groups = OsClientExtend.ClientList
                .Where(pair => pair.Value != null)
                .Select(pair => MicroiQuartzScheduledTask.GetTenantGroup(pair.Key))
                .Distinct(StringComparer.Ordinal)
                .ToList();
            // 历史任务没有租户组，保留兼容；新建/修改任务已由调度管理层统一使用租户组。
            groups.Add("default_group");
            return ApplyGroups(sql, groups, acquisition ? "t.JOB_GROUP" : "JOB_GROUP");
        }

        internal static string ApplyGroups(string sql, IEnumerable<string> groups, string column)
        {
            // SQL 钩子不接收请求参数。仅接受平台生成的 ASCII 分组，拒绝引号或 SQL 片段。
            var safe = groups.Distinct(StringComparer.Ordinal).ToArray();
            if (safe.Any(group => !Regex.IsMatch(group, "^[a-z0-9_.-]{1,100}$")))
                throw new InvalidOperationException("Quartz 租户分组格式不合法。");
            var predicate = safe.Length == 0 ? "1 = 0" : column + " IN (" + string.Join(",", safe.Select(group => "'" + group + "'")) + ")";
            return AppendPredicate(sql, predicate);
        }

        internal static string AppendPredicate(string sql, string predicate)
        {
            var order = sql.IndexOf("ORDER BY", StringComparison.OrdinalIgnoreCase);
            if (order < 0) return sql + " AND (" + predicate + ")";
            return sql.Insert(order, " AND (" + predicate + ") ");
        }
    }

    /// <summary>保留 Quartz MySQL 方言和 LIMIT，只增加节点租户选择范围。</summary>
    public class MicroiTenantMySqlDelegate : MySQLDelegate, IMicroiLegacyQuartzOwners
    {
        internal async Task<HashSet<string>> SelectOwnedFireIds(ConnectionAndTransactionHolder connection,
            string schedulerName, string instanceId, IEnumerable<string> fireIds, CancellationToken cancellationToken)
        {
            var entries = fireIds.Distinct(StringComparer.Ordinal).ToArray();
            var arguments = entries.Select((_, index) => "entry" + index).ToArray();
            var sql = ReplaceTablePrefix("SELECT ENTRY_ID FROM {0}FIRED_TRIGGERS "
                + "WHERE SCHED_NAME = @scheduler AND INSTANCE_NAME = @instance AND ENTRY_ID IN ("
                + string.Join(",", arguments.Select(name => "@" + name)) + ")");
            using var command = PrepareCommand(connection, sql);
            AddCommandParameter(command, "scheduler", schedulerName);
            AddCommandParameter(command, "instance", instanceId);
            for (var index = 0; index < entries.Length; index++)
                AddCommandParameter(command, arguments[index], entries[index]);

            var owned = new HashSet<string>(StringComparer.Ordinal);
            using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
            while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
                owned.Add(reader.GetString(0));
            return owned;
        }

        Task<Dictionary<string, string>> IMicroiLegacyQuartzOwners.ReadLegacyOwners(
            ConnectionAndTransactionHolder connection, string schedulerName, CancellationToken cancellationToken)
            => CanUseProperties
                ? Task.FromResult<Dictionary<string, string>>(null)
                : MicroiTenantQuartzFilter.ReadLegacyOwners(this, connection,
                    ReplaceTablePrefix(MicroiTenantQuartzFilter.LegacyOwnerQuery), schedulerName,
                    reader => GetObjectFromBlob<IDictionary>(reader, 1), cancellationToken);

        protected override string GetSelectNextTriggerToAcquireSql(int count) => MicroiTenantQuartzFilter.Apply(base.GetSelectNextTriggerToAcquireSql(count), true);
        protected override string GetSelectNextTriggerToAcquireWithExecutionGroupSql(int count) => MicroiTenantQuartzFilter.Apply(base.GetSelectNextTriggerToAcquireWithExecutionGroupSql(count), true);
        protected override string GetSelectNextTriggerToAcquireWithPreferredNodeSql(int count) => MicroiTenantQuartzFilter.Apply(base.GetSelectNextTriggerToAcquireWithPreferredNodeSql(count), true);
        protected override string GetSelectNextTriggerToAcquireWithPreferredNodeOnlySql(int count) => MicroiTenantQuartzFilter.Apply(base.GetSelectNextTriggerToAcquireWithPreferredNodeOnlySql(count), true);
        protected override string GetSelectNextMisfiredTriggersInStateToAcquireSql(int count) => MicroiTenantQuartzFilter.Apply(base.GetSelectNextMisfiredTriggersInStateToAcquireSql(count), false);
        protected override string GetCountMisfiredTriggersInStateSql() => MicroiTenantQuartzFilter.Apply(base.GetCountMisfiredTriggersInStateSql(), false);
    }

    /// <summary>SQL Server 使用相同租户规则，保留 Quartz 自己的 TOP 和参数语义。</summary>
    public class MicroiTenantSqlServerDelegate : SqlServerDelegate, IMicroiLegacyQuartzOwners
    {
        Task<Dictionary<string, string>> IMicroiLegacyQuartzOwners.ReadLegacyOwners(
            ConnectionAndTransactionHolder connection, string schedulerName, CancellationToken cancellationToken)
            => CanUseProperties
                ? Task.FromResult<Dictionary<string, string>>(null)
                : MicroiTenantQuartzFilter.ReadLegacyOwners(this, connection,
                    ReplaceTablePrefix(MicroiTenantQuartzFilter.LegacyOwnerQuery), schedulerName,
                    reader => GetObjectFromBlob<IDictionary>(reader, 1), cancellationToken);

        protected override string GetSelectNextTriggerToAcquireSql(int count) => MicroiTenantQuartzFilter.Apply(base.GetSelectNextTriggerToAcquireSql(count), true);
        protected override string GetSelectNextTriggerToAcquireWithExecutionGroupSql(int count) => MicroiTenantQuartzFilter.Apply(base.GetSelectNextTriggerToAcquireWithExecutionGroupSql(count), true);
        protected override string GetSelectNextTriggerToAcquireWithPreferredNodeSql(int count) => MicroiTenantQuartzFilter.Apply(base.GetSelectNextTriggerToAcquireWithPreferredNodeSql(count), true);
        protected override string GetSelectNextTriggerToAcquireWithPreferredNodeOnlySql(int count) => MicroiTenantQuartzFilter.Apply(base.GetSelectNextTriggerToAcquireWithPreferredNodeOnlySql(count), true);
        protected override string GetSelectNextMisfiredTriggersInStateToAcquireSql(int count) => MicroiTenantQuartzFilter.Apply(base.GetSelectNextMisfiredTriggersInStateToAcquireSql(count), false);
        protected override string GetCountMisfiredTriggersInStateSql() => MicroiTenantQuartzFilter.Apply(base.GetCountMisfiredTriggersInStateSql(), false);
    }
}
