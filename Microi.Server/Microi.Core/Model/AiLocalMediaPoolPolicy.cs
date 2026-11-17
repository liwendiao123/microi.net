using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>只描述服务器批准的媒体池；不提供用户自选 endpoint、并发 key 或预算入口。</summary>
    public sealed class AiLocalMediaPoolPolicy
    {
        public string Protocol { get; set; }
        public string PolicyRevision { get; set; }
        public string ResourceFingerprint { get; set; }
        public int ImageConcurrency { get; set; }
        public int VideoConcurrency { get; set; }
        public long MaximumReservedVramMiB { get; set; }
        public long MaximumReservedRamBytes { get; set; }
        public long MinimumUnreservedVramMiB { get; set; }
        public long MinimumUnreservedRamBytes { get; set; }
        /// <summary>观测之后非媒体服务仍可能增加的宿主 RAM；须由 CPU 导演/核心服务峰值与硬约束共同取证。</summary>
        public long HostGrowthReserveBytes { get; set; }
        public string HostGrowthMeasurementSha256 { get; set; }
        public int MaximumObservationAgeMs { get; set; }
        public List<AiLocalMediaPoolWorker> Workers { get; set; } = new List<AiLocalMediaPoolWorker>();
        public List<AiLocalMediaPoolApproval> Approvals { get; set; } = new List<AiLocalMediaPoolApproval>();

        private static readonly Regex Sha = new Regex("^[a-f0-9]{64}$", RegexOptions.CultureInvariant);
        private static readonly Regex ProfileKey = new Regex("^[A-Za-z0-9_-]{1,96}$", RegexOptions.CultureInvariant);
        public const string CurrentProtocol = "AiLocalMediaPool/2";
        public const int MaximumImageConcurrency = 10;
        public const int MaximumVideoConcurrency = 2;
        public const int MaximumWorkerCount = MaximumImageConcurrency + MaximumVideoConcurrency;
        // 只扩展可信固定身份，不将配置上限当作实测批准；旧原单仍受其冻结的组合和预算约束。
        public static readonly IReadOnlyList<string> WorkerIds = Array.AsReadOnly(
            Enumerable.Range(1, MaximumImageConcurrency).Select(index => "image-" + index.ToString(System.Globalization.CultureInfo.InvariantCulture))
                .Concat(Enumerable.Range(1, MaximumVideoConcurrency).Select(index => "video-" + index.ToString(System.Globalization.CultureInfo.InvariantCulture)))
                .ToArray());

        /// <summary>未知成员拒绝，不能让拼错的预算字段静默落入默认值。</summary>
        public static AiLocalMediaPoolPolicy Parse(JToken value)
            => Parse(value, false);

        /// <summary>
        /// 仅供关闭态控制面登记待测拓扑。允许零批准，但其余字段、身份与预算合同和生产相同；
        /// 调用方不得将返回值当作生产批准，生产入口始终使用 Parse/Validate。
        /// </summary>
        public static AiLocalMediaPoolPolicy ParseStaged(JToken value)
            => Parse(value, true);

        private static AiLocalMediaPoolPolicy Parse(JToken value, bool allowEmptyApprovals)
        {
            if (!(value is JObject root) || root.ToString(Formatting.None).Length > 128 * 1024)
                throw new ArgumentException("LocalMediaPoolObjectRequired");
            RequireShape(root, "Protocol:s PolicyRevision:s ResourceFingerprint:s ImageConcurrency:i VideoConcurrency:i "
                + "MaximumReservedVramMiB:i MaximumReservedRamBytes:i MinimumUnreservedVramMiB:i MinimumUnreservedRamBytes:i "
                + "HostGrowthReserveBytes:i HostGrowthMeasurementSha256:s MaximumObservationAgeMs:i Workers:a Approvals:a");
            foreach (var worker in (JArray)root["Workers"])
                RequireShape(worker as JObject, "Id:s Kind:s Enabled:b InstanceId:s Endpoint:s RuntimeFingerprint:s");
            foreach (var approval in (JArray)root["Approvals"])
                RequireShape(approval as JObject, "ProfileKey:s ProfileVersion:s Kind:s GraphSha256:s RuntimeFingerprint:s "
                    + "MeasurementSha256:s ReservedVramMiB:i ReservedRamBytes:i MeasuredImageConcurrency:i MeasuredVideoConcurrency:i");
            var serializer = JsonSerializer.Create(new JsonSerializerSettings
            { MissingMemberHandling = MissingMemberHandling.Error, DateParseHandling = DateParseHandling.None });
            AiLocalMediaPoolPolicy policy;
            try { policy = root.ToObject<AiLocalMediaPoolPolicy>(serializer); }
            catch (Exception error) when (error is JsonException || error is OverflowException || error is FormatException)
            { throw new ArgumentException("LocalMediaPoolSchemaInvalid"); }
            Validate(policy, allowEmptyApprovals);
            return policy;
        }

        private static void RequireShape(JObject value, string shape)
        {
            var members = shape.Split(' ').Select(member => member.Split(':')).ToDictionary(parts => parts[0], parts => parts[1], StringComparer.Ordinal);
            if (value == null || value.Count != members.Count || value.Properties().Any(member => !members.ContainsKey(member.Name)))
                throw new ArgumentException("LocalMediaPoolSchemaInvalid");
            foreach (var member in members)
            {
                var type = member.Value == "s" ? JTokenType.String : member.Value == "i" ? JTokenType.Integer
                    : member.Value == "b" ? JTokenType.Boolean : JTokenType.Array;
                if (value[member.Key]?.Type != type) throw new ArgumentException("LocalMediaPoolSchemaInvalid");
            }
        }

        public static void Validate(AiLocalMediaPoolPolicy policy)
            => Validate(policy, false);

        private static void Validate(AiLocalMediaPoolPolicy policy, bool allowEmptyApprovals)
        {
            if (policy == null || policy.Protocol != CurrentProtocol || !Sha.IsMatch(policy.PolicyRevision ?? "")
                || !Sha.IsMatch(policy.ResourceFingerprint ?? "")
                || policy.ImageConcurrency < 0 || policy.ImageConcurrency > MaximumImageConcurrency
                || policy.VideoConcurrency < 0 || policy.VideoConcurrency > MaximumVideoConcurrency
                || policy.MaximumReservedVramMiB < 1 || policy.MaximumReservedVramMiB > 1024 * 1024
                || policy.MaximumReservedRamBytes < 1024 * 1024 || policy.MaximumReservedRamBytes > (1L << 50)
                || policy.MinimumUnreservedVramMiB < 0 || policy.MinimumUnreservedVramMiB > 1024 * 1024
                || policy.MinimumUnreservedRamBytes < 0 || policy.MinimumUnreservedRamBytes > (1L << 50)
                || policy.HostGrowthReserveBytes < 0 || policy.HostGrowthReserveBytes > (1L << 50)
                || !Sha.IsMatch(policy.HostGrowthMeasurementSha256 ?? "")
                || policy.MaximumObservationAgeMs < 100 || policy.MaximumObservationAgeMs > 5000
                || policy.Workers == null || policy.Workers.Count < 1 || policy.Workers.Count > MaximumWorkerCount
                || policy.Approvals == null || (!allowEmptyApprovals && policy.Approvals.Count < 1) || policy.Approvals.Count > 32)
                throw new ArgumentException("LocalMediaPoolPolicyInvalid");
            if (policy.Workers.Any(worker => worker == null)
                || policy.Workers.GroupBy(worker => worker.Id, StringComparer.Ordinal).Any(group => group.Count() != 1)
                || policy.Workers.GroupBy(worker => worker.Endpoint, StringComparer.OrdinalIgnoreCase).Any(group => group.Count() != 1))
                throw new ArgumentException("LocalMediaPoolWorkerConflict");
            foreach (var worker in policy.Workers)
            {
                if (!WorkerIds.Contains(worker.Id) || worker.Kind != worker.Id.Split('-')[0]
                    || !Sha.IsMatch(worker.InstanceId ?? "") || !Sha.IsMatch(worker.RuntimeFingerprint ?? "")
                    || !Uri.TryCreate(worker.Endpoint, UriKind.Absolute, out var uri)
                    || (uri.Scheme != "http" && uri.Scheme != "https") || uri.UserInfo != ""
                    || uri.Query != "" || uri.Fragment != "" || uri.AbsolutePath != "/"
                    || worker.Endpoint.Length > 500 || worker.Endpoint.Any(char.IsControl)
                    || worker.Endpoint != worker.Endpoint.Trim())
                    throw new ArgumentException("LocalMediaPoolWorkerInvalid");
            }
            if (policy.Workers.Count(worker => worker.Enabled && worker.Kind == "image") < policy.ImageConcurrency
                || policy.Workers.Count(worker => worker.Enabled && worker.Kind == "video") < policy.VideoConcurrency)
                throw new ArgumentException("LocalMediaPoolWorkerCountInsufficient");
            if (policy.Approvals.Any(approval => approval == null)
                || policy.Approvals.GroupBy(approval => approval.ProfileKey, StringComparer.Ordinal).Any(group => group.Count() != 1))
                throw new ArgumentException("LocalMediaPoolApprovalConflict");
            foreach (var approval in policy.Approvals)
            {
                if (!ProfileKey.IsMatch(approval.ProfileKey ?? "") || (approval.Kind != "image" && approval.Kind != "video")
                    || !Regex.IsMatch(approval.ProfileVersion ?? "", "^[1-9][0-9]{0,8}$")
                    || !Sha.IsMatch(approval.GraphSha256 ?? "") || !Sha.IsMatch(approval.RuntimeFingerprint ?? "")
                    || !Sha.IsMatch(approval.MeasurementSha256 ?? "")
                    || approval.ReservedVramMiB < 1 || approval.ReservedVramMiB > policy.MaximumReservedVramMiB
                    || approval.ReservedRamBytes < 1024 * 1024 || approval.ReservedRamBytes > policy.MaximumReservedRamBytes
                    || approval.MeasuredImageConcurrency < 0 || approval.MeasuredImageConcurrency > MaximumImageConcurrency
                    || approval.MeasuredVideoConcurrency < 0 || approval.MeasuredVideoConcurrency > MaximumVideoConcurrency
                    || (approval.Kind == "image" ? approval.MeasuredImageConcurrency : approval.MeasuredVideoConcurrency) < 1
                    || !policy.Workers.Any(worker => worker.Kind == approval.Kind && worker.RuntimeFingerprint == approval.RuntimeFingerprint))
                    throw new ArgumentException("LocalMediaPoolApprovalInvalid");
            }
        }
    }

    public sealed class AiLocalMediaPoolWorker
    {
        public string Id { get; set; }
        public string Kind { get; set; }
        public bool Enabled { get; set; }
        public string InstanceId { get; set; }
        public string Endpoint { get; set; }
        public string RuntimeFingerprint { get; set; }
    }

    public sealed class AiLocalMediaPoolApproval
    {
        public string ProfileKey { get; set; }
        public string ProfileVersion { get; set; }
        public string Kind { get; set; }
        public string GraphSha256 { get; set; }
        public string RuntimeFingerprint { get; set; }
        public string MeasurementSha256 { get; set; }
        public long ReservedVramMiB { get; set; }
        public long ReservedRamBytes { get; set; }
        public int MeasuredImageConcurrency { get; set; }
        public int MeasuredVideoConcurrency { get; set; }
    }

    /// <summary>私网 worker 返回的有界资源快照；按实例绑定，不能使用浏览器提供的内存数字。</summary>
    public sealed class AiLocalMediaPoolObservation
    {
        public string ResourceFingerprint { get; set; }
        public DateTime ObservedAtUtc { get; set; }
        public long TotalVramMiB { get; set; }
        public long FreeVramMiB { get; set; }
        public long HostAvailableRamBytes { get; set; }
        public List<AiLocalMediaPoolWorkerUsage> Workers { get; set; } = new List<AiLocalMediaPoolWorkerUsage>();
    }

    public sealed class AiLocalMediaPoolWorkerUsage
    {
        public string WorkerId { get; set; }
        public string InstanceId { get; set; }
        public long UsedVramMiB { get; set; }
        public long UsedRamBytes { get; set; }
    }

    public sealed class AiLocalMediaPoolClaim
    {
        public string ResourceId { get; set; }
        public string WorkerId { get; set; }
        public string WorkerInstanceId { get; set; }
        public string TaskKey { get; set; }
        public string BackgroundTaskId { get; set; }
        public long Fence { get; set; }
        public string PromptId { get; set; }
        public string State { get; set; }
        public string Kind { get; set; }
        public string ProfileKey { get; set; }
        public long ReservedVramMiB { get; set; }
        public long ReservedRamBytes { get; set; }
        public int MeasuredImageConcurrency { get; set; }
        public int MeasuredVideoConcurrency { get; set; }
        public string RuntimeFingerprint { get; set; }
        public string ProfileHash { get; set; }
        public string PolicyRevision { get; set; }
        public string ResultJson { get; set; }
    }

    /// <summary>纯准入策略；调用方必须在持久资源行锁内读取 claim 并执行此判断。</summary>
    public static class AiLocalMediaPoolAdmission
    {
        private static readonly HashSet<string> ActiveStates = new HashSet<string>(StringComparer.Ordinal)
        { "Preparing", "Submitted", "Finalizing", "Unknown" };

        // A frozen runtime is deserialized independently from Pool; identity must
        // compare its complete approved values, not CLR object references.
        private static bool SameWorker(AiLocalMediaPoolWorker left, AiLocalMediaPoolWorker right)
            => left.Id == right.Id && left.Kind == right.Kind && left.Enabled == right.Enabled
                && left.InstanceId == right.InstanceId && left.Endpoint == right.Endpoint
                && left.RuntimeFingerprint == right.RuntimeFingerprint;

        private static bool SameApproval(AiLocalMediaPoolApproval left, AiLocalMediaPoolApproval right)
            => left.ProfileKey == right.ProfileKey && left.ProfileVersion == right.ProfileVersion
                && left.Kind == right.Kind && left.GraphSha256 == right.GraphSha256
                && left.RuntimeFingerprint == right.RuntimeFingerprint && left.MeasurementSha256 == right.MeasurementSha256
                && left.ReservedVramMiB == right.ReservedVramMiB && left.ReservedRamBytes == right.ReservedRamBytes
                && left.MeasuredImageConcurrency == right.MeasuredImageConcurrency
                && left.MeasuredVideoConcurrency == right.MeasuredVideoConcurrency;

        public static string Evaluate(AiLocalMediaPoolPolicy policy, AiLocalMediaPoolApproval requested,
            AiLocalMediaPoolWorker worker, IReadOnlyCollection<AiLocalMediaPoolClaim> claims,
            AiLocalMediaPoolObservation observed, DateTime nowUtc)
        {
            AiLocalMediaPoolPolicy.Validate(policy);
            if (requested == null || worker == null || requested.Kind != worker.Kind
                || !policy.Approvals.Any(approval => SameApproval(approval, requested))
                || !policy.Workers.Any(approvedWorker => SameWorker(approvedWorker, worker))
                || !worker.Enabled || requested.RuntimeFingerprint != worker.RuntimeFingerprint)
                return "WorkerNotApproved";
            if (claims == null || claims.Any(claim => claim == null || !ActiveStates.Contains(claim.State)
                || !AiLocalMediaPoolPolicy.WorkerIds.Contains(claim.WorkerId) || claim.Fence < 1
                || claim.ReservedVramMiB < 1 || claim.ReservedRamBytes < 1))
                return "PoolStateUncertain";
            if (claims.GroupBy(claim => claim.WorkerId, StringComparer.Ordinal).Any(group => group.Count() > 1)
                || claims.GroupBy(claim => claim.TaskKey, StringComparer.Ordinal).Any(group => group.Count() > 1))
                return "PoolStateUncertain";
            if (claims.Any(claim => claim.WorkerId == worker.Id)) return "WorkerBusy";
            var imageCount = claims.Count(claim => claim.Kind == "image");
            var videoCount = claims.Count(claim => claim.Kind == "video");
            if (claims.Any(claim => claim.Kind != "image" && claim.Kind != "video")) return "PoolStateUncertain";
            if ((requested.Kind == "image" && imageCount >= policy.ImageConcurrency)
                || (requested.Kind == "video" && videoCount >= policy.VideoConcurrency))
                return "ConfiguredConcurrencyReached";
            // 新档与仍在运行的旧档都约束组合；不能用低规格实测许可扩大高规格任务的并发。
            var projectedImages = imageCount + (requested.Kind == "image" ? 1 : 0);
            var projectedVideos = videoCount + (requested.Kind == "video" ? 1 : 0);
            if (projectedImages > requested.MeasuredImageConcurrency || projectedVideos > requested.MeasuredVideoConcurrency)
                return "CombinationNotMeasured";
            foreach (var claim in claims)
            {
                if (projectedImages > claim.MeasuredImageConcurrency
                    || projectedVideos > claim.MeasuredVideoConcurrency)
                    return "CombinationNotMeasured";
            }
            if (observed == null || observed.ResourceFingerprint != policy.ResourceFingerprint
                || observed.ObservedAtUtc.Kind != DateTimeKind.Utc || nowUtc.Kind != DateTimeKind.Utc
                || observed.ObservedAtUtc > nowUtc || (nowUtc - observed.ObservedAtUtc).TotalMilliseconds > policy.MaximumObservationAgeMs
                || observed.TotalVramMiB < 1 || observed.FreeVramMiB < 0 || observed.FreeVramMiB > observed.TotalVramMiB
                || observed.HostAvailableRamBytes < 0 || observed.Workers == null
                || observed.Workers.Any(usage => usage == null || usage.UsedVramMiB < 0 || usage.UsedRamBytes < 0)
                || observed.Workers.GroupBy(usage => usage.WorkerId, StringComparer.Ordinal).Any(group => group.Count() > 1))
                return "ResourceObservationUnavailable";
            var selectedUsage = observed.Workers.SingleOrDefault(usage => usage.WorkerId == worker.Id);
            if (selectedUsage == null || selectedUsage.InstanceId != worker.InstanceId) return "WorkerInstanceChanged";
            try
            {
                checked
                {
                    var reservedVram = requested.ReservedVramMiB;
                    var reservedRam = requested.ReservedRamBytes;
                    var growingVram = requested.ReservedVramMiB;
                    var growingRam = requested.ReservedRamBytes;
                    foreach (var claim in claims)
                    {
                        reservedVram += claim.ReservedVramMiB;
                        reservedRam += claim.ReservedRamBytes;
                        var usage = observed.Workers.SingleOrDefault(item => item.WorkerId == claim.WorkerId);
                        if (usage == null || usage.InstanceId != claim.WorkerInstanceId) return "WorkerInstanceChanged";
                        // 未知状态保留全部预算；实际已驻留部分由物理 free 扣除，只预留尚未体现的增长。
                        growingVram += Math.Max(0, claim.ReservedVramMiB - usage.UsedVramMiB);
                        growingRam += Math.Max(0, claim.ReservedRamBytes - usage.UsedRamBytes);
                        if (usage.UsedVramMiB > claim.ReservedVramMiB || usage.UsedRamBytes > claim.ReservedRamBytes)
                            return "MeasuredBudgetExceeded";
                    }
                    if (reservedVram > policy.MaximumReservedVramMiB || reservedRam > policy.MaximumReservedRamBytes)
                        return "ReservedResourceBudgetReached";
                    if (reservedVram + policy.MinimumUnreservedVramMiB > observed.TotalVramMiB)
                        return "PhysicalResourceBudgetInvalid";
                    if (growingVram + policy.MinimumUnreservedVramMiB > observed.FreeVramMiB)
                        return "WaitingForGpuMemory";
                    // free 只反映此刻驻留；CPU 导演稍后加载大模型的潜在增长必须另外保留。
                    // 容器 mem_limit 只是拒绝上限，不是宿主预留；没有增长预算取证不能启用池。
                    if (growingRam + policy.MinimumUnreservedRamBytes + policy.HostGrowthReserveBytes > observed.HostAvailableRamBytes)
                        return "WaitingForHostMemory";
                }
            }
            catch (OverflowException) { return "PoolStateUncertain"; }
            return null;
        }
    }
}
