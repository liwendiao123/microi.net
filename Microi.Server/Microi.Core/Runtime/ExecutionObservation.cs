using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Diagnostics.Tracing;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using Dos.Common;

namespace Microi.net
{
    /// <summary>
    /// 仅做诊断归属，不启用 V8 限额、不保留业务对象。按执行上下文的线程片段统计
    /// 托管累计分配，不能当作驻留内存。EventPipe 身份标记让独立进程在执行尚未
    /// 返回时也能关联分配样本；未标记后台线程保持“未归属”，不猜测责任入口。
    /// </summary>
    public static class ExecutionObservation
    {
        private const int ActiveLimit = 10000;
        private const int RecentLimit = 1000;
        private static readonly ConcurrentDictionary<string, State> Active = new ConcurrentDictionary<string, State>();
        private static readonly ConcurrentQueue<ExecutionObservationSnapshot> Recent = new ConcurrentQueue<ExecutionObservationSnapshot>();
        private static readonly AsyncLocal<Frame> Flow = new AsyncLocal<Frame>(Changed);
        private static readonly Func<long> Allocated = BuildAllocationReader();
        private static readonly ConditionalWeakTable<string, Identity> ScriptHashes = new ConditionalWeakTable<string, Identity>();
        [ThreadStatic] private static Frame _threadFrame;
        [ThreadStatic] private static long _threadBaseline;
        [ThreadStatic] private static long _threadCpuBaseline;
        private static long _activeCount, _unregistered, _completed;
        private static int _recentCount;
        public static readonly string BootId = Guid.NewGuid().ToString("N");
        public static string CurrentExecutionId => Flow.Value?.State.Id ?? "";

        /// <summary>返回脱离可变执行状态的标识快照，供等待取证关联；不返回脚本或业务参数。</summary>
        public static ExecutionObservationSnapshot CurrentIdentity() => Flow.Value?.State is State state
            ? Copy(state, DateTime.UtcNow) : new ExecutionObservationSnapshot { TraceId = MicroiTraceContext.CurrentTraceId };

        public static Scope Enter(string kind, string key, string tenant = "", string table = "", string eventName = "", string script = null)
        {
            // 只保留受限标识和源码哈希，禁止把脚本正文或业务对象送入常驻注册表。
            var parent = Flow.Value;
            if (!string.IsNullOrWhiteSpace(tenant))
                for (var ancestor = parent; ancestor != null; ancestor = ancestor.Parent)
                    if (string.IsNullOrEmpty(ancestor.State.Tenant)) ancestor.State.Tenant = Short(tenant, 64);
            var state = new State
            {
                Id = Guid.NewGuid().ToString("N"),
                ParentId = parent?.State.Id ?? "",
                RootId = parent?.State.RootId,
                TraceId = MicroiTraceContext.CurrentTraceId,
                SpanId = Activity.Current?.SpanId.ToString() ?? "",
                Kind = Short(kind, 32), Key = Short(key, 256),
                Tenant = Short(string.IsNullOrWhiteSpace(tenant) ? parent?.State.Tenant : tenant, 64),
                Table = Short(table, 128), Event = Short(eventName, 80),
                ScriptHash = string.IsNullOrEmpty(script) ? "" : ScriptHashes.GetValue(script, HashScript).Hash,
                StartedUtc = DateTime.UtcNow, LastProgressUtc = DateTime.UtcNow
            };
            state.RootId = state.RootId ?? state.Id;
            var count = Interlocked.Increment(ref _activeCount);
            state.Registered = count <= ActiveLimit;
            if (state.Registered) Active[state.Id] = state;
            else Interlocked.Increment(ref _unregistered);
            if (kind == "ApiEngine") state.Io = RequestLatencyObservation.BeginBreakdown();
            var frame = new Frame { State = state, Parent = parent, ApiOwner = state.Io != null ? state : parent?.ApiOwner };
            Flow.Value = frame;
            return new Scope(frame, parent);
        }

        public static void Annotate(string key = null, string tenant = null, string table = null, string stage = null)
        {
            var state = Flow.Value?.State;
            if (state == null) return;
            if (!string.IsNullOrWhiteSpace(key)) state.Key = Short(key, 256);
            if (!string.IsNullOrWhiteSpace(tenant)) state.Tenant = Short(tenant, 64);
            if (!string.IsNullOrWhiteSpace(table)) state.Table = Short(table, 128);
            if (!string.IsNullOrWhiteSpace(stage)) state.Stage = Short(stage, 80);
            Pulse();
        }

