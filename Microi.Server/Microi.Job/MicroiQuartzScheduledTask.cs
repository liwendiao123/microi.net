using Quartz;
using Quartz.Impl.Matchers;
using Quartz.Impl;
using System;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Reflection;
using static Quartz.Logging.OperationName;
using Quartz.Util;
using Newtonsoft.Json;
using System.Text.RegularExpressions;
using static System.Collections.Specialized.BitVector32;
using System.IO;
using System.Security.Cryptography;
using EnumsNET;
using System.Threading;
using Dos.Common;
using Dos.ORM;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public class MicroiQuartzScheduledTask : IMicroiJob
    {
        private IScheduler _scheduler;
        private ISchedulerFactory _schedulerFactory;
        private readonly Func<string, JObject, string, string, Task<int>> _writeRuntimeTimes;
        private readonly Func<string, Task<JObject[]>> _readActiveRuntimeRows;
        private readonly TimeProvider _timeProvider;
        private static readonly TimeSpan TimeSyncWarningInterval = TimeSpan.FromMinutes(15);
        private readonly HashSet<(string Tenant, string Action, string Content)> _queuedTimeSyncWarnings = new();
        private long _timeSyncWarningWindow = -1;
        private int _timeSyncStarted;

        // 添加一个标志表示是否已初始化
        private bool _isInitialized = false;
        internal IScheduler CurrentScheduler => _scheduler;
        
        // 使用 SemaphoreSlim 替代 lock，支持异步等待
        private readonly SemaphoreSlim _initLock = new SemaphoreSlim(1, 1);
        
        // 用于优雅关闭后台任务
        private CancellationTokenSource _cts = new CancellationTokenSource();

        private const string LegacyGroup = "default_group";

        private static string NormalizeJobTenant(string osClient)
        {
            return (osClient.IsNullOrWhiteSpace() ? OsClientDefault.OsClient : osClient).Trim().ToLowerInvariant();
        }

        /// <summary>
        /// Quartz 的 Name + Group 是全平台唯一键。历史实现把全部租户放进
        /// default_group，导致不同租户安装同名应用任务时互相覆盖。新组名同时
        /// 包含可读租户片段与稳定摘要，既隔离租户，也避免超长或特殊字符。
        /// </summary>
        internal static string GetTenantGroup(string osClient)
        {
            var tenant = NormalizeJobTenant(osClient);
            var readable = Regex.Replace(tenant, "[^a-z0-9_-]", "_");
            if (readable.Length > 32) readable = readable.Substring(0, 32);
            if (readable.IsNullOrWhiteSpace()) readable = "tenant";
            using var sha256 = SHA256.Create();
            var hash = BitConverter.ToString(sha256.ComputeHash(Encoding.UTF8.GetBytes(tenant)))
                .Replace("-", "")
                .Substring(0, 16)
                .ToLowerInvariant();
            return $"{LegacyGroup}.{readable}.{hash}";
        }

        private static bool JobBelongsToTenant(IJobDetail job, string osClient)
        {
            if (job == null) return false;
            var actual = MicroiTaskSchedulingPolicy.GetTenant(job);
            return string.Equals(
                NormalizeJobTenant(actual),
                NormalizeJobTenant(osClient),
                StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// 优先读取新租户组；仅当历史 default_group 中的 JobDataMap.OsClient
        /// 与当前租户一致时才兼容旧任务，杜绝跨租户同名误命中。
        /// </summary>
        private async Task<JobKey> ResolveJobKey(string jobName, string osClient)
        {
            var tenantKey = new JobKey(jobName, GetTenantGroup(osClient));
            if (await _scheduler.CheckExists(tenantKey)) return tenantKey;

            var legacyKey = new JobKey(jobName, LegacyGroup);
            var legacyJob = await _scheduler.GetJobDetail(legacyKey);
            return JobBelongsToTenant(legacyJob, osClient) ? legacyKey : tenantKey;
        }

        private async Task<IJobDetail> ReadTenantJob(string jobName, string osClient)
        {
            var job = await _scheduler.GetJobDetail(new JobKey(jobName, GetTenantGroup(osClient)));
            job ??= await _scheduler.GetJobDetail(new JobKey(jobName, LegacyGroup));
            return JobBelongsToTenant(job, osClient) ? job : null;
        }

        private static bool IsRegisteredSchedule(ITrigger trigger, JobKey jobKey) =>
            trigger.Key.Name == jobKey.Name && trigger.Key.Group == jobKey.Group;

        private static void WriteJobLog(string osClient, string action, string title, string content, int level = 2, string targetId = null, bool? success = false)
        {
            MicroiEngine.QueueSystemLog(osClient, "Job", action, title, content, level, success, targetId);
        }

        public MicroiQuartzScheduledTask(ISchedulerFactory schedulerFactory)
            : this(schedulerFactory, ScheduleRuntimeTimeWriter.WriteAsync)
        {
        }

        internal MicroiQuartzScheduledTask(ISchedulerFactory schedulerFactory,
            Func<string, JObject, string, string, Task<int>> writeRuntimeTimes, TimeProvider timeProvider = null,
            Func<string, Task<JObject[]>> readActiveRuntimeRows = null)
        {
            _schedulerFactory = schedulerFactory;
            _writeRuntimeTimes = writeRuntimeTimes ?? throw new ArgumentNullException(nameof(writeRuntimeTimes));
            _readActiveRuntimeRows = readActiveRuntimeRows ?? ScheduleRuntimeTimeWriter.ReadActiveAsync;
            _timeProvider = timeProvider ?? TimeProvider.System;
            // 2026-01-03：不在这里立即创建scheduler --延迟启动未实验成功
            _scheduler = schedulerFactory.GetScheduler().GetAwaiter().GetResult();
        }
        /// <summary>
        /// 延迟初始化 Scheduler，在 OsClient 可用后调用
        /// </summary>
        public async Task InitializeAsync(string connectionString)
        {
            if (_isInitialized)
                return;
            
            // 使用 SemaphoreSlim 替代 lock，避免在锁内部使用同步等待
            await _initLock.WaitAsync();
            try
            {
                if (_isInitialized)
                    return;
                try
                {
                    var databaseType = MicroiJobExtension.ResolveQuartzDatabaseType();
                    // 延迟初始化和 DI 注册必须共用同一 TLS 兼容策略，不能重建后又恢复驱动缺省值。
                    var normalizedConnectionString = MicroiJobExtension.NormalizeQuartzConnectionString(
                        databaseType, connectionString);
                    // 获取原始的 Scheduler
                    _scheduler = await _schedulerFactory.GetScheduler();
                    // 停止原始 Scheduler
                    if (_scheduler.IsStarted)
                    {
                        await _scheduler.Shutdown(false);
                    }

                    // 重新配置 SchedulerFactory 使用正确的连接字符串
                    var properties = new NameValueCollection
                    {
                        // 基本配置
                        ["quartz.scheduler.instanceName"] = "MicroiJobScheduler",
                        ["quartz.scheduler.instanceId"] = "AUTO",
                        ["quartz.scheduler.idleWaitTime"] = "1000",

                        // 线程池
                        ["quartz.threadPool.type"] = "Quartz.Simpl.SimpleThreadPool, Quartz",
                        ["quartz.threadPool.threadCount"] = "10",

                        // 作业存储 - 必须配置
                        ["quartz.jobStore.type"] = typeof(MicroiTaskSchedulingJobStore).AssemblyQualifiedName,
                        ["quartz.jobStore.driverDelegateType"] = MicroiJobExtension.GetDriverDelegateType(databaseType),
                        ["quartz.jobStore.tablePrefix"] = "microi_job_",
                        ["quartz.jobStore.dataSource"] = "default",
                        ["quartz.jobStore.clustered"] = "true",
                        ["quartz.jobStore.useProperties"] = "false", // 改为 false 可能更稳定
                        ["quartz.jobStore.performSchemaValidation"] = "false",

                        // 序列化 - 必须配置！
                        ["quartz.serializer.type"] = "json",

                        // 数据源
                        ["quartz.dataSource.default.connectionString"] = normalizedConnectionString,
                        ["quartz.dataSource.default.provider"] = MicroiJobExtension.GetProviderName(databaseType, normalizedConnectionString)
                    };
                    MicroiJobExtension.ConfigureTriggerAcquisition((key, value) => properties[key] = value);

                    // 与 DI 宿主入口保持同一自愈动作：Quartz 3.19 的 MySQL 方言依赖
                    // IDX_microi_job_T_NFT_ST / ..._MISFIRE，缺失时所有任务都领不到触发器。
                    if (databaseType == DatabaseType.MySql)
                    {
                        MicroiJobExtension.RepairQuartzTriggerIndexesBeforeSchedulerStart(normalizedConnectionString);
                    }

                    // 创建新的 SchedulerFactory
                    var newFactory = new StdSchedulerFactory(properties);
                    _scheduler = await newFactory.GetScheduler();

                    // 添加监听器
                    _scheduler.ListenerManager.AddJobListener(new MicroiJobListener());
                    _scheduler.ListenerManager.AddSchedulerListener(new MicroiSchedulerListener());

                    // 启动新的 Scheduler
                    await _scheduler.Start();
                    _isInitialized = true;
                    WriteJobLog(OsClientDefault.OsClient, "SchedulerStarted", "分布式任务调度 Scheduler 启动成功", null, 1, success: true);
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"Microi：【❌Error】【{DateTime.Now:yyyy-MM-dd HH:mm:ss}】【分布式任务调度】 Scheduler 启动失败：{ex.Message}");
                }
            }
            finally
            {
                _initLock.Release();
            }
        }

        /// <summary>
        /// 确保 Scheduler 已初始化
        /// </summary>
        private void EnsureInitialized()
        {
            if (!_isInitialized)
            {
                WriteJobLog(OsClientDefault.OsClient, "SchedulerNotInitialized", "任务调度器尚未初始化", "Scheduler 未初始化，请先调用 InitializeAsync 方法。", 2);
            }
        }
        /// <summary>
        /// 获取所有job信息
        /// </summary>
        /// <param name="jobModel"></param>
        public async Task<MicroiJobResult> GetAllJob(MicroiSearchJobModel jobModel)
        {
            try
            {
                var tenantJobs = new List<IJobDetail>();
                // 只读本租户组及历史共享组，避免每次分页逐个读取其它租户的任务。
                foreach (var group in new[] { GetTenantGroup(jobModel.OsClient), LegacyGroup })
                {
                    var keys = await _scheduler.GetJobKeys(GroupMatcher<JobKey>.GroupEquals(group));
                    foreach (var key in keys)
                    {
                        var job = await _scheduler.GetJobDetail(key);
                        if (JobBelongsToTenant(job, jobModel.OsClient))
                            tenantJobs.Add(job);
                    }
                }
                var jobList = tenantJobs.Where(job => string.IsNullOrEmpty(jobModel._Key) || job.Key.Name.Contains(jobModel._Key))
                    .OrderBy(job => job.Key.Group)
                    .Skip((jobModel._PageIndex - 1) * jobModel._PageSize)
                    .Take(jobModel._PageSize);
                var jobs = new List<MicroiJobModel>();
                foreach (var job in jobList)
                    jobs.Add(await PackageJob(job));
                await MergeLastExecutionTimes(jobs, jobModel.OsClient);
                return new MicroiJobResult()
                {
                    Code = 1,
                    Data = jobs,
                    DataCount = tenantJobs.Count
                };
            }
            catch (Exception ex)
            {
                var error = MicroiSchedulingDiagnostics.SafeError(ex);
                WriteJobLog(jobModel?.OsClient, "QueryJobsFailed", "获取全部定时任务失败", error);
                return new MicroiJobResult()
                {
                    Code = 0,
                    Msg = error,
                    DataCount = 0
                };
            }
        }

        public async Task<MicroiJobResult> GetJobByName(List<string> jobNameArr, string osClient = null)
        {
            try
            {
                List<MicroiJobModel> jobs = new List<MicroiJobModel>();
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var jobName in jobNameArr ?? new List<string>())
                {
                    if (jobName.IsNullOrWhiteSpace() || !seen.Add(jobName)) continue;
                    var job = await ReadTenantJob(jobName, osClient);
                    if (job != null)
                        jobs.Add(await PackageJob(job));
                }
                await MergeLastExecutionTimes(jobs, osClient);
                return new MicroiJobResult()
                {
                    Code = 1,
                    Data = jobs,
                    DataCount = jobs.Count,
                    // 元数据中的执行时间不证明调度线程在运行；一并提供当前节点诊断，
                    // 供可信任务管理入口区分“任务已保存”和“实际调度器已启动”。
                    DataAppend = await GetSchedulerDiagnostics(osClient)
                };
            }
            catch (Exception ex)
            {
                var error = MicroiSchedulingDiagnostics.SafeError(ex);
                WriteJobLog(osClient, "QueryJobsByNamesFailed", "按名称获取定时任务失败", error);
                return new MicroiJobResult()
                {
                    Code = 0,
                    Msg = error,
                    DataCount = 0
                };
            }
        }

        public async Task<MicroiJobResult> GetJobDetail(MicroiSearchJobModel jobModel)
        {
            try
            {
                var jobDetail = await ReadTenantJob(jobModel.Name, jobModel.OsClient);
                if (jobDetail == null)
                {
                    return new MicroiJobResult(0, "job不存在：" + jobModel.Name);
                }
                var result = await PackageJob(jobDetail);
                await MergeLastExecutionTimes(new[] { result }, jobModel.OsClient);
                return new MicroiJobResult()
                {
                    Code = 1,
                    Data = result,
                    DataCount = 1
                };
            }
            catch (Exception ex)
            {
                var error = MicroiSchedulingDiagnostics.SafeError(ex);
                WriteJobLog(jobModel?.OsClient, "QueryJobFailed", "获取定时任务详情失败", error, targetId: jobModel?.Name);
                return new MicroiJobResult()
                {
                    Code = 0,
                    Msg = error,
                    DataCount = 0
                };
            }
        }

        /// <summary>
        /// 新增job
        /// </summary>
        /// <param name="addJobModel"></param>
        /// <returns></returns>
        public async Task<MicroiJobResult> AddJob(MicroiAddJobModel addJobModel)
        {
            try
            {
                #region 参数校验

                if (addJobModel.JobType.Equals(MicroiJobConst.JobTypeApiEngineKey))
                {
                    if (addJobModel.ApiEngineKey.IsNullOrWhiteSpace())
                    {
                        return new MicroiJobResult(0, "接口引擎key不能为空");
                    }
                }
                else if ((addJobModel.JobType.Equals(MicroiJobConst.JobTypeDevelopment)))
                {
                    if (addJobModel.DllName.IsNullOrWhiteSpace() || addJobModel.JobPath.IsNullOrWhiteSpace())
                    {
                        return new MicroiJobResult(0, "jobdll、job路径不能为空");
                    }
                }
                else
                {
                    return new MicroiJobResult(0, "任务类型不对");
                }
                if (!CronExpression.IsValidExpression(addJobModel.CronExpression))
                {
                    return new MicroiJobResult(0, "无效的cron表达式");
                }
                var jobKey = await ResolveJobKey(addJobModel.JobName, addJobModel.OsClient);
                if (await _scheduler.CheckExists(jobKey))
                {
                    return new MicroiJobResult(0, "job已存在");
                }

                #endregion 参数校验

                #region 新增job

                Dictionary<string, string> dic = new Dictionary<string, string>();
                dic.Add(MicroiJobConst.Id, addJobModel.JobName);
                dic.Add(MicroiJobConst.JobType, addJobModel.JobType);
                // SaaS多租户：存储OsClient到JobDataMap，任务执行时据此确定租户上下文
                dic.Add(MicroiJobConst.OsClient, addJobModel.OsClient.IsNullOrWhiteSpace() ? OsClientDefault.OsClient : addJobModel.OsClient);
                if (!String.IsNullOrEmpty(addJobModel.JobParam))
                {
                    dic.Add(MicroiJobConst.JobParam, addJobModel.JobParam);
                }
                if (!String.IsNullOrWhiteSpace(addJobModel.TimeZoneId))
                {
                    dic.Add(MicroiJobConst.TimeZoneId, addJobModel.TimeZoneId);
                }
                if (addJobModel.JobType.Equals(MicroiJobConst.JobTypeApiEngineKey))
                {
                    dic.Add(MicroiJobConst.ApiEngineKey, addJobModel.ApiEngineKey);
                }
                JobDataMap jobDataMap = new JobDataMap(dic);
                string dllName = addJobModel.DllName;
                string jobPath = addJobModel.JobPath;
                if (addJobModel.JobType.Equals(MicroiJobConst.JobTypeApiEngineKey))
                {
                    dllName = MicroiJobConst.DLL;
                    jobPath = MicroiJobConst.JobPath;
                }
                //2024-11-11：.net6升级到.net8后，此代码已不可用 --by anderson修改
                // string saveFilePath = $"{Directory.GetCurrentDirectory()}\\{dllName}";
                string saveFilePath2 = $"{Directory.GetCurrentDirectory()}/{(System.Diagnostics.Debugger.IsAttached ? ConfigHelper.GetAppSettings("DebuggerFolder").DosTrimStart('/').DosTrimEnd('/') : "")}/{dllName}";

                var saveFilePath = Path.Combine(AppContext.BaseDirectory, dllName);

                Assembly assembly = Assembly.LoadFrom(saveFilePath);
                var tenantGroup = GetTenantGroup(addJobModel.OsClient);
                var tenantJobKey = new JobKey(addJobModel.JobName, tenantGroup);
                var job = JobBuilder.Create(assembly.GetType(jobPath))
                                  .StoreDurably(true)
                                  .WithIdentity(tenantJobKey)
                                  .WithDescription(addJobModel.JobDesc)
                                  .UsingJobData(jobDataMap)
                                  .Build();
                ITrigger trigger = TriggerBuilder.Create().ForJob(job)
                                            .WithIdentity(addJobModel.JobName, tenantGroup)
                                            .WithCronSchedule(
                                                addJobModel.CronExpression,
                                                schedule => schedule.InTimeZone(ResolveTimeZone(addJobModel.TimeZoneId)))
                                            .WithDescription(addJobModel.CronDesc)
                                            .Build();
                // 单次 Quartz Store 事务同时写 Job 与 Trigger，避免第二步冲突后
                // 留下“Job 已存在但 Trigger 缺失”的半完成运行态。
                await _scheduler.ScheduleJob(job, trigger);

                #endregion 新增触发器

                // 保存job到diy_schedule_job表中，待实现
                return new MicroiJobResult(1, "成功");
            }
            catch (Exception ex)
            {
                return new MicroiJobResult(0, "新增job异常：" + ex.Message);
            }
        }

        /// <summary>
        /// 暂停job
        /// </summary>
        /// <param name="job"></param>
        /// <returns></returns>
        public async Task<MicroiJobResult> PauseJob(MicroiJobModel job)
        {
            try
            {
                var resolvedKey = await ResolveJobKey(job.JobName, job.OsClient);
                var jobDetail = await _scheduler.GetJobDetail(resolvedKey);
                if (jobDetail == null)
                {
                    return new MicroiJobResult(0, "job不存在");
                }
                JobDetailImpl jobDetailImpl = (JobDetailImpl)jobDetail;
                JobKey jobKey = jobDetailImpl.Key;
                await _scheduler.PauseJob(jobKey);
                return new MicroiJobResult(1, "成功");
            }
            catch (Exception ex)
            {
                return new MicroiJobResult(0, "暂停job异常：" + ex.Message);
            }
        }

        /// <summary>
        /// 恢复job
        /// </summary>
        /// <param name="job"></param>
        /// <returns></returns>
        public async Task<MicroiJobResult> ResumeJob(MicroiJobModel job)
        {
            try
            {
                var resolvedKey = await ResolveJobKey(job.JobName, job.OsClient);
                var jobDetail = await _scheduler.GetJobDetail(resolvedKey);
                if (jobDetail == null)
                {
                    return new MicroiJobResult(0, "job不存在");
                }
                JobDetailImpl jobDetailImpl = (JobDetailImpl)jobDetail;
                JobKey jobKey = jobDetailImpl.Key;
                await _scheduler.ResumeJob(jobKey);
                return new MicroiJobResult(1, "成功");
            }
            catch (Exception ex)
            {
                return new MicroiJobResult(0, "恢复job异常：" + ex.Message);
            }
        }

        /// <summary>
        /// 删除job
        /// </summary>
        /// <param name="job"></param>
        /// <returns></returns>
        public async Task<MicroiJobResult> DeleteJob(MicroiJobModel job)
        {
            try
            {
                var resolvedKey = await ResolveJobKey(job.JobName, job.OsClient);
                var jobDetail = await _scheduler.GetJobDetail(resolvedKey);
                if (jobDetail == null)
                {
                    return new MicroiJobResult(0, "job不存在");
                }
                JobDetailImpl jobDetailImpl = (JobDetailImpl)jobDetail;
                JobKey jobKey = jobDetailImpl.Key;
                await _scheduler.DeleteJob(jobKey);
                return new MicroiJobResult(1, "成功");
            }
            catch (Exception ex)
            {
                return new MicroiJobResult(0, "删除job异常：" + ex.Message);
            }
        }

        ///// <summary>
        ///// 启动job
        ///// </summary>
        ///// <param name="job"></param>
        ///// <returns></returns>
        //public async Task<JobResult> StartJob(JobModel job)
        //{
        //    try
        //    {
        //        var jobDetail = await _scheduler.GetJobDetail(new JobKey(job.Id, group));
        //        if (jobDetail == null)
        //        {
        //            return new JobResult(0, "job不存在");
        //        }
        //        JobDetailImpl jobDetailImpl = (JobDetailImpl)jobDetail;
        //        JobKey jobKey = new JobKey(jobDetailImpl.Name, group);
        //        // 依据id去diy_schedule_job表中获取任务名称，待实现
        //        var IsExist = await _scheduler.CheckExists(jobKey);
        //        if (IsExist)
        //        {
        //            await _scheduler.TriggerJob(jobKey);
        //        }
        //        return new JobResult(1, "成功");
        //    }
        //    catch (Exception ex)
        //    {
        //        return new JobResult(0, ex.Message);
        //    }

        //}

        ///// <summary>
        ///// 设置trigger
        ///// </summary>
        ///// <param name="triggerDataModel"></param>
        ///// <returns></returns>
        //public async Task<JobResult> AddTrigger(AddTriggerModel triggerDataModel)
        //{
        //    try
        //    {
        //        if (triggerDataModel.Cron.IsNullOrWhiteSpace() || triggerDataModel.JobName.IsNullOrWhiteSpace())
        //        {
        //            return new JobResult(0, "cron表达式和job名称不能为空");
        //        }
        //        if (!CronExpression.IsValidExpression(triggerDataModel.Cron))
        //        {
        //            return new JobResult(0, "无效的cron表达式");
        //        }
        //        string action = "add";
        //        var job = await _scheduler.GetJobDetail(new JobKey(triggerDataModel.JobName, group));
        //        if(job == null)
        //        {
        //            return new JobResult(0, "job不存在");
        //        }
        //        var triggerModel = await _scheduler.GetTriggersOfJob(new JobKey(triggerDataModel.JobName, group));
        //        if (triggerModel != null)
        //            action = "edit";

        //        ITrigger trigger = TriggerBuilder.Create().ForJob(job)
        //                                      .WithIdentity(triggerDataModel.JobName, group)
        //                                      .WithCronSchedule(triggerDataModel.Cron)
        //                                      .WithDescription(triggerDataModel.CronDesc)
        //                                      .Build();
        //        if (action.Equals("add"))
        //        {
        //            await _scheduler.ScheduleJob(trigger);
        //        }
        //        else
        //        {
        //            await _scheduler.RescheduleJob(new TriggerKey(triggerDataModel.JobName, group), trigger);
        //        }
        //        return new JobResult(1,"成功");

        //    }
        //    catch (Exception ex)
        //    {
        //        return new JobResult(0, ex.Message);
        //    }
        //}

        /// <summary>
        /// 修改job触发器
        /// </summary>
        /// <param name="addJobModel"></param>
        /// <returns></returns>
        public async Task<MicroiJobResult> UpdateJob(MicroiAddJobModel addJobModel)
        {
            try
            {
                if (!CronExpression.IsValidExpression(addJobModel.CronExpression))
                {
                    return new MicroiJobResult(0, "无效的cron表达式");
                }
                var resolvedKey = await ResolveJobKey(addJobModel.JobName, addJobModel.OsClient);
                var job = await _scheduler.GetJobDetail(resolvedKey);
                if (job == null)
                {
                    return new MicroiJobResult(0, "job不存在");
                }

                // UpdateJob historically changed only the trigger. That left the
                // old JobParam/ApiEngineKey/OsClient in the durable Quartz row, so
                // edited backup scope and retention settings never reached the
                // next execution. Replace the durable job data atomically before
                // rescheduling the trigger.
                job.JobDataMap[MicroiJobConst.Id] = addJobModel.JobName;
                job.JobDataMap[MicroiJobConst.JobType] = addJobModel.JobType ?? "";
                job.JobDataMap[MicroiJobConst.OsClient] = addJobModel.OsClient.IsNullOrWhiteSpace()
                    ? OsClientDefault.OsClient
                    : addJobModel.OsClient;
                job.JobDataMap[MicroiJobConst.JobParam] = addJobModel.JobParam ?? "";
                var timeZoneId = addJobModel.TimeZoneId;
                if (timeZoneId.IsNullOrWhiteSpace()
                    && job.JobDataMap.ContainsKey(MicroiJobConst.TimeZoneId))
                {
                    timeZoneId = job.JobDataMap.GetString(MicroiJobConst.TimeZoneId);
                }
                job.JobDataMap[MicroiJobConst.TimeZoneId] = timeZoneId ?? "";
                if (addJobModel.JobType == MicroiJobConst.JobTypeApiEngineKey)
                {
                    job.JobDataMap[MicroiJobConst.ApiEngineKey] = addJobModel.ApiEngineKey ?? "";
                }
                await _scheduler.AddJob(job, true);

                // 获取任务的当前状态
                var jobKey = job.Key;
                var triggers = await _scheduler.GetTriggersOfJob(jobKey);

                // 检查是否有触发器处于暂停状态
                var isPaused = triggers.Any(t =>
                {
                    var triggerState = _scheduler.GetTriggerState(t.Key).GetAwaiter().GetResult(); // 获取触发器状态
                    return triggerState == TriggerState.Paused;
                });

                var existingTrigger = triggers.FirstOrDefault();
                var triggerKey = existingTrigger?.Key
                    ?? new TriggerKey(addJobModel.JobName, jobKey.Group);
                ITrigger trigger = TriggerBuilder.Create().ForJob(job)
                                              .WithIdentity(triggerKey)
                                              .WithCronSchedule(
                                                  addJobModel.CronExpression,
                                                  schedule => schedule.InTimeZone(ResolveTimeZone(timeZoneId)))
                                              .WithDescription(addJobModel.CronDesc)
                                              .Build();

                if (existingTrigger == null)
                    await _scheduler.ScheduleJob(trigger);
                else
                    await _scheduler.RescheduleJob(triggerKey, trigger);

                // 如果任务原本是暂停状态，则手动暂停
                if (isPaused)
                {
                    await _scheduler.PauseJob(jobKey);
                }

                return new MicroiJobResult(1, "成功");
            }
            catch (Exception ex)
            {
                return new MicroiJobResult(0, "修改job异常：" + ex.Message);
            }
        }

        /// <summary>
        /// 获取job当前状态
        /// </summary>
        /// <param name="triggerState"></param>
        /// <returns></returns>
        private string GetTriggerState(TriggerState triggerState)
        {
            switch (triggerState)
            {
                case TriggerState.Normal:
                    return "正常";

                case TriggerState.Complete:
                    return "完成";

                case TriggerState.Blocked:
                    return "阻塞";

                case TriggerState.Error:
                    return "异常";

                case TriggerState.Paused:
                    return "暂停";

                case TriggerState.None:
                    return "不存在";
            }
            return "正常";
        }

        /// <summary>
        /// 组装job数据
        /// </summary>
        /// <param name="job"></param>
        /// <returns></returns>
        private async Task<MicroiJobModel> PackageJob(IJobDetail job)
        {
            // 空参数是旧 Quartz 记录的合法状态。一次非抛出读取即可保留既有字符串值。
            var map = job.JobDataMap;
            map.TryGetValue(MicroiJobConst.JobParam, out var jobParam);
            map.TryGetValue(MicroiJobConst.Id, out var jobId);
            map.TryGetValue(MicroiJobConst.JobType, out var jobType);
            map.TryGetValue(MicroiJobConst.TimeZoneId, out var timeZoneId);
            MicroiJobModel model = new MicroiJobModel()
            {
                JobName = job.Key.Name,
                Group = job.Key.Group,
                JobDesc = job.Description,
                Id = jobId as string ?? job.Key.Name,
                JobParam = jobParam as string ?? "",
                Status = "未调度",
                JobType = jobType as string ?? (job.JobType == typeof(MicroiApiEngineJob)
                    ? MicroiJobConst.JobTypeApiEngineKey : MicroiJobConst.JobTypeDevelopment),
                TimeZoneId = timeZoneId as string,
                OsClient = MicroiTaskSchedulingPolicy.GetTenant(job),
            };
            var trigger = await ReadScheduleTrigger(_scheduler, job.Key);
            if (trigger != null)
            {
                var state = await _scheduler.GetTriggerState(trigger.Key);
                var cronTriggerModel = trigger as ICronTrigger;
                model.TimeZoneId = cronTriggerModel?.TimeZone?.Id ?? model.TimeZoneId;
                model.Status = GetTriggerState(state);
                model.LastTime = ScheduleRuntimeTimeWriter.FormatFireTime(trigger.GetPreviousFireTimeUtc());
                model.NextTime = ScheduleRuntimeTimeWriter.FormatFireTime(trigger.GetNextFireTimeUtc());
                model.CronDesc = trigger.Description;
                model.CronExpression = cronTriggerModel?.CronExpressionString;
            }
            return model;
        }

        internal static async Task<ITrigger> ReadScheduleTrigger(IScheduler scheduler, JobKey key,
            CancellationToken cancellationToken = default, TriggerKey temporaryTrigger = null)
        {
            // 平台登记的周期任务以同组同名触发器为准。定制 IJob 可使用其它名称的 Cron；
            // 临时触发器不能替换已有周期计划。没有 Cron 的独立任务保留原简单触发器语义。
            var triggers = await scheduler.GetTriggersOfJob(key, cancellationToken).ConfigureAwait(false);
            if (temporaryTrigger != null)
                triggers = triggers.Where(trigger => !temporaryTrigger.Equals(trigger.Key)).ToArray();
            var registered = triggers.FirstOrDefault(trigger => IsRegisteredSchedule(trigger, key));
            return (registered is ICronTrigger ? registered : null)
                ?? triggers.FirstOrDefault(trigger => trigger is ICronTrigger)
                ?? registered
                ?? triggers.FirstOrDefault(trigger => trigger.GetNextFireTimeUtc().HasValue)
                ?? triggers.FirstOrDefault();
        }

        internal static async Task<ITrigger> ReadRegisteredCronTrigger(IScheduler scheduler, JobKey jobKey,
            TriggerKey triggerKey, CancellationToken cancellationToken)
        {
            var trigger = await scheduler.GetTrigger(triggerKey, cancellationToken).ConfigureAwait(false);
            return trigger is ICronTrigger && jobKey.Equals(trigger.JobKey) ? trigger : null;
        }

        private static async Task MergeLastExecutionTimes(IReadOnlyList<MicroiJobModel> jobs, string osClient)
        {
            if (jobs.Count == 0 || string.IsNullOrWhiteSpace(osClient)) return;
            try
            {
                // 重建 Cron 和手动触发时，已存的最后一次执行可能比周期触发器记录更新。
                var times = await ScheduleRuntimeTimeWriter.ReadLastExecutionsAsync(
                    osClient, jobs.Select(job => job.JobName).ToArray()).ConfigureAwait(false);
                foreach (var job in jobs)
                    if (times.TryGetValue(job.JobName, out var persisted))
                        job.LastTime = ScheduleRuntimeTimeWriter.LatestExecutionTime(persisted, job.LastTime);
            }
            catch (Exception)
            {
                // 可选投影失败时保留真实 Quartz 信息，管理列表仍可读取。
            }
        }

        private async Task<object> GetSchedulerDiagnostics(string osClient)
        {
            var metadata = await _scheduler.GetMetaData();
            using var hash = SHA256.Create();
            var instanceHash = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(_scheduler.SchedulerInstanceId)))
                .Replace("-", "").Substring(0, 16).ToLowerInvariant();
            return new
            {
                Acquisition = MicroiSchedulingDiagnostics.Read(NormalizeJobTenant(osClient)),
                Scheduler = new
                {
                    _scheduler.SchedulerName,
                    _scheduler.IsStarted,
                    _scheduler.InStandbyMode,
                    _scheduler.IsShutdown,
                    metadata.RunningSince,
                    metadata.NumberOfJobsExecuted,
                    metadata.ThreadPoolSize,
                    metadata.JobStoreSupportsPersistence,
                    metadata.JobStoreClustered,
                    InstanceHash = instanceHash
                }
            };
        }

        private static TimeZoneInfo ResolveTimeZone(string timeZoneId)
        {
            if (timeZoneId.IsNullOrWhiteSpace()) return TimeZoneInfo.Local;
            var candidates = new List<string> { timeZoneId.Trim() };
            if (string.Equals(timeZoneId, "Asia/Shanghai", StringComparison.OrdinalIgnoreCase))
            {
                candidates.Add("China Standard Time");
            }
            else if (string.Equals(timeZoneId, "China Standard Time", StringComparison.OrdinalIgnoreCase))
            {
                candidates.Add("Asia/Shanghai");
            }
            foreach (var candidate in candidates.Distinct(StringComparer.OrdinalIgnoreCase))
            {
                try { return TimeZoneInfo.FindSystemTimeZoneById(candidate); }
                catch (TimeZoneNotFoundException) { }
                catch (InvalidTimeZoneException) { }
            }
            throw new ArgumentException($"找不到 Quartz 时区：{timeZoneId}");
        }

        public void SyncTaskTime()
        {
            // 每个宿主只启动一个时间同步循环，诊断窗口由该循环顺序维护。
            if (Interlocked.Exchange(ref _timeSyncStarted, 1) != 0) return;
            Task.Run(async () =>
            {
                while (!_cts.Token.IsCancellationRequested)
                {
                    try
                    {
                        await Task.Delay(TimeSpan.FromMinutes(1), _cts.Token);
                    }
                    catch (TaskCanceledException)
                    {
                        // 正常取消，退出循环
                        break;
                    }
                    try
                    {
                        // SaaS多租户：遍历所有租户，同步每个租户的定时任务
                        var osClientKeys = OsClientExtend.ClientList.Keys.ToList();
                        foreach (var osClient in osClientKeys)
                        {
                            try
                            {
                                await SyncTenantTaskTime(osClient);
                            }
                            catch (Exception ex)
                            {
                                WriteTimeSyncWarning(osClient, "TenantScheduleSyncFailed", "租户定时任务同步失败", MicroiSchedulingDiagnostics.SafeError(ex));
                            }
                        }
                    }
                    catch (Exception ex)
                    {
                        WriteTimeSyncWarning(OsClientDefault.OsClient, "ScheduleSyncLoopFailed", "任务调度后台同步循环异常", MicroiSchedulingDiagnostics.SafeError(ex));
                    }
                }
                WriteJobLog(OsClientDefault.OsClient, "ScheduleSyncStopped", "任务调度后台同步已停止", "后台同步任务已正常停止。", 1, success: true);
            }, _cts.Token);
        }

        private void WriteTimeSyncWarning(string osClient, string action, string title, string content)
        {
            if (string.IsNullOrWhiteSpace(osClient)) osClient = OsClientDefault.OsClient;
            if (string.IsNullOrWhiteSpace(osClient)) return;

            var now = _timeProvider.GetUtcNow();
            var window = now.UtcTicks / TimeSyncWarningInterval.Ticks;
            if (_timeSyncWarningWindow != window)
            {
                _queuedTimeSyncWarnings.Clear();
                _timeSyncWarningWindow = window;
            }

            var warning = (Tenant: NormalizeJobTenant(osClient), Action: action, Content: content);
            if (_queuedTimeSyncWarnings.Contains(warning)) return;

            // 每个节点只接受一次相同摘要。节点共享时间窗口和事件 ID，
            // 由现有 MongoDB 按 ID 合并持久记录，无需在故障路径上另读 Redis。
            var identity = string.Join('\0',
                "TimeSyncWarning", warning.Tenant, window.ToString(CultureInfo.InvariantCulture), action, content
            );
            var eventId = new Guid(SHA256.HashData(Encoding.UTF8.GetBytes(identity)).AsSpan(0, 16)).ToString("N");
            try
            {
                if (MicroiEngine.QueueSysLog(new SysLogParam
                    {
                        EventId = eventId, OsClient = osClient, OccurredAt = now.LocalDateTime,
                        Category = "System", Source = "Job", Type = "Job", TargetType = "Job",
                        Action = action, Title = title, Content = content, Level = 2
                    }))
                    _queuedTimeSyncWarnings.Add(warning);
            }
            catch
            {
                // 日志不可用不能中断同步。未被接受的摘要可在下一轮重试。
            }
        }

        /// <summary>
        /// 同步单个租户的定时任务时间
        /// </summary>
        private async Task SyncTenantTaskTime(string osClient)
        {
            // 周期校对继续覆盖其它节点完成的任务和触发器配置变化；一次主库投影读取，
            // 避免走表单数据访问链路。常规执行完成后由 Quartz 监听器立即写回。
            // 允许停用节点投影旧节点在共享作业库中的真实进展；此处只读取触发器，
            // 不调用领取、补跑或推进时间，跳过事件也不会作为执行时间。
            var rows = await _readActiveRuntimeRows(osClient);
            var missingTriggers = 0;
            var failures = 0;
            string firstError = null;
            foreach (var observed in rows)
            {
                try
                {
                    var jobName = observed.Value<string>("JobName");
                    // 新租户组已经由名字隔离，快速路径不用读取 JobDataMap 或触发器状态。
                    // 缺失时再按历史任务的 JobDataMap 验证租户归属并读取其计划。
                    var tenantKey = new JobKey(jobName, GetTenantGroup(osClient));
                    var trigger = await ReadRegisteredCronTrigger(_scheduler, tenantKey,
                        new TriggerKey(jobName, tenantKey.Group), _cts.Token);
                    if (trigger == null)
                    {
                        var job = await ReadTenantJob(jobName, osClient);
                        trigger = job == null ? null : await ReadScheduleTrigger(_scheduler, job.Key);
                    }
                    if (trigger == null)
                    {
                        missingTriggers++;
                        continue;
                    }

                    var lastTime = ScheduleRuntimeTimeWriter.FormatFireTime(trigger.GetPreviousFireTimeUtc());
                    var nextTime = ScheduleRuntimeTimeWriter.FormatFireTime(trigger.GetNextFireTimeUtc());
                    if (ScheduleRuntimeTimeWriter.HasChanged(observed, lastTime, nextTime))
                        await _writeRuntimeTimes(osClient, observed, lastTime, nextTime);
                }
                catch (Exception ex)
                {
                    failures++;
                    firstError ??= MicroiSchedulingDiagnostics.SafeError(ex);
                }
            }

            // 共库切换时未登记任务保留历史时间，健康任务继续刷新，只合并重复故障摘要。
            if (missingTriggers > 0 || failures > 0)
                WriteTimeSyncWarning(osClient, "ScheduleTimeSyncIncomplete", "定时任务时间同步未全部完成",
                    FormattableString.Invariant($"无运行触发器 {missingTriggers} 个，读取或写回失败 {failures} 个。{firstError}"));
        }
        
        /// <summary>
        /// 停止后台任务（优雅关闭）
        /// </summary>
        public void Stop()
        {
            try
            {
                _cts.Cancel();
                WriteJobLog(OsClientDefault.OsClient, "SchedulerStopping", "任务调度引擎正在停止", "已发出后台任务取消信号。", 1, success: true);
            }
            catch (Exception ex)
            {
                WriteJobLog(OsClientDefault.OsClient, "SchedulerStopFailed", "任务调度引擎停止失败", ex.ToString(), 3);
            }
        }
    }
}
