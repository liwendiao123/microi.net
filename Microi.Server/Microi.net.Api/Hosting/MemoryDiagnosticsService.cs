using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using Microi.net;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Newtonsoft.Json.Linq;

namespace Microi.net.Api;

/// <summary>诊断默认运行且独立于 V8 限额；EventPipe 解析交给受限子进程，
/// 采集能力缺失只报告降级，不取消业务执行。</summary>
public sealed class MemoryDiagnosticsService : BackgroundService, IMemoryDiagnosticsRuntime
{
    private readonly MemoryDiagnosticsStore _store;
    private readonly IServiceProvider _services;
    private readonly RelationalIncidentRepository _relational;
    private readonly CriticalIncidentWriter _critical;
    private readonly string _boot = ExecutionObservation.BootId, _directory, _helper;
    private readonly string _node = Environment.MachineName;
    private readonly string _version = typeof(MemoryDiagnosticsService).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "unknown";
    private readonly int _pid = Environment.ProcessId;
    private readonly long _startedTicks = Microi.MemoryDiagnostics.ProcessStartIdentity.Read(Environment.ProcessId);
    private readonly object _gate = new();
    private readonly Queue<MemoryDiagnosticsMetrics> _history = new();
    private readonly MemoryDiagnosticIncidentTimeline _incidentTimeline = new();
    private readonly System.Runtime.CompilerServices.ConditionalWeakTable<MemoryDiagnosticsMetrics, JObject> _frameJson = new();
    private MemoryDiagnosticsMetrics? _current;
    private JObject? _incident;
    private JObject _database = new() { ["Status"] = "NotYetSampled" };
    private Process? _collector;
    private Process? _recoveryAnalyzer;
    private DateTime _recoveryAnalyzerStarted;
    private FileStream? _hostLease;
    private DateTime _lastCollectorAttempt, _lastIncidentWrite;
    private long? _lastCheckpointAttempt;
    private int _collectorFailures, _iteration;
    private string _collectorError = "Starting", _storageError = "", _sharedError = "NotYetSynced";
    private int _pending, _replayCursor;
    private long _replayed;
    private string _samplerStage = "Starting";
    private readonly Dictionary<string, (int Pid, DateTime Started, long SampleTick, double CpuMs)> _helperSamples = new();
    private const int SampleIntervalSeconds = 2;
    private static readonly TimeSpan CheckpointInterval = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan TenantRefreshInterval = TimeSpan.FromMinutes(1);
    private const int TenantRefreshLimit = 8;

    public MemoryDiagnosticsService(IHostEnvironment environment, IServiceProvider services)
    {
        _services = services;
        _store = new MemoryDiagnosticsStore(Path.Combine(environment.ContentRootPath, "logs", "memory-diagnostics"));
        _directory = _store.BootDirectory(_boot);
        _helper = Path.Combine(AppContext.BaseDirectory, "diagnostics", "Microi.MemoryDiagnostics.dll");
        _relational = services.GetService<RelationalIncidentRepository>() ?? new RelationalIncidentRepository();
        _critical = new CriticalIncidentWriter(_relational.Save, _store);
    }

    // 请求线程池耗尽时采样仍继续；磁盘写入与共享存储分别降级，不把取证绑在业务调度上。
    protected override Task ExecuteAsync(CancellationToken stoppingToken) => Task.Factory.StartNew(
        () => SampleLoop(stoppingToken), CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);

