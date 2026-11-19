using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>本机媒体复用持久调度；V2按可信图片/视频worker分路，不使用用户自选的并发键。</summary>
    public static class AiLocalMediaBackgroundTaskService
    {
        public const string WorkerApiEngineKey = "__microi_native_ai_local_media__";
        public const string ImageWorker1 = "__microi_native_ai_local_image_1__";
        public const string ImageWorker2 = "__microi_native_ai_local_image_2__";
        public const string VideoWorker1 = "__microi_native_ai_local_video_1__";
        public const string VideoWorker2 = "__microi_native_ai_local_video_2__";
        public const string MeasurementWorker = "__microi_native_ai_local_measurement__";
        public const string HybridRoutingPolicy = "MeasuredPoolWithLegacyExclusive/1";
        public const string LegacyExclusiveExecutionMode = "LegacyExclusive";
        public static readonly IReadOnlyList<string> PoolWorkerApiEngineKeys =
            Array.AsReadOnly(AiLocalMediaPoolPolicy.WorkerIds.Select(KeyForPoolWorker).ToArray());
        public static readonly IReadOnlyList<string> WorkerApiEngineKeys =
            Array.AsReadOnly(new[] { WorkerApiEngineKey }.Concat(PoolWorkerApiEngineKeys).Concat(new[] { MeasurementWorker }).ToArray());
        /// <summary>领取、排空、留存与统计共用完整固定白名单；SQL值继续参数化，禁止按前缀误认外部任务。</summary>
        public static readonly string PoolWorkerSqlParameterList = string.Join(",",
            Enumerable.Range(0, PoolWorkerApiEngineKeys.Count).Select(index => "@localMediaPool" + index.ToString(System.Globalization.CultureInfo.InvariantCulture)));
        public static SqlSection BindPoolWorkerParameters(SqlSection query)
        {
            if (query == null) throw new ArgumentNullException(nameof(query));
            for (var index = 0; index < PoolWorkerApiEngineKeys.Count; index++)
                query.AddInParameter("localMediaPool" + index.ToString(System.Globalization.CultureInfo.InvariantCulture), PoolWorkerApiEngineKeys[index]);
            return query;
        }
        public static bool IsWorker(string key) => WorkerApiEngineKeys.Contains(key, StringComparer.OrdinalIgnoreCase);
        public static string KeyForPoolWorker(string id)
        {
            if (!AiLocalMediaPoolPolicy.WorkerIds.Contains(id)) throw new ArgumentException("LocalMediaWorkerInvalid");
            return "__microi_native_ai_local_" + id.Replace('-', '_') + "__";
        }
        public static IReadOnlyCollection<string> ExcludeUnsupportedWorkers(IEnumerable<string> keys, bool available)
        {
            var result = new HashSet<string>(keys ?? Array.Empty<string>(), StringComparer.OrdinalIgnoreCase);
            if (!available) result.UnionWith(WorkerApiEngineKeys);
            return result.ToArray();
        }
        public static string Hash(string value)
        {
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(value ?? ""))).Replace("-", "").ToLowerInvariant();
        }
        internal static DosResult Queue(string tenant, JObject user, string businessId, string requestHash, JObject request,
            JObject frozenProfile, JObject frozenRuntime, DbTrans transaction = null)
        {
            var owner = user?["Id"]?.ToString();
            if (string.IsNullOrWhiteSpace(tenant) || string.IsNullOrWhiteSpace(owner)) return new DosResult(1001, null, "请先登录。");
            if (string.IsNullOrWhiteSpace(businessId) || businessId.Length > 64 || requestHash?.Length != 64 || request == null)
                return new DosResult(0, null, "业务任务信封无效。");
            var idempotency = "ai-local:" + Hash(tenant + "\n" + owner + "\n" + businessId);
            var existing = BackgroundTaskStore.FindByIdempotency(tenant, idempotency, transaction);
            if (existing != null)
            {
                var stored = JObject.Parse(existing.ParamJson ?? "{}");
                if (existing.UserKey != owner || !IsWorker(existing.ApiEngineKey)
                    || stored["RequestHash"]?.ToString() != requestHash)
                    return new DosResult(0, new { Status = "Conflict" }, "业务任务已绑定另一组冻结参数。");
                return Status(tenant, owner, existing.Id);
            }
            // worker只能取原生运行时冻结的固定身份，不能从用户并发键或前缀匹配推导。
            var workerKey = WorkerForFrozenRuntime(frozenRuntime);
            var parameters = new JObject { ["ApiEngineKey"] = workerKey, ["BusinessId"] = businessId,
                    ["RequestHash"] = requestHash, ["Request"] = request.DeepClone(),
                    ["FrozenProfile"] = frozenProfile.DeepClone(), ["FrozenRuntime"] = frozenRuntime.DeepClone(),
                    ["ProfileHash"] = Hash(frozenProfile.ToString(Newtonsoft.Json.Formatting.None)),
                    ["RuntimeHash"] = Hash(frozenRuntime.ToString(Newtonsoft.Json.Formatting.None)),
                    ["EnvelopeHash"] = Hash(request.ToString(Newtonsoft.Json.Formatting.None)) };
            var options = new JObject { ["IdempotencyKey"] = idempotency, ["ConcurrencyKey"] = workerKey,
                    ["MaxAttempts"] = 10, ["RetryOnFailure"] = false };
            var task = transaction == null
                ? BackgroundTaskService.StartApiEngine(tenant, owner, "本机 AI 媒体生成", parameters, user, options)
                : BackgroundTaskService.StartNativeMediaInTransaction(tenant, owner, "本机 AI 媒体生成", parameters, user, options, transaction);
            // 新行尚在同库事务内，不用另一个连接读取不可见行，也不提前发 Redis/通知。
            if (transaction != null) return new DosResult(2,
                new { TaskId = task.Id, Status = task.Status, PollAfterMs = 3000 }, "任务已进入所有用户共享的本机媒体队列。");
            return Status(tenant, owner, task.Id);
        }
        /// <summary>只由原生队列的冻结合同选择固定 lane；普通业务请求不能传 mode 或并发 Key。</summary>
        internal static string WorkerForFrozenRuntime(JObject frozen)
        {
            if (frozen == null) throw new ArgumentException("LocalMediaFrozenRuntimeRequired");
            if (frozen.Value<int?>("SchemaVersion") != 2 && frozen["ExecutionMode"] != null)
                throw new ArgumentException("LocalMediaExecutionModeInvalid");
            if (frozen.Value<string>("ExecutionMode") == LegacyExclusiveExecutionMode)
            {
                if (frozen.Value<int?>("SchemaVersion") != 2 || frozen.Value<string>("RoutingPolicy") != HybridRoutingPolicy
                    || frozen["Worker"] != null || frozen["Approval"] != null || frozen["Measurement"] != null)
                    throw new ArgumentException("LocalMediaExclusiveFrozenContractInvalid");
                return WorkerApiEngineKey;
            }
            if (frozen["ExecutionMode"] != null && frozen.Value<string>("ExecutionMode") != "MeasuredPool")
                throw new ArgumentException("LocalMediaExecutionModeInvalid");
            return frozen.Value<int?>("SchemaVersion") == 2
                ? KeyForPoolWorker(frozen["Worker"]?.Value<string>("Id")) : WorkerApiEngineKey;
        }
        public static DosResult Status(string tenant, string owner, string taskId)
        {
            if (!Guid.TryParseExact(taskId, "N", out _)) return new DosResult(0, null, "TaskId 无效。");
            var summary = BackgroundTaskService.GetSummary(tenant, owner, taskId);
            if (summary == null || !IsWorker(summary.ApiEngineKey)) return new DosResult(0, null, "当前用户的任务不存在。");
            var terminal = summary.Status == "Succeeded" || summary.Status == "Failed" || summary.Status == "Canceled";
            var detail = terminal ? BackgroundTaskService.GetDetail(tenant, owner, taskId) : null;
            var result = detail?.Result;
            var data = result?["Data"] is JObject stored ? (JObject)stored.DeepClone() : new JObject();
            data.Remove("BackgroundTask");
            data["TaskId"] = taskId;
            data["Status"] = data["Status"] ?? summary.Status;
            data["PollAfterMs"] = terminal ? 0 : 3000;
            return new DosResult(summary.Status == "Succeeded" && result?["Code"]?.ToString() == "1" ? 1 : terminal ? 0 : 2,
                data, terminal ? result?["Msg"]?.ToString() ?? summary.Msg : "任务已进入所有用户共享的本机媒体队列。");
        }
        /// <summary>仅原生运行时能建立不可由 JS 参数伪造的 AsyncLocal 准入上下文。</summary>
        internal static async Task<DosResult> CallHookAsync(string key, string action, string tenant, JObject user,
            string businessId, string requestHash, string taskId, long fence, JObject payload, CancellationToken token)
        {
            var parameter = payload == null ? new JObject() : (JObject)payload.DeepClone();
            parameter["ApiEngineKey"] = key;
            parameter["Action"] = action;
            parameter["BusinessId"] = businessId;
            parameter["RequestHash"] = requestHash;
            parameter["NativeTaskId"] = taskId;
            parameter["OsClient"] = tenant;
            parameter["_InvokeType"] = "Client";
            parameter["_TrustedServerInvocation"] = true;
            using (LocalMediaDispatchContext.Enter(key, action, tenant, user?["Id"]?.ToString(), businessId, requestHash, taskId, fence))
            // Load precedes creation of a background task and therefore has no task id/fence.
            // Use the existing exact engine/tenant host protocol grant to cross StopHttp;
            // the admission script still validates the independent native owner/business envelope.
            using (V8TrustedExecutionContext.EnterManagedProtocol(key, tenant))
            {
                var raw = await MicroiEngine.BackgroundTaskApiEngine.RunBackgroundAsync(parameter, user, token).ConfigureAwait(false);
                return raw is DosResult result ? result : JObject.FromObject((object)raw).ToObject<DosResult>();
            }
        }
    }
    internal static class LocalMediaDispatchContext
    {
        private sealed class Envelope
        {
            internal string Key, Action, Tenant, Owner, BusinessId, Hash, TaskId;
            internal long Fence;
        }
        private static readonly AsyncLocal<Envelope> Current = new AsyncLocal<Envelope>();
        internal static IDisposable Enter(string key, string action, string tenant, string owner,
            string businessId, string hash, string taskId, long fence)
        {
            var before = Current.Value;
            Current.Value = new Envelope { Key = key, Action = action, Tenant = tenant, Owner = owner,
                BusinessId = businessId, Hash = hash, TaskId = taskId, Fence = fence };
            return new Scope(() => Current.Value = before);
        }
        public static bool Matches(string key, string tenant, string owner, JObject parameter)
        {
            var value = Current.Value;
            if (value == null || value.Key != key || value.Tenant != tenant || string.IsNullOrWhiteSpace(value.Owner)
                || (owner != null && value.Owner != owner)
                || value.Action != parameter?["Action"]?.ToString()
                || value.BusinessId != parameter?["BusinessId"]?.ToString()
                || (value.Hash ?? "") != (parameter?["RequestHash"]?.ToString() ?? "")
                || (value.TaskId ?? "") != (parameter?["NativeTaskId"]?.ToString() ?? "")) return false;
            return value.Action == "Load" || (value.Fence > 0 && BackgroundTaskService.IsCurrentExecutionOwner(value.TaskId, value.Fence));
        }
        private sealed class Scope : IDisposable
        {
            private readonly Action _dispose;
            internal Scope(Action dispose) { _dispose = dispose; }
            public void Dispose() => _dispose();
        }
    }
}
