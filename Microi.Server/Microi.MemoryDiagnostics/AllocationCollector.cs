using System.Diagnostics;
using System.Diagnostics.Tracing;
using System.Globalization;
using System.Text.Json;
using Microsoft.Diagnostics.NETCore.Client;
using Microsoft.Diagnostics.Tracing;

namespace Microi.MemoryDiagnostics;

/// <summary>
/// 在 API 之外采集，每两秒聚合分配样本并保留有界原始片段。
/// GC 分配事件表示估计的累计分配，不能当成存活内存或完整归属证据。
/// </summary>
public sealed class AllocationCollector(int pid, long startedTicks, string bootId, string directory)
{
    private readonly object _gate = new();
    private readonly ExecutionMarkerTable _threads = new();
    private readonly Dictionary<string, AllocationTotal> _allocations = new();
    private readonly Queue<AllocationWindow> _windows = new();
    private long _samples, _unattributed, _overflow;
    private long _lostEvents;
    private long _truncatedSegments;
    private string _status = "Starting", _error = "";
    private string _lastCaptureError = "";
    private DateTime _segmentStart = DateTime.UtcNow;
    private int _segment;
    private int _flushing;
    private readonly string _attempt = DateTime.UtcNow.ToString("yyyyMMddHHmmssfff");
    private readonly Stopwatch _clock = Stopwatch.StartNew();
    private readonly RawTraceSchedule _schedule = new();
    private volatile string _captureMode = "Starting";
    private volatile string _rawCaptureStatus = "Idle";
    private TimeSpan? _lastPublishAttempt;
    private long _completedRawBytes, _completedRawSegments, _lastRawEndTicks;
    internal static readonly TimeSpan PublishInterval = TimeSpan.FromSeconds(8);
    private static readonly TimeSpan LiveSessionLifetime = TimeSpan.FromMinutes(30);
    internal const long RawSegmentLimit = 64L * 1024 * 1024;
    // 完整平台已测得约 35 MiB rundown。为收尾留出空间，且仍保持固定硬上限。
    private const long RawSegmentRotationThreshold = RawSegmentLimit / 4;

