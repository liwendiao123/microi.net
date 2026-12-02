using Dos.Common;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Quartz;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;
using System.Diagnostics;

namespace Microi.net
{
    /// <summary>
    /// Quartz集群会在共享JobStore中抢占触发器；本特性进一步保证同一JobKey在整个集群中不重叠执行。
    /// 任务脚本仍必须使用业务幂等键，防止节点失联、锁超时或执行成功但确认失败后的重试副作用。
    /// </summary>
    [DisallowConcurrentExecution]
    public class MicroiApiEngineJob : IJob
    {
        public async Task Execute(IJobExecutionContext context)
        {
            var osClient = MicroiTaskSchedulingPolicy.GetTenant(context.JobDetail);

            using var trace = MicroiTraceContext.StartActivity("Microi.Job");
            using var observation = ExecutionObservation.Enter("Job", context.JobDetail.Key.Name, osClient, eventName: "ScheduledJob");
            ExecutionObservation.Annotate(stage: "Run:" + context.FireInstanceId);
            var startedAt = DateTime.Now;
            var elapsed = Stopwatch.StartNew();
            var logId = Guid.NewGuid().ToString("N");
            try
            {
                JObject param = JObject.FromObject(context.JobDetail.JobDataMap);
                // SaaS多租户：确保接口引擎使用正确的租户上下文
                param["OsClient"] = osClient;
                param["JobName"] = context.JobDetail.Key.Name;
                param["JobId"] = context.JobDetail.Key.Name;
                param["JobRunId"] = context.FireInstanceId;
                param["ScheduledFireTime"] = context.ScheduledFireTimeUtc?.UtcDateTime.ToString("O")
                                             ?? DateTime.UtcNow.ToString("O");
                param["FireTime"] = param["ScheduledFireTime"]?.DeepClone();
                // 数据库备份是宿主原生能力。固定 Job 直接写入持久后台任务，
                // 不再要求每个租户都安装 database-backup-scheduler V8 引擎。
                dynamic result = string.Equals(
                        context.JobDetail.Key.Name,
                        DatabaseBackupService.ScheduledJobId,
                        StringComparison.Ordinal)
                    ? DatabaseBackupControlService.QueueScheduledBackup(param)
                    : string.Equals(context.JobDetail.Key.Name, PublicResourceOffloadRuntime.ScheduledJobId, StringComparison.Ordinal)
                        ? await PublicResourceOffloadRuntime.RunScheduledTickAsync(osClient,
                            context.JobDetail.Key.Name, param.Value<string>("ApiEngineKey"), context.FireInstanceId,
                            context.CancellationToken).ConfigureAwait(false)
                        : await MicroiEngine.ApiEngine.RunAsync(param);
                // 引擎 Code!=1 同样是执行失败；不能把未抛异常误报为业务成功。
                var success = ScheduleExecutionLog.Success((object)result);
                if (success == false) observation.Failed();
                await ScheduleExecutionLog.WriteAsync(osClient, context.JobDetail.Key.Name, logId,
                    success == false ? "Failed" : "Completed", (object)result, success, elapsed.Elapsed.TotalMilliseconds, startedAt);
            }
            catch (Exception ex)
            {
                observation.Failed();
                var errorMsg = "定时任务执行接口引擎失败：" + MicroiSchedulingDiagnostics.SafeError(ex);
                // 本次执行的失败明细由运行日志持久化一次，Quartz 只需收到失败语义。
                await ScheduleExecutionLog.WriteAsync(osClient, context.JobDetail.Key.Name, logId,
                    "Failed", errorMsg, false, elapsed.Elapsed.TotalMilliseconds, startedAt);
                // Quartz 自身也会记录异常。只传摘要，避免再次打印原始异常链及可能含有的参数。
                throw new JobExecutionException(errorMsg) { RefireImmediately = false };
            }
            //2025-12-12 注释 by anderson
            // await Task.CompletedTask;
        }

        private static async Task<JObject> DefaultParam(JObject param)
        {
            //var currentTokenDynamic = await DiyToken.GetCurrentToken();
            //if (currentToken != null)
            //{

            //    param["_CurrentSysUser"] = JTokenEx.FromObject(currentToken.CurrentUser);
            //    param["OsClient"] = currentToken.OsClient;
            //}
            //if (currentTokenDynamic != null)
            //{
            //    param["_CurrentUser"] = JTokenEx.FromObject(currentTokenDynamic.CurrentUser);
            //    param["OsClient"] = currentTokenDynamic.OsClient;
            //}
            //if (currentTokenDynamic == null
            //    && param["authorization"] != null
            //    && !(param["authorization"].ToString().DosIsNullOrWhiteSpace()))
            //{
            //    var tokenModel = await DiyToken.GetCurrentToken<SysUser>(param["authorization"].ToString());
            //    var tokenModelJobj = await DiyToken.GetCurrentToken(param["authorization"].ToString());
            //    param["_CurrentSysUser"] = JTokenEx.FromObject(tokenModel.CurrentUser);
            //    param["OsClient"] = tokenModel.OsClient;
            //    param["_CurrentUser"] = JTokenEx.FromObject(tokenModelJobj.CurrentUser);
            //}
            ////2023-07-13：匿名调用接口引擎，需要通过header传入osclient，否则系统无法知道是调用哪个OsClient
            //try
            //{
            //    if (param["OsClient"] == null || param["OsClient"].ToString().DosIsNullOrWhiteSpace())
            //    {
            //        var osClient = DiyHttpContext.Current.Request.Headers["osclient"].ToString();
            //        param["OsClient"] = osClient;
            //    }
            //}
            //catch (Exception ex)
            //{

            //}
            return param;
        }
    }
}
