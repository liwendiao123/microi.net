using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Quartz;
using Quartz.Impl.AdoJobStore;
using Quartz.Impl.AdoJobStore.Common;
using Quartz.Impl.Matchers;
using Quartz.Spi;
using Quartz.Util;

namespace Microi.net
{
    /// <summary>
    /// 停用时不领取、不推进、不 Pause 共享触发器，旧版仍可领取。
    /// 不能使用 Execute/Listener veto：彼时 Quartz 已推进 NextFireTime。
    /// </summary>
    public class MicroiTaskSchedulingJobStore : JobStoreTX
    {
        private readonly SemaphoreSlim legacyCatalogLock = new SemaphoreSlim(1, 1);
        private readonly TimedPersistenceBatch<int, CompletedCron> completionBatches;
        private readonly MicroiOfficialScheduleProbe officialProbe = new();
        private readonly AsyncLocal<IReadOnlyCollection<JobKey>> idleOfficialJobs = new();
        private Dictionary<string, string> legacyOwners = new Dictionary<string, string>();
        private DateTimeOffset legacyCatalogAt = DateTimeOffset.MinValue;
        private int previousPollClaimedWork;
        private long firstPoll;
        private long lastClaim;

        internal static int StartupClaimInterval(int tenants, TimeSpan elapsed)
        {
            if (tenants <= StartupMaintenance.SmallInstallation || elapsed >= TimeSpan.FromSeconds(45)) return 0;
            return elapsed < TimeSpan.FromSeconds(15) ? 500 : 125;
        }
        protected virtual Task<Dictionary<string, bool>> ReadSchedulingSettings() => MicroiTaskSchedulingPolicy.ReadTenantsAsync();
        protected virtual Task<bool> IsSchedulingDisabled(string tenant) => MicroiTaskSchedulingPolicy.IsDisabledAsync(tenant);
        protected virtual Task WriteSchedulingSkip(string tenant, IOperableTrigger trigger) => MicroiDisabledScheduleObserver.WriteSkip(
            tenant, trigger.JobKey, trigger.Key, trigger.GetNextFireTimeUtc() ?? DateTimeOffset.UtcNow, InstanceId);

        public MicroiTaskSchedulingJobStore()
        {
            completionBatches = new(8, TimeSpan.FromMilliseconds(12), (_, batch) => PersistCompletionsAsync(batch));
        }

        private readonly record struct CompletedCron(IOperableTrigger Trigger, IJobDetail Job);

        public override async Task TriggeredJobComplete(IOperableTrigger trigger, IJobDetail jobDetail,
            SchedulerInstruction instruction, CancellationToken cancellationToken = default)
        {
            if (Delegate is not MicroiTenantMySqlDelegate || cancellationToken.CanBeCanceled
                || instruction != SchedulerInstruction.NoInstruction || jobDetail.JobType != typeof(MicroiApiEngineJob)
                || jobDetail.PersistJobDataAfterExecution || trigger is not ICronTrigger
                || !trigger.GetNextFireTimeUtc().HasValue || string.IsNullOrEmpty(trigger.FireInstanceId))
            {
                await base.TriggeredJobComplete(trigger, jobDetail, instruction, cancellationToken).ConfigureAwait(false);
                return;
            }

            // 只合并 MySQL 原生周期任务的常规完成确认。Quartz 仍按原事务释放阻塞状态、处理失火和删除执行记录。
            var item = new CompletedCron(trigger, jobDetail);
            if (await completionBatches.TryWriteAsync(0, item).ConfigureAwait(false)) return;

            // 批写失败后各任务按 Quartz 原重试策略独立收尾。必须先确认旧执行记录仍属于本节点，
            // 防止提交结果未知时迟到的重试解锁已被其它节点领取的新一轮任务。
            await RetryExecuteInNonManagedTXLock(LockTriggerAccess,
                conn => CompleteOwnedCronsAsync(conn, new[] { item }, cancellationToken), cancellationToken)
                .ConfigureAwait(false);
        }

        private async Task<bool> PersistCompletionsAsync(IReadOnlyList<CompletedCron> batch)
        {
            await ExecuteInNonManagedTXLock(LockTriggerAccess,
                conn => CompleteOwnedCronsAsync(conn, batch, CancellationToken.None), CancellationToken.None)
                .ConfigureAwait(false);
            return true;
        }

