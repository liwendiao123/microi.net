using System;
using System.Collections.Generic;
using System.Data.Common;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Dos.ORM;
using Quartz;
using Quartz.Impl.AdoJobStore;

namespace Microi.net
{
    /// <summary>在 Quartz 写事务前确认受管分钟任务是否有待办。</summary>
    internal sealed class MicroiOfficialScheduleProbe
    {
        internal const string CdnJobName = "mci-cdn-security-tick";
        internal const string ReminderJobName = "platform-reminder-tick";
        private const string CdnEngineKey = "mci-cdn-worker";
        private const string CoreKey = "mci-cdn-core";
        private const string WorkerHash = "c38decf3087d76240a57cdc6936b6ac72851e90b29e0fce7b4e3d7c8bad595e8";
        private const string CoreHash = "eff26f92fa6778d7c14ed4f8321d70561f535c3982d29267371528cebef8e741";
        private const string PreviousCoreHash = "831e41e2b216c38e7a62be8d009a4606f3d73285f3530c9cd71399756af30e3e";
        private const string InstalledLegacyCoreHash = "e37820f992c5c83332d4e5e1ef50b07f4ed84310d3f8a63ff8bb5e88a1e3c086";
        private const string ReminderHash = "9c9e2f1ec20f6cfe60315f71b67f47e991208e66e9b0092ba59e8e62e0fc88b1";

        // 只有已审阅的引擎允许前置判断。旧版会先写租约，存量及新版都按同一待办定义探测；
        // 行不唯一、禁用或租户自定义脚本继续由 Quartz 执行并记录原有结果。
        private const string CdnNoWorkSql =
            "SELECT CASE WHEN (SELECT COUNT(*) FROM sys_apiengine WHERE ApiEngineKey IN (@worker,@core)"
            + " AND (IsDeleted=0 OR IsDeleted IS NULL))=2 AND EXISTS (SELECT 1 FROM sys_apiengine"
            + " WHERE ApiEngineKey=@worker AND (IsDeleted=0 OR IsDeleted IS NULL) AND IsEnable=1 AND StopHttp=1"
            + " AND SHA2(REPLACE(REPLACE(ApiV8Code,CONCAT(CHAR(13),CHAR(10)),CHAR(10)),CHAR(13),CHAR(10)),256)=@workerHash)"
            + " AND EXISTS (SELECT 1 FROM sys_apiengine WHERE ApiEngineKey=@core"
            + " AND (IsDeleted=0 OR IsDeleted IS NULL) AND IsEnable=1 AND StopHttp=1"
            + " AND SHA2(REPLACE(REPLACE(ApiV8Code,CONCAT(CHAR(13),CHAR(10)),CHAR(10)),CHAR(13),CHAR(10)),256)"
            + " IN (@coreHash,@previousCoreHash,@installedLegacyCoreHash))"
            + " AND NOT EXISTS (SELECT 1 FROM mci_cdn_operation WHERE Tenant=@tenant"
            + " AND (IsDeleted=0 OR IsDeleted IS NULL) AND (Status='Pending'"
            + " OR (Status IN ('Running','Unknown','AwaitingVerification') AND StartedAt<@stale)"
            + " OR (Status='Succeeded' AND ExpireAt>0 AND ExpireAt<=@now))) THEN 1 ELSE 0 END";

        // 覆盖当前及未来的发布批次。UTC 当天过期和缺少截止时间的旧记录也沿用原任务，
        // 避免缓存窗口跨越启动时间，或兼容时间文本格式造成漏唤醒。子租户的收件箱只将
        // Users 视为本库提醒，Tenants 与 Editions 分别来自主租户和官方源。空库中遗留
        // 的这两类快照无需反复唤醒。只有行范围与有效 JSON 快照完全一致才排除。
        internal const string ReminderNoWorkSql =
            "SELECT CASE WHEN (SELECT COUNT(*) FROM sys_apiengine WHERE ApiEngineKey=@job"
            + " AND (IsDeleted=0 OR IsDeleted IS NULL))=1 AND EXISTS (SELECT 1 FROM sys_apiengine"
            + " WHERE ApiEngineKey=@job AND (IsDeleted=0 OR IsDeleted IS NULL) AND IsEnable=1"
            + " AND StopHttp=1 AND COALESCE(AllowAnonymous,0)=0"
            + " AND SHA2(REPLACE(REPLACE(ApiV8Code,CONCAT(CHAR(13),CHAR(10)),CHAR(10)),CHAR(13),CHAR(10)),256)=@bodyHash)"
            + " AND NOT EXISTS (SELECT 1 FROM mci_platform_reminder_batch WHERE State='Published'"
            + " AND COALESCE(IsDeleted,0)<>1 AND (EndsAt IS NULL OR EndsAt>=@utcDay"
            + " OR EndsAt NOT REGEXP '^[0-9]{4}-[0-9]{2}-[0-9]{2}([T ]|$)')"
            + " AND (@isChild=0 OR CASE WHEN BINARY ScopeType IN ('Tenants','Editions')"
            + " AND BINARY JSON_UNQUOTE(JSON_EXTRACT(IF(JSON_VALID(SnapshotJson),SnapshotJson,NULL),'$.ScopeType'))"
            + " = BINARY ScopeType THEN 0 ELSE 1 END=1))"
            + " THEN 1 ELSE 0 END";