    public async Task RunAsync()
    {
        Directory.CreateDirectory(directory);
        using var lease = new FileStream(Path.Combine(directory, "collector.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        var previous = Directory.EnumerateFiles(directory, "allocation-*.nettrace")
            .Select(File.GetLastWriteTimeUtc).DefaultIfEmpty(DateTime.MinValue).Max();
        // 同一 API 启动周期内采集器可能重启。沿用已有片段的冷却，避免每次重连都生成一次 rundown。
        if (previous != DateTime.MinValue) _schedule.Resume(_clock.Elapsed, DateTime.UtcNow - previous);
        using var shutdown = new CancellationTokenSource();
        var heartbeat = Task.Run(async () =>
        {
            while (!shutdown.IsCancellationRequested)
            {
                Flush();
                await Task.Delay(2000, shutdown.Token).ConfigureAwait(false);
            }
        });
        try
        {
            while (ParentAlive())
            {
                try
                {
                    var request = GetReadyCapture();
                    if (request != null)
                    {
                        _schedule.AttemptIncident(_clock.Elapsed);
                        _rawCaptureStatus = "Capturing";
                    }
                    await CollectSessionAsync(request != null, request).ConfigureAwait(false);
                }
                catch (Exception ex)
                {
                    _status = "Degraded";
                    _error = ex.GetType().Name; // 不输出连接细节或任意异常正文。
                    Flush(publishImmediately: true);
                    if (!ParentAlive()) break;
                    await Task.Delay(5000).ConfigureAwait(false);
                }
            }
            _status = "ParentExited";
            // 父进程在在线统计期退出时，仍提供最近落盘窗口的可读栈，时间范围来自该文件本身。
            var exitStacks = Path.Combine(directory, "stacks-parent-exit.json");
            if (!File.Exists(exitStacks))
            {
                try
                {
                    var last = Directory.EnumerateFiles(directory, "allocation-*.nettrace")
                        .OrderByDescending(File.GetLastWriteTimeUtc).FirstOrDefault();
                    if (last != null)
                    {
                        using var guard = new Timer(_ => Environment.Exit(2), null, 45000, Timeout.Infinite);
                        TraceAnalysis.Write(last, exitStacks);
                    }
                }
                catch (Exception ex) { _lastCaptureError = "StackAnalysis:" + ex.GetType().Name; }
            }
        }
        finally
        {
            shutdown.Cancel();
            try { await heartbeat.ConfigureAwait(false); } catch (OperationCanceledException) { }
            Flush(publishImmediately: true);
        }
    }

    private bool ParentAlive()
    {
        try
        {
            using var parent = Process.GetProcessById(pid);
            return !parent.HasExited && ProcessStartIdentity.Read(pid) == startedTicks;
        }
        catch { return false; }
    }

    private string? ReadPendingCapture()
    {
        var path = Path.Combine(directory, "capture.request");
        try
        {
            if (!File.Exists(path)) return null;
            var id = File.ReadAllText(path).Trim();
            return Guid.TryParseExact(id, "N", out _) && !File.Exists(Path.Combine(directory, $"stacks-{id}.json")) ? id : null;
        }
        catch (IOException) { return null; } // API 可能正在替换请求，下个心跳再读。
    }

    private string? GetReadyCapture()
    {
        var request = ReadPendingCapture();
        if (request == null)
        {
            _rawCaptureStatus = "Idle";
            return null;
        }
        var now = _clock.Elapsed;
        if (!_schedule.IsDue(now, pending: true))
        {
            _rawCaptureStatus = "CoolingDown";
            return null;
        }
        if (_schedule.ShouldDeferForIoPressure(now, HasHighHostIoPressure))
        {
            // 堵塞时继续汇总 IPC 事件。保留待处理事故，等磁盘缓和后再切换到原始栈取证。
            _rawCaptureStatus = "DeferredByIoPressure";
            return null;
        }
        return request;
    }

    private static bool HasHighHostIoPressure()
    {
        if (!OperatingSystem.IsLinux()) return false;
        try { return HasHighIoPressure(File.ReadAllText("/proc/pressure/io")); }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }

    internal static bool HasHighIoPressure(string value)
    {
        foreach (var line in value.AsSpan().EnumerateLines())
        {
            const string prefix = "full avg10=";
            if (!line.StartsWith(prefix, StringComparison.Ordinal)) continue;
            var field = line[prefix.Length..];
            var space = field.IndexOf(' ');
            if (space >= 0) field = field[..space];
            return double.TryParse(field, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var percent)
                && percent >= 10 && percent <= 100;
        }
        return false;
    }

    internal async Task CollectSessionAsync(bool persistRaw, string? captureId)
    {
        var client = new DiagnosticsClient(pid);
        var providers = new[]
        {
            new EventPipeProvider("Microsoft-Windows-DotNETRuntime", EventLevel.Verbose, 0x1),
            new EventPipeProvider("Microi-Execution", EventLevel.Informational)
        };
        // 普通窗口直接解析 IPC 流。仅需离线栈的原始片段才请求完整方法元数据和持久化。
        // 限制磁盘保留文件数只能限制容量，不能限制反复写完整 rundown 的速率。
        using var deadlineGuard = new Timer(_ => Environment.Exit(2), null, 45000, Timeout.Infinite);
        var configuration = new EventPipeSessionConfiguration(providers, circularBufferSizeMB: 64,
            requestRundown: persistRaw, requestStackwalk: persistRaw);
        using var session = client.StartEventPipeSession(configuration);
        string? file = null;
        if (persistRaw)
        {
            PruneRawSegments();
            file = Path.Combine(directory, $"allocation-{_attempt}-{Interlocked.Increment(ref _segment):D6}.nettrace");
        }
        using var raw = file == null ? null : new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.Read, 65536);
        using var tee = raw == null ? null : new BoundedTeeStream(session.EventStream, raw, RawSegmentLimit);
        using var source = new EventPipeEventSource((Stream?)tee ?? session.EventStream);
        lock (_gate) { _threads.Clear(); _segmentStart = DateTime.UtcNow; }
        _captureMode = persistRaw ? "RawTrace" : "LiveSummary";
        _status = "Collecting";
        _error = "";
        source.Dynamic.All += data =>
        {
            lock (_gate) _threads.Accept(data);
        };
        source.Clr.GCAllocationTick += data =>
        {
            var amount = data.AllocationAmount64 != 0 ? data.AllocationAmount64 : data.AllocationAmount;
            if (amount < 0) return;
            lock (_gate)
            {
                _samples++;
                var identity = _threads.Find(data.ThreadID);
                if (identity == null) _unattributed += amount;
                var type = (data.TypeName ?? "unknown");
                if (type.Length > 300) type = type[..300];
                var key = (identity?.ExecutionId ?? "unattributed") + "|" + type;
                if (!_allocations.TryGetValue(key, out var total))
                {
                    if (_allocations.Count >= 4000) { _overflow++; return; }
                    total = new AllocationTotal { Execution = identity, Type = type };
                    _allocations[key] = total;
                }
                total.EstimatedAllocatedBytes += amount;
                total.Samples++;
            }
        };
        var processing = Task.Run(() => source.Process());
        var started = _clock.Elapsed;
        if (!persistRaw) deadlineGuard.Change(LiveSessionLifetime + TimeSpan.FromSeconds(45), Timeout.InfiniteTimeSpan);
        while (!processing.IsCompleted && ParentAlive())
        {
            var now = _clock.Elapsed;
            if (tee != null)
            {
                if (tee.WrittenBytes >= RawSegmentRotationThreshold || now - started >= TimeSpan.FromSeconds(15)) break;
            }
            else if (now - started >= LiveSessionLifetime || GetReadyCapture() != null) break;
            await Task.Delay(persistRaw ? 100 : 1000).ConfigureAwait(false);
        }
        // 长时间在线统计仍对停止、排空、解析设硬期限，不会因切换采集模式而终止业务进程。
        deadlineGuard.Change(45000, Timeout.Infinite);
        try { await Task.Run(() => session.Stop()).WaitAsync(TimeSpan.FromSeconds(5)).ConfigureAwait(false); } catch { }
        if (await Task.WhenAny(processing, Task.Delay(5000)).ConfigureAwait(false) != processing)
        {
            session.Dispose();
            source.StopProcessing();
        }
        await processing.WaitAsync(TimeSpan.FromSeconds(5)).ConfigureAwait(false);
        Interlocked.Add(ref _lostEvents, source.EventsLost);
        if (raw == null || tee == null || file == null) return;
        raw.Flush(true);
        // Windows 离线解析要求关闭写句柄，单纯 Flush 后仍会产生共享冲突。
        raw.Dispose();
        Interlocked.Increment(ref _completedRawSegments);
        Interlocked.Add(ref _completedRawBytes, tee.WrittenBytes);
        Interlocked.Exchange(ref _lastRawEndTicks, DateTime.UtcNow.Ticks);
        if (tee.Truncated) Interlocked.Increment(ref _truncatedSegments);
        Flush(publishImmediately: true);
        // 栈文件只回执触发本段的事故。采集中收到的新事故继续遵循冷却和磁盘压力门槛。
        if (captureId != null || !ParentAlive())
        {
            if (captureId != null) _schedule.AttemptIncident(_clock.Elapsed);
            try
            {
                var name = captureId != null ? "stacks-" + captureId : "stacks-parent-exit";
                TraceAnalysis.Write(file, Path.Combine(directory, name + ".json"));
                _lastCaptureError = "";
            }
            catch (Exception ex) { _lastCaptureError = "StackAnalysis:" + ex.GetType().Name; }
        }
        PruneRawSegments();
        foreach (var old in Directory.EnumerateFiles(directory, "*.etlx")) File.Delete(old);
    }

    private void PruneRawSegments()
    {
        // 保留最近两段用于尾段与完整前段恢复；加上正在写入的一段最多 192 MiB。
        foreach (var old in Directory.EnumerateFiles(directory, "allocation-*.nettrace")
                     .OrderByDescending(p => p, StringComparer.Ordinal).Skip(2))
            File.Delete(old);
    }

    internal static bool IsAllocationPublishDue(TimeSpan? lastAttempt, TimeSpan now) =>
        !lastAttempt.HasValue || now - lastAttempt.Value >= PublishInterval;

    private void Flush(bool publishImmediately = false)
    {
        if (Interlocked.Exchange(ref _flushing, 1) != 0) return;
        try
        {
            AllocationWindow window;
            AllocationWindow[] windows;
            long samples, unknown, overflow, refreshes, stale;
            int protocol;
            lock (_gate)
            {
                var now = DateTime.UtcNow;
                window = new AllocationWindow
                {
                    AtUtc = now,
                    Top = _allocations.Values.OrderByDescending(x => x.EstimatedAllocatedBytes).Take(50).ToArray()
                };
                _allocations.Clear();
                _windows.Enqueue(window);
                while (_windows.Count > 20) _windows.Dequeue();
                // 保留两秒分辨率和原有内存上限，避免把相同历史窗口反复序列化并刷盘。
                var elapsed = _clock.Elapsed;
                if (!publishImmediately && !IsAllocationPublishDue(_lastPublishAttempt, elapsed)) return;
                _lastPublishAttempt = elapsed;
                windows = _windows.ToArray(); samples = _samples; unknown = _unattributed; overflow = _overflow + _threads.OverflowCount;
                refreshes = _threads.BackgroundRefreshCount; stale = _threads.RejectedStaleCount; protocol = _threads.ObservedProtocolVersion;
            }
            var lastRawEnd = Interlocked.Read(ref _lastRawEndTicks);
            WriteJson(Path.Combine(directory, "collector.json"), new
            {
                BootId = bootId, ProcessId = pid, ParentStartedTicks = startedTicks,
                SampledAtUtc = DateTime.UtcNow, Status = _status, PublishIntervalSeconds = (int)PublishInterval.TotalSeconds,
                Error = _error.Length > 0 ? _error : Interlocked.Read(ref _truncatedSegments) > 0
                    ? "RawSegmentSizeLimit: truncated raw segments=" + Interlocked.Read(ref _truncatedSegments) + "; live samples retained, stacks may be incomplete" : "",
                RawTruncatedSegments = Interlocked.Read(ref _truncatedSegments),
                CaptureMode = _captureMode, RawPeriodicIntervalSeconds = 0, RawCaptureStatus = _rawCaptureStatus,
                RawIncidentCooldownSeconds = (int)RawTraceSchedule.IncidentInterval.TotalSeconds,
                CompletedRawSegments = Interlocked.Read(ref _completedRawSegments), CompletedRawBytes = Interlocked.Read(ref _completedRawBytes),
                LastRawEndedAtUtc = lastRawEnd == 0 ? (DateTime?)null : new DateTime(lastRawEnd, DateTimeKind.Utc),
                LastCaptureError = _lastCaptureError,
                Accounting = "EventPipe sampled allocation traffic; not retained bytes. Unattributed and dropped samples are explicit.",
                AllocationSamples = samples, UnattributedEstimatedBytes = unknown, OverflowSamples = overflow,
                IdentityProtocolVersion = 2, ObservedIdentityProtocolVersion = protocol,
                BackgroundIdentityRefreshes = refreshes, RejectedStaleIdentityMarkers = stale,
                LostEvents = Interlocked.Read(ref _lostEvents),
                SegmentStartedAtUtc = _segmentStart, Windows = windows
            });
        }
        catch { /* parent exposes stale heartbeat; do not flood stdout or retry allocate */ }
        finally { Volatile.Write(ref _flushing, 0); }
    }

    internal static void WriteJson(string path, object value)
    {
        var temp = path + ".tmp";
        using (var stream = new FileStream(temp, FileMode.Create, FileAccess.Write, FileShare.None))
        {
            JsonSerializer.Serialize(stream, value);
            stream.Flush(true);
        }
        File.Move(temp, path, true);
    }
}

// 使用单调时间限制事故栈取证。普通监控只消费 IPC，结束轻量会话也不启动 rundown。
internal sealed class RawTraceSchedule
{
    internal static readonly TimeSpan IncidentInterval = TimeSpan.FromMinutes(10);
    private static readonly TimeSpan IoProbeInterval = TimeSpan.FromSeconds(5);
    private TimeSpan _incidentAt, _ioRecheckAt;
    private bool _ioPressure;

