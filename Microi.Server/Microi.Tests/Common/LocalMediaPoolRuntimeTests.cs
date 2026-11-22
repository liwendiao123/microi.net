using System.Net;
using System.Text;
using Dos.Common;
using Microi.net;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

/// <summary>运行实际 HTTP 状态机，隔离 SQL/存储边界；不声称实卡容量或多节点行锁已验收。</summary>
public sealed class LocalMediaPoolRuntimeTests
{
    [Fact]
    public async Task ExclusiveLostResponseOnlyQueriesOriginalAndPreservesCpuDirectorSeparation()
    {
        using var f = new Fixture(exclusive: true) { LoseResponse = true, ExclusivePhysicalFreeMiB = 70575 };
        f.Configuration.MinimumIdleFreeVramMiB = 71680;
        var parameters = f.Parameters();
        Assert.Equal(2, (await f.Run(parameters, 1)).Code);
        Assert.Equal("Unknown", f.Store.Current!.State);
        f.CurrentConfigurationUnavailable = true;
        Assert.Equal(1, (await f.Run(parameters, 2)).Code);
        Assert.Equal(1, (await f.Run(parameters, 3)).Code);
        Assert.Equal(1, f.PromptPosts);
        Assert.Equal(1, f.FileWrites);
        Assert.Equal("Released", f.Store.Current!.State);
        Assert.All(f.RequestHosts, host => Assert.Contains(host, new[] { "image-1.test", "legacy.test" }));
        // 物理显存仍检查新任务准入。推理已完成且队列为空时，常驻显存不能阻塞原单结算。
        Assert.Equal(1, f.ExclusivePhysicalMemoryChecks);
    }

    [Fact]
    public async Task ExclusiveWaitingDoesNotUnloadOrPostBeforeTheCommonGateGrantsTheDevice()
    {
        using var f = new Fixture(exclusive: true);
        f.Store.ExclusiveGateBusy = true;
        Assert.Equal(2, (await f.Run(f.Parameters(), 1)).Code);
        Assert.Equal(0, f.PromptPosts);
        Assert.Equal(0, f.Unloads);
        Assert.Empty(f.Hooks);
        Assert.Empty(f.RequestHosts);
    }

    [Fact]
    public async Task ExclusiveRechecksTheGateAfterBusinessClaimBeforeItsOnlyMediaPost()
    {
        using var f = new Fixture(exclusive: true);
        f.Store.ExclusivePreparingAllowed = false;
        Assert.Equal(2, (await f.Run(f.Parameters(), 1)).Code);
        Assert.Equal(1, f.Hooks.Count(action => action == "Claim"));
        Assert.Equal(0, f.PromptPosts);
        Assert.Equal("Preparing", f.Store.Current!.State);
    }

    [Theory]
    [InlineData("resource")]
    [InlineData("endpoint")]
    [InlineData("routing")]
    public async Task ExclusiveNewSubmissionRejectsCurrentAuthorityDrift(string change)
    {
        using var f = new Fixture(exclusive: true);
        var parameters = f.Parameters();
        if (change == "resource") f.Configuration.ResourceId = "different-physical-gpu";
        if (change == "endpoint") f.Configuration.Endpoint = "http://caller.test/";
        if (change == "routing") f.Configuration.RoutingPolicy = null;
        Assert.Equal(2, (await f.Run(parameters, 1)).Code);
        Assert.Equal(0, f.PromptPosts);
        Assert.Empty(f.Hooks);
        Assert.Empty(f.RequestHosts);
    }

    [Fact]
    public async Task FreshObservationAfterBusinessClaimCanStopTheOnlyMediaPost()
    {
        using var f = new Fixture { ExhaustRamAtClaim = true };
        var parameters = f.Parameters();
        var result = await f.Run(parameters, 1);
        Assert.Equal(2, result.Code);
        Assert.Equal("WaitingForHostMemory", JObject.FromObject(result.Data).Value<string>("WaitingReason"));
        Assert.Equal(2, f.ObservationCalls);
        Assert.Equal(1, f.Hooks.Count(x => x == "Claim"));
        Assert.Equal(0, f.PromptPosts);
        Assert.Equal("Preparing", f.Store.Current!.State);
        Assert.True(f.Events.IndexOf("Claim") < f.Events.LastIndexOf("Observe"));
    }