        private static readonly TimeSpan ProbeInterval = TimeSpan.FromSeconds(15);
        private readonly SemaphoreSlim refresh = new(1, 1);
        private readonly Func<DbSession, string, string, DateTimeOffset, CancellationToken, Task<bool>> hasNoWork;
        private HashSet<JobKey> idleJobs = new();
        private long refreshAfterUtcTicks;

        internal MicroiOfficialScheduleProbe()
            : this(HasNoWorkAsync)
        {
        }

        internal MicroiOfficialScheduleProbe(
            Func<DbSession, string, string, DateTimeOffset, CancellationToken, Task<bool>> hasNoWork)
        {
            this.hasNoWork = hasNoWork;
        }

        internal IReadOnlyCollection<JobKey> KnownIdleJobs => DateTimeOffset.UtcNow.UtcTicks < Interlocked.Read(ref refreshAfterUtcTicks)
            ? Volatile.Read(ref idleJobs)
            : null;

        internal static bool Matches(IJobDetail job, string tenant)
        {
            return job?.JobType == typeof(MicroiApiEngineJob)
                && job.Key.Group == MicroiQuartzScheduledTask.GetTenantGroup(tenant)
                && string.Equals(MicroiTaskSchedulingPolicy.GetTenant(job), tenant, StringComparison.OrdinalIgnoreCase)
                && job.JobDataMap.TryGetValue(MicroiJobConst.ApiEngineKey, out var target)
                && target is string engine && ((job.Key.Name, engine) is (CdnJobName, CdnEngineKey)
                    or (ReminderJobName, ReminderJobName))
                && (!job.JobDataMap.TryGetValue(MicroiJobConst.JobParam, out var value)
                    || value == null
                    || value is string parameters && (string.IsNullOrWhiteSpace(parameters) || parameters.Trim() == "{}"));
        }

        internal async Task<IReadOnlyCollection<JobKey>> GetIdleJobsAsync(
            Func<CancellationToken, Task<IReadOnlyList<JobKey>>> readJobKeys,
            Func<JobKey, CancellationToken, Task<IJobDetail>> readJob,
            CancellationToken cancellationToken)
        {
            await refresh.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                var now = DateTimeOffset.UtcNow;
                if (now.UtcTicks < Interlocked.Read(ref refreshAfterUtcTicks)) return idleJobs;
                var next = new HashSet<JobKey>();
                using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                budget.CancelAfter(TimeSpan.FromSeconds(2));
                try
                {
                    var tenantsByGroup = OsClientExtend.ClientList.Where(row => row.Value?.Db?.Db?.DbProvider.DatabaseType == DatabaseType.MySql)
                        .ToLookup(row => MicroiQuartzScheduledTask.GetTenantGroup(row.Key), StringComparer.Ordinal);
                    var keys = await readJobKeys(budget.Token).ConfigureAwait(false);
                    // 先按真实共享库 JobKey 缩小租户范围，探测和异常退避的并发与时间均有上界。
                    await Parallel.ForEachAsync(keys, new ParallelOptions { MaxDegreeOfParallelism = 8, CancellationToken = budget.Token },
                        async (key, token) =>
                        {
                            var matches = tenantsByGroup[key.Group].Take(2).ToArray();
                            if (matches.Length != 1) return;
                            var tenant = matches[0];
                            try
                            {
                                var job = await readJob(key, token).ConfigureAwait(false);
                                if (await IsIdleAsync(key, job, tenant.Value.Db, tenant.Key, now, token).ConfigureAwait(false))
                                {
                                    lock (next) next.Add(key);
                                }
                            }
                            catch (Exception error) when (error is DbException or JobPersistenceException
                                or InvalidOperationException or TimeoutException)
                            { /* 单租户故障交回原调度，不能被解释成没有待办。 */ }
                        }).ConfigureAwait(false);
                }
                catch (Exception) when (!cancellationToken.IsCancellationRequested)
                {
                    // 目录或探测预算失败时仅采用已经在本轮证实的结果，不沿用旧空闲状态。
                }
                Volatile.Write(ref idleJobs, next);
                Interlocked.Exchange(ref refreshAfterUtcTicks, (now + ProbeInterval).UtcTicks);
                return idleJobs;
            }
            finally { refresh.Release(); }
        }

