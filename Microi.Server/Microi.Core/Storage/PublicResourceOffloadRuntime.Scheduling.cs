using System;
using System.Globalization;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;
using StackExchange.Redis;

namespace Microi.net
{
    public static partial class PublicResourceOffloadRuntime
    {
        public const string ScheduledJobId = "microiPublicResourceOffloadScheduler";
        public const string SchedulerApiEngineKey = "mci-file-resource-scheduler";

        internal static bool IsScheduleIdentity(string owner, string jobName, string apiEngineKey) =>
            string.Equals(owner, OsClientDefault.OsClient, StringComparison.OrdinalIgnoreCase)
            && jobName == ScheduledJobId && apiEngineKey == SchedulerApiEngineKey;

        // MCP 通用 Job 写权限不等于存储控制面权限；只对这个固定任务补主库管理员复核。
        // 身份来自服务器令牌/可信后台作用域，不接受请求 JSON 中的 User、Level 或 OsClient。
        internal static async Task<bool> CanSaveScheduleAsync(string owner)
        {
            try
            {
                var actor = V8TrustedExecutionContext.CurrentUser;
                var tenant = V8TrustedExecutionContext.CurrentOsClient;
                if (actor == null)
                {
                    var token = await DiyToken.GetCurrentToken().ConfigureAwait(false);
                    actor = token?.CurrentUser; tenant = token?.OsClient;
                }
                return string.Equals(tenant, owner, StringComparison.OrdinalIgnoreCase)
                    && actor != null && !UserAccessKeySecurity.IsSession(actor)
                    && actor.Value<int?>("Level") >= DiyCommon.MaxRoleLevel
                    && PlatformAdministratorSecurity.IsCurrentPlatformAdministrator(owner, actor);
            }
            catch { return false; }
        }

        // 仅现有管理员保存确认元数据持久化后调用；表单事务 RuntimeOnly 不提前跨写。
        // 接管失败明确返回部分保存，不能把任务已保存误称调度已运行。
        internal static async Task<DosResult> AdoptSavedScheduleAsync(string owner, string jobName, string apiEngineKey)
        {
            if (!IsScheduleIdentity(owner, jobName, apiEngineKey)) return new DosResult(0, null, "OffloadNativeScheduleContextRequired");
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            try
            {
                var b = await GenericAwaitBudgetAsync(BindAsync(owner), timeout.Token).ConfigureAwait(false);
                RequireCurrentSchedule(b, false);
                var result = await MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam
                { OsClient = owner, Key = "PublicResourceOffload:tick", Expiry = TimeSpan.FromSeconds(30),
                    AcquireTimeout = TimeSpan.FromSeconds(1), CancellationToken = timeout.Token }, async lease =>
                {
                    RequireCurrentSchedule(b, false);
                    await GenericAwaitBudgetAsync(WriteSignedFencedAsync(b, RootKey(b) + "scheduler-handoff",
                        new JObject { ["JobName"] = ScheduledJobId, ["AdoptedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
                            ["AdoptedBy"] = "CommittedAdministratorSave" }, lease, timeout.Token), timeout.Token).ConfigureAwait(false);
                }).ConfigureAwait(false);
                if (result.Code != 1 || !await GenericAwaitBudgetAsync(SchedulerOwnsPumpAsync(b), timeout.Token).ConfigureAwait(false))
                    return new DosResult(0, null, "OffloadScheduleHandoffPending");
                return new DosResult(1, new { State = "OwnedByTaskScheduler", WorkPerformed = false });
            }
            catch { return new DosResult(0, null, "OffloadScheduleHandoffPending"); }
        }

        // Only MicroiApiEngineJob's fixed native dispatch invokes this method. The
        // entire runtime type is blocked by Jint's CLR MemberFilter in this patch.
        // No editor-supplied user, source URL, credentials or success state is read.
        public static async Task<DosResult> RunScheduledTickAsync(string owner, string jobName,
            string apiEngineKey, string runId, CancellationToken cancellationToken)
        {
            if (!IsScheduleIdentity(owner, jobName, apiEngineKey)
                || string.IsNullOrWhiteSpace(runId) || runId.Length > 200)
                return new DosResult(0, null, "OffloadNativeScheduleContextRequired");
            return await RunPumpAsync(owner, true, cancellationToken).ConfigureAwait(false);
        }

        private static void RequireCurrentSchedule(Binding binding, bool requireActive = true)
        {
            // Read the authoritative primary, not JobDataMap's historical snapshot.
            // Duplicate, disabled, deleted, redirected or unavailable rows fail closed.
            var rows = JArray.FromObject(binding.Client.Db.FromSql(
                "SELECT JobName,ApiEngineKey,JobType,Status FROM diy_schedule_job "
                + "WHERE JobName=@name AND (IsDeleted IS NULL OR IsDeleted=0)")
                .AddInParameter("@name", ScheduledJobId).SetCommandTimeout(5).ToArray());
            RequireActiveScheduleRows(rows, requireActive);
        }