    [Fact]
    public async Task LostResponseKeepsUnknownClaimAndQueriesSameWorkerAfterCurrentProfileDisabled()
    {
        using var f = new Fixture { LoseResponse = true };
        var parameters = f.Parameters();
        Assert.Equal(2, (await f.Run(parameters, 1)).Code);
        Assert.Equal("Unknown", f.Store.Current!.State);
        f.CurrentConfigurationUnavailable = true;
        Assert.Equal(1, (await f.Run(parameters, 2)).Code);
        Assert.Equal(1, f.PromptPosts);
        Assert.Equal(1, f.FileWrites);
        Assert.Equal("Released", f.Store.Current!.State);
        Assert.Contains("Complete", f.Hooks);
        Assert.All(f.RequestHosts, host => Assert.Equal("image-1.test", host));
        Assert.Equal(1, (await f.Run(parameters, 3)).Code);
        Assert.Equal(1, f.FileWrites);
        Assert.Equal(1, f.PromptPosts);
    }

    [Fact]
    public async Task ReplacedInstanceCannotResumeOrResubmitAnUnknownOriginal()
    {
        using var f = new Fixture { LoseResponse = true };
        var parameters = f.Parameters();
        await f.Run(parameters, 1);
        f.ReplacedInstance = true;
        Assert.Equal(2, (await f.Run(parameters, 2)).Code);
        Assert.Equal("Unknown", f.Store.Current!.State);
        Assert.Equal(1, f.PromptPosts);
        Assert.DoesNotContain("Complete", f.Hooks);
        Assert.DoesNotContain("Fail", f.Hooks);
    }

    [Theory]
    [InlineData(false)] [InlineData(true)]
    public async Task MeasurementCancellationBeforeSubmissionNeverPostsAndReplaysOriginalReceipt(bool preparingClaim)
    {
        using var f = new Fixture(measurement: true);
        var parameters = f.Parameters();
        if (preparingClaim) f.Store.Current = new()
        {
            TaskKey = f.Claim().TaskKey, ResourceId = f.Configuration.ResourceId,
            PromptId = f.Claim().PromptId, Fence = 1, State = "Preparing"
        };
        f.Store.Stopped = true;
        Assert.Equal(0, (await f.Run(parameters, 1)).Code);
        Assert.Equal(0, f.PromptPosts);
        Assert.Equal(0, f.ObservationCalls);
        Assert.Equal(new[] { "Claim", "Fail" }, f.Hooks);
        Assert.Equal(0, (await f.Run(parameters, 2)).Code);
        Assert.Equal(2, f.Hooks.Count);
        Assert.Equal(0, f.FileWrites);
        if (preparingClaim) Assert.Equal("Deferred", f.Store.Current!.State);
    }

    [Theory]
    [InlineData(false)] [InlineData(true)]
    public async Task MeasurementCancellationAfterSubmissionOnlyQueriesOriginalAndStillSavesIt(bool lostResponse)
    {
        using var f = new Fixture(measurement: true) { LoseResponse = lostResponse };
        var parameters = f.Parameters();
        Assert.Equal(2, (await f.Run(parameters, 1)).Code);
        Assert.Equal(lostResponse ? "Unknown" : "Submitted", f.Store.Current!.State);
        f.Store.Stopped = true;
        Assert.Equal(1, (await f.Run(parameters, 2)).Code);
        Assert.Equal(1, f.PromptPosts);
        Assert.Equal(1, f.FileWrites);
        Assert.Contains("Complete", f.Hooks);
        Assert.DoesNotContain("Fail", f.Hooks);
        Assert.Single(f.HistoryPromptIds);
        Assert.Equal(f.Claim().PromptId, f.HistoryPromptIds[0]);
        Assert.Equal("Released", f.Store.Current.State);
    }

    [Theory]
    [InlineData("settlement")] [InlineData("receipt")]
    public async Task MeasurementFinalizationRetryDoesNotRegenerateOrRewriteTheOutput(string failure)
    {
        using var f = new Fixture(measurement: true);
        if (failure == "settlement") f.CompleteFailuresRemaining = 1;
        else f.Store.SaveReceiptFailuresRemaining = 1;
        var parameters = f.Parameters();
        Assert.Equal(2, (await f.Run(parameters, 1)).Code);
        Assert.Equal(2, (await f.Run(parameters, 2)).Code);
        Assert.Equal("Finalizing", f.Store.Current!.State);
        Assert.Equal(1, (await f.Run(parameters, 3)).Code);
        Assert.Equal(1, (await f.Run(parameters, 4)).Code);
        Assert.Equal(1, f.PromptPosts);
        Assert.Equal(1, f.FileWrites);
        Assert.Single(f.HistoryPromptIds);
        Assert.Equal(2, f.Hooks.Count(action => action == "Complete"));
    }