        internal Task<bool> IsIdleAsync(JobKey listedKey, IJobDetail storedJob, DbSession session, string tenant,
            DateTimeOffset now, CancellationToken token)
        {
            // Quartz 分别读取目录和任务正文，由不同的 JobKey 实例表示同一条记录。
            if (storedJob == null || !listedKey.Equals(storedJob.Key) || !Matches(storedJob, tenant))
                return Task.FromResult(false);
            return hasNoWork(session, listedKey.Name, tenant, now, token);
        }

        internal static bool IsReminderChildTenant(string tenant, string mainTenant) =>
            !string.IsNullOrWhiteSpace(tenant) && !string.IsNullOrWhiteSpace(mainTenant)
            && !string.Equals(tenant, mainTenant, StringComparison.OrdinalIgnoreCase);

        private static async Task<bool> HasNoWorkAsync(DbSession session, string jobName, string tenant,
            DateTimeOffset now, CancellationToken token)
        {
            using var connection = session.Db.CreateConnection();
            await connection.OpenAsync(token).ConfigureAwait(false);
            using var command = connection.CreateCommand();
            command.CommandTimeout = 1;
            if (jobName == ReminderJobName)
            {
                command.CommandText = ReminderNoWorkSql;
                Add("@job", ReminderJobName);
                Add("@bodyHash", ReminderHash);
                Add("@utcDay", now.UtcDateTime.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
                var mainTenant = OsClientExtend.GetConfigOsClient();
                if (string.IsNullOrWhiteSpace(mainTenant)) mainTenant = OsClientDefault.OsClient;
                Add("@isChild", IsReminderChildTenant(tenant, mainTenant) ? 1 : 0);
            }
            else
            {
                command.CommandText = CdnNoWorkSql;
                Add("@worker", CdnEngineKey);
                Add("@core", CoreKey);
                Add("@workerHash", WorkerHash);
                Add("@coreHash", CoreHash);
                Add("@previousCoreHash", PreviousCoreHash);
                Add("@installedLegacyCoreHash", InstalledLegacyCoreHash);
                Add("@tenant", tenant);
                Add("@stale", now.ToUnixTimeSeconds() - 300);
                Add("@now", now.ToUnixTimeSeconds());
            }
            var result = await command.ExecuteScalarAsync(token).ConfigureAwait(false);
            return result != null && result != DBNull.Value && Convert.ToInt32(result) == 1;

            void Add(string name, object value)
            {
                var parameter = command.CreateParameter();
                parameter.ParameterName = name;
                parameter.Value = value;
                command.Parameters.Add(parameter);
            }
        }

        internal static string AddIdlePredicate(string predicate, string prefix, IReadOnlyCollection<JobKey> jobs)
        {
            if (jobs == null || jobs.Count == 0) return predicate;

            var exclusions = jobs.GroupBy(job => job.Name, StringComparer.Ordinal)
                .OrderBy(group => group.Key, StringComparer.Ordinal).Select(group =>
                {
                    var name = MicroiTaskSchedulingSelection.SqlLiteral(group.Key);
                    var tenants = string.Join(",", group.Select(job => job.Group).OrderBy(tenant => tenant, StringComparer.Ordinal)
                        .Select(MicroiTaskSchedulingSelection.SqlLiteral));
                    // 手动触发与崩溃恢复使用不同名称，必须继续通过普通领取。
                    return $"NOT ({prefix}JOB_NAME={name} AND {prefix}TRIGGER_NAME={name}"
                        + $" AND {prefix}TRIGGER_GROUP={prefix}JOB_GROUP AND {prefix}JOB_GROUP IN ({tenants}))";
                });
            return $"({predicate}) AND {string.Join(" AND ", exclusions)}";
        }
    }
}
