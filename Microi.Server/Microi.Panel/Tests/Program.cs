using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.DataProtection;
using Microi.Panel;
using Microi.Panel.Panel;

if (args.Length == 2 && args[0] == "--certificate")
{
    Directory.CreateDirectory(args[1]);
    using var key = RSA.Create(2048);
    var request = new CertificateRequest("CN=localhost", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
    var names = new SubjectAlternativeNameBuilder(); names.AddDnsName("localhost"); names.AddDnsName("host.docker.internal");
    request.CertificateExtensions.Add(names.Build());
    using var cert = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(7));
    File.WriteAllText(Path.Combine(args[1], "fixture-cert.pem"), cert.ExportCertificatePem());
    File.WriteAllText(Path.Combine(args[1], "fixture-key.pem"), key.ExportPkcs8PrivateKeyPem());
    Console.WriteLine("Created local fixture certificate."); return;
}
var output = Path.GetFullPath(args.Length > 0 ? args[0] : Path.Combine(Path.GetTempPath(), "microi-ops-tests-" + Guid.NewGuid().ToString("N")));
Directory.CreateDirectory(output);
var options = new OpsOptions { DataDir = Path.Combine(output, "data"), LogDir = Path.Combine(output, "logs"), AdminUsername = "operator", AdminPassword = "random-test-password" };
var count = 0;
void Check(bool value, string name) { if (!value) throw new Exception("FAILED: " + name); count++; Console.WriteLine("PASS " + name); }
using (var store = new OpsStore(options))
{
    var plan = new UpdatePlan(); store.AddPlan(plan);
    var requestId = Guid.NewGuid().ToString(); var first = store.Enqueue(plan.Id, requestId, "operator");
    var concurrent = await Task.WhenAll(Enumerable.Range(0, 12).Select(_ => Task.Run(() => store.Enqueue(plan.Id, requestId, "operator"))));
    Check(concurrent.All(x => x.Id == first.Id) && store.Tasks().Count == 1, "concurrent retry deduplicates task");
    try { store.Enqueue("another-plan", requestId, "operator"); Check(false, "request identity"); } catch (OpsException) { Check(true, "request cannot change plan"); }
    try { store.Enqueue(plan.Id, Guid.NewGuid().ToString(), "operator"); Check(false, "active exclusion"); } catch (OpsException) { Check(true, "one active task per host"); }
    store.Set("platform", new PlatformSession { Account = "old", TokenCipher = "encrypted-old" });
    var expected = store.Get<PlatformSession>("platform")!;
    store.Set<PlatformSession?>("platform", null);
    Check(!store.CompareExchange("platform", expected, new PlatformSession { Account = "old" }), "late flush cannot undo logout");
    store.Set("policy", new UpdatePolicy { Mode = "Automatic" });
    var oldPolicy = store.Get<UpdatePolicy>("policy")!;
    store.Set("policy", new UpdatePolicy { Mode = "Manual" });
    Check(!store.CompareExchange("policy", oldPolicy, new UpdatePolicy { Mode = "Automatic" }), "late scheduler cannot re-enable automatic mode");
    var entry = new OpsEvent { OccurredAt = DateTimeOffset.UtcNow.AddMonths(-1), Action = "UpdateSucceeded" };
    store.AddEvent(entry, "platform-a"); store.AddEvent(entry, "platform-a");
    Check(store.PendingEvents("platform-a") == 1 && store.PendingEvents("platform-b") == 0, "outbox is idempotent and platform-bound");
    store.EventResult(entry.EventId, false); Check(store.PendingEvents("platform-a") == 1, "failed delivery keeps durable event");
    store.EventResult(entry.EventId, true); Check(store.PendingEvents("platform-a") == 0, "receipt acknowledges one event");
    var pendingOld = new OpsEvent { OccurredAt = DateTimeOffset.UtcNow.AddDays(-40), Action = "UpdateFailed" };
    store.AddEvent(pendingOld, "platform-a");
    var unused = new UpdatePlan { Created = DateTimeOffset.UtcNow.AddDays(-40) }; store.AddPlan(unused);
    store.PruneDelivered(14);
    Check(store.Events().Any(x => x.EventId == pendingOld.EventId) && !store.Events().Any(x => x.EventId == entry.EventId), "retention preserves pending events and removes acknowledged events");
    try { store.Plan(unused.Id); Check(false, "unused plan pruning"); } catch (OpsException) { Check(store.Plan(plan.Id).Id == plan.Id, "retention preserves task plans and removes unused plans"); }
    var blockedPath = Path.Combine(output, "not-a-directory"); File.WriteAllText(blockedPath, "fixture");
    var audit = new OpsAudit(store, new OpsOptions { LogDir = blockedPath });
    audit.Write("TxtFailure", "operator", "The durable record must survive a TXT path failure.");
    Check(audit.LastFileError.Length > 0 && store.Events().Any(x => x.Action == "TxtFailure"), "TXT failure preserves durable audit without failing the operation");
    first.State = "Succeeded"; store.SaveTask(first);
    Check(store.FindTask(requestId, true)?.Id == first.Id, "completed task remains retrievable by stable request");
    try { using var other = new OpsStore(options); Check(false, "instance lock"); } catch (IOException) { Check(true, "second controller cannot open same state volume"); }
}
using (var reopened = new OpsStore(options)) Check(reopened.Get<UpdatePolicy>("policy")?.Mode == "Manual" && reopened.Tasks().Count == 1, "reopen preserves policy and task history");
Check(options.ValidatePassword("operator", "random-test-password") && !options.ValidatePassword("operator", "wrong"), "independent credential verification");
Check(new UpdatePolicy { WindowStartHour = 22, WindowEndHour = 3, TimeZone = "UTC" }.InWindow(DateTimeOffset.Parse("2026-09-06T01:00:00Z")), "maintenance window crosses midnight");
Check(!Redaction.Clean("password=do-not-log token=private https://name:pwd@host/").Contains("do-not-log"), "sensitive diagnostics redacted");
Check(!Redaction.Clean("{\"password\":\"quoted secret with spaces\"}").Contains("with spaces"), "quoted secrets do not leak suffixes");
Check(!Redaction.Clean("Authorization: Bearer private-token").Contains("private-token"), "bearer authorization is redacted");
var unrelated = System.Text.Json.Nodes.JsonNode.Parse("{\"Config\":{\"Cmd\":[\"--interval\",\"300\",\"other-app\"]}}");
Check(UpdateCoordinator.ExplicitWatchtowerTargets(unrelated)?.SetEquals(new[] { "other-app" }) == true, "unrelated explicit Watchtower scope is recognized");
Check(UpdateCoordinator.ExplicitWatchtowerTargets(System.Text.Json.Nodes.JsonNode.Parse("{\"Config\":{\"Cmd\":[\"--scope\",\"unknown\"]}}")) == null, "unknown Watchtower scope never assumed safe");