    [Fact]
    public async Task MeasurementAdministratorRevocationPreventsAnyNewProviderPost()
    {
        using var f = new Fixture(measurement: true) { MeasurementAdministrator = false };
        Assert.Equal(2, (await f.Run(f.Parameters(), 1)).Code);
        Assert.Equal(0, f.PromptPosts);
        Assert.Empty(f.Hooks);
        Assert.Equal("Deferred", f.Store.Current!.State);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task MeasurementAdministratorRevocationPreservesAlreadySubmittedOutput(bool lostResponse)
    {
        using var f = new Fixture(measurement: true) { LoseResponse = lostResponse };
        var parameters = f.Parameters();
        Assert.Equal(2, (await f.Run(parameters, 1)).Code);
        Assert.Equal(lostResponse ? "Unknown" : "Submitted", f.Store.Current!.State);
        f.MeasurementAdministrator = false;
        Assert.Equal(1, (await f.Run(parameters, 2)).Code);
        Assert.Equal(1, f.PromptPosts);
        Assert.Equal(1, f.FileWrites);
        Assert.Single(f.HistoryPromptIds);
        Assert.Equal(f.Claim().PromptId, f.HistoryPromptIds[0]);
    }

    [Theory]
    [InlineData("ProfileHash")] [InlineData("Kind")] [InlineData("ReservedRamBytes")]
    [InlineData("ReservedVramMiB")] [InlineData("MeasuredImageConcurrency")] [InlineData("MeasuredVideoConcurrency")]
    [InlineData("WorkerInstanceId")] [InlineData("RuntimeFingerprint")] [InlineData("PolicyRevision")]
    [InlineData("TaskKey")] [InlineData("PromptId")] [InlineData("ResourceId")] [InlineData("WorkerId")]
    [InlineData("ProfileKey")] [InlineData("Fence")]
    public void ClaimTakeoverRejectsEveryFrozenIdentityOrBudgetMismatch(string field)
    {
        using var f = new Fixture();
        var claim = f.Claim();
        Assert.True(AiLocalMediaPoolStore.MatchesFrozenClaim(claim, f.Configuration, claim.TaskKey, claim.PromptId, 2));
        var json = JObject.FromObject(claim);
        json[field] = json[field]!.Type == JTokenType.Integer ? JToken.FromObject(999) : JToken.FromObject("changed");
        Assert.False(AiLocalMediaPoolStore.MatchesFrozenClaim(json.ToObject<AiLocalMediaPoolClaim>()!,
            f.Configuration, claim.TaskKey, claim.PromptId, 2));
    }

    [Fact]
    public void LegacyFrozenRuntimeKeepsItsOriginalSerializationAndRejectsV2ControlInV1()
    {
        using var f = new Fixture();
        var legacy = JObject.FromObject(f.Configuration);
        legacy.Remove("Pool"); legacy.Remove("SchemaVersion"); legacy.Remove("Worker"); legacy.Remove("Approval");
        var parsed = AiLocalMediaConfiguration.ParseConfiguration(legacy.ToString(), "fixture", true);
        var frozen = AiLocalMediaTaskRuntime.FreezeRuntime(parsed);
        Assert.Null(frozen["SchemaVersion"]); Assert.Null(frozen["Pool"]); Assert.Null(frozen["Worker"]);
        legacy["Pool"] = JObject.FromObject(LocalMediaPoolPolicyTests.Policy());
        Assert.Throws<InvalidOperationException>(() => AiLocalMediaConfiguration.ParseConfiguration(legacy.ToString(), "fixture", true));
    }

    [Theory]
    [InlineData("unknown")] [InlineData("coerce")] [InlineData("duplicate")] [InlineData("profile")]
    public void V2RuntimeRootIsStrictBeforeAnyProviderOrClaimOperation(string scenario)
    {
        using var f = new Fixture();
        var raw = JObject.FromObject(f.Configuration);
        raw.Remove("Worker"); raw.Remove("Approval");
        switch (scenario)
        {
            case "unknown": raw["ApiKey"] = "caller"; break;
            case "coerce": raw["Enabled"] = "true"; break;
            case "profile": raw["Pool"]!["Approvals"]![0]!["GraphSha256"] = new string('0', 64); break;
        }
        var text = raw.ToString(Formatting.None);
        if (scenario == "duplicate") text = text.Replace("\"Enabled\":true", "\"Enabled\":true,\"Enabled\":true", StringComparison.Ordinal);
        Assert.ThrowsAny<Exception>(() => AiLocalMediaConfiguration.ParseConfiguration(text, "fixture", true));
        Assert.Empty(f.RequestHosts);
    }

    private sealed class Fixture : HttpMessageHandler
    {
        private readonly string _root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, ".tmp", "pool-runtime", Guid.NewGuid().ToString("N")));
        private readonly HttpClient _http;
        private readonly AiLocalMediaTaskRuntime _runtime;
        private readonly string _task = Guid.NewGuid().ToString("N");
        internal readonly FakePoolStore Store = new();
        internal readonly List<string> Events = new(), Hooks = new(), RequestHosts = new(), HistoryPromptIds = new();
        internal AiLocalMediaConfiguration Configuration { get; }
        internal bool ExhaustRamAtClaim, LoseResponse, CurrentConfigurationUnavailable, ReplacedInstance;
        internal int PromptPosts, FileWrites, ObservationCalls, Unloads, ExclusivePhysicalMemoryChecks;
        internal long ExclusivePhysicalFreeMiB = 72 * 1024;
        internal int CompleteFailuresRemaining;
        internal bool MeasurementAdministrator = true;
        private bool _claimed;
        internal Fixture(bool measurement = false, bool exclusive = false)
        {
            Directory.CreateDirectory(_root);
            var graph = JObject.Parse("""{"6":{"class_type":"CLIPTextEncode","inputs":{"text":"original"}},"7":{"class_type":"SaveImage","inputs":{}}}""");
            var bytes = Encoding.UTF8.GetBytes(graph.ToString(Formatting.None));
            File.WriteAllBytes(Path.Combine(_root, "approved.json"), bytes);
            var profile = new LocalMediaProfile { Key = "image-fixture", Kind = "image", Name = "isolated pool", Version = "1", Enabled = true,
                Width = 1024, Height = 1024, Frames = 1, MinimumFreeVramMiB = 16384, GraphFile = "approved.json",
                GraphSha256 = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes)).ToLowerInvariant(),
                OutputNode = "7", OutputKey = "images", Bindings = new() { new() { Node = "6", Input = "text", Value = "Prompt" } } };
            var pool = LocalMediaPoolPolicyTests.Policy();
            pool.Workers = pool.Workers.Take(1).ToList(); pool.ImageConcurrency = 1; pool.VideoConcurrency = 0;
            pool.Workers[0].Endpoint = "http://image-1.test/";
            pool.Approvals = pool.Approvals.Take(1).ToList(); pool.Approvals[0].GraphSha256 = profile.GraphSha256;
            Configuration = new() { SchemaVersion = 2, Enabled = true, OsClient = "fixture", CoordinatorTenant = "fixture",
                ResourceId = "isolated-resource", Endpoint = pool.Workers[0].Endpoint, WorkflowRoot = _root,
                AdmissionApiEngine = "fixed-hook", MinimumIdleFreeVramMiB = 8192, Profiles = new() { profile },
                Pool = pool, Worker = pool.Workers[0], Approval = pool.Approvals[0],
                ExecutionProfileHash = AiLocalMediaBackgroundTaskService.Hash(JObject.FromObject(profile).ToString(Formatting.None)) };
            if (measurement)
            {
                Configuration.Enabled = false;
                Configuration.Approval = null;
                Configuration.Pool.Approvals.Clear();
                Configuration.Measurement = new()
                { PlanId = Guid.NewGuid().ToString("N"), PlanSha256 = new string('d', 64), BusinessId = "business" };
            }
            if (exclusive)
            {
                Configuration.RoutingPolicy = AiLocalMediaRouting.HybridPolicy;
                Configuration.ExecutionMode = AiLocalMediaRouting.ExclusiveMode;
                Configuration.Worker = null;
                Configuration.Approval = null;
                Configuration.Endpoint = "http://legacy.test/";
                profile.Key = "legacy-fixture";
            }
            _http = new(this, false);
            _runtime = new(_http, (_, _) => CurrentConfigurationUnavailable ? throw new InvalidOperationException("disabled") : Configuration,
                c => { Store.Configuration = c; return Store; }, (_, _) => true,
                (_, action, _, _, _, _, _, _, _, _) =>
                {
                    Hooks.Add(action); Events.Add(action); if (action == "Claim") _claimed = true;
                    return Task.FromResult(new DosResult(action == "Complete" && CompleteFailuresRemaining-- > 0 ? 0 : 1));
                },
                (_, _, _, _, _, _, _) => { FileWrites++; return Task.FromResult(new JArray(new JObject { ["FilePath"] = "/fixture/result.png",
                    ["FileName"] = "result.png", ["FileSize"] = 100, ["Private"] = true, ["Permanent"] = true })); },
                (_, _) => MeasurementAdministrator);
        }
        internal AiLocalMediaPoolClaim Claim() => new()
        {
            TaskKey = AiLocalMediaBackgroundTaskService.Hash("fixture\nowner\n" + _task), ResourceId = Configuration.ResourceId,
            WorkerId = Configuration.Worker.Id, WorkerInstanceId = Configuration.Worker.InstanceId, PromptId = Guid.Parse(_task).ToString("D"),
            Fence = 1, Kind = "image", State = "Preparing", ProfileKey = Configuration.Profiles[0].Key,
            RuntimeFingerprint = Configuration.Worker.RuntimeFingerprint, ProfileHash = Configuration.ExecutionProfileHash,
            PolicyRevision = Configuration.Pool.PolicyRevision, ReservedVramMiB = Configuration.Approval?.ReservedVramMiB ?? 0,
            ReservedRamBytes = Configuration.Approval?.ReservedRamBytes ?? 0, MeasuredImageConcurrency = 2, MeasuredVideoConcurrency = 2
        };
        internal JObject Parameters()
        {
            var request = JObject.FromObject(new LocalMediaRequest { WorkflowKey = Configuration.Profiles[0].Key, Prompt = "isolated", Width = 1024, Height = 1024, Frames = 1, Seed = 7 });
            var profile = JObject.FromObject(Configuration.Profiles[0]); var runtime = AiLocalMediaTaskRuntime.FreezeRuntime(Configuration);
            return new() { ["BusinessId"] = "business", ["RequestHash"] = new string('a', 64), ["Request"] = request,
                ["FrozenProfile"] = profile, ["FrozenRuntime"] = runtime,
                ["EnvelopeHash"] = AiLocalMediaBackgroundTaskService.Hash(request.ToString(Formatting.None)),
                ["ProfileHash"] = AiLocalMediaBackgroundTaskService.Hash(profile.ToString(Formatting.None)),
                ["RuntimeHash"] = AiLocalMediaBackgroundTaskService.Hash(runtime.ToString(Formatting.None)) };
        }
        internal Task<DosResult> Run(JObject p, long fence) => _runtime.RunAsync(_task, fence, "fixture",
            new JObject { ["Id"] = "owner" }, p, CancellationToken.None);
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            RequestHosts.Add(request.RequestUri!.Host);
            var path = request.RequestUri.AbsolutePath;
            if (path == "/microi/runtime-status")
            {
                ObservationCalls++; Events.Add("Observe");
                return Reply(new JObject { ["Protocol"] = "MicroiMediaWorkerStatus/1", ["WorkerId"] = "image-1",
                    ["InstanceId"] = ReplacedInstance ? new string('0', 64) : Configuration.Pool.Workers[0].InstanceId,
                    ["RuntimeFingerprint"] = Configuration.Pool.Workers[0].RuntimeFingerprint, ["ResourceFingerprint"] = Configuration.Pool.ResourceFingerprint,
                    ["GpuUsageSource"] = "TorchCurrentReserved", ["RamUsageSource"] = "ProcessRssAnon", ["ObservedAtUtc"] = DateTime.UtcNow,
                    ["TotalVramMiB"] = 73415, ["FreeVramMiB"] = 73415, ["UsedVramMiB"] = 0, ["UsedRamBytes"] = 0,
                    ["HostAvailableRamBytes"] = ExhaustRamAtClaim && _claimed ? 1 : 128L << 30 });
            }
            if (path == "/queue") return Reply(JObject.Parse("""{"queue_running":[],"queue_pending":[]}"""));
            if (path == "/free") { Unloads++; return Reply(new()); }
            if (path == "/system_stats")
            {
                ExclusivePhysicalMemoryChecks++;
                return Reply(new() { ["devices"] = new JArray(new JObject
                { ["type"] = "cuda", ["vram_free"] = ExclusivePhysicalFreeMiB << 20, ["torch_vram_free"] = 0 }) });
            }
            if (path == "/prompt")
            {
                PromptPosts++; Events.Add("Post");
                var body = JObject.Parse(await request.Content!.ReadAsStringAsync(token));
                if (LoseResponse) throw new HttpRequestException("isolated lost response");
                return Reply(new() { ["prompt_id"] = body["prompt_id"] });
            }
            if (path.StartsWith("/history/", StringComparison.Ordinal))
            {
                HistoryPromptIds.Add(path.Substring("/history/".Length));
                return Reply(new() { [Guid.Parse(_task).ToString("D")] = new JObject {
                    ["status"] = new JObject { ["completed"] = true, ["status_str"] = "success" },
                    ["outputs"] = new JObject { ["7"] = new JObject { ["images"] = new JArray(new JObject { ["filename"] = "result.png", ["type"] = "output", ["subfolder"] = "" }) } } } });
            }
            throw new InvalidOperationException("Unexpected fixture request: " + path);
        }
        private static HttpResponseMessage Reply(JObject body) => new(HttpStatusCode.OK) {
            Content = new StringContent(body.ToString(Formatting.None), Encoding.UTF8, "application/json") };
        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _http.Dispose();
                // 测试只删除已登记的单个 UUID 目录，不能影响共享测试目录或用户素材。
                if (Path.GetFileName(_root).Length != 32 || new DirectoryInfo(_root).Attributes.HasFlag(FileAttributes.ReparsePoint))
                    throw new InvalidOperationException("FixtureCleanupBoundaryInvalid");
                Directory.Delete(_root, true);
            }
            base.Dispose(disposing);
        }
    }
    private sealed class FakePoolStore : ILocalMediaMeasurementStore, ILocalMediaExclusivePoolStore
    {
        internal AiLocalMediaConfiguration Configuration = null!;
        internal AiLocalMediaGpuStore.Row? Current;
        private string? _receipt;
        internal bool Stopped;
        internal int SaveReceiptFailuresRemaining;
        internal bool ExclusiveGateBusy;
        internal bool ExclusivePreparingAllowed = true;
        internal int ExclusivePreparingChecks;
        public bool SubmissionStopped() => Stopped;
        public string? WaitReason { get; private set; }
        public IReadOnlyList<AiLocalMediaPoolClaim> ReadClaims() => Array.Empty<AiLocalMediaPoolClaim>();
        public AiLocalMediaGpuStore.Row? Read()
            // 与真实 SQL 的 ActivePredicate 一致；已释放/已延后的 claim 不再表示占用。
            => Current?.State is "Deferred" or "Released" ? null : Current;
        public string? ReadReceipt(string task) => _receipt;
        public void SaveReceipt(string task, string result)
        {
            if (SaveReceiptFailuresRemaining-- > 0) throw new IOException("isolated receipt store failure");
            _receipt = result;
        }
        public AiLocalMediaGpuStore.Row? Acquire(string task, string prompt, long fence)
        {
            if (ExclusiveGateBusy) { WaitReason = "DrainingMediaPool"; return null; }
            Current ??= new() { ResourceId = Configuration.ResourceId, TaskKey = task, PromptId = prompt, Fence = fence, State = "Preparing" };
            if (Current.TaskKey != task || Current.Fence > fence) return null;
            Current.Fence = fence; return Current;
        }
        public string? ValidatePreparing(string task, long fence, AiLocalMediaPoolObservation observed)
            => Configuration.Measurement != null ? Stopped ? "LocalMediaMeasurementNewSubmissionPaused" : null
            : AiLocalMediaPoolAdmission.Evaluate(Configuration.Pool, Configuration.Approval, Configuration.Worker,
                Array.Empty<AiLocalMediaPoolClaim>(), observed, DateTime.UtcNow);
        public bool ValidatePreparing(string task, long fence)
            => ++ExclusivePreparingChecks == 1 || ExclusivePreparingAllowed;
        public bool Transition(string task, long fence, string before, string after, string? result = null)
        {
            if (Current?.TaskKey != task || Current.Fence != fence || Current.State != before) return false;
            Current.State = after; Current.ResultJson = result!; return true;
        }
        public bool Release(string task, long fence, string before)
            => Transition(task, fence, before, before == "Preparing" ? "Deferred" : "Released");
    }
}
