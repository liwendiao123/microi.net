using System;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using Quartz;

namespace Microi.net
{
    public class MicroiJobListener : IJobListener
    {
        private readonly Func<string, string, Task<JObject>> _readRuntimeRow;
        private readonly Func<string, JObject, string, string, Task<int>> _writeRuntimeTimes;
        private readonly Func<string, ScheduleRuntimeTimeWriter.CompletionObservation, Task> _recordRegularCompletion;

        public MicroiJobListener()
            : this(ScheduleRuntimeTimeWriter.ReadCompletedJobAsync, ScheduleRuntimeTimeWriter.WriteAsync,
                ScheduleRuntimeTimeWriter.RecordRegularCompletionAsync)
        {
        }

        internal MicroiJobListener(Func<string, string, Task<JObject>> readRuntimeRow,
            Func<string, JObject, string, string, Task<int>> writeRuntimeTimes,
            Func<string, ScheduleRuntimeTimeWriter.CompletionObservation, Task> recordRegularCompletion = null)
        {
            _readRuntimeRow = readRuntimeRow;
            _writeRuntimeTimes = writeRuntimeTimes;
            _recordRegularCompletion = recordRegularCompletion;
        }

        public string Name => "JobListener";
        /// <summary>
        /// 任务被拒绝执行的时候
        /// </summary>
        /// <param name="context"></param>
        /// <param name="cancellationToken"></param>
        /// <returns></returns>
        /// <exception cref="NotImplementedException"></exception>
        public Task JobExecutionVetoed(IJobExecutionContext context, CancellationToken cancellationToken = default)
        {
            var osClient = MicroiTaskSchedulingPolicy.GetTenant(context.JobDetail);
            MicroiEngine.QueueSystemLog(osClient, "Job", "ExecutionVetoed", "定时任务执行被否决", "Quartz监听器拒绝了本次执行。", 2, false, context.JobDetail.Key.Name);
            return Task.CompletedTask;
        }

        /// <summary>
        /// 任务执行前触发动作
        /// </summary>
        /// <param name="context"></param>
        /// <param name="cancellationToken"></param>
        /// <returns></returns>
        /// <exception cref="NotImplementedException"></exception>
        public Task JobToBeExecuted(IJobExecutionContext context, CancellationToken cancellationToken = default) => Task.CompletedTask;

        /// <summary>
        /// 任务执行后：作业已执行
        /// </summary>
        /// <param name="context"></param>
        /// <param name="jobException"></param>
        /// <param name="cancellationToken"></param>
        /// <returns></returns>
        /// <exception cref="NotImplementedException"></exception>
        public async Task JobWasExecuted(IJobExecutionContext context, JobExecutionException jobException, CancellationToken cancellationToken = default)
        {
            await ProjectExecutionTimeAsync(context, jobException, cancellationToken).ConfigureAwait(false);

            // 接口引擎任务能识别业务 Code，已在自身执行点写入日志。定制 .NET 任务由监听器补齐。
            if (typeof(MicroiApiEngineJob).IsAssignableFrom(context.JobDetail.JobType)) return;
            var success = jobException == null;
            var result = success
                ? context.Result
                : "定时任务执行失败：" + MicroiSchedulingDiagnostics.SafeError(jobException);
            await ScheduleExecutionLog.WriteAsync(MicroiTaskSchedulingPolicy.GetTenant(context.JobDetail),
                context.JobDetail.Key.Name, Guid.NewGuid().ToString("N"), success ? "Completed" : "Failed",
                result, success, context.JobRunTime.TotalMilliseconds, context.FireTimeUtc.LocalDateTime).ConfigureAwait(false);
        }

        private async Task ProjectExecutionTimeAsync(IJobExecutionContext context, JobExecutionException jobException,
            CancellationToken cancellationToken)
        {
            // 立即重试仍是同一触发。停用和 veto 都不会进入执行完成监听器。
            if (jobException?.RefireImmediately == true) return;
            var osClient = MicroiTaskSchedulingPolicy.GetTenant(context.JobDetail);
            var jobName = context.JobDetail.Key.Name;
            if (string.IsNullOrWhiteSpace(osClient) || string.IsNullOrWhiteSpace(jobName)) return;

            try
            {
                if (_recordRegularCompletion != null && context.Trigger is ICronTrigger cron && !context.Recovering
                    && cron.Key.Name == jobName && cron.Key.Group == context.JobDetail.Key.Group)
                {
                    // 常规周期只使用执行上下文。仅当快照已空或发生变化时读回同名触发器。
                    var observation = new ScheduleRuntimeTimeWriter.CompletionObservation(jobName,
                        ScheduleRuntimeTimeWriter.FormatFireTime(context.FireTimeUtc),
                        ScheduleRuntimeTimeWriter.FormatFireTime(context.ScheduledFireTimeUtc),
                        ScheduleRuntimeTimeWriter.FormatFireTime(context.NextFireTimeUtc),
                        cron.CronExpressionString, () => ReadRegisteredNextTimeAsync(context, cron.Key, cancellationToken));
                    await _recordRegularCompletion(osClient, observation).ConfigureAwait(false);
                    return;
                }
                var observed = await _readRuntimeRow(osClient, jobName).ConfigureAwait(false);
                if (observed == null || context.Trigger == null) return;
                var lastTime = ScheduleRuntimeTimeWriter.FormatFireTime(context.FireTimeUtc);
                var nextTime = await ReadNextTimeAsync(context, cancellationToken).ConfigureAwait(false);
                if (ScheduleRuntimeTimeWriter.HasChanged(observed, lastTime, nextTime))
                    await _writeRuntimeTimes(osClient, observed, lastTime, nextTime).ConfigureAwait(false);
            }
            catch (Exception)
            {
                // 时间投影不是业务事务。存储故障时不干预 Quartz 原有完成确认；
                // 原周期校对会从共享触发器补回，避免每次失败都打印或重试写入。
            }
        }

        private static async Task<string> ReadNextTimeAsync(IJobExecutionContext context, CancellationToken cancellationToken)
        {
            var trigger = context.Trigger;
            var jobKey = context.JobDetail.Key;
            var temporary = trigger is ISimpleTrigger { RepeatCount: 0 }
                && (trigger.Key.Name != jobKey.Name || trigger.Key.Group != jobKey.Group)
                ? trigger.Key : null;
            var schedule = await MicroiQuartzScheduledTask.ReadScheduleTrigger(
                context.Scheduler, jobKey, cancellationToken, temporary).ConfigureAwait(false);
            return schedule == null ? null : ScheduleRuntimeTimeWriter.FormatFireTime(schedule.GetNextFireTimeUtc());
        }

        private static async Task<string> ReadRegisteredNextTimeAsync(IJobExecutionContext context, TriggerKey key,
            CancellationToken cancellationToken)
        {
            using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            budget.CancelAfter(TimeSpan.FromSeconds(2));
            var trigger = await MicroiQuartzScheduledTask.ReadRegisteredCronTrigger(
                context.Scheduler, context.JobDetail.Key, key, budget.Token).ConfigureAwait(false);
            return trigger == null ? null : ScheduleRuntimeTimeWriter.FormatFireTime(trigger.GetNextFireTimeUtc());
        }
    }
}