        public static void Pulse()
        {
            try
            {
                Account();
                var state = Flow.Value?.State;
                if (state != null)
                {
                    state.LastProgressUtc = DateTime.UtcNow;
                    Emit(state);
                }
                _threadBaseline = Allocated();
            }
            catch { /* Observability must not fail a business execution. */ }
        }

        public static ExecutionObservationWindow Snapshot(string tenant = null, int top = 100)
        {
            top = Math.Max(1, Math.Min(500, top));
            var now = DateTime.UtcNow;
            var all = Active.Values.Where(s => tenant == null || string.Equals(s.Tenant, tenant, StringComparison.OrdinalIgnoreCase)).ToArray();
            return new ExecutionObservationWindow
            {
                BootId = BootId, SampledAtUtc = now,
                ActiveCount = tenant == null ? Interlocked.Read(ref _activeCount) : all.LongLength,
                RegistryOverflowCount = Interlocked.Read(ref _unregistered),
                CompletedCount = Interlocked.Read(ref _completed),
                // 同时保留高分配、最新和最长执行，避免大量旧等待请求挤掉刚开始分配的请求。
                Active = all.OrderByDescending(s => Interlocked.Read(ref s.InclusiveBytes)).Take(top / 2)
                    .Concat(all.OrderByDescending(s => s.StartedUtc).Take(top / 4))
                    .Concat(all.OrderBy(s => s.StartedUtc).Take(top))
                    .GroupBy(s => s.Id).Select(g => g.First()).Take(top).Select(s => Copy(s, now)).ToList(),
                Recent = Recent.Where(s => tenant == null || string.Equals(s.OsClient, tenant, StringComparison.OrdinalIgnoreCase))
                    .Where(s => s.CompletedAtUtc > now.AddMinutes(-2)).OrderByDescending(s => s.ExclusiveAllocatedBytes).Take(top).ToList()
            };
        }

        private static void Changed(AsyncLocalValueChangedArgs<Frame> change)
        {
            try
            {
                Account();
                _threadFrame = change.CurrentValue;
                _threadCpuBaseline = CpuTicks(change.CurrentValue?.ApiOwner != null);
                Emit(change.CurrentValue?.State);
                _threadBaseline = Allocated();
            }
            catch { _threadFrame = change.CurrentValue; _threadBaseline = 0; _threadCpuBaseline = -1; }
        }

        private static void Account()
        {
            var bytes = Allocated();
            var frame = _threadFrame;
            if (frame != null && _threadBaseline > 0 && bytes >= _threadBaseline)
            {
                var delta = bytes - _threadBaseline;
                Interlocked.Add(ref frame.State.ExclusiveBytes, delta);
                if (frame.ApiOwner != null) Interlocked.Add(ref frame.ApiOwner.ApiOwnedBytes, delta);
                for (var current = frame; current != null; current = current.Parent)
                    Interlocked.Add(ref current.State.InclusiveBytes, delta);
            }
            _threadBaseline = bytes;
            if (frame?.ApiOwner is State api)
            {
                var cpu = CpuTicks(true);
                if (_threadCpuBaseline >= 0 && cpu >= _threadCpuBaseline)
                {
                    Interlocked.Add(ref api.CpuTicks, cpu - _threadCpuBaseline);
                    Volatile.Write(ref api.CpuObserved, 1);
                }
                _threadCpuBaseline = cpu;
            }
        }

