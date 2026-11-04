using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Dos.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>复用持久任务的文件长操作；HTTP 只入队/查询，完整读写在保留原生工作器执行。</summary>
    public static class PrivateUploadBackgroundTaskService
    {
        public const string Protocol = "PrivateFileOperation/1";
        public const string WorkerApiEngineKey = "__microi_native_private_file_operation__";
        public static readonly string[] PublicOperations = { "Complete", "Verify", "PublishPublic", "ProbePublic" };
        public static bool IsWorker(string key) => string.Equals(key, WorkerApiEngineKey, StringComparison.OrdinalIgnoreCase);
        private static bool Hash(string value) => Regex.IsMatch(value ?? "", @"\A[a-f0-9]{64}\z");

        public static IReadOnlyCollection<string> ExcludeUnsupportedWorkers(IEnumerable<string> keys, bool available)
        {
            var result = new HashSet<string>(keys ?? Array.Empty<string>(), StringComparer.OrdinalIgnoreCase);
            if (!available) result.Add(WorkerApiEngineKey);
            return result.ToArray();
        }

        // 严格白名单在持久化前执行；未知字段不能借任务队列保存 Token、URL 或替换执行器。
        public static JObject Normalize(JObject request, string targetBinding, bool internalProof = false)
        {
            void Need(bool value) { if (!value) throw new InvalidOperationException("PrivateUploadOperationArgumentInvalid"); }
            Need(request != null && request.Properties().All(p => new[] {
                "Operation", "RequestId", "Target", "SessionId", "StorageBindingHash", "PublishPublic" }.Contains(p.Name)));
            var operation = request.Value<string>("Operation");
            Need(PublicOperations.Contains(operation) || internalProof && operation == "CompletedPublicProof");
            Need(Regex.IsMatch(request.Value<string>("RequestId") ?? "", @"\A[A-Za-z0-9_-]{8,128}\z"));
            Need(Regex.IsMatch(request.Value<string>("SessionId") ?? "", @"\Afup1-[a-f0-9]{40}\z"));
            var target = request.Value<string>("Target");
            Need(new[] { "Primary", "BackupPrivate", "BackupPublic" }.Contains(target));
            Need(Hash(request.Value<string>("StorageBindingHash")) && Hash(targetBinding));
            Need(!new[] { "PublishPublic", "ProbePublic", "CompletedPublicProof" }.Contains(operation) || target == "BackupPublic");
            Need(operation != "PublishPublic" || request["PublishPublic"]?.Type == JTokenType.Boolean && request.Value<bool>("PublishPublic"));
            Need(operation == "PublishPublic" || request["PublishPublic"] == null);
            foreach (var name in new[] { "Operation", "RequestId", "Target", "SessionId", "StorageBindingHash" })
                Need(request[name]?.Type == JTokenType.String);
            var normalized = new JObject { ["Operation"] = operation, ["RequestId"] = request["RequestId"],
                ["Target"] = target, ["SessionId"] = request["SessionId"], ["StorageBindingHash"] = request["StorageBindingHash"] };
            if (operation == "PublishPublic") normalized["PublishPublic"] = true;
            return new JObject { ["Request"] = normalized, ["TargetBindingHash"] = targetBinding,
                ["InternalProof"] = operation == "CompletedPublicProof" };
        }

        public static string Digest(string text)
        {
            using var hash = SHA256.Create();
            return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(text))).Replace("-", "").ToLowerInvariant();
        }
        public static string Fingerprint(JObject normalized) => Digest(normalized.ToString(Formatting.None));
        public static string IdempotencyKey(string tenant, string owner, string requestId)
            => "file-operation:" + Digest(tenant.ToLowerInvariant() + "\n" + owner + "\n" + requestId);
        public static string ProofRequestId(string tenant, string owner, string session, string sourceBinding, string targetBinding)
            => "proof_" + Digest(string.Join("\n", tenant.ToLowerInvariant(), owner, session, sourceBinding, targetBinding));

        public static DosResult Queue(string tenant, JObject currentUser, JObject request, string targetBinding, bool internalProof = false)
        {
            if (!Allowed(tenant, currentUser)) return new DosResult(1002, null, "PrivateUploadInteractiveAdministratorRequired");
            if (MicroiEngine.TryGetService<IPrivateUploadTaskRuntime>() == null) return new DosResult(0, null, "PrivateUploadOperationRuntimeUnavailable");
            var normalized = Normalize(request, targetBinding, internalProof);
            var owner = currentUser.Value<string>("Id"); var fingerprint = Fingerprint(normalized);
            var key = IdempotencyKey(tenant, owner, request.Value<string>("RequestId"));
            var existing = BackgroundTaskStore.FindByIdempotency(tenant, key);
            if (existing != null)
            {
                if (!Matches(existing, owner, normalized, fingerprint)) return new DosResult(0, null, "PrivateUploadOperationConflict");
                if (internalProof && (ProofExpired(existing, DateTime.Now) || existing.Status == "Failed"))
                {
                    if (BackgroundTaskStore.RefreshExpiredPrivateUploadProof(existing, fingerprint, DateTime.Now.AddSeconds(existing.Status == "Failed" ? -15 : -300)))
                        BackgroundTaskService.WakePrivateUploadTask(tenant);
                }
                return Read(tenant, currentUser, existing.Id, request, targetBinding, internalProof);
            }
            normalized["ApiEngineKey"] = WorkerApiEngineKey; normalized["Fingerprint"] = fingerprint;
            // 只持久化 owner 标识；管理员资格在执行和每次读取时从主库重新取得。
            var task = BackgroundTaskService.StartApiEngine(tenant, owner, "文件" + request.Value<string>("Operation"), normalized,
                new JObject { ["Id"] = owner }, new JObject { ["IdempotencyKey"] = key,
                    ["ConcurrencyKey"] = WorkerApiEngineKey, ["MaxAttempts"] = 3, ["RetryOnFailure"] = false });
            // 通用队列可能在唯一键竞争后返回另一提交者的记录；不能只比较文件作用域而漏掉操作/确认意图。
            var persisted = BackgroundTaskStore.GetForUser(tenant, owner, task.Id);
            if (!Matches(persisted, owner, normalized, fingerprint)) return new DosResult(0, null, "PrivateUploadOperationConflict");
            return Read(tenant, currentUser, task.Id, request, targetBinding, internalProof);
        }

        public static DosResult Read(string tenant, JObject user, string taskId, JObject scope, string targetBinding, bool internalProof = false)
        {
            if (!Allowed(tenant, user)) return new DosResult(1002, null, "PrivateUploadInteractiveAdministratorRequired");
            if (!Regex.IsMatch(taskId ?? "", @"\A[a-f0-9]{32}\z")) return new DosResult(0, null, "PrivateUploadOperationNotFound");
            var row = BackgroundTaskStore.GetForUser(tenant, user.Value<string>("Id"), taskId);
            if (!ScopeMatches(row, scope, targetBinding, internalProof)) return new DosResult(0, null, "PrivateUploadOperationNotFound");
            if (internalProof && ProofExpired(row, DateTime.Now)) return new DosResult(0, null, "PrivateUploadOperationProofExpired");
            return Project(row);
        }

        public static DosResult Cancel(string tenant, JObject user, string taskId, JObject scope, string targetBinding)
        {
            var before = Read(tenant, user, taskId, scope, targetBinding);
            if (before.Code != 2) return before;
            BackgroundTaskService.Cancel(tenant, user.Value<string>("Id"), taskId);
            return Read(tenant, user, taskId, scope, targetBinding);
        }

        // 只定位受管媒体证明任务的进度；不能入队，也不向普通 MCP 返回证明正文。
        public static DosResult LocateProof(string tenant, JObject user, JObject scope, string targetBinding)
        {
            if (!Allowed(tenant, user)) return new DosResult(1002, null, "PrivateUploadInteractiveAdministratorRequired");
            var owner = user.Value<string>("Id");
            var requestId = ProofRequestId(tenant, owner, scope.Value<string>("SessionId"), scope.Value<string>("StorageBindingHash"), targetBinding);
            var row = BackgroundTaskStore.FindByIdempotency(tenant, IdempotencyKey(tenant, owner, requestId));
            if (!ScopeMatches(row, scope, targetBinding, true) || row.UserKey != owner)
                return new DosResult(0, null, "PrivateUploadOperationNotFound");
            var projected = Project(row);
            var data = projected.Code == 2 ? JObject.FromObject(projected.Data)
                : (JObject)JObject.FromObject(projected.DataAppend)["Operation"].DeepClone();
            data["ProofExpired"] = ProofExpired(row, DateTime.Now);
            return new DosResult(projected.Code, data, projected.Msg);
        }

        internal static bool Allowed(string tenant, JObject user) => user != null && !UserAccessKeySecurity.IsSession(user)
            && PlatformAdministratorSecurity.IsCurrentPlatformAdministrator(tenant, user);
        internal static bool Matches(BackgroundTaskRecord row, string owner, JObject normalized, string fingerprint)
        {
            if (row == null || row.UserKey != owner || !IsWorker(row.ApiEngineKey)) return false;
            var param = JObject.Parse(row.ParamJson ?? "{}");
            return param.Value<string>("Fingerprint") == fingerprint
                && JToken.DeepEquals(param["Request"], normalized["Request"])
                && param.Value<string>("TargetBindingHash") == normalized.Value<string>("TargetBindingHash")
                && param.Value<bool?>("InternalProof") == normalized.Value<bool?>("InternalProof");
        }
        internal static bool ScopeMatches(BackgroundTaskRecord row, JObject scope, string targetBinding, bool internalProof)
        {
            if (row == null || !IsWorker(row.ApiEngineKey)) return false;
            var param = JObject.Parse(row.ParamJson ?? "{}"); var request = param["Request"] as JObject;
            if (request == null || param.Value<bool?>("InternalProof") != internalProof || param.Value<string>("TargetBindingHash") != targetBinding) return false;
            return new[] { "Target", "SessionId", "StorageBindingHash" }.All(name => request.Value<string>(name) == scope?.Value<string>(name));
        }
        internal static bool ProofExpired(BackgroundTaskRecord row, DateTime now) => row.Status == "Succeeded"
            && (!row.EndTime.HasValue || row.EndTime.Value < now.AddMinutes(-5));
        internal static bool CanRefreshProof(BackgroundTaskRecord row, string fingerprint, DateTime cutoff)
        {
            if (row == null || !IsWorker(row.ApiEngineKey) || !(row.Status == "Succeeded" || row.Status == "Failed") || row.CancelRequested
                || !row.EndTime.HasValue || row.EndTime.Value >= cutoff) return false;
            var p = JObject.Parse(row.ParamJson ?? "{}");
            return p.Value<bool?>("InternalProof") == true && p.Value<string>("Fingerprint") == fingerprint
                && p["Request"]?.Value<string>("Operation") == "CompletedPublicProof";
        }
        internal static string ProofRefreshLog(BackgroundTaskRecord row)
        {
            // 仅保留本次原生证明失败的固定状态/栅栏，不记录对象 URL、原始异常或结果正文。
            var previous = row.Log ?? "";
            if (previous.Length > 8000) previous = previous.Substring(previous.Length - 8000);
            return previous + "\nProofRefresh " + row.Status + " fence=" + row.FencingToken
                + " end=" + row.EndTime?.ToString("O") + " code=" + row.Result?.Value<int?>("Code");
        }
        internal static DosResult Project(BackgroundTaskRecord row)
        {
            var request = JObject.Parse(row.ParamJson)["Request"] as JObject;
            var meta = new JObject { ["OperationProtocol"] = Protocol, ["TaskId"] = row.Id, ["TaskStatus"] = row.Status,
                ["Operation"] = request["Operation"], ["Target"] = request["Target"], ["SessionId"] = request["SessionId"],
                ["StorageBindingHash"] = request["StorageBindingHash"], ["OwnerId"] = row.UserKey, ["RequestId"] = request["RequestId"] };
            if (new[] { "Pending", "Running", "Retrying" }.Contains(row.Status))
            { meta["PollAfterMs"] = 1500; return new DosResult(2, meta, "PrivateUploadOperationPending"); }
            var result = row.Result ?? new JObject(); var succeeded = row.Status == "Succeeded" && result.Value<int?>("Code") == 1;
            var append = result["DataAppend"] as JObject;
            append = append == null ? new JObject() : (JObject)append.DeepClone(); append["Operation"] = meta;
            return new DosResult(succeeded ? 1 : 0, result["Data"]?.DeepClone(),
                result.Value<string>("Msg") ?? "PrivateUploadOperationNotCompleted") { DataAppend = append };
        }
    }
}