var sources = new[] { "api", "pc", "studio", "portal", "legacy" };
var groupedDeployment = new DeploymentSpec
{
    Services = sources.Select(name => new ServiceSpec
    {
        Name = name, Role = name == "api" ? "api" : "web", Repository = "registry.example.com/microi/" + name,
        AllowAutomatic = true, ImageRollbackCompatible = true
    }).ToList(),
    AllowedImageRepositories = sources.Select(name => "registry.example.com/microi/" + name).ToArray()
};
Check(groupedDeployment.ScheduledRequest("Automatic").Services.SequenceEqual(sources)
    && groupedDeployment.ScheduledRequest("Automatic").Targets.Count == 0
    && !groupedDeployment.ReleaseObservationOnly
    && new[] { "Notify", "Download" }.All(mode => groupedDeployment.ScheduledRequest(mode).Services.SequenceEqual(sources))
    && !System.Text.Json.JsonSerializer.Serialize(groupedDeployment, JsonDefaults.Options).Contains("releaseObservationGroups"),
    "legacy automatic selection and deployment fingerprint are preserved without release groups");

string PinnedDigest(char value) => "sha256:" + new string(value, 64);
var platformGroup = new ReleaseObservationGroup
{
    Id = "platform", ReleaseId = "official-platform-9.2.1", Services = ["api", "pc"],
    PreviousDigests = new() { ["api"] = PinnedDigest('1'), ["pc"] = PinnedDigest('1') },
    Digests = new() { ["api"] = PinnedDigest('a'), ["pc"] = PinnedDigest('b') }
};
var studioGroup = new ReleaseObservationGroup
{
    Id = "creation", ReleaseId = "approved-studio-portal-02", Services = ["studio", "portal"],
    PreviousDigests = new() { ["studio"] = PinnedDigest('1'), ["portal"] = PinnedDigest('1') },
    Digests = new() { ["studio"] = PinnedDigest('c'), ["portal"] = PinnedDigest('d') }
};
groupedDeployment.ReleaseObservationGroups = [platformGroup, studioGroup];
groupedDeployment.Validate();
var groupedRequest = groupedDeployment.ScheduledRequest("Notify");
Check(groupedRequest.Services.SequenceEqual(new[] { "api", "pc", "studio", "portal" })
    && groupedRequest.Targets["api"] == "registry.example.com/microi/api@" + PinnedDigest('a')
    && groupedRequest.Targets["studio"] == "registry.example.com/microi/studio@" + PinnedDigest('c'),
    "notifications use both complete approved groups and skip services absent from a receipt");