    private void SampleLoop(CancellationToken stoppingToken)
    {
        var replay = ReplayLoopAsync(stoppingToken);
        var dependencies = DatabaseLoopAsync(stoppingToken);
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    _storageError = "";
                    _samplerStage = "LocalCollector";
                    TryLocal(() => {
                        Directory.CreateDirectory(_directory);
                        _hostLease ??= new FileStream(Path.Combine(_directory, "host.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
                        EnsureCollector();
                    });
                    _samplerStage = "ProcessMetrics";
                    var metrics = MemoryDiagnosticsMetrics.Read(_directory, _current);
                    MemoryDiagnosticsMetrics[] history;
                    lock (_gate)
                    {
                        _history.Enqueue(metrics);
                        while (_history.Count > 60) _history.Dequeue();
                        history = _history.ToArray(); _current = metrics;
                    }
                    _samplerStage = "RequestEvidence";
                    var executions = ExecutionObservation.Snapshot(top: 50);
                    var waits = RequestWaitObservation.Snapshot();
                    var triggers = MemoryDiagnosticsMetrics.Triggers(metrics, history.LastOrDefault(m => m.AtUtc <= metrics.AtUtc.AddSeconds(-9))).ToList();
                    if ((waits["Groups"] as JArray)?.Any(g => g.Value<long>("LongestMs") >= 10000 && g.Value<string>("Stage") != "Executing") == true)
                        triggers.Add("ObservedLongRequestWait");
                    var (incidentStarted, incidentEnded, incidentEvidenceDue) = _incidentTimeline.Observe(metrics.AtUtc, triggers);
                    var closeBeforeStarting = incidentStarted && incidentEnded;
                    if (closeBeforeStarting && _incident != null) RecordCompletedIncident(metrics.AtUtc);
                    if (incidentStarted)
                    {
                        _incident = NewIncident(Guid.NewGuid().ToString("N"), _boot, metrics.AtUtc, string.Join(",", triggers));
                    }
                    else if (incidentEvidenceDue && !incidentEnded && _incident != null)
                    {
                        var previous = _incident.Value<string>("Trigger")?.Split(',') ?? Array.Empty<string>();
                        _incident["Trigger"] = string.Join(",", previous.Union(triggers, StringComparer.Ordinal));
                    }
                    var checkpointTick = Stopwatch.GetTimestamp();
                    var checkpointDue = IsCheckpointDue(_lastCheckpointAttempt, checkpointTick, incidentEvidenceDue);
                    if (checkpointDue || _incident != null)
                    {
                        _samplerStage = "Checkpoint";
                        var checkpoint = BuildCheckpoint(metrics, history, executions);
                        checkpoint["RequestWaits"] = waits;
                        if (checkpointDue)
                        {
                            // 同一批历史不随每个 2 秒样本重新刷盘。写入失败也遵守间隔，事故首末仍立即留证。
                            _lastCheckpointAttempt = checkpointTick;
                            TryLocal(() => _store.Write(Path.Combine(_directory, "checkpoint.json"), checkpoint));
                        }
                        if (_incident != null)
                        {
                            _samplerStage = "MergeIncident";
                            MergeIncident(_incident, checkpoint);
                        }
                    }
                    if (_incident != null)
                    {
                        // 终态直接写最终版本，避免同一采样时间先向全部存储写一份 Capturing 再写 Recorded。
                        if (incidentEnded && !incidentStarted)
                        {
                            RecordCompletedIncident(metrics.AtUtc);
                        }
                        else if (ShouldPersistCapturingIncident(metrics.AtUtc, incidentEvidenceDue))
                        {
                            var id = _incident.Value<string>("Id")!;
                            _samplerStage = "PersistTenants";
                            TryLocal(() => RequestStackCapture(id));
                            PersistTenants(_incident);
                            TryLocal(() => _store.Write(Path.Combine(_directory, "incident-state.json"), _incident));
                            _lastIncidentWrite = metrics.AtUtc;
                        }
                    }
                    if (++_iteration % 15 == 1) TryLocal(() => { RecoverInterruptedBoots(); _store.Trim(_boot); });
                }
                catch (Exception ex) { _storageError = ex.GetType().Name; }
                _samplerStage = "BetweenSamples";
                if (stoppingToken.WaitHandle.WaitOne(TimeSpan.FromSeconds(SampleIntervalSeconds))) break;
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
        finally
        {
            TryLocal(() => {
                var checkpoint = MemoryDiagnosticsStore.Read(Path.Combine(_directory, "checkpoint.json"));
                if (checkpoint != null) { checkpoint["GracefulStop"] = true; _store.Write(Path.Combine(_directory, "checkpoint.json"), checkpoint); }
            });
            try { if (_incident != null) { _incident["Status"] = "HostStopping"; PersistTenants(_incident); } } catch { }
            try { replay.Wait(TimeSpan.FromSeconds(4)); } catch { }
            try { dependencies.Wait(TimeSpan.FromSeconds(2)); } catch { }
            _critical.Dispose();
            _collector?.Dispose(); // Child flushes when this exact parent's identity exits.
            // 离线解析器有自己的 45 秒硬期限；停机不等待重型解析完成。
            _recoveryAnalyzer?.Dispose();
            _hostLease?.Dispose();
        }
    }

    internal static bool IsCheckpointDue(long? lastAttempt, long now, bool incidentBoundary) =>
        incidentBoundary || !lastAttempt.HasValue || Stopwatch.GetElapsedTime(lastAttempt.Value, now) >= CheckpointInterval;

    private void TryLocal(Action action)
    {
        try { action(); } catch (Exception ex) { _storageError = ex.GetType().Name; }
    }

    private void RequestStackCapture(string id)
    {
        var request = Path.Combine(_directory, "capture.request");
        if (File.Exists(Path.Combine(_directory, $"stacks-{id}.json"))
            || (File.Exists(request) && File.ReadAllText(request).Trim() == id)) return;
        // 每个启动目录只有一个 API 写请求。原子替换避免采集器读到半个编号，同一事故不重复刷文件。
        var temp = request + ".tmp";
        try { File.WriteAllText(temp, id); File.Move(temp, request, overwrite: true); }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    private JObject BuildCheckpoint(MemoryDiagnosticsMetrics metrics, MemoryDiagnosticsMetrics[] history, ExecutionObservationWindow executions) => new()
    {
        ["BootId"] = _boot, ["NodeId"] = _node, ["ProcessId"] = _pid, ["ParentStartedTicks"] = _startedTicks,
        ["BuildVersion"] = _version, ["UpdatedAtUtc"] = metrics.AtUtc, ["GracefulStop"] = false,
        // 样本发布后不可变。每个样本只做一次反射序列化，独立克隆保持持久化历史的完整结构。
        ["Current"] = FrameJson(metrics), ["Frames"] = new JArray(history.Select(FrameJson)),
        ["ActiveCount"] = executions.ActiveCount, ["RegistryOverflowCount"] = executions.RegistryOverflowCount,
        ["Executions"] = JArray.FromObject(executions.Active.Concat(executions.Recent)),
        ["DefaultTenant"] = OsClient.GetConfigOsClient(), ["Evidence"] = Evidence(), ["MongoDB"] = _database.DeepClone()
    };

    private JObject FrameJson(MemoryDiagnosticsMetrics sample) =>
        (JObject)_frameJson.GetValue(sample, static value => JObject.FromObject(value)).DeepClone();

    private JObject NewIncident(string id, string boot, DateTime at, string trigger) => new()
    {
        ["Id"] = id, ["BootId"] = boot, ["NodeId"] = _node, ["BuildVersion"] = _version,
        ["OccurredAtUtc"] = at, ["UpdatedAtUtc"] = at, ["Trigger"] = trigger, ["Status"] = "Capturing",
        ["Executions"] = new JArray(), ["PeakRssBytes"] = 0,
        ["Boundary"] = "执行分配量和采样栈不是存活堆/RSS。异常退出不等于已证明 OOM；无归属、溢出、采集降级必须一并判断。"
    };

    private void RecordCompletedIncident(DateTime at)
    {
        if (_incident == null) return;
        _incident["UpdatedAtUtc"] = at;
        _incident["Status"] = "Recorded";
        PersistTenants(_incident);
        _incident = null;
        TryLocal(() => File.Delete(Path.Combine(_directory, "incident-state.json")));
    }

    private bool ShouldPersistCapturingIncident(DateTime now, bool immediate)
    {
        // 事故边界直接写入。周期写入到期后才读取压力，堵塞时只读取轻量内核计数器。
        if (immediate) return true;
        if (!MemoryDiagnosticIncidentTimeline.ShouldPersistCapture(_lastIncidentWrite, now, false, false)) return false;
        return MemoryDiagnosticIncidentTimeline.ShouldPersistCapture(
            _lastIncidentWrite, now, false, Microi.MemoryDiagnostics.HostIoPressure.IsHigh());
    }

    private void MergeIncident(JObject incident, JObject checkpoint)
    {
        MemoryDiagnosticsStore.RetainWaitEvidence(incident, checkpoint);
        foreach (var key in new[] { "UpdatedAtUtc", "Frames", "Current", "ActiveCount", "RegistryOverflowCount", "Evidence", "DefaultTenant", "MongoDB", "RequestWaits" })
            incident[key] = checkpoint[key]?.DeepClone();
        incident["PeakRssBytes"] = Math.Max(incident.Value<long>("PeakRssBytes"), checkpoint["Current"]?.Value<long>("RssBytes") ?? 0);
        var all = (incident["Executions"] as JArray ?? new JArray()).Concat(checkpoint["Executions"] as JArray ?? new JArray()).OfType<JObject>();
        incident["Executions"] = new JArray(all.GroupBy(e => e.Value<string>("ExecutionId"))
            .Select(g => g.OrderByDescending(e => e.Value<long>("InclusiveAllocatedBytes")).First())
            .OrderByDescending(e => e.Value<string>("Outcome") == "Running")
            .ThenByDescending(e => e.Value<long>("ElapsedMs")).Take(200).Select(e => e.DeepClone()));
        var bootDirectory = _store.BootDirectory(incident.Value<string>("BootId")!);
        var collector = MemoryDiagnosticsStore.Read(Path.Combine(bootDirectory, "collector.json"));
        if (collector != null)
        {
            incident["AllocationTop"] = AllocationTop(collector);
            incident["Collector"] = CollectorHealth(collector);
        }
        var stacks = MemoryDiagnosticsStore.Read(Path.Combine(bootDirectory, "stacks-" + incident.Value<string>("Id") + ".json"));
        if (stacks != null) incident["Stacks"] = stacks;
    }

    private void PersistTenants(JObject incident)
    {
        var primary = incident.Value<string>("DefaultTenant");
        var observed = (incident["Executions"] as JArray ?? new JArray()).OfType<JObject>().Select(e => e.Value<string>("OsClient"))
            .Concat((incident["RequestWaits"]?["Groups"] as JArray ?? new JArray()).Select(e => e.Value<string>("OsClient")))
            .Concat((incident["WaitEvidence"]?["Groups"] as JArray ?? new JArray()).Select(e => e.Value<string>("OsClient")))
            .Prepend(primary).OfType<string>().Where(t => !string.IsNullOrWhiteSpace(t))
            .Distinct(StringComparer.OrdinalIgnoreCase).Take(200).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var boot = incident.Value<string>("BootId")!;
        var id = incident.Value<string>("Id")!;
        var at = incident.Value<DateTime>("UpdatedAtUtc");
        var terminal = incident.Value<string>("Status") != "Capturing";
        // 只保存在节点的事故恢复文件，投影到任何租户时排除此清单。尝试时间不代表任何存储已确认。
        var ledger = incident[MemoryDiagnosticsStore.TenantAttemptsField] as JObject;
        if (ledger == null) incident[MemoryDiagnosticsStore.TenantAttemptsField] = ledger = new JObject();
        var attempts = ledger.Properties().ToDictionary(p => p.Name, p => p.Value.Value<DateTime>(), StringComparer.OrdinalIgnoreCase);
        IEnumerable<string> selected;
        if (terminal)
        {
            selected = observed.Concat(attempts.Keys);
            // 旧节点不会留下清单，恢复时从此启动周期和事故编号的已持久化摘要找回早先参与的租户。
            if (incident.Value<string>("Status") == "RecoveredAfterUncleanExit")
            {
                string[] saved = [];
                TryLocal(() => saved = _store.SavedTenants(boot, id).ToArray());
                selected = selected.Concat(saved);
            }
        }
        else
        {
            // 每轮优先保存首次出现的租户和主租户。其余按最久未更新优先轮转。
            var immediate = observed.Where(t => !attempts.ContainsKey(t) || string.Equals(t, primary, StringComparison.OrdinalIgnoreCase));
            var refresh = observed.Where(t => !string.Equals(t, primary, StringComparison.OrdinalIgnoreCase)
                && attempts.TryGetValue(t, out var last) && (at < last || at - last >= TenantRefreshInterval))
                .OrderBy(t => attempts[t]).ThenBy(t => t, StringComparer.OrdinalIgnoreCase).Take(TenantRefreshLimit);
            selected = immediate.Concat(refresh);
        }

        foreach (var tenant in selected.Distinct(StringComparer.OrdinalIgnoreCase).ToArray())
        {
            JObject value;
            if (observed.Contains(tenant)) value = MemoryDiagnosticsStore.ForTenant(incident, tenant);
            else
            {
                // 已离开全节点排名的租户保留其最后一次真实证据，只同步终态和相应时间。
                var previous = _store.ReadSavedTenant(boot, id, tenant);
                if (previous == null) { _storageError = "PriorTenantIncidentUnavailable"; continue; }
                previous["DefaultTenant"] = primary;
                value = MemoryDiagnosticsStore.ForTenant(previous, tenant);
                value["LastTenantEvidenceAtUtc"] = (previous["LastTenantEvidenceAtUtc"] ?? previous["UpdatedAtUtc"])?.DeepClone();
                value["UpdatedAtUtc"] = at;
                value["Status"] = incident["Status"]?.DeepClone();
                if (incident["ExitEvidence"] != null) value["ExitEvidence"] = incident["ExitEvidence"]!.DeepClone();
            }
            if (!terminal)
            {
                var property = ledger.Property(tenant, StringComparison.OrdinalIgnoreCase);
                if (property == null) ledger.Add(tenant, at); else property.Value = at;
            }
            // 两种保存独立尝试；某一租户投影超额或本地卷故障不能阻断其余租户的首次/最终证据。
            TryLocal(() => _critical.Enqueue(value));
            TryLocal(() => _store.SaveIncident(boot, value));
        }
    }

    private void RecoverInterruptedBoots()
    {
        foreach (var directory in _store.BootDirectories().Where(p => Path.GetFileName(p) != _boot))
        {
            if (File.Exists(Path.Combine(directory, "recovered.json"))) continue;
            // A recreated container can have a different hostname/PID namespace.
            // An exclusive boot lease protects live nodes sharing this volume; use
            // PID identity only for legacy records without that lease.
            FileStream? recoveryLease = null;
            var leasePath = Path.Combine(directory, "host.lock");
            if (File.Exists(leasePath))
            {
                try { recoveryLease = new FileStream(leasePath, FileMode.Open, FileAccess.ReadWrite, FileShare.None); }
                catch (IOException) { continue; }
            }
            using var heldRecoveryLease = recoveryLease;
            // 先确认节点租约，避免每轮恢复都读取并反序列化其它存活节点的检查点。
            var checkpoint = MemoryDiagnosticsStore.Read(Path.Combine(directory, "checkpoint.json"));
            if (checkpoint == null || checkpoint.Value<bool>("GracefulStop")) continue;
            if (recoveryLease == null && (checkpoint.Value<string>("NodeId") != _node ||
                IsAlive(checkpoint.Value<int>("ProcessId"), checkpoint.Value<long>("ParentStartedTicks")))) continue;
            // 父进程退出后，独立采集器仍可能正在保存最后一个栈片段；
            // 等待其释放租约再封存，避免提前标记“已恢复”导致最终栈永远不被补传。
            FileStream? collectorLease = null;
            var collectorLeasePath = Path.Combine(directory, "collector.lock");
            if (File.Exists(collectorLeasePath))
            {
                try { collectorLease = new FileStream(collectorLeasePath, FileMode.Open, FileAccess.ReadWrite, FileShare.None); }
                catch (IOException) { continue; }
            }
            using var heldCollectorLease = collectorLease;
            var boot = checkpoint.Value<string>("BootId")!;
            var id = Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(boot + ":unclean")))[..32].ToLowerInvariant();
            var incident = MemoryDiagnosticsStore.Read(Path.Combine(directory, "incident-state.json"))
                ?? NewIncident(id, boot, checkpoint.Value<DateTime>("UpdatedAtUtc"), "UncleanExit");
            incident["BuildVersion"] = checkpoint["BuildVersion"]?.DeepClone();
            incident["NodeId"] = checkpoint["NodeId"]?.DeepClone();
            MergeIncident(incident, checkpoint);
            var exitStacks = MemoryDiagnosticsStore.Read(Path.Combine(directory, "stacks-parent-exit.json"));
            if (exitStacks != null) incident["Stacks"] = exitStacks;
            if (incident["Stacks"] is not JObject || incident["Stacks"]!.Value<long>("Samples") == 0)
            {
                // Docker 停止整个容器时，采集器可能一起结束。后台启动有界解析器，
                // 优先解析最后一个片段，失败再尝试前一个完整片段；主采样循环不等待它。
                if (TryRecoverStackSegment(directory)) continue;
                var recoveredStacks = MemoryDiagnosticsStore.Read(Path.Combine(directory, "stacks-recovered.json"));
                if (recoveredStacks != null) incident["Stacks"] = recoveredStacks;
                else incident["StackRecoveryError"] = "NoUsablePersistedTraceSegment";
            }
            if (incident["Stacks"] is JObject prior)
            {
                // 恢复使用实际留下的原始窗口；采样间隔中的崩溃不能把上一个片段冒充退出瞬间的栈。
                prior["EvidenceScope"] = "AvailableTraceWindowsBeforeRecovery";
                prior["LastCheckpointAtUtc"] = checkpoint["UpdatedAtUtc"]?.DeepClone();
                if (prior.Value<DateTime?>("EndedAtUtc") is DateTime end && checkpoint.Value<DateTime?>("UpdatedAtUtc") is DateTime last)
                    prior["CheckpointMinusTraceEndSeconds"] = (last.ToUniversalTime() - end.ToUniversalTime()).TotalSeconds;
            }
            incident["Status"] = "RecoveredAfterUncleanExit";
            incident["UpdatedAtUtc"] = DateTime.UtcNow;
            incident["ExitEvidence"] = "Previous boot no longer holds its runtime lease; exact exit reason not available. Check kernel/cgroup OOM evidence.";
            PersistTenants(incident);
            _store.Write(Path.Combine(directory, "recovered.json"), new JObject { ["Id"] = incident["Id"], ["AtUtc"] = DateTime.UtcNow });
        }
    }

