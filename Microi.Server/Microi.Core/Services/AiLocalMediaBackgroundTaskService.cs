using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>所有本机图像/视频模型共享一种持久队列；不使用用户自选的并发键。</summary>
    public static class AiLocalMediaBackgroundTaskService
    {
        public const string WorkerApiEngineKey = "__microi_native_ai_local_media__";
        public static bool IsWorker(string key) => string.Equals(key, WorkerApiEngineKey, StringComparison.OrdinalIgnoreCase);
        public static IReadOnlyCollection<string> ExcludeUnsupportedWorkers(IEnumerable<string> keys, bool available)
        {
            var result = new HashSet<string>(keys ?? Array.Empty<string>(), StringComparer.OrdinalIgnoreCase);
            if (!available) result.Add(WorkerApiEngineKey);
            return result.ToArray();
        }
        public static string Hash(string value)
        {
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(value ?? ""))).Replace("-", "").ToLowerInvariant();
        }
        internal static DosResult Queue(string tenant, JObject user, string businessId, string requestHash, JObject request,
            JObject frozenProfile, JObject frozenRuntime)
        {
            var owner = user?["Id"]?.ToString();
            if (string.IsNullOrWhiteSpace(tenant) || string.IsNullOrWhiteSpace(owner)) return new DosResult(1001, null, "请先登录。");
            if (string.IsNullOrWhiteSpace(businessId) || businessId.Length > 64 || requestHash?.Length != 64 || request == null)
                return new DosResult(0, null, "业务任务信封无效。");
            var idempotency = "ai-local:" + Hash(tenant + "\n" + owner + "\n" + businessId);
            var existing = BackgroundTaskStore.FindByIdempotency(tenant, idempotency);
            if (existing != null)
            {
                var stored = JObject.Parse(existing.ParamJson ?? "{}");
                if (existing.UserKey != owner || !IsWorker(existing.ApiEngineKey)
                    || stored["RequestHash"]?.ToString() != requestHash)
                    return new DosResult(0, new { Status = "Conflict" }, "业务任务已绑定另一组冻结参数。");
                return Status(tenant, owner, existing.Id);
            }
            var task = BackgroundTaskService.StartApiEngine(tenant, owner, "本机 AI 媒体生成",
                new JObject { ["ApiEngineKey"] = WorkerApiEngineKey, ["BusinessId"] = businessId,
                    ["RequestHash"] = requestHash, ["Request"] = request.DeepClone(),
                    ["FrozenProfile"] = frozenProfile.DeepClone(), ["FrozenRuntime"] = frozenRuntime.DeepClone(),
                    ["ProfileHash"] = Hash(frozenProfile.ToString(Newtonsoft.Json.Formatting.None)),
                    ["RuntimeHash"] = Hash(frozenRuntime.ToString(Newtonsoft.Json.Formatting.None)),
                    ["EnvelopeHash"] = Hash(request.ToString(Newtonsoft.Json.Formatting.None)) }, user,
                new JObject { ["IdempotencyKey"] = idempotency, ["ConcurrencyKey"] = WorkerApiEngineKey,
                    ["MaxAttempts"] = 10, ["RetryOnFailure"] = false });
            return Status(tenant, owner, task.Id);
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