        private static void RequireActiveScheduleRows(JArray rows, bool requireActive = true)
        {
            if (rows.Count != 1 || rows[0].Value<string>("JobName") != ScheduledJobId
                || rows[0].Value<string>("ApiEngineKey") != SchedulerApiEngineKey
                || rows[0].Value<string>("JobType") != "1"
                || requireActive && rows[0].Value<string>("Status") != "正常"
                || !requireActive && rows[0].Value<string>("Status") != "正常" && rows[0].Value<string>("Status") != "暂停")
                throw new InvalidOperationException("OffloadScheduleNotActive");
        }

        private static async Task<bool> SchedulerOwnsPumpAsync(Binding binding)
        {
            var durable = await ReadDurableAsync(binding,"control:scheduler-handoff").ConfigureAwait(false);
            if (durable != null)
            {
                if (durable.Value<string>("JobName") != ScheduledJobId) throw new InvalidOperationException("OffloadScheduleHandoffInvalid");
                return true;
            }
            var wire = await binding.Redis.StringGetAsync(RootKey(binding) + "scheduler-handoff").ConfigureAwait(false);
            if (!wire.HasValue) return false;
            var marker = PublicResourceOffloadProtocol.Open(wire.ToString(), binding.Owner, binding.SigningSecret);
            // An unreadable marker must not silently resume legacy execution.
            if (marker?.Value<string>("JobName") != ScheduledJobId)
                throw new InvalidOperationException("OffloadScheduleHandoffInvalid");
            return true;
        }

