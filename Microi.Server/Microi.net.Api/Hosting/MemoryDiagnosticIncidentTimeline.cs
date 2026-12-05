namespace Microi.net.Api;

/// <summary>将周期性的同类压力归入一次事故，避免每个分钟任务高峰反复生成租户首末快照。</summary>
internal sealed class MemoryDiagnosticIncidentTimeline
{
    internal const int QuietWindowSeconds = 90;
    internal const int MaximumDurationSeconds = 15 * 60;
    internal const int CapturingWriteIntervalSeconds = 30;
    internal const int IoPressureWriteIntervalSeconds = 60;
    private static readonly TimeSpan QuietWindow = TimeSpan.FromSeconds(QuietWindowSeconds);
    private static readonly TimeSpan MaxDuration = TimeSpan.FromSeconds(MaximumDurationSeconds);
    private readonly HashSet<string> _observedTriggers = new(StringComparer.Ordinal);
    private DateTime? _started;
    private DateTime _lastTrigger;

    internal static bool ShouldPersistCapture(DateTime lastWrite, DateTime now, bool immediate, bool ioPressure)
        => immediate || (now - lastWrite).TotalSeconds >=
            (ioPressure ? IoPressureWriteIntervalSeconds : CapturingWriteIntervalSeconds);

    internal (bool Started, bool Ended, bool EvidenceDue) Observe(DateTime at, IReadOnlyCollection<string> triggers)
    {
        if (_started == null)
        {
            if (triggers.Count == 0) return default;

            Start(at, triggers);
            return (true, false, true);
        }

        if (at - _lastTrigger > QuietWindow)
        {
            Reset();
            if (triggers.Count == 0) return (false, true, true);

            // 采样线程本身也可能卡住。跨过静默窗后，本轮新信号不能并入刚结束的旧事故。
            Start(at, triggers);
            return (true, true, true);
        }

        var newTrigger = false;
        foreach (var trigger in triggers)
            newTrigger |= _observedTriggers.Add(trigger);
        if (triggers.Count > 0) _lastTrigger = at;

        // 如果上限正好遇到一种新故障，先把这次证据写入，再于下一个采样结束事故。
        if (!newTrigger && at - _started.Value >= MaxDuration)
        {
            Reset();
            return (false, true, true);
        }

        // 新类型的严重证据立即写入，即使之前已有持续的分配或排队事故。
        return (false, false, newTrigger);
    }

    private void Start(DateTime at, IReadOnlyCollection<string> triggers)
    {
        _started = at;
        _lastTrigger = at;
        _observedTriggers.UnionWith(triggers);
    }

    private void Reset()
    {
        _started = null;
        _observedTriggers.Clear();
    }
}