    internal bool IsDue(TimeSpan now, bool pending) => pending && now >= _incidentAt;

    internal bool ShouldDeferForIoPressure(TimeSpan now, Func<bool> readPressure)
    {
        if (now >= _ioRecheckAt)
        {
            _ioPressure = readPressure();
            _ioRecheckAt = now + IoProbeInterval;
        }
        return _ioPressure;
    }

    internal void AttemptIncident(TimeSpan now) => _incidentAt = now + IncidentInterval;
    internal void Resume(TimeSpan now, TimeSpan age)
    {
        if (age < TimeSpan.Zero) age = TimeSpan.Zero;
        _incidentAt = now + IncidentInterval - age;
    }
}

public sealed class ExecutionIdentity
{
    public string ExecutionId { get; set; } = "";
    public string ParentExecutionId { get; set; } = "";
    public string TraceId { get; set; } = "";
    public string OsClient { get; set; } = "";
    public string Kind { get; set; } = "";
    public string Key { get; set; } = "";
    public string Table { get; set; } = "";
    public string Event { get; set; } = "";
    public string ScriptHash { get; set; } = "";
    public string Stage { get; set; } = "";
}
public sealed class AllocationTotal
{
    public ExecutionIdentity? Execution { get; set; }
    public string Type { get; set; } = "";
    public long EstimatedAllocatedBytes { get; set; }
    public long Samples { get; set; }
}
public sealed class AllocationWindow
{
    public DateTime AtUtc { get; set; }
    public AllocationTotal[] Top { get; set; } = [];
}

internal sealed class BoundedTeeStream(Stream source, Stream copy, long maxBytes) : Stream
{
    private long _written;
    public long WrittenBytes => Interlocked.Read(ref _written);
    public bool Truncated { get; private set; }
    public override int Read(byte[] buffer, int offset, int count)
    {
        var read = source.Read(buffer, offset, count);
        var write = (int)Math.Min(read, Math.Max(0, maxBytes - _written));
        if (write > 0) { copy.Write(buffer, offset, write); Interlocked.Add(ref _written, write); }
        if (write < read) Truncated = true;
        return read;
    }
    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
    public override void Flush() => copy.Flush();
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
}