        private static async Task WriteSignedFencedAsync(Binding binding, string key, JObject state,
            IMicroiLockLease lease, CancellationToken token = default)
        {
            token.ThrowIfCancellationRequested();
            await lease.EnsureHeldAsync().ConfigureAwait(false);
            token.ThrowIfCancellationRequested();
            const string script = @"
local old = redis.call('GET', KEYS[2])
local incoming = ARGV[1]
if old and (#old > #incoming or (#old == #incoming and old > incoming)) then return 0 end
redis.call('SET', KEYS[2], incoming)
redis.call('SET', KEYS[1], ARGV[2])
return 1";
            var written = (long)await binding.Redis.ScriptEvaluateAsync(script,
                new RedisKey[] { key, key + ":fence" },
                new RedisValue[] { lease.FencingToken.ToString(CultureInfo.InvariantCulture),
                    PublicResourceOffloadProtocol.Seal(state, binding.Owner, binding.SigningSecret) }).ConfigureAwait(false);
            if (written != 1) throw new InvalidOperationException("OffloadScheduleStateNotAcknowledged");
            if (key == RootKey(binding) + "scheduler-handoff")
            {
                var previous = await ReadDurableAsync(binding,"control:scheduler-handoff").ConfigureAwait(false);
                PreservePersistentState(previous,state);
                await WriteDurableAsync(binding,"control:scheduler-handoff",state,lease,token).ConfigureAwait(false);
            }
        }

        private static async Task<DosResult> RunPumpAsync(string owner, bool scheduled, CancellationToken token)
        {
            try
            {
                var binding = await BindAsync(owner).ConfigureAwait(false);
                // 只有旧 Disabled/handoff 已持久迁移后才能直接早退。
                if (!scheduled && await LegacyControlMigrationCompleteAsync(binding).ConfigureAwait(false)
                    && await SchedulerOwnsPumpAsync(binding).ConfigureAwait(false))
                    return new DosResult(1, new { State = "OwnedByTaskScheduler", WorkPerformed = false });
                if (scheduled) RequireCurrentSchedule(binding);
                JObject progress = null;
                using var budget = CancellationTokenSource.CreateLinkedTokenSource(token);
                budget.CancelAfter(TimeSpan.FromMinutes(4));
                var locked = await MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam
                {
                    OsClient = owner, Key = "PublicResourceOffload:tick", Expiry = TimeSpan.FromSeconds(30),
                    AcquireTimeout = TimeSpan.FromSeconds(1), AutoRenew = true,
                    MaxLeaseDuration = TimeSpan.FromMinutes(5), CancellationToken = token
                }, async lease =>
                {
                    // 元数据迁移也在任务暂停/删除时执行，不运行该任务或恢复旧宿主复制。
                    using var lifetime = new PublicResourceLeaseCancellation(lease, budget.Token);
                    await MigrateLegacyControlStateAsync(binding, lease, lifetime.Token).ConfigureAwait(false);
                    if (scheduled)
                    {
                        RequireCurrentSchedule(binding);
                        await WriteSignedFencedAsync(binding, RootKey(binding) + "scheduler-handoff",
                            new JObject { ["JobName"] = ScheduledJobId,
                                ["AdoptedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds() }, lease).ConfigureAwait(false);
                    }
                    else if (await SchedulerOwnsPumpAsync(binding).ConfigureAwait(false))
                    {
                        progress = new JObject { ["State"] = "OwnedByTaskScheduler", ["WorkPerformed"] = false };
                        return;
                    }
                    try { progress = await TickCoreAsync(binding, lease, budget.Token).ConfigureAwait(false); }
                    catch (OperationCanceledException) when (!token.IsCancellationRequested && budget.IsCancellationRequested)
                    {
                        // The existing copy worker commits each verified object. A budget
                        // boundary is partial work, never a claimed Ready/zero-failure result.
                        progress = binding.TickProgress == null ? new JObject() : (JObject)binding.TickProgress.DeepClone();
                        progress["State"] = "BudgetReached"; progress["Partial"] = true;
                        progress["AllResourcesReady"] = false;
                    }
                    progress["FinishedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                    progress["Trigger"] = scheduled ? "TaskScheduler" : "LegacyHostedService";
                    await WriteSignedFencedAsync(binding, RootKey(binding) + "last-pump", progress, lease).ConfigureAwait(false);
                }).ConfigureAwait(false);
                if (locked.Code != 1 || progress == null) return new DosResult(0, null, "OffloadPumpLeaseOrExecutionFailed");
                return new DosResult(progress.Value<int>("FailedGroups") > 0 || progress.Value<int>("FailedGenericObjects") > 0
                    || progress.Value<bool?>("CollectorFailed") == true || progress.Value<bool?>("SizeInventoryFailed") == true
                    || progress.Value<bool?>("MaintenanceFailed") == true ? 0 : 1, progress);
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception error)
            {
                return new DosResult(0, null, error is InvalidOperationException && SafeCode(error.Message)
                    ? error.Message : "OffloadPumpUnavailable");
            }
        }

        // All callers, including the manual Collect management action, share the
        // same due gate. There is deliberately no user-supplied force bypass.
        private static async Task<DosResult> CollectDueAsync(Binding binding, CancellationToken token)
        {
            JObject outcome = null;
            var key = RootKey(binding) + "collector-state";
            var locked = await MicroiEngine.Lock.ActionLockAsync(new MicroiLockParam
            {
                OsClient = binding.Owner, Key = "PublicResourceOffload:cloud-collection", Expiry = TimeSpan.FromMinutes(2),
                AcquireTimeout = TimeSpan.FromSeconds(1), AutoRenew = true,
                MaxLeaseDuration = TimeSpan.FromMinutes(5), CancellationToken = token
            }, async lease =>
            {
                var due = await ReadSignedAsync(binding, key).ConfigureAwait(false);
                if (due != null && due.Value<long>("NextAtUtc") > DateTimeOffset.UtcNow.ToUnixTimeSeconds())
                {
                    outcome = new JObject { ["State"] = "NotDue", ["NextAtUtc"] = due["NextAtUtc"]?.DeepClone(),
                        ["PreviousState"] = due["State"]?.DeepClone() };
                    return;
                }
                var status = new JObject { ["AttemptedAtUtc"] = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
                    ["NextAtUtc"] = DateTimeOffset.UtcNow.AddMinutes(30).ToUnixTimeSeconds() };
                status["State"] = "Collecting";
                await WriteSignedFencedAsync(binding, key, status, lease).ConfigureAwait(false);
                try
                {
                    var result = await CollectAsync(binding, lease, token).ConfigureAwait(false);
                    status["Observation"] = result.Data == null ? null : JObject.FromObject(result.Data);
                    if (result.Code != 1) throw new InvalidOperationException("CloudCollectionWindowFailed");
                    status["State"] = "ReadCompleted";
                }
                catch (OperationCanceledException) { throw; }
                catch (Exception error)
                {
                    status["State"] = "Retrying";
                    status["ErrorCode"] = error is InvalidOperationException && SafeCode(error.Message)
                        ? error.Message : "CloudCollectionFailed";
                }
                await WriteSignedFencedAsync(binding, key, status, lease).ConfigureAwait(false);
                outcome = status;
            }).ConfigureAwait(false);
            return locked.Code != 1 || outcome == null ? new DosResult(0, null, "OffloadCollectorLeaseOrExecutionFailed")
                : new DosResult(outcome.Value<string>("State") == "Retrying"
                    || outcome.Value<string>("PreviousState") == "Retrying"
                    || outcome.Value<string>("PreviousState") == "Collecting" ? 0 : 1, outcome);
        }
    }
}
