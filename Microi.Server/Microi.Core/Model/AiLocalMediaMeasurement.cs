using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>
    /// 首次容量测量的冻结计划。它表达待验证的组合和停止边界，不是生产批准，
    /// 不包含 MeasurementSha256 或 MeasuredConcurrency，也不能传给生产准入策略。
    /// </summary>
    public sealed class AiLocalMediaMeasurementPlan
    {
        public const string CurrentProtocol = "AiLocalMediaMeasurement/1";
        public string Protocol { get; set; } = CurrentProtocol;
        public string Id { get; set; }
        public string Tenant { get; set; }
        public string OwnerId { get; set; }
        public string ConfigurationRevision { get; set; }
        public string PolicyRevision { get; set; }
        public string ResourceFingerprint { get; set; }
        public int SampleIntervalMs { get; set; } = 500;
        public int MaximumSampleGapMs { get; set; } = 2500;
        public int MaximumDurationSeconds { get; set; } = 3600;
        public long MaximumObservedVramMiB { get; set; }
        public long MinimumFreeVramMiB { get; set; }
        public long MinimumAvailableRamBytes { get; set; }
        public List<AiLocalMediaMeasurementReservation> Items { get; set; } = new List<AiLocalMediaMeasurementReservation>();
    }

    /// <summary>
    /// 由已提交业务预留及服务器档位产生的测量输入。没有人为补造的生产批准字段；
    /// 同一 BusinessId 的已有原生任务必须先核查，不能在这里复制生成。
    /// </summary>
    public sealed class AiLocalMediaMeasurementReservation
    {
        public string BusinessId { get; set; }
        public string WorkerId { get; set; }
        public string Kind { get; set; }
        public string ProfileKey { get; set; }
        public string ProfileVersion { get; set; }
        public string GraphSha256 { get; set; }
        public string ProfileSha256 { get; set; }
        public string RuntimeFingerprint { get; set; }
        public string WorkerInstanceId { get; set; }
        public string RequestHash { get; set; }
    }

    /// <summary>只记录受信运行时读取的资源与实际 running prompt；浏览器不能提交采样。</summary>
    public sealed class AiLocalMediaMeasurementSample
    {
        public string PlanId { get; set; }
        public int Sequence { get; set; }
        public DateTime CapturedAtUtc { get; set; }
        public AiLocalMediaPoolObservation Observation { get; set; }
        public List<string> RunningBusinessIds { get; set; } = new List<string>();
    }

    /// <summary>采样观察汇总；每个不完整条件均保留，不能被后续成功样本洗成批准。</summary>
    public sealed class AiLocalMediaMeasurementEvidence
    {
        public string PlanId { get; set; }
        public int SampleCount { get; set; }
        public DateTime FirstCapturedAtUtc { get; set; }
        public DateTime LastCapturedAtUtc { get; set; }
        public long LongestSampleGapMs { get; set; }
        public long MaximumObservedVramMiB { get; set; }
        public long MinimumFreeVramMiB { get; set; } = long.MaxValue;
        public long MinimumAvailableRamBytes { get; set; } = long.MaxValue;
        public int FullCombinationSampleCount { get; set; }
        public DateTime? FirstFullCombinationAtUtc { get; set; }
        public DateTime? LastFullCombinationAtUtc { get; set; }
        public Dictionary<string, long> ObservedWorkerVramPeaksMiB { get; set; } = new Dictionary<string, long>(StringComparer.Ordinal);
        public Dictionary<string, long> ObservedWorkerRamPeaksBytes { get; set; } = new Dictionary<string, long>(StringComparer.Ordinal);
        public List<string> RejectionReasons { get; set; } = new List<string>();
        public string SampleChainSha256 { get; set; }
    }

    /// <summary>
    /// 测量的纯合同：调用方仍须提供权威管理员、同资源行锁、持久幂等和连续采样。
    /// 不执行网络、生成或发布；无有效完整证据时不能产生生产 Approval。
    /// </summary>
    public static class AiLocalMediaMeasurement
    {
        private static readonly Regex Sha = new Regex("\\A[a-f0-9]{64}\\z", RegexOptions.CultureInvariant);
        private static readonly Regex Key = new Regex("\\A[A-Za-z0-9_-]{1,96}\\z", RegexOptions.CultureInvariant);

        public static void ValidatePlan(AiLocalMediaMeasurementPlan plan, AiLocalMediaPoolPolicy topology)
        {
            // 只能显式使用待测解析；调用方没有机会通过构造假的 Approval 借用生产准入。
            AiLocalMediaPoolPolicy.ParseStaged(JObject.FromObject(topology));
            if (plan == null || plan.Protocol != AiLocalMediaMeasurementPlan.CurrentProtocol
                || !Guid.TryParseExact(plan.Id, "N", out _) || !Key.IsMatch(plan.Tenant ?? "")
                || !Key.IsMatch(plan.OwnerId ?? "") || !Sha.IsMatch(plan.ConfigurationRevision ?? "")
                || plan.PolicyRevision != topology.PolicyRevision || plan.ResourceFingerprint != topology.ResourceFingerprint
                || plan.SampleIntervalMs < 250 || plan.SampleIntervalMs > 1000
                || plan.MaximumSampleGapMs < plan.SampleIntervalMs || plan.MaximumSampleGapMs > 5000
                || plan.MaximumDurationSeconds < 30 || plan.MaximumDurationSeconds > 7200
                || plan.MaximumObservedVramMiB < 1 || plan.MaximumObservedVramMiB > topology.MaximumReservedVramMiB
                || plan.MinimumFreeVramMiB < topology.MinimumUnreservedVramMiB
                || plan.MinimumAvailableRamBytes < topology.MinimumUnreservedRamBytes
                || plan.Items == null || plan.Items.Count < 1 || plan.Items.Count > AiLocalMediaPoolPolicy.MaximumWorkerCount)
                throw new ArgumentException("LocalMediaMeasurementPlanInvalid");
            if (plan.Items.Any(item => item == null)
                || plan.Items.GroupBy(item => item.WorkerId, StringComparer.Ordinal).Any(group => group.Count() != 1)
                || plan.Items.GroupBy(item => item.BusinessId, StringComparer.Ordinal).Any(group => group.Count() != 1))
                throw new ArgumentException("LocalMediaMeasurementReservationConflict");
            foreach (var item in plan.Items)
            {
                var worker = topology.Workers.SingleOrDefault(value => value.Id == item.WorkerId);
                if (!Key.IsMatch(item.BusinessId ?? "") || !Key.IsMatch(item.ProfileKey ?? "")
                    || !Regex.IsMatch(item.ProfileVersion ?? "", "\\A[1-9][0-9]{0,8}\\z")
                    || !Sha.IsMatch(item.GraphSha256 ?? "") || !Sha.IsMatch(item.ProfileSha256 ?? "") || !Sha.IsMatch(item.RequestHash ?? "")
                    || worker == null || !worker.Enabled || item.Kind != worker.Kind
                    || item.WorkerInstanceId != worker.InstanceId || item.RuntimeFingerprint != worker.RuntimeFingerprint)
                    throw new ArgumentException("LocalMediaMeasurementReservationInvalid");
            }
            if (plan.Items.Count(item => item.Kind == "image") > topology.ImageConcurrency
                || plan.Items.Count(item => item.Kind == "video") > topology.VideoConcurrency)
                throw new ArgumentException("LocalMediaMeasurementExceedsConfiguredCeiling");
        }

        /// <summary>每次连续观察提交前调用；样本序号及哈希链必须由持久事务串行推进。</summary>
        public static AiLocalMediaMeasurementEvidence Append(AiLocalMediaMeasurementPlan plan,
            AiLocalMediaPoolPolicy topology, AiLocalMediaMeasurementEvidence before, AiLocalMediaMeasurementSample sample)
        {
            ValidatePlan(plan, topology);
            if (before == null || before.PlanId != plan.Id || sample == null || sample.PlanId != plan.Id
                || sample.Sequence != before.SampleCount || sample.CapturedAtUtc.Kind != DateTimeKind.Utc
                || sample.CapturedAtUtc == default || (before.SampleCount > 0 && sample.CapturedAtUtc <= before.LastCapturedAtUtc))
                throw new ArgumentException("LocalMediaMeasurementSequenceInvalid");
            // 纯函数不改输入；持久化失败时可用相同旧状态/样本重放，不重复累计或重置失败。
            var next = JObject.FromObject(before).ToObject<AiLocalMediaMeasurementEvidence>();
            void Reject(string reason) { if (!next.RejectionReasons.Contains(reason)) next.RejectionReasons.Add(reason); }
            var observed = sample.Observation;
            if (observed == null || observed.ResourceFingerprint != topology.ResourceFingerprint
                || observed.ObservedAtUtc.Kind != DateTimeKind.Utc || observed.ObservedAtUtc > sample.CapturedAtUtc
                || (sample.CapturedAtUtc - observed.ObservedAtUtc).TotalMilliseconds > topology.MaximumObservationAgeMs
                || observed.TotalVramMiB < 1 || observed.FreeVramMiB < 0 || observed.FreeVramMiB > observed.TotalVramMiB
                || observed.HostAvailableRamBytes < 0 || observed.Workers == null
                || observed.Workers.Any(worker => worker == null || worker.UsedVramMiB < 0 || worker.UsedRamBytes < 0)
                || observed.Workers.GroupBy(worker => worker.WorkerId, StringComparer.Ordinal).Any(group => group.Count() != 1))
                throw new ArgumentException("LocalMediaMeasurementObservationInvalid");
            if (before.SampleCount == 0) next.FirstCapturedAtUtc = sample.CapturedAtUtc;
            else
            {
                var gap = (long)Math.Ceiling((sample.CapturedAtUtc - before.LastCapturedAtUtc).TotalMilliseconds);
                next.LongestSampleGapMs = Math.Max(next.LongestSampleGapMs, gap);
                if (gap > plan.MaximumSampleGapMs) Reject("SampleGapExceeded");
            }
            next.LastCapturedAtUtc = sample.CapturedAtUtc;
            if ((sample.CapturedAtUtc - next.FirstCapturedAtUtc).TotalSeconds > plan.MaximumDurationSeconds)
                Reject("MeasurementDurationExceeded");
            var usedVram = observed.TotalVramMiB - observed.FreeVramMiB;
            next.MaximumObservedVramMiB = Math.Max(next.MaximumObservedVramMiB, usedVram);
            next.MinimumFreeVramMiB = Math.Min(next.MinimumFreeVramMiB, observed.FreeVramMiB);
            next.MinimumAvailableRamBytes = Math.Min(next.MinimumAvailableRamBytes, observed.HostAvailableRamBytes);
            if (usedVram > plan.MaximumObservedVramMiB || observed.FreeVramMiB < plan.MinimumFreeVramMiB
                || observed.HostAvailableRamBytes < plan.MinimumAvailableRamBytes) Reject("MeasurementResourceLimitExceeded");
            foreach (var item in plan.Items)
            {
                var usage = observed.Workers.SingleOrDefault(worker => worker.WorkerId == item.WorkerId);
                if (usage == null || usage.InstanceId != item.WorkerInstanceId) { Reject("WorkerInstanceChanged"); continue; }
                next.ObservedWorkerVramPeaksMiB.TryGetValue(item.WorkerId, out var gpu);
                next.ObservedWorkerRamPeaksBytes.TryGetValue(item.WorkerId, out var ram);
                next.ObservedWorkerVramPeaksMiB[item.WorkerId] = Math.Max(gpu, usage.UsedVramMiB);
                next.ObservedWorkerRamPeaksBytes[item.WorkerId] = Math.Max(ram, usage.UsedRamBytes);
            }
            if (sample.RunningBusinessIds == null
                || sample.RunningBusinessIds.Distinct(StringComparer.Ordinal).Count() != sample.RunningBusinessIds.Count
                || sample.RunningBusinessIds.Any(id => !plan.Items.Any(item => item.BusinessId == id)))
                throw new ArgumentException("LocalMediaMeasurementRunningIdentityInvalid");
            if (sample.RunningBusinessIds.Count == plan.Items.Count)
            {
                next.FullCombinationSampleCount++;
                if (!next.FirstFullCombinationAtUtc.HasValue) next.FirstFullCombinationAtUtc = sample.CapturedAtUtc;
                next.LastFullCombinationAtUtc = sample.CapturedAtUtc;
            }
            next.SampleCount++;
            next.SampleChainSha256 = AiLocalMediaBackgroundTaskService.Hash((before.SampleChainSha256 ?? "")
                + "\n" + JObject.FromObject(sample).ToString(Formatting.None));
            return next;
        }

        /// <summary>
        /// 这里只判断“证据是否够审核”，不生成/保存批准。真实任务终态、采样链、
        /// 工作图及管理员资格必须由可信存储再读，不接受浏览器声明。
        /// </summary>
        public static string ReviewRejection(AiLocalMediaMeasurementPlan plan, AiLocalMediaMeasurementEvidence evidence,
            IReadOnlyDictionary<string, string> terminalStates)
        {
            if (plan == null || evidence == null || evidence.PlanId != plan.Id || terminalStates == null
                || plan.Items == null || plan.Items.Count == 0 || terminalStates.Count != plan.Items.Count
                || plan.Items.Any(item => !terminalStates.ContainsKey(item.BusinessId) || terminalStates[item.BusinessId] != "Succeeded"))
                return "MeasurementTasksIncomplete";
            if (evidence.RejectionReasons == null || evidence.RejectionReasons.Count != 0)
                return "MeasurementEvidenceRejected";
            if (evidence.SampleCount < 5 || !Sha.IsMatch(evidence.SampleChainSha256 ?? "")
                || evidence.FullCombinationSampleCount < 5 || !evidence.FirstFullCombinationAtUtc.HasValue
                || !evidence.LastFullCombinationAtUtc.HasValue
                || (evidence.LastFullCombinationAtUtc.Value - evidence.FirstFullCombinationAtUtc.Value).TotalMilliseconds < 1000
                || evidence.LongestSampleGapMs > plan.MaximumSampleGapMs)
                return "MeasurementOverlapNotObserved";
            if (plan.Items.Any(item => !evidence.ObservedWorkerVramPeaksMiB.TryGetValue(item.WorkerId, out var gpu) || gpu < 1
                || !evidence.ObservedWorkerRamPeaksBytes.TryGetValue(item.WorkerId, out var ram) || ram < 1))
                return "MeasurementWorkerPeakUnavailable";
            return null;
        }

        /// <summary>从完整持久样本顺序重建；缺失、替换、乱序或额外样本均不能授权生产。</summary>
        public static AiLocalMediaMeasurementEvidence RebuildEvidence(AiLocalMediaMeasurementPlan plan,
            AiLocalMediaPoolPolicy topology, AiLocalMediaMeasurementEvidence expected,
            IEnumerable<AiLocalMediaMeasurementSample> samples)
        {
            ValidatePlan(plan, topology);
            if (expected == null || samples == null || expected.PlanId != plan.Id
                || expected.SampleCount < 1 || expected.SampleCount > 30000)
                throw new InvalidOperationException("LocalMediaMeasurementSamplesIncomplete");
            var replay = new AiLocalMediaMeasurementEvidence { PlanId = plan.Id };
            foreach (var sample in samples)
            {
                if (replay.SampleCount >= expected.SampleCount)
                    throw new InvalidOperationException("LocalMediaMeasurementSamplesIncomplete");
                replay = Append(plan, topology, replay, sample);
            }
            if (replay.SampleCount != expected.SampleCount)
                throw new InvalidOperationException("LocalMediaMeasurementSamplesIncomplete");
            if (!JToken.DeepEquals(JObject.FromObject(replay), JObject.FromObject(expected)))
                throw new InvalidOperationException("LocalMediaMeasurementSampleChainMismatch");
            return replay;
        }

        /// <summary>
        /// 仅由可信存储完整复读原样本后调用。以观测到的每个 worker 峰值再留 10% 余量，
        /// 不接受浏览器的峰值、摘要或 Approval；上限不够时拒绝，不能裁小预留来通过。
        /// </summary>
        public static IReadOnlyList<AiLocalMediaPoolApproval> CreateReviewedApprovals(
            AiLocalMediaMeasurementPlan plan, AiLocalMediaMeasurementEvidence evidence,
            AiLocalMediaPoolPolicy topology, IReadOnlyDictionary<string, string> terminalStates)
        {
            ValidatePlan(plan, topology);
            var rejection = ReviewRejection(plan, evidence, terminalStates);
            if (rejection != null) throw new InvalidOperationException(rejection);
            long WithMargin(long value, long minimum) => Math.Max(minimum, checked(value + Math.Max(1, (value + 9) / 10)));
            var images = plan.Items.Count(item => item.Kind == "image");
            var videos = plan.Items.Count(item => item.Kind == "video");
            var approvalHash = AiLocalMediaBackgroundTaskService.Hash(JObject.FromObject(plan).ToString(Formatting.None)
                + "\n" + JObject.FromObject(evidence).ToString(Formatting.None));
            var approvals = plan.Items.GroupBy(item => item.ProfileKey, StringComparer.Ordinal).Select(group =>
            {
                var first = group.First();
                if (group.Any(item => item.Kind != first.Kind || item.ProfileVersion != first.ProfileVersion
                    || item.GraphSha256 != first.GraphSha256 || item.ProfileSha256 != first.ProfileSha256
                    || item.RuntimeFingerprint != first.RuntimeFingerprint))
                    throw new InvalidOperationException("MeasurementProfileIdentityConflict");
                return new AiLocalMediaPoolApproval
                {
                    ProfileKey = first.ProfileKey, ProfileVersion = first.ProfileVersion, Kind = first.Kind,
                    GraphSha256 = first.GraphSha256, RuntimeFingerprint = first.RuntimeFingerprint,
                    MeasurementSha256 = approvalHash,
                    ReservedVramMiB = WithMargin(group.Max(item => evidence.ObservedWorkerVramPeaksMiB[item.WorkerId]), 1),
                    ReservedRamBytes = WithMargin(group.Max(item => evidence.ObservedWorkerRamPeaksBytes[item.WorkerId]), 1024 * 1024),
                    MeasuredImageConcurrency = images, MeasuredVideoConcurrency = videos
                };
            }).ToArray();
            // 同档位占多个 worker 时，按同档最坏峰值逐路预留；不能只把最大值算一次。
            var gpu = plan.Items.Sum(item => approvals.Single(value => value.ProfileKey == item.ProfileKey).ReservedVramMiB);
            var ram = plan.Items.Sum(item => approvals.Single(value => value.ProfileKey == item.ProfileKey).ReservedRamBytes);
            if (gpu > topology.MaximumReservedVramMiB || ram > topology.MaximumReservedRamBytes)
                throw new InvalidOperationException("MeasurementReserveMarginUnavailable");
            var check = JObject.FromObject(topology).ToObject<AiLocalMediaPoolPolicy>();
            check.Approvals = approvals.ToList();
            AiLocalMediaPoolPolicy.Validate(check);
            return approvals;
        }
    }
}