        private async Task CompleteOwnedCronsAsync(ConnectionAndTransactionHolder conn,
            IReadOnlyList<CompletedCron> batch, CancellationToken cancellationToken)
        {
            var driver = (MicroiTenantMySqlDelegate)Delegate;
            var ids = await driver.SelectOwnedFireIds(conn, InstanceName, InstanceId,
                batch.Select(item => item.Trigger.FireInstanceId), cancellationToken).ConfigureAwait(false);
            foreach (var item in batch)
            {
                if (ids.Remove(item.Trigger.FireInstanceId))
                    await base.TriggeredJobComplete(conn, item.Trigger, item.Job,
                        SchedulerInstruction.NoInstruction, cancellationToken).ConfigureAwait(false);
            }
        }

        /// <summary>
        /// 调度器就绪前再补一次 MySQL 触发器领取索引。应用启动入口已显式执行过一次，
        /// 这里作为第二道保险：只有 Quartz 确实把委托/数据源注入到本存储时才生效，
        /// 因此不能把自愈只挂在存储初始化上。重复执行幂等。
        /// </summary>
        protected virtual Task<int> RepairSchedulingSchemaAsync(CancellationToken cancellationToken)
        {
            if (!MicroiQuartzSchemaRepair.RequiresRepair(DriverDelegateType)) return Task.FromResult(0);
            var connectionString = "";
            try
            {
                using var connection = DBConnectionManager.Instance.GetConnection(DataSource);
                connectionString = connection?.ConnectionString ?? "";
            }
            catch
            {
                // 连接提供者尚未注册时交由 Quartz 自身报错，索引修复保持静默。
                return Task.FromResult(0);
            }
            var tablePrefix = string.IsNullOrWhiteSpace(TablePrefix)
                ? MicroiQuartzSchemaRepair.DefaultTablePrefix
                : TablePrefix;
            return MicroiQuartzSchemaRepair.EnsureWithinBudgetAsync(connectionString, tablePrefix);
        }

        public override async Task Initialize(
            ITypeLoadHelper loadHelper, ISchedulerSignaler signaler, CancellationToken cancellationToken = default)
        {
            await RepairSchedulingSchemaAsync(cancellationToken).ConfigureAwait(false);
            await base.Initialize(loadHelper, signaler, cancellationToken).ConfigureAwait(false);
        }

        private async Task<MicroiTaskSchedulingSelection> ReadSelection(ConnectionAndTransactionHolder conn, CancellationToken cancellationToken)
        {
            var tenants = await ReadSchedulingSettings().ConfigureAwait(false);
            MicroiSchedulingDiagnostics.Selected(tenants);
            var legacyAllowed = new List<string>();
            // 本节点全开也只覆盖已加载的租户。共享库里的历史 Job 必须先按实际归属过滤，
            // 否则会反复领取再归还其它节点的任务，消耗触发器锁和数据库刷盘。
            if (tenants.Values.Any(disabled => !disabled))
            {
                await legacyCatalogLock.WaitAsync(cancellationToken).ConfigureAwait(false);
                try
                {
                    // 只缓存旧任务的归属，不缓存开关；避免混合租户每秒 N+1 回查。
                    // 归属变更仍由 TriggerFired 的真实 JobDataMap 复核，绝不放过被停用租户。
                    if (DateTimeOffset.UtcNow - legacyCatalogAt >= TimeSpan.FromSeconds(5))
                    {
                        legacyOwners = await ReadLegacyOwners(conn, cancellationToken).ConfigureAwait(false);
                        legacyCatalogAt = DateTimeOffset.UtcNow;
                    }
                    foreach (var pair in legacyOwners)
                        if (!string.IsNullOrWhiteSpace(pair.Value) && tenants.TryGetValue(pair.Value, out var disabled) && !disabled)
                            legacyAllowed.Add(pair.Key);
                }
                finally { legacyCatalogLock.Release(); }
            }
            return new MicroiTaskSchedulingSelection(tenants, legacyAllowed, idleOfficialJobs.Value);
        }