groupedDeployment.RequireAllowedPolicy("Manual");
Check(groupedDeployment.ObservationRequest()?.Targets.Count == 4, "manual inspection uses the same pinned release targets");

var groupedPlan = new UpdatePlan();
foreach (var (name, image) in groupedRequest.Targets)
    groupedPlan.Services.Add(new()
    {
        Name = name, TargetImage = image, TargetDigest = image.Split('@')[^1],
        OldImageReference = image.Split('@')[0] + "@" + PinnedDigest('1'), Changed = true, WasRunning = true, RollbackAllowed = true
    });
groupedDeployment.CheckObservationPlan(groupedPlan);
Check(true, "exact paired plan admits observation");
void RejectGroup(Action action, string assertion)
{
    try { action(); }
    catch (OpsException) { Check(true, assertion); return; }
    Check(false, assertion);
}
var apiRepo = groupedDeployment.Services.Single(service => service.Name == "api").Repository;
var apiPrevious = apiRepo + "@" + platformGroup.PreviousDigests["api"];
var apiTarget = groupedRequest.Targets["api"];
Check(groupedDeployment.ObservationCurrentReference("api", apiRepo + ":latest", [apiPrevious]) == apiPrevious,
    "same-repository latest resolves from the running image's baseline digest");
Check(groupedDeployment.ObservationCurrentReference("api", apiRepo + ":latest", [apiTarget, apiTarget]) == apiTarget,
    "same-repository latest can already run the approved target");
Check(groupedDeployment.ObservationCurrentReference("api", apiTarget, [apiTarget]) == apiTarget,
    "fixed declaration still resolves from running image provenance");
RejectGroup(() => groupedDeployment.ObservationCurrentReference("api", apiTarget, [apiPrevious]),
    "mismatched declared fixed digest is refused");
RejectGroup(() => groupedDeployment.ObservationCurrentReference("api", "registry.example.com/foreign/api:latest", [apiTarget]),
    "foreign declaration is refused even if the observed image also has an approved digest");
RejectGroup(() => groupedDeployment.ObservationCurrentReference("api", apiRepo + ":latest", ["registry.example.com/foreign/api@" + PinnedDigest('a')]),
    "foreign repository digest is not sufficient");
RejectGroup(() => groupedDeployment.ObservationCurrentReference("api", apiRepo + ":latest", [apiPrevious, apiTarget]),
    "ambiguous baseline and target digests are refused");
