using System;
using System.Threading.Tasks;
using Dos.Common;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>定时任务保存与运行态回读的通用原子，供 V8 与 MCP 共同调用，保持事务所有权不变。</summary>
    public static class ScheduleJobService
    {
        public static async Task<DosResult<object>> SaveAsync(string osClient, JObject param, bool persistMetadata = true)
        {
            try
            {
                var jobName = param["JobName"].Val<string>();
                var cronExpression = param["CronExpression"].Val<string>();
                var jobType = param["JobType"].Val<string>() ?? "1";
                if (jobName.DosIsNullOrWhiteSpace()) return new DosResult<object>(0, null, "JobName 不能为空");
                if (cronExpression.DosIsNullOrWhiteSpace()) return new DosResult<object>(0, null, "CronExpression 不能为空");
                // 保留任务身份同时检查新名称和当前行，防止用旧 Id + 新名称或 CI 排序绕过。
                var reserved = string.Equals(jobName, PublicResourceOffloadRuntime.ScheduledJobId, StringComparison.OrdinalIgnoreCase);
                var id = param["JobId"].Val<string>() ?? param["Id"].Val<string>();
                // RuntimeOnly 的当前行可能仍在表单事务中，不能另开连接读取该行。
                // 这一路本就由当前租户超管 V8 原子授权；正式 MCP 保存必须核实既有身份。
                if (persistMetadata)
                {
                    JObject current;
                    try
                    {
                        // 权限门禁只能读当前主库；不走 FormEngine/DbRead 的延迟副本或数据过滤事件。
                        current = ReadExistingJobIdentity(OsClientExtend.GetClient(osClient)?.Db, id, jobName);
                    }
                    catch
                    {
                        return new DosResult<object>(0, null, "任务原有身份读取失败；未修改调度运行态。");
                    }
                    if (current != null)
                    {
                        if (id.DosIsNullOrWhiteSpace()) id = current.Value<string>("Id");
                        reserved |= string.Equals(current.Value<string>("JobName"), PublicResourceOffloadRuntime.ScheduledJobId, StringComparison.OrdinalIgnoreCase);
                    }
                }
                // 固定任务的 MCP 通用写权限不足以授权存储控制面；先验证再产生任何副作用。
                if (reserved)
                {
                    if (jobType != "1" || !PublicResourceOffloadRuntime.IsScheduleIdentity(
                        osClient, jobName, param["ApiEngineKey"].Val<string>()))
                        return new DosResult<object>(0, null, "热点资源固定任务不能改名或重定向，只能绑定当前存储主租户及指定原生入口。");
                    if (!await PublicResourceOffloadRuntime.CanSaveScheduleAsync(osClient).ConfigureAwait(false))
                        return new DosResult<object>(1002, null, "热点资源调度需要当前存储主租户管理员会话，访问密钥或普通任务角色不适用。");
                }
                if (id.DosIsNullOrWhiteSpace()) id = Ulid.NewUlid().ToString();

                var model = new MicroiAddJobModel
                {
                    Id = id,
                    JobName = jobName,
                    DllName = param["DllName"].Val<string>() ?? "",
                    JobPath = param["JobPath"].Val<string>() ?? "",
                    JobDesc = param["JobDesc"].Val<string>() ?? param["Description"].Val<string>() ?? "",
                    JobParam = param["JobParam"].Val<string>() ?? "",
                    CronDesc = param["CronDesc"].Val<string>() ?? "",
                    CronExpression = cronExpression,
                    TimeZoneId = param["TimeZoneId"].Val<string>() ?? "",
                    JobType = jobType,
                    ApiEngineKey = param["ApiEngineKey"].Val<string>() ?? "",
                    OsClient = osClient
                };

                var quartzExisting = await MicroiEngine.Job.GetJobDetail(
                    new MicroiSearchJobModel
                    {
                        Name = jobName,
                        OsClient = osClient
                    });
                var result = quartzExisting.Code == 1
                    ? await MicroiEngine.Job.UpdateJob(model)
                    : await MicroiEngine.Job.AddJob(model);
                // 两个管理节点可能同时判断任务不存在。共享 Quartz JobStore 会
                // 保证只有一个 Add 成功；另一个节点在看到“已存在”后转为更新，
                // 让 MCP 创建/更新保持幂等而不是把竞态暴露为失败。
                if (result.Code != 1
                    && ((result.Msg ?? "").IndexOf("已存在", StringComparison.OrdinalIgnoreCase) >= 0
                        || (result.Msg ?? "").IndexOf("already exists", StringComparison.OrdinalIgnoreCase) >= 0))
                {
                    result = await MicroiEngine.Job.UpdateJob(model);
                }
                if (result.Code != 1) return new DosResult<object>(result.Code, result.Data, result.Msg);

                var quartzReadback = await MicroiEngine.Job.GetJobDetail(
                    new MicroiSearchJobModel
                    {
                        Name = jobName,
                        OsClient = osClient
                    });
                if (quartzReadback.Code != 1 || quartzReadback.Data == null)
                {
                    return new DosResult<object>(
                        0,
                        new { JobId = id, JobName = jobName, QuartzSaved = true },
                        "Quartz 已保存任务，但运行态回读失败；请先回读后再决定是否重试。");
                }

                var runtime = JObject.FromObject(quartzReadback.Data);
                if (!persistMetadata)
                {
                    return new DosResult<object>(1, new
                    {
                        JobId = id,
                        JobName = jobName,
                        QuartzSaved = true,
                        MetadataSaved = false,
                        Status = runtime["Status"]?.ToString() ?? "正常",
                        LastTime = runtime["LastTime"]?.ToString() ?? "",
                        NextTime = runtime["NextTime"]?.ToString() ?? "",
                        Message = "调度运行态已回读；任务元数据由调用方表单事务保存。"
                    });
                }
                var jobData = new JObject
                {
                    ["Id"] = id,
                    ["OsClient"] = osClient,
                    ["_InvokeType"] = "Server",
                    ["JobName"] = jobName,
                    ["DllName"] = model.DllName ?? "",
                    ["JobPath"] = model.JobPath ?? "",
                    ["JobDesc"] = model.JobDesc ?? "",
                    ["Description"] = model.JobDesc ?? "",
                    ["JobParam"] = model.JobParam ?? "",
                    ["CronDesc"] = model.CronDesc ?? "",
                    ["CronExpression"] = model.CronExpression ?? "",
                    ["JobType"] = model.JobType ?? "1",
                    ["ApiEngineKey"] = model.ApiEngineKey ?? "",
                    ["Status"] = runtime["Status"]?.DeepClone() ?? "正常",
                    ["LastTime"] = runtime["LastTime"]?.DeepClone() ?? "",
                    ["NextTime"] = runtime["NextTime"]?.DeepClone() ?? ""
                };
                var persistResult = await PlatformMetadataUpsertService.SaveAsync(
                    osClient,
                    "diy_schedule_job",
                    jobData,
                    "JobName",
                    "定时任务");
                if (persistResult.Code != 1)
                {
                    return new DosResult<object>(
                        0,
                        new
                        {
                            JobId = id,
                            JobName = jobName,
                            QuartzSaved = true,
                            MetadataSaved = false
                        },
                        "Quartz 已保存任务，但 diy_schedule_job 持久化失败：" + persistResult.Msg);
                }

                // 只在已提交元数据之后接管；RuntimeOnly 已在上方返回，不跨表单事务写标记。
                // 暂停的合法任务也接管旧宿主，保证用户暂停不会变成后台继续运行。
                if (jobName == PublicResourceOffloadRuntime.ScheduledJobId)
                {
                    var handoff = await PublicResourceOffloadRuntime.AdoptSavedScheduleAsync(
                        osClient, jobName, model.ApiEngineKey).ConfigureAwait(false);
                    if (handoff.Code != 1) return new DosResult<object>(0,
                        new { JobId = id, JobName = jobName, QuartzSaved = true, MetadataSaved = true,
                            SchedulerHandoffConfirmed = false },
                        "任务已保存，但热点资源调度接管尚未确认；先回读任务与运行状态，勿盲目重建任务。");
                }
                return new DosResult<object>(1, new
                {
                    JobId = id,
                    JobName = jobName,
                    QuartzSaved = true,
                    MetadataSaved = true,
                    Status = jobData["Status"]?.ToString(),
                    LastTime = jobData["LastTime"]?.ToString(),
                    NextTime = jobData["NextTime"]?.ToString(),
                    Message = "定时任务已保存并完成 Quartz/数据库双回读"
                });
            }
            catch (Exception ex)
            {
                return new DosResult<object>(0, null, "保存定时任务失败：" + ex.Message);
            }
        }

        // 仅在可信原子中选择主库；测试可用真实 ORM 的内存提供程序验证参数化和超时。
        // 不排除软删除记录：保留任务旧 Id 不能借删除状态改名绕过存储控制面权限。
        internal static JObject ReadExistingJobIdentity(DbSession primary, string id, string jobName)
        {
            if (primary == null) throw new InvalidOperationException("ScheduleIdentityPrimaryUnavailable");
            var byId = !id.DosIsNullOrWhiteSpace();
            var identity = byId ? id : jobName;
            if (identity.DosIsNullOrWhiteSpace()) throw new InvalidOperationException("ScheduleIdentityRequired");
            var rows = JArray.FromObject(primary.FromSql(byId
                ? "SELECT Id,JobName FROM diy_schedule_job WHERE Id=@identity"
                : "SELECT Id,JobName FROM diy_schedule_job WHERE JobName=@identity")
                .AddInParameter("@identity", identity).SetCommandTimeout(5).ToArray());
            if (rows.Count == 0) return null;
            if (rows.Count != 1 || !(rows[0] is JObject row)
                || row.Value<string>("Id").DosIsNullOrWhiteSpace()
                || row.Value<string>("JobName").DosIsNullOrWhiteSpace())
                throw new InvalidOperationException("ScheduleIdentityAmbiguous");
            return row;
        }
    }
}