        private async Task<Dictionary<string, string>> ReadLegacyOwners(
            ConnectionAndTransactionHolder conn, CancellationToken cancellationToken)
        {
            var owners = Delegate is IMicroiLegacyQuartzOwners reader
                ? await reader.ReadLegacyOwners(conn, InstanceName, cancellationToken).ConfigureAwait(false)
                : null;
            IEnumerable<JobKey> keys;
            if (owners == null)
            {
                owners = new Dictionary<string, string>(StringComparer.Ordinal);
                keys = await Delegate.SelectJobsInGroup(conn, GroupMatcher<JobKey>.GroupEquals("default_group"),
                    cancellationToken).ConfigureAwait(false);
            }
            else
            {
                keys = owners.Where(pair => pair.Value == null)
                    .Select(pair => new JobKey(pair.Key, "default_group"))
                    .ToArray();
            }
            foreach (var key in keys)
            {
                var job = await RetrieveJob(conn, key, cancellationToken).ConfigureAwait(false);
                if (job != null) owners[key.Name] = MicroiTaskSchedulingPolicy.GetTenant(job);
            }
            return owners;
        }

        public override async Task<IReadOnlyCollection<IOperableTrigger>> AcquireNextTriggers(
            DateTimeOffset noLaterThan, int maxCount, TimeSpan timeWindow,
            Dictionary<string, int?> executionLimits, CancellationToken cancellationToken = default)
        {
            var now = Stopwatch.GetTimestamp();
            Interlocked.CompareExchange(ref firstPoll, now, 0);
            var elapsed = Stopwatch.GetElapsedTime(Volatile.Read(ref firstPoll), now);
            var interval = elapsed.TotalSeconds >= 45 ? 0 : StartupClaimInterval(OsClientExtend.ClientList.Count, elapsed);
            if (interval > 0)
            {
                maxCount = Math.Min(1, maxCount);
                var previousClaim = Volatile.Read(ref lastClaim);
                if (previousClaim != 0)
                {
                    var wait = TimeSpan.FromMilliseconds(interval) - Stopwatch.GetElapsedTime(previousClaim);
                    if (wait > TimeSpan.Zero) await Task.Delay(wait, cancellationToken).ConfigureAwait(false);
                }
            }
            if (Delegate is not MicroiTenantMySqlDelegate mySql)
            {
                var batch = await base.AcquireNextTriggers(noLaterThan, maxCount, timeWindow, executionLimits, cancellationToken)
                    .ConfigureAwait(false);
                if (interval > 0 && batch.Count > 0) Volatile.Write(ref lastClaim, Stopwatch.GetTimestamp());
                return batch;
            }

            var previous = idleOfficialJobs.Value;
            try
            {
                idleOfficialJobs.Value = await officialProbe.GetIdleJobsAsync(
                    token => ReadOfficialJobKeysAsync(mySql, token), ReadOfficialJobAsync, cancellationToken).ConfigureAwait(false);
                // 空库轮询仍用原时间窗口。只读预查和 Quartz 正式领取共用同一空闲排除条件。
                if (Volatile.Read(ref previousPollClaimedWork) == 0
                    && await ConfirmNoDueMySqlTrigger(mySql, noLaterThan + timeWindow, cancellationToken).ConfigureAwait(false))
                    return Array.Empty<IOperableTrigger>();

                var claimed = await base.AcquireNextTriggers(noLaterThan, maxCount, timeWindow, executionLimits, cancellationToken)
                    .ConfigureAwait(false);
                Volatile.Write(ref previousPollClaimedWork, claimed.Count == 0 ? 0 : 1);
                if (interval > 0 && claimed.Count > 0) Volatile.Write(ref lastClaim, Stopwatch.GetTimestamp());
                return claimed;
            }
            finally { idleOfficialJobs.Value = previous; }
        }

