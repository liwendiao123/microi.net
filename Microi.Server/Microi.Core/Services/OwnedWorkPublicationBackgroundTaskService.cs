using System;
using System.Linq;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Dos.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>本人公映文件的持久任务；发布与撤下共享并发键，各自保留唯一请求及永久回执。</summary>
    public static class OwnedWorkPublicationBackgroundTaskService
    {
        public const string EngineKey = "nz-showcase-command";
        public const string WorkerApiEngineKey = "__microi_native_owned_work_publication__";
        public static bool IsWorker(string key) => string.Equals(key, WorkerApiEngineKey, StringComparison.OrdinalIgnoreCase);
        public static IReadOnlyCollection<string> ExcludeUnsupportedWorkers(IEnumerable<string> keys, bool available)
        {
            var result = new HashSet<string>(keys ?? Array.Empty<string>(), StringComparer.OrdinalIgnoreCase);
            if (!available) result.Add(WorkerApiEngineKey);
            return result.ToArray();
        }
        internal static bool Id(string value) => Regex.IsMatch(value ?? "", @"\A[A-Za-z0-9-]{6,100}\z");
        internal static bool Hash(string value) => Regex.IsMatch(value ?? "", @"\A[a-f0-9]{64}\z");
        public static void ValidateRequest(string action, JObject request)
        {
            var context = action == "Inspect" && request?["PublicationId"] == null;
            // Jint 的普通 JS 数字经 CLR 对象进入 JObject 时是 Float；仅规范化本协议允许的有限整数索引。
            // 字符串、小数、非有限数及越界值仍留给原严格校验拒绝，不扩展其它动作或可信字段。
            if (context && request?["FileIndex"] is JValue indexValue && indexValue.Type == JTokenType.Float && indexValue.Value is double index)
            {
                if (!double.IsNaN(index) && !double.IsInfinity(index) && index >= 0 && index <= 99 && Math.Truncate(index) == index)
                    request["FileIndex"] = (long)index;
            }
            var keys = context ? new[] { "Source", "RecordId", "FileIndex" } : new[] { "PublicationId" };
            if (!new[] { "Inspect", "Publish", "Withdraw" }.Contains(action) || request == null
                || request.Properties().Count() != keys.Length || request.Properties().Any(p => !keys.Contains(p.Name))
                || (context ? request["Source"]?.Type != JTokenType.String || !new[] { "Candidate", "Export" }.Contains(request.Value<string>("Source"))
                    || request["RecordId"]?.Type != JTokenType.String || !Id(request.Value<string>("RecordId"))
                    || request["FileIndex"]?.Type != JTokenType.Integer || request.Value<long>("FileIndex") < 0 || request.Value<long>("FileIndex") > 99
                    : request["PublicationId"]?.Type != JTokenType.String || !Id(request.Value<string>("PublicationId"))))
                throw new InvalidOperationException("OwnedPublicationArgumentInvalid");
        }
        public static string Key(string tenant, string owner, string publication, long revision, string operation)
            => "owned-publication:" + PrivateUploadBackgroundTaskService.Digest(string.Join("\n", tenant.ToLowerInvariant(), owner, publication, revision, operation));
        internal static JObject FrozenEnvelope(JObject value)
        {
            // 通用队列会附加Trace及恢复标记；只有这七项属于文件身份摘要，不能把运行态误算为源漂移。
            var result = new JObject();
            foreach (var key in new[] { "PublicationId", "Revision", "Operation", "Binding", "Source", "Storage", "Target" })
            { if (value?[key] == null) throw new InvalidOperationException("OwnedPublicationEnvelopeInvalid"); result[key] = value[key].DeepClone(); }
            return result;
        }
        public static string Fingerprint(JObject envelope) => PrivateUploadBackgroundTaskService.Digest(FrozenEnvelope(envelope).ToString(Formatting.None));
        internal static BackgroundTaskRecord Find(string tenant, string owner, string publication, long revision, string operation)
        {
            var row = BackgroundTaskStore.FindByIdempotency(tenant, Key(tenant, owner, publication, revision, operation));
            if (row != null && (row.UserKey != owner || !IsWorker(row.ApiEngineKey))) throw new InvalidOperationException("OwnedPublicationTaskScopeMismatch");
            return row;
        }
        internal static BackgroundTaskRecord Queue(string tenant, JObject user, JObject envelope)
        {
            var owner = user.Value<string>("Id");
            if (!Id(owner) || UserAccessKeySecurity.IsSession(user)) throw new InvalidOperationException("OwnedPublicationInteractiveOwnerRequired");
            var publication = envelope.Value<string>("PublicationId"); var revision = envelope.Value<long>("Revision"); var operation = envelope.Value<string>("Operation");
            var fingerprint = Fingerprint(envelope);
            var existing = Find(tenant, owner, publication, revision, operation);
            if (existing != null) { Match(existing, fingerprint); return existing; }
            var saved = (JObject)envelope.DeepClone(); saved["Fingerprint"] = fingerprint; saved["ApiEngineKey"] = WorkerApiEngineKey;
            var task = BackgroundTaskService.StartApiEngine(tenant, owner, operation == "Publish" ? "发布本人作品" : "撤下本人作品", saved,
                new JObject { ["Id"] = owner }, new JObject { ["IdempotencyKey"] = Key(tenant, owner, publication, revision, operation),
                    ["ConcurrencyKey"] = WorkerApiEngineKey + ":" + publication, ["MaxAttempts"] = 1, ["RetryOnFailure"] = false });
            var persisted = BackgroundTaskStore.GetForUser(tenant, owner, task.Id); Match(persisted, fingerprint); return persisted;
        }
        internal static void Match(BackgroundTaskRecord row, string fingerprint)
        {
            if (row == null || !IsWorker(row.ApiEngineKey) || JObject.Parse(row.ParamJson ?? "{}").Value<string>("Fingerprint") != fingerprint
                || Fingerprint(JObject.Parse(row.ParamJson ?? "{}")) != fingerprint)
                throw new InvalidOperationException("OwnedPublicationRequestConflict");
        }
    }
}