var portalMember = groupedPlan.Services[^1];
groupedPlan.Services.RemoveAt(groupedPlan.Services.Count - 1);
RejectGroup(() => groupedDeployment.CheckObservationPlan(groupedPlan), "a notification plan with a missing portal is rejected");
groupedPlan.Services.Add(portalMember);
portalMember.WasRunning = false;
RejectGroup(() => groupedDeployment.CheckObservationPlan(groupedPlan), "a stopped counterpart prevents a healthy group notification");
portalMember.WasRunning = true;
portalMember.TargetDigest = PinnedDigest('e');
RejectGroup(() => groupedDeployment.CheckObservationPlan(groupedPlan), "a registry digest differing from the approved reference refuses the entire plan");
portalMember.TargetDigest = studioGroup.Digests["portal"];
var previousPortal = portalMember.OldImageReference;
portalMember.OldImageReference = "registry.example.com/microi/portal@" + PinnedDigest('f');
RejectGroup(() => groupedDeployment.CheckObservationPlan(groupedPlan), "stale approval after an unrelated manual upgrade refuses the notification plan");
portalMember.OldImageReference = portalMember.TargetImage;
portalMember.Changed = false;
groupedDeployment.CheckObservationPlan(groupedPlan);
Check(true, "an already-pinned member can remain in the full release plan");
portalMember.OldImageReference = previousPortal;
RejectGroup(() => groupedDeployment.CheckObservationPlan(groupedPlan), "a member without the exact target pin cannot be skipped as unchanged");
portalMember.Changed = true;
RejectGroup(() => groupedDeployment.ScheduledRequest("Automatic"), "saved legacy automatic policy fails closed in observation mode");
RejectGroup(() => groupedDeployment.RequireAllowedPolicy("Download"), "observation mode refuses the download policy");

// 真实协调器测试使用不存在的 Docker socket，断言旧任务在触达 Docker 前因只观察模式拒绝。
var observedOptions = new OpsOptions
{
    Deployment = groupedDeployment, DataDir = Path.Combine(output, "observed-data"),
    LogDir = Path.Combine(output, "observed-logs"), DockerSocket = Path.Combine(output, "missing-docker.sock")
};
using (var observedStore = new OpsStore(observedOptions))
using (var observedDocker = new DockerEngine(observedOptions))
using (var observer = new UpdateCoordinator(observedOptions, observedStore, observedDocker,
    new OpsAudit(observedStore, observedOptions), new EphemeralDataProtectionProvider()))
{
    var refusedMessage = "当前只观察成对发行";
    var groupSubmit = new SubmitPlan(groupedPlan.Id, groupedPlan.Fingerprint, Guid.NewGuid().ToString(), true, false);
    RejectGroup(() => observer.Enqueue(groupSubmit, "operator"), "coordinator refuses manual switch admission");
    RejectGroup(() => observer.Enqueue(groupSubmit with { DownloadOnly = true }, "operator"), "coordinator refuses manual download admission");
    try { await observer.RequestRestore("previous-task", "operator", true, CancellationToken.None); Check(false, "restore request rejected"); }
    catch (OpsException error) when (error.Status == 409 && error.Message.Contains(refusedMessage)) { Check(true, "coordinator refuses manual rollback"); }
    try { await observer.Watchtower(true, "operator", CancellationToken.None); Check(false, "Watchtower request rejected"); }
    catch (OpsException error) when (error.Status == 409 && error.Message.Contains(refusedMessage)) { Check(true, "coordinator refuses starting a competing updater"); }
    Check(observedStore.Tasks().Count == 0, "rejected manual requests create no persistent task");
    observedStore.AddPlan(groupedPlan);
    var queued = observedStore.Enqueue(groupedPlan.Id, Guid.NewGuid().ToString(), "scheduler", downloadOnly: true);
    using var testDeadline = new CancellationTokenSource(TimeSpan.FromSeconds(10));
    async Task<OpsTask> WaitState(string target)
    {
        while (true)
        {
            var row = observedStore.FindTask(queued.Id)!;
            if (row.State == target) return row;
            await Task.Delay(50, testDeadline.Token);
        }
    }
    try
    {
        await observer.StartAsync(testDeadline.Token);
        var refusedQueue = await WaitState("Failed");
        Check(refusedQueue.Error.Contains(refusedMessage), "worker refuses stale download plan before Docker preflight");
        refusedQueue.State = "Recovering";
        refusedQueue.Steps["api"] = "Switching";
        observedStore.SaveTask(refusedQueue);
        Check((await WaitState("NeedsAttention")).Error.Contains(refusedMessage), "worker preserves the interrupted task for review without automatically attempting rollback");
    }
    finally { await observer.StopAsync(CancellationToken.None); }
}