        private async Task<IReadOnlyList<JobKey>> ReadOfficialJobKeysAsync(MicroiTenantMySqlDelegate driver,
            CancellationToken cancellationToken)
        {
            if (string.IsNullOrEmpty(TablePrefix) || !Regex.IsMatch(TablePrefix, @"\A[A-Za-z0-9_]+\z"))
                return Array.Empty<JobKey>();
            using var connection = ConnectionManager.GetConnection(DataSource);
            await connection.OpenAsync(cancellationToken).ConfigureAwait(false);
            using var command = connection.CreateCommand();
            // 每类保留独立上限，避免较多 CDN 任务占满提醒目录的探测预算。
            command.CommandText = $"(SELECT JOB_NAME, JOB_GROUP FROM {TablePrefix}JOB_DETAILS WHERE SCHED_NAME=@scheduler "
                + "AND JOB_NAME=@cdn AND JOB_GROUP<>'default_group' ORDER BY JOB_GROUP LIMIT 256) UNION ALL "
                + $"(SELECT JOB_NAME, JOB_GROUP FROM {TablePrefix}JOB_DETAILS WHERE SCHED_NAME=@scheduler "
                + "AND JOB_NAME=@reminder AND JOB_GROUP<>'default_group' ORDER BY JOB_GROUP LIMIT 256)"
                + " ORDER BY JOB_GROUP, JOB_NAME";
            command.CommandTimeout = 1;
            driver.AddCommandParameter(command, "scheduler", InstanceName);
            driver.AddCommandParameter(command, "cdn", MicroiOfficialScheduleProbe.CdnJobName);
            driver.AddCommandParameter(command, "reminder", MicroiOfficialScheduleProbe.ReminderJobName);
            using var rows = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
            var keys = new List<JobKey>();
            while (await rows.ReadAsync(cancellationToken).ConfigureAwait(false))
                keys.Add(new JobKey(rows.GetString(0), rows.GetString(1)));
            return keys;
        }

        private async Task<IJobDetail> ReadOfficialJobAsync(JobKey key, CancellationToken cancellationToken)
        {
            var connection = ConnectionManager.GetConnection(DataSource);
            using var readOnly = new ConnectionAndTransactionHolder(connection, null);
            await connection.OpenAsync(cancellationToken).ConfigureAwait(false);
            // 重用 Quartz 的存量 JobDataMap 反序列化，保持目录查询为独立只读连接。
            return await RetrieveJob(readOnly, key, cancellationToken).ConfigureAwait(false);
        }

        private async Task<bool> ConfirmNoDueMySqlTrigger(MicroiTenantMySqlDelegate driver,
            DateTimeOffset limit, CancellationToken cancellationToken)
        {
            if (string.IsNullOrEmpty(TablePrefix) || !Regex.IsMatch(TablePrefix, @"\A[A-Za-z0-9_]+\z")) return false;
            try
            {
                using var connection = ConnectionManager.GetConnection(DataSource);
                await connection.OpenAsync(cancellationToken).ConfigureAwait(false);
                using var command = connection.CreateCommand();
                var eligible = MicroiOfficialScheduleProbe.AddIdlePredicate(
                    "TRIGGER_STATE='WAITING' AND NEXT_FIRE_TIME<=@until", "", idleOfficialJobs.Value);
                command.CommandText = $"SELECT 1 FROM {TablePrefix}TRIGGERS WHERE SCHED_NAME=@scheduler AND {eligible} LIMIT 1";
                command.CommandTimeout = 1;
                driver.AddCommandParameter(command, "scheduler", InstanceName);
                driver.AddCommandParameter(command, "until", limit.UtcTicks);
                return await command.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false) == null;
            }
            catch (Exception) when (!cancellationToken.IsCancellationRequested)
            {
                // 数据库异常与未知结果沿用 Quartz 的重试和证据，不能因探测失败误报空闲。
                return false;
            }
        }

        protected override async Task<IReadOnlyCollection<IOperableTrigger>> AcquireNextTrigger(
            ConnectionAndTransactionHolder conn, DateTimeOffset noLaterThan, int maxCount, TimeSpan timeWindow,
            Dictionary<string, int?> executionLimits, CancellationToken cancellationToken = default)
        {
            MicroiSchedulingDiagnostics.Begin();
            try
            {
                using (MicroiTaskSchedulingPolicy.Enter(await ReadSelection(conn, cancellationToken).ConfigureAwait(false)))
                {
                    var triggers = await base.AcquireNextTrigger(conn, noLaterThan, maxCount, timeWindow, executionLimits, cancellationToken).ConfigureAwait(false);
                    MicroiSchedulingDiagnostics.End(triggers.Count);
                    return triggers;
                }
            }
            catch (Exception ex)
            {
                MicroiSchedulingDiagnostics.End(0, ex);
                throw;
            }
        }