    private bool TryRecoverStackSegment(string directory)
    {
        var output = Path.Combine(directory, "stacks-recovered.json");
        // 仅有 AllocationTick 并不代表有方法栈：强杀片段可能缺少 rundown。
        // 继续尝试前一完整片段，并保留首段的接口身份与缺失计数。
        if ((MemoryDiagnosticsStore.Read(output)?["Top"] as JArray)?.OfType<JObject>()
            .Any(row => row["Execution"] is JObject && row["Stack"] is JArray frames && frames.Count > 0) == true) return false;
        if (!File.Exists(_helper)) return false;
        if (_recoveryAnalyzer != null)
        {
            _recoveryAnalyzer.Refresh();
            if (!_recoveryAnalyzer.HasExited)
            {
                if ((DateTime.UtcNow - _recoveryAnalyzerStarted).TotalSeconds < 45
                    && _recoveryAnalyzer.WorkingSet64 < 768L * 1024 * 1024) return true;
                try { _recoveryAnalyzer.Kill(entireProcessTree: true); } catch { }
            }
            _recoveryAnalyzer.Dispose(); _recoveryAnalyzer = null;
        }
        var markerPath = Path.Combine(directory, "stack-recovery-attempt.json");
        var marker = MemoryDiagnosticsStore.Read(markerPath);
        var attempts = marker?.Value<int>("Attempts") ?? 0;
        if (attempts >= 2) return false;
        if (marker?.Value<DateTime?>("StartedAtUtc") is DateTime at && DateTime.UtcNow - at < TimeSpan.FromSeconds(50)) return true;
        var file = Directory.EnumerateFiles(directory, "allocation-*.nettrace")
            .OrderByDescending(File.GetLastWriteTimeUtc).Skip(attempts).FirstOrDefault();
        if (file == null) return false;
        _store.Write(markerPath, new JObject { ["Attempts"] = attempts + 1, ["StartedAtUtc"] = DateTime.UtcNow });
        var command = new ProcessStartInfo("dotnet") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = directory };
        command.Environment["DOTNET_GCHeapHardLimit"] = "0x18000000";
        command.ArgumentList.Add(_helper); command.ArgumentList.Add("analyze");
        command.ArgumentList.Add(file); command.ArgumentList.Add(output);
        _recoveryAnalyzerStarted = DateTime.UtcNow;
        _recoveryAnalyzer = Process.Start(command);
        return true;
    }

    private void EnsureCollector()
    {
        if (_collector != null && !_collector.HasExited)
        {
            // 采集器完成采样后原子替换文件。健康探测只需最后发布时间，查询和事故归档仍读取完整分配证据。
            var published = File.GetLastWriteTimeUtc(Path.Combine(_directory, "collector.json"));
            var last = published > _lastCollectorAttempt ? published : _lastCollectorAttempt;
            _collector.Refresh();
            if ((DateTime.UtcNow - last).TotalSeconds < 30 && _collector.WorkingSet64 < 768L * 1024 * 1024) return;
            _collectorError = "StaleOrOverBudget";
            try { _collector.Kill(entireProcessTree: true); } catch { }
            _collectorFailures++;
        }
        if ((DateTime.UtcNow - _lastCollectorAttempt).TotalSeconds < Math.Min(300, 10 * Math.Max(1, _collectorFailures))) return;
        _lastCollectorAttempt = DateTime.UtcNow;
        if (!File.Exists(_helper)) { _collectorError = "CollectorBinaryMissing"; return; }
        try
        {
            _collector?.Dispose();
            var command = new ProcessStartInfo("dotnet") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = _directory };
            command.ArgumentList.Add(_helper); command.ArgumentList.Add(_pid.ToString()); command.ArgumentList.Add(_startedTicks.ToString());
            command.ArgumentList.Add(_boot); command.ArgumentList.Add(_directory);
            // .NET host setting scoped only to the helper, not an API business switch.
            command.Environment["DOTNET_GCHeapHardLimit"] = "0x18000000";
            _collector = Process.Start(command); _collectorError = "Starting";
        }
        catch (Exception ex) { _collectorError = ex.GetType().Name; _collectorFailures++; }
    }

    private async Task ReplayLoopAsync(CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            try
            {
                var repository = _services.GetService<IMemoryIncidentRepository>();
                var pending = _store.IncidentFiles().Select(p => new { Path = p, Date = File.GetLastWriteTimeUtc(p) })
                    .Where(f => !File.Exists(f.Path + ".ack") || File.GetLastWriteTimeUtc(f.Path + ".ack") < f.Date).OrderBy(f => f.Date).ToArray();
                _pending = pending.Length;
                if (repository != null)
                {
                    var batch = pending.Skip(_replayCursor).Concat(pending.Take(_replayCursor)).Take(4).ToArray();
                    _replayCursor = pending.Length == 0 ? 0 : (_replayCursor + batch.Length) % pending.Length;
                    _sharedError = "";
                    foreach (var file in batch)
                    {
                        try
                        {
                        var incident = MemoryDiagnosticsStore.Read(file.Path);
                        if (incident == null) continue;
                        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                        timeout.CancelAfter(TimeSpan.FromSeconds(3));
                        await repository.SaveAsync(incident.Value<string>("Tenant")!, incident, timeout.Token).ConfigureAwait(false);
                        if (File.GetLastWriteTimeUtc(file.Path) == file.Date) File.WriteAllText(file.Path + ".ack", incident.Value<string>("Id"));
                        Interlocked.Increment(ref _replayed);
                        }
                        catch (Exception ex) { _sharedError = ex.GetType().Name; }
                    }
                }
                else _sharedError = "MongoIncidentRepositoryUnavailable";
            }
            catch (Exception ex) { _sharedError = ex.GetType().Name; }
            try { await Task.Delay(10000, token).ConfigureAwait(false); } catch (OperationCanceledException) { break; }
        }
    }

    public async Task<JObject> QueryAsync(string action, string tenant, string incidentId, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(tenant)) throw new ArgumentException("Tenant required.");
        if (action == "memory")
        {
            var collector = MemoryDiagnosticsStore.Read(Path.Combine(_directory, "collector.json"));
            JObject result;
            lock (_gate) result = new JObject { ["Current"] = _current == null ? null : FrameJson(_current), ["History"] = new JArray(_history.Select(FrameJson)) };
            result["BootId"] = _boot; result["NodeId"] = _node; result["BuildVersion"] = _version; result["CurrentNodeOnly"] = true;
            result["Executions"] = JObject.FromObject(ExecutionObservation.Snapshot(tenant, 100));
            result["RequestWaits"] = RequestWaitObservation.Snapshot(tenant);
            result["Collector"] = CollectorHealth(collector);
            lock (_gate) result["HelperProcesses"] = new JObject
            {
                ["Scope"] = "仅当前 API 管理的诊断子进程，不是 NAS 全部进程；CPU 为两次 Memory 查询之间的区间值，首次或进程变化时为空。",
                ["Collector"] = HelperProcessUsage("collector", _collector),
                ["RecoveryAnalyzer"] = HelperProcessUsage("recovery", _recoveryAnalyzer)
            };
            result["AllocationTop"] = MemoryDiagnosticsStore.FilterAllocations(AllocationTop(collector), tenant);
            result["Evidence"] = Evidence();
            result["MongoDB"] = _database.DeepClone();
            if (!string.Equals(tenant, OsClient.GetConfigOsClient(), StringComparison.OrdinalIgnoreCase))
                foreach (var name in new[] { "LogDataBytes", "LogStorageBytes", "LogIndexBytes" }) ((JObject)result["MongoDB"]!).Remove(name);
            return result;
        }
        if (action == "memoryincident" && !Guid.TryParseExact(incidentId, "N", out _)) throw new ArgumentException("IncidentId must be a 32-character identifier.");
        var local = new List<JObject>();
        TryLocal(() => local.AddRange(_store.LocalIncidents(tenant, action == "memoryincident" ? incidentId : null)));
        var sql = new List<JObject>();
        var relationalStatus = "Available";
        try { sql.AddRange(_relational.Read(tenant, action == "memoryincident" ? incidentId : null)); }
        catch (Exception ex) { relationalStatus = ex.GetType().Name; }
        var remote = new List<JObject>();
        var shared = "Available";
        try
        {
            var repository = _services.GetService<IMemoryIncidentRepository>();
            if (repository == null) shared = "Unavailable";
            else
            {
                using var bounded = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                bounded.CancelAfter(TimeSpan.FromSeconds(3));
                if (action == "memoryincident") { var value = await repository.GetAsync(tenant, incidentId, bounded.Token).ConfigureAwait(false); if (value != null) remote.Add(value); }
                else remote.AddRange(await repository.ListAsync(tenant, 50, bounded.Token).ConfigureAwait(false));
            }
        }
        catch (Exception ex) { shared = ex.GetType().Name; }
        var merged = local.Concat(remote).Concat(sql).GroupBy(v => v.Value<string>("Id"))
            .Select(g => g.OrderByDescending(v => v.Value<DateTime>("UpdatedAtUtc")).First())
            .OrderByDescending(v => v.Value<DateTime>("OccurredAtUtc")).Take(50).ToList();
        return new JObject
        {
            ["Items"] = new JArray(merged.Select(v => action == "memoryincident" ? v : MemoryDiagnosticsStore.Summary(v))),
            ["SharedStorage"] = shared, ["LocalFallbackAvailable"] = local.Count > 0,
            ["RelationalStorage"] = relationalStatus, ["RelationalItems"] = sql.Count,
            ["Scope"] = "当前租户 MySQL 关键证据 + Mongo 详情 + 本机 WAL；只有外部存储已确认记录可跨容器重建读取。", ["Evidence"] = Evidence()
        };
    }

    private JObject HelperProcessUsage(string role, Process? process)
    {
        try
        {
            if (process == null || process.HasExited)
            {
                _helperSamples.Remove(role);
                return new JObject { ["Status"] = "NotRunning", ["CpuPercentRaw"] = null };
            }
            process.Refresh();
            var pid = process.Id;
            var started = process.StartTime.ToUniversalTime();
            var tick = Stopwatch.GetTimestamp();
            var cpu = process.TotalProcessorTime.TotalMilliseconds;
            double? windowMs = null, percent = null;
            if (_helperSamples.TryGetValue(role, out var previous)
                && previous.Pid == pid && previous.Started == started && tick > previous.SampleTick)
            {
                windowMs = (tick - previous.SampleTick) * 1000d / Stopwatch.Frequency;
                percent = Math.Round(Math.Max(0, cpu - previous.CpuMs) / windowMs.Value * 100, 2);
            }
            _helperSamples[role] = (pid, started, tick, cpu);
            return new JObject
            {
                ["Status"] = "Running", ["ProcessId"] = pid, ["StartedAtUtc"] = started,
                ["TotalCpuMs"] = cpu, ["WorkingSetBytes"] = process.WorkingSet64,
                ["SampleWindowMs"] = windowMs, ["CpuPercentRaw"] = percent
            };
        }
        catch (Exception ex)
        {
            _helperSamples.Remove(role);
            return new JObject { ["Status"] = "Unavailable", ["CpuPercentRaw"] = null, ["Error"] = ex.GetType().Name };
        }
    }

    private JObject Evidence() => new()
    {
        ["EnabledByDefault"] = true, ["IndependentOfV8Limits"] = true, ["SampleIntervalSeconds"] = SampleIntervalSeconds,
        ["CheckpointIntervalSeconds"] = (int)CheckpointInterval.TotalSeconds,
        ["IncidentQuietWindowSeconds"] = MemoryDiagnosticIncidentTimeline.QuietWindowSeconds,
        ["IncidentMaximumDurationSeconds"] = MemoryDiagnosticIncidentTimeline.MaximumDurationSeconds,
        ["IncidentWriteIntervalSeconds"] = MemoryDiagnosticIncidentTimeline.CapturingWriteIntervalSeconds,
        ["IncidentIoPressureWriteIntervalSeconds"] = MemoryDiagnosticIncidentTimeline.IoPressureWriteIntervalSeconds,
        ["TenantIncidentRefreshIntervalSeconds"] = (int)TenantRefreshInterval.TotalSeconds,
        ["TenantIncidentRefreshesPerPass"] = TenantRefreshLimit,
        ["RetentionDays"] = 14, ["LocalBudgetBytes"] = 256L * 1024 * 1024, ["PendingUploads"] = _pending,
        ["SharedWrites"] = Interlocked.Read(ref _replayed), ["SharedStorageError"] = _sharedError,
        ["LocalStorageError"] = _storageError.Length == 0 ? _store.LastError : _storageError, ["DroppedUnuploadedFiles"] = _store.DroppedFiles,
        ["CollectorLauncherError"] = _collectorError, ["PersistedVolumeRequired"] = true,
        ["CriticalStorage"] = _critical.Health(), ["SamplerMode"] = "DedicatedThread",
        ["SamplerStage"] = _samplerStage, ["LastProcessSampleAtUtc"] = _current?.AtUtc,
        ["PersistedVolumePurpose"] = "原始分配栈和未上传完整事故；MySQL 已确认关键证据不依赖此卷。",
        ["AllocationBoundary"] = "累计分配、分配采样与存活内存不同；不能把最高分配者自动判为唯一根因。线程累计分配在执行边界结算，长循环实时分配请看独立采样；后台身份刷新不代表业务已取得进展。",
        ["CrashBoundary"] = "常态每 2 秒采样、每 10 秒持久化完整检查点，事故首末立即写入。调度阻塞、磁盘满/丢失或早期崩溃会扩大缺口。"
    };

    private JObject CollectorHealth(JObject? collector)
    {
        var at = collector?.Value<DateTime?>("SampledAtUtc");
        var fresh = at != null && (DateTime.UtcNow - at.Value).TotalSeconds <= 10;
        var compatible = collector?.Value<int?>("IdentityProtocolVersion") >= 2;
        var mismatch = fresh && !compatible;
        if (fresh && compatible && collector?.Value<string>("Status") == "Collecting") _collectorError = "";
        return new JObject
        {
            ["Status"] = mismatch ? "Degraded" : collector?.Value<string>("Status") ?? "Unavailable", ["Fresh"] = fresh,
            ["SampledAtUtc"] = at, ["Error"] = mismatch ? "IdentityProtocolMismatch: update API and diagnostics helper together" : collector?.Value<string>("Error") ?? _collectorError,
            ["PublishIntervalSeconds"] = collector?.Value<int?>("PublishIntervalSeconds"),
            ["LastCaptureError"] = collector?.Value<string>("LastCaptureError") ?? "",
            ["CaptureMode"] = collector?.Value<string>("CaptureMode"),
            ["RawPeriodicIntervalSeconds"] = collector?.Value<int?>("RawPeriodicIntervalSeconds"),
            ["RawCaptureStatus"] = collector?.Value<string>("RawCaptureStatus"),
            ["RawIncidentCooldownSeconds"] = collector?.Value<int?>("RawIncidentCooldownSeconds"),
            ["CompletedRawSegments"] = collector?.Value<long?>("CompletedRawSegments"),
            ["CompletedRawBytes"] = collector?.Value<long?>("CompletedRawBytes"),
            ["LastRawEndedAtUtc"] = collector?.Value<DateTime?>("LastRawEndedAtUtc"),
            ["AllocationSamples"] = collector?.Value<long>("AllocationSamples") ?? 0,
            ["UnattributedEstimatedBytes"] = collector?.Value<long>("UnattributedEstimatedBytes") ?? 0,
            ["OverflowSamples"] = collector?.Value<long>("OverflowSamples") ?? 0,
            ["LostEvents"] = collector?.Value<long>("LostEvents") ?? 0,
            ["IdentityProtocolVersion"] = collector?.Value<int?>("IdentityProtocolVersion"),
            ["ObservedIdentityProtocolVersion"] = collector?.Value<int?>("ObservedIdentityProtocolVersion"),
            ["BackgroundIdentityRefreshes"] = collector?.Value<long?>("BackgroundIdentityRefreshes"),
            ["RejectedStaleIdentityMarkers"] = collector?.Value<long?>("RejectedStaleIdentityMarkers"),
            ["Boundary"] = "在线统计持续解析 GC 分配样本。原始栈按定期窗口和事故请求保存；查看片段起止时间。会话切换、未标记线程和非托管分配可能缺少归属。"
        };
    }

    private static JArray AllocationTop(JObject? collector)
    {
        if (collector?["Windows"] is not JArray windows) return new JArray();
        return new JArray(windows.OfType<JObject>().SelectMany(w => (w["Top"] as JArray ?? new JArray()).OfType<JObject>())
            .GroupBy(r => ((r["Execution"] as JObject)?.Value<string>("ExecutionId") ?? "unknown") + "|" + r.Value<string>("Type"))
            .Select(g => new JObject
            {
                ["Execution"] = g.First()["Execution"]?.DeepClone(), ["Type"] = g.First()["Type"]?.DeepClone(),
                ["EstimatedAllocatedBytes"] = g.Sum(r => r.Value<long>("EstimatedAllocatedBytes")), ["Samples"] = g.Sum(r => r.Value<long>("Samples"))
            }).OrderByDescending(r => r.Value<long>("EstimatedAllocatedBytes")).Take(100));
    }

    private static bool IsAlive(int pid, long ticks)
    {
        try { using var p = Process.GetProcessById(pid); return !p.HasExited && Microi.MemoryDiagnostics.ProcessStartIdentity.Read(pid) == ticks; } catch { return false; }
    }

    private async Task DatabaseLoopAsync(CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            try
            {
                var repository = _services.GetService<IMemoryIncidentRepository>();
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                timeout.CancelAfter(TimeSpan.FromSeconds(3));
                _database = repository == null ? new JObject { ["Status"] = "Unavailable" }
                    : await repository.GetMemoryStatusAsync(OsClient.GetConfigOsClient(), timeout.Token).ConfigureAwait(false);
            }
            catch (Exception ex) { _database = new JObject { ["Status"] = "Unavailable", ["Error"] = ex.GetType().Name, ["SampledAtUtc"] = DateTime.UtcNow }; }
            try { await Task.Delay(30000, token).ConfigureAwait(false); } catch (OperationCanceledException) { break; }
        }
    }
}
