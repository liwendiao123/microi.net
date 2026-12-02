using System;
using System.Threading;
using System.Threading.Tasks;
using Quartz;

namespace Microi.net
{
    public class MicroiJobListener : IJobListener
    {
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
    }
}
