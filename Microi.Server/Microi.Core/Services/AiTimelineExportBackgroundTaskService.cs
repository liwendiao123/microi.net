using System;
using System.Collections.Generic;
using System.Linq;
using Dos.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>独立CPU持久队列；租户、owner与原生Worker身份来自宿主，禁止客户端覆盖并发键。</summary>
    public static class AiTimelineExportBackgroundTaskService
    {
        public const string WorkerApiEngineKey = "__microi_native_ai_timeline_export__";
        public static bool IsWorker(string key) => string.Equals(key, WorkerApiEngineKey, StringComparison.OrdinalIgnoreCase);
        public static IReadOnlyCollection<string> ExcludeUnsupportedWorkers(IEnumerable<string> keys, bool available)
        {
            var result = new HashSet<string>(keys ?? Array.Empty<string>(), StringComparer.OrdinalIgnoreCase);
            if (!available) result.Add(WorkerApiEngineKey);
            return result.ToArray();
        }
        internal static string Idempotency(string tenant, string owner, string mode, string requestId)
            => "ai-timeline:" + AiLocalMediaBackgroundTaskService.Hash(tenant + "\n" + owner + "\n" + mode + "\n" + requestId);
        internal static DosResult Replay(string tenant, string owner, string mode, string requestId, string fingerprint)
        {
            var existing = BackgroundTaskStore.FindByIdempotency(tenant, Idempotency(tenant, owner, mode, requestId));
            if (existing == null) return null;
            var stored = JObject.Parse(existing.ParamJson ?? "{}");
            if (!IsWorker(existing.ApiEngineKey) || existing.UserKey != owner || stored["Fingerprint"]?.ToString() != fingerprint)
                return new DosResult(0, new { Status = "Conflict" }, "相同RequestId已绑定另一组剪辑参数。");
            return Status(tenant, owner, existing.Id);
        }
        internal static DosResult Queue(string tenant, JObject user, string mode, string requestId,
            string fingerprint, JObject frozenRequest, JArray frozenSources, JArray audioAssets = null)
        {
            var owner = user?["Id"]?.ToString();
            if (string.IsNullOrWhiteSpace(owner) || string.IsNullOrWhiteSpace(tenant)) return new DosResult(1001, null, "请先登录。");
            var replay = Replay(tenant, owner, mode, requestId, fingerprint);
            if (replay != null) return replay;
            var envelope = new JObject { ["ApiEngineKey"] = WorkerApiEngineKey, ["Mode"] = mode,
                ["Fingerprint"] = fingerprint, ["Request"] = frozenRequest.DeepClone(), ["Sources"] = frozenSources.DeepClone() };
            if (audioAssets?.Count > 0) envelope["AudioAssets"] = audioAssets.DeepClone();
            envelope["EnvelopeHash"] = AiLocalMediaBackgroundTaskService.Hash(envelope.ToString(Formatting.None));
            var taskName = mode switch
            {
                "Inspect" => "镜头素材探针",
                "InspectPrivateAudio" => "私有上传音频检查",
                "InspectPrivateVideo" => "私有上传视频检查",
                _ => "时间线剪辑导出",
            };
            var task = BackgroundTaskService.StartApiEngine(tenant, owner, taskName,
                envelope, user, new JObject { ["IdempotencyKey"] = Idempotency(tenant, owner, mode, requestId),
                    ["ConcurrencyKey"] = WorkerApiEngineKey, ["MaxAttempts"] = 3, ["RetryOnFailure"] = false });
            return Replay(tenant, owner, mode, requestId, fingerprint)
                ?? new DosResult(0, new { TaskId = task.Id }, "入队状态待核实，请保留原RequestId。");
        }
        public static DosResult Status(string tenant, string owner, string taskId)
        {
            if (string.IsNullOrWhiteSpace(tenant) || string.IsNullOrWhiteSpace(owner)) return new DosResult(1001, null, "请先登录。");
            if (!Guid.TryParseExact(taskId, "N", out _)) return new DosResult(0, null, "TaskId无效。");
            var summary = BackgroundTaskService.GetSummary(tenant, owner, taskId);
            if (summary == null || !IsWorker(summary.ApiEngineKey)) return new DosResult(0, null, "当前用户任务不存在。");
            var terminal = summary.Status == "Succeeded" || summary.Status == "Failed" || summary.Status == "Canceled";
            var result = terminal ? BackgroundTaskService.GetDetail(tenant, owner, taskId)?.Result : null;
            var data = result?["Data"] is JObject value ? (JObject)value.DeepClone() : new JObject();
            data["TaskId"] = taskId; data["Status"] = data["Status"] ?? summary.Status;
            data["Progress"] = summary.Progress; data["PollAfterMs"] = terminal ? 0 : 3000;
            return new DosResult(summary.Status == "Succeeded" && result?["Code"]?.ToString() == "1" ? 1 : terminal ? 0 : 2,
                data, terminal ? result?["Msg"]?.ToString() ?? summary.Msg : "已进入独立CPU导出队列。");
        }
    }
}