platformGroup.Digests.Remove("pc");
RejectGroup(groupedDeployment.Validate, "release approval is incomplete when the platform pair has only the API digest");
platformGroup.Digests["pc"] = "latest";
RejectGroup(groupedDeployment.Validate, "mutable best effort latest is rejected in a group");
platformGroup.Digests["pc"] = PinnedDigest('b');
studioGroup.Services = ["studio", "pc"];
studioGroup.PreviousDigests = new() { ["studio"] = PinnedDigest('1'), ["pc"] = PinnedDigest('1') };
studioGroup.Digests = new() { ["studio"] = PinnedDigest('c'), ["pc"] = PinnedDigest('b') };
RejectGroup(groupedDeployment.Validate, "a container cannot belong to two release groups");
groupedDeployment.ReleaseObservationGroups = [];
RejectGroup(() => groupedDeployment.ObservationRequest(), "explicit empty group list does not fall back to mutable tags");
RejectGroup(groupedDeployment.RequireUpdateMutation, "explicit empty group list remains non-mutating");

if (args.Length == 2)
{
    var enrollment = System.Text.Json.JsonSerializer.Deserialize<DeploymentSpec>(File.ReadAllText(args[1]), JsonDefaults.Options)
        ?? throw new Exception("Deployment fixture is missing");
    enrollment.Validate();
    var inspection = enrollment.ScheduledRequest("Notify");
    Check(enrollment.ReleaseObservationOnly && enrollment.ReleaseObservationGroups?.Count == 2
        && inspection.Services.Length == 4 && inspection.Targets.Values.All(target => target.Contains("@sha256:", StringComparison.Ordinal))
        && enrollment.Services.All(service => !service.AllowAutomatic),
        "real Ningzhan enrollment validates as a fully pinned two-pair observation");
    RejectGroup(enrollment.RequireUpdateMutation, "real Ningzhan enrollment refuses mutation");
    var actual = new UpdatePlan();
    foreach (var service in enrollment.Services)
    {
        var approved = inspection.Targets[service.Name];
        var declaration = service.ComposeProject == "microi-install-app" ? service.Repository + ":latest" : approved;
        var running = enrollment.ObservationCurrentReference(service.Name, declaration, [approved]);
        actual.Services.Add(new()
        {
            Name = service.Name, TargetImage = approved, TargetDigest = approved.Split('@')[^1],
            OldImageReference = running, WasRunning = true, Changed = false
        });
    }
    enrollment.CheckObservationPlan(actual);
    Check(actual.Services.Count == 4 && actual.Services.All(service => !service.Changed),
        "all live Ningzhan declarations resolve to their approved immutable inspection targets");
}

var javaBytes = "java-workload-fixture"u8.ToArray();
var javaHash = Convert.ToHexStringLower(SHA256.HashData(javaBytes));
var javaRelease = new JavaWorkloadRelease("hongdi-dev", "java-demo", "1.0.0", new string('a', 64), javaHash, Guid.NewGuid(), 0);
await JavaWorkloadRelease.VerifyArtifact(new MemoryStream(javaBytes), javaBytes.Length, javaHash, CancellationToken.None);
try
{
    await JavaWorkloadRelease.VerifyArtifact(new MemoryStream(javaBytes), javaBytes.Length, new string('b', 64), CancellationToken.None);
    Check(false, "java artifact digest");
}
catch (OpsException error) when (error.Status == 409) { Check(true, "Java artifact rejects drifted byte hash"); }
var javaRuntime = "registry.example.com/verified/java@sha256:" + new string('d', 64);
var javaContainer = javaRelease.CreateContainer(javaRuntime, new string('e', 64), $"/srv/microi/managed/{javaHash}.jar");
var hostConfig = javaContainer["HostConfig"]!;
Check(javaContainer["User"]!.GetValue<string>() == "65532:65532"
    && hostConfig["ReadonlyRootfs"]!.GetValue<bool>() && !hostConfig["Privileged"]!.GetValue<bool>()
    && hostConfig["PortBindings"] == null && hostConfig["Mounts"]!.AsArray().Count == 1,
    "Java container has only a read-only artifact mount and private runtime");
Check(javaRelease.ContainerName() != (javaRelease with { Tenant = "other-tenant" }).ContainerName(),
    "Java container names bind tenant identity");
try { (javaRelease with { AppKey = "../test" }).Validate(); Check(false, "java application path"); }
catch (OpsException) { Check(true, "Java app key cannot address another workload"); }
Console.WriteLine($"All {count} Ops regression checks passed. Evidence: {output}");