        // 每个执行上下文切换时读当前 OS 线程的实际 CPU 时间，异步等待不会被计为 CPU。
        private static long CpuTicks(bool enabled)
        {
            if (!enabled) return -1;
            if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
                return GetThreadTimes(new IntPtr(-2), out _, out _, out var kernel, out var user) ? kernel + user : -1;
            if (IntPtr.Size == 8 && RuntimeInformation.IsOSPlatform(OSPlatform.Linux))
                return clock_gettime(3, out var time) == 0 ? time.Seconds * TimeSpan.TicksPerSecond + time.Nanoseconds / 100 : -1;
            return -1;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct Timespec { public long Seconds; public long Nanoseconds; }
        [DllImport("libc")] private static extern int clock_gettime(int clockId, out Timespec value);
        [DllImport("kernel32.dll")] private static extern bool GetThreadTimes(IntPtr thread, out long creation, out long exit, out long kernel, out long user);

        private static void Emit(State state)
        {
            ExecutionIdentityPublisher.Set(state);
        }

        private static ExecutionObservationSnapshot Copy(State s, DateTime now) => new ExecutionObservationSnapshot
        {
            ExecutionId = s.Id, ParentExecutionId = s.ParentId, RootExecutionId = s.RootId, TraceId = s.TraceId, SpanId = s.SpanId,
            OsClient = s.Tenant, Kind = s.Kind, Key = s.Key, Table = s.Table, Event = s.Event, Stage = s.Stage,
            ScriptHash = s.ScriptHash, StartedAtUtc = s.StartedUtc, LastProgressAtUtc = s.LastProgressUtc,
            CompletedAtUtc = s.CompletedUtc, ElapsedMs = (long)((s.CompletedUtc ?? now) - s.StartedUtc).TotalMilliseconds,
            ExclusiveAllocatedBytes = Math.Max(0, Interlocked.Read(ref s.ExclusiveBytes)),
            InclusiveAllocatedBytes = Math.Max(0, Interlocked.Read(ref s.InclusiveBytes)), Outcome = s.Outcome,
            ObservedCpuMs = Volatile.Read(ref s.CpuObserved) == 1
                ? Math.Round(Interlocked.Read(ref s.CpuTicks) / (double)TimeSpan.TicksPerMillisecond, 3) : (double?)null,
            ApiOwnedAllocatedBytes = s.Io == null ? (long?)null : Interlocked.Read(ref s.ApiOwnedBytes),
            DatabaseOpenMs = s.Io?.ReadTotalMilliseconds(RequestLatencyObservation.Part.DatabaseOpen),
            DatabaseCommandMs = s.Io?.ReadTotalMilliseconds(RequestLatencyObservation.Part.DatabaseCommand),
            ExternalHttpMs = s.Io?.ReadTotalMilliseconds(RequestLatencyObservation.Part.ExternalHttp)
        };

        internal static ExecutionObservationSnapshot[] ResourceLeaders(DateTime now, int top)
        {
            var entries = Active.Values.Where(state => state.Kind == "ApiEngine").Select(state => Copy(state, now))
                .Concat(Recent.Where(row => row.Kind == "ApiEngine" && row.CompletedAtUtc > now.AddMinutes(-1)))
                .ToArray();
            return entries.OrderByDescending(row => row.ObservedCpuMs).Take(top)
                .Concat(entries.OrderByDescending(row => row.ApiOwnedAllocatedBytes).Take(top))
                .Concat(entries.OrderByDescending(row => Math.Max(row.DatabaseCommandMs ?? 0, row.ExternalHttpMs ?? 0)).Take(top))
                .Concat(entries.OrderByDescending(row => row.DatabaseOpenMs).Take(top))
                .Concat(entries.Where(row => row.CompletedAtUtc == null).OrderByDescending(row => row.ElapsedMs).Take(top))
                .GroupBy(row => row.ExecutionId).Select(group => group.First()).ToArray();
        }

        private static Identity HashScript(string source)
        {
            using (var sha = SHA256.Create())
                return new Identity { Hash = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(source))).Replace("-", "").ToLowerInvariant() };
        }
        private static string Short(string value, int length) => string.IsNullOrEmpty(value) ? "" : value.Substring(0, Math.Min(value.Length, length));
        private static Func<long> BuildAllocationReader()
        {
            var method = typeof(GC).GetMethod("GetAllocatedBytesForCurrentThread", BindingFlags.Public | BindingFlags.Static);
            return method == null ? (Func<long>)(() => 0) : (Func<long>)Delegate.CreateDelegate(typeof(Func<long>), method);
        }
        private sealed class Identity { public string Hash; }
        internal sealed class Frame { public State State; public Frame Parent; public State ApiOwner; }
        internal sealed class State
        {
            public string Id, ParentId, RootId, TraceId, SpanId, Tenant, Kind, Key, Table, Event, ScriptHash, Stage = "Execute", Outcome = "Running";
            public DateTime StartedUtc, LastProgressUtc;
            public DateTime? CompletedUtc;
            public long ExclusiveBytes, InclusiveBytes;
            public long CpuTicks;
            public long ApiOwnedBytes;
            public int CpuObserved;
            public RequestLatencyObservation.Session Io;
            public bool Registered;
        }
        public sealed class Scope : IDisposable
        {
            private readonly Frame _frame, _parent;
            private int _disposed;
            internal Scope(Frame frame, Frame parent) { _frame = frame; _parent = parent; }
            public void Failed() { _frame.State.Outcome = "Failed"; }
            public void Dispose()
            {
                if (Interlocked.Exchange(ref _disposed, 1) != 0) return;
                Pulse();
                _frame.State.CompletedUtc = DateTime.UtcNow;
                if (_frame.State.Outcome == "Running") _frame.State.Outcome = "Completed";
                if (_frame.State.Registered) Active.TryRemove(_frame.State.Id, out _);
                Interlocked.Decrement(ref _activeCount);
                Interlocked.Increment(ref _completed);
                Recent.Enqueue(Copy(_frame.State, DateTime.UtcNow));
                Interlocked.Increment(ref _recentCount);
                while (Volatile.Read(ref _recentCount) > RecentLimit && Recent.TryDequeue(out _)) Interlocked.Decrement(ref _recentCount);
                if (Flow.Value == _frame) Flow.Value = _parent;
                _frame.State.Io?.Dispose();
            }
        }
    }

    [EventSource(Name = "Microi-Execution")]
    public sealed class MicroiExecutionEventSource : EventSource
    {
        public static readonly MicroiExecutionEventSource Log = new MicroiExecutionEventSource();
        private MicroiExecutionEventSource() { }
        [Event(1, Level = EventLevel.Informational)]
        public void Context(string executionId, string parentId, string traceId, string tenant, string kind,
            string key, string table, string eventName, string scriptHash, string stage)
        {
            if (IsEnabled()) WriteEvent(1, executionId, parentId, traceId, tenant, kind, key, table, eventName, scriptHash, stage);
        }

        // v1 remains readable in historical traces. v2 can also be emitted by a different
        // thread: consumers MUST use nativeThreadId, never the publisher's event ThreadID.
        [Event(2, Level = EventLevel.Informational)]
        public void ThreadContext(int nativeThreadId, long revision, bool refresh, string executionId,
            string parentId, string traceId, string tenant, string kind, string key, string table,
            string eventName, string scriptHash, string stage)
        {
            if (IsEnabled()) WriteEvent(2, nativeThreadId, revision, refresh, executionId, parentId,
                traceId, tenant, kind, key, table, eventName, scriptHash, stage);
        }
    }

    public sealed class ExecutionObservationWindow
    {
        public string BootId { get; set; }
        public DateTime SampledAtUtc { get; set; }
        public long ActiveCount { get; set; }
        public long RegistryOverflowCount { get; set; }
        public long CompletedCount { get; set; }
        public string AllocationAccounting => "Managed cumulative allocation accounted at execution/context boundaries, not retained/RSS. Live CPU-bound counters can lag until the next boundary; use EventPipe samples for in-flight allocation. Background identity refresh is not business progress.";
        public string ObservationMode => "BoundaryAccounting+BackgroundIdentity";
        public int IdentityRefreshIntervalMs => 200;
        public long IdentityRegistryOverflowCount => ExecutionIdentityPublisher.OverflowCount;
        public long NativeThreadIdentityUnavailableCount => ExecutionIdentityPublisher.UnavailableCount;
        public long IdentityRefreshFailureCount => ExecutionIdentityPublisher.FailureCount;
        public List<ExecutionObservationSnapshot> Active { get; set; } = new List<ExecutionObservationSnapshot>();
        public List<ExecutionObservationSnapshot> Recent { get; set; } = new List<ExecutionObservationSnapshot>();
    }
    public sealed class ExecutionObservationSnapshot
    {
        public string ExecutionId { get; set; }
        public string ParentExecutionId { get; set; }
        public string RootExecutionId { get; set; }
        public string TraceId { get; set; }
        public string SpanId { get; set; }
        public string OsClient { get; set; }
        public string Kind { get; set; }
        public string Key { get; set; }
        public string Table { get; set; }
        public string Event { get; set; }
        public string Stage { get; set; }
        public string ScriptHash { get; set; }
        public DateTime StartedAtUtc { get; set; }
        public DateTime LastProgressAtUtc { get; set; }
        public DateTime? CompletedAtUtc { get; set; }
        public long ElapsedMs { get; set; }
        public long ExclusiveAllocatedBytes { get; set; }
        public long InclusiveAllocatedBytes { get; set; }
        public double? ObservedCpuMs { get; set; }
        public long? ApiOwnedAllocatedBytes { get; set; }
        public double? DatabaseOpenMs { get; set; }
        public double? DatabaseCommandMs { get; set; }
        public double? ExternalHttpMs { get; set; }
        public string Outcome { get; set; }
    }
}