        public override async Task<RecoverMisfiredJobsResult> RecoverMisfiredJobs(
            ConnectionAndTransactionHolder conn, bool recovering, CancellationToken cancellationToken = default)
        {
            // Misfire 同样会推进共享执行时间，必须使用同一门禁。
            var previous = idleOfficialJobs.Value;
            try
            {
                if (Delegate is MicroiTenantMySqlDelegate)
                    idleOfficialJobs.Value = officialProbe.KnownIdleJobs;
                using (MicroiTaskSchedulingPolicy.Enter(await ReadSelection(conn, cancellationToken).ConfigureAwait(false)))
                    return await base.RecoverMisfiredJobs(conn, recovering, cancellationToken).ConfigureAwait(false);
            }
            finally { idleOfficialJobs.Value = previous; }
        }

        protected override async Task ClusterRecover(ConnectionAndTransactionHolder conn,
            IReadOnlyList<SchedulerStateRecord> failedInstances, CancellationToken cancellationToken = default)
        {
            var tenants = await ReadSchedulingSettings().ConfigureAwait(false);
            if (tenants.Count == 0 || tenants.Values.All(disabled => disabled)) return;
            if (tenants.Values.All(disabled => !disabled))
            {
                await base.ClusterRecover(conn, failedInstances, cancellationToken).ConfigureAwait(false);
                return;
            }
            var recoverable = new List<SchedulerStateRecord>();
            foreach (var instance in failedInstances)
            {
                var records = await Delegate.SelectInstancesFiredTriggerRecords(conn, instance.SchedulerInstanceId, cancellationToken).ConfigureAwait(false);
                var containsDisabled = false;
                foreach (var record in records)
                {
                    var jobKey = record.JobKey;
                    if (jobKey == null && record.TriggerKey != null)
                        jobKey = (await RetrieveTrigger(conn, record.TriggerKey, cancellationToken).ConfigureAwait(false))?.JobKey;
                    var job = jobKey == null ? null : await RetrieveJob(conn, jobKey, cancellationToken).ConfigureAwait(false);
                    var tenant = MicroiTaskSchedulingPolicy.GetTenant(job);
                    if (job == null || string.IsNullOrWhiteSpace(tenant) || !tenants.TryGetValue(tenant, out var disabled) || disabled)
                    {
                        containsDisabled = true;
                        break;
                    }
                }
                // Quartz 的恢复最后会整节点删除 fired records。不能只过滤列表而让
                // 它清掉停用租户的旧版在途记录；混合故障节点留给允许处理它的旧节点，
                // 或关闭开关后再恢复。其它健康节点的正常领取不受影响。
                if (!containsDisabled) recoverable.Add(instance);
            }
            if (recoverable.Count > 0) await base.ClusterRecover(conn, recoverable, cancellationToken).ConfigureAwait(false);
        }

        protected override async Task<TriggerFiredBundle> TriggerFired(
            ConnectionAndTransactionHolder conn, IOperableTrigger trigger, CancellationToken cancellationToken = default)
        {
            var job = await RetrieveJob(conn, trigger.JobKey, cancellationToken).ConfigureAwait(false);
            var tenant = MicroiTaskSchedulingPolicy.GetTenant(job);
            // QuartzSchedulerThread 会在空结果或触发失败后归还领取。此处不重复写状态，
            // 也不推进 NextFireTime；开关在领取和触发之间变化时仍然拒绝执行。
            if (job == null || string.IsNullOrWhiteSpace(tenant) || !OsClientExtend.ClientList.Any(x =>
                x.Value != null && string.Equals(x.Key, tenant, StringComparison.OrdinalIgnoreCase)))
            {
                return null;
            }
            if (await IsSchedulingDisabled(tenant).ConfigureAwait(false))
            {
                // 捕获领取后切换及手动触发；跳过日志与观察器使用同一事件号。
                try { await WriteSchedulingSkip(tenant, trigger).ConfigureAwait(false); }
                catch (Exception ex) { Console.WriteLine($"Microi：已拒绝执行停用任务[{tenant}/{trigger.JobKey}]，记录跳过日志失败：{ex.Message}"); }
                return null;
            }
            // 此点之后视为已开始，保存开关不强制中断已经执行中的业务。
            return await base.TriggerFired(conn, trigger, cancellationToken).ConfigureAwait(false);
        }
    }
}
