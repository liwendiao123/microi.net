using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>固定来源的轻量节点指标。没有宿主只读采集证明时不把容器/cgroup/overlay冠名为宿主。</summary>
    public sealed class FrameworkStatusNodeProvider
    {
        private readonly object cpuGate = new object();
        private long lastTimestamp;
        private TimeSpan lastProcessCpu;
        private readonly FrameworkStatusWindowsCollector windows = new FrameworkStatusWindowsCollector();
        private static readonly Stopwatch Clock = Stopwatch.StartNew();
        public static readonly FrameworkStatusSampler Shared = new FrameworkStatusSampler(() => Clock.ElapsedMilliseconds);
        public static readonly FrameworkStatusNodeProvider Instance = new FrameworkStatusNodeProvider();
        public static readonly string[] Metrics = { "cpu.usedPercent", "memory.usedPercent", "memory.usedBytes", "disk.availablePercent", "disk.availableBytes" };
        // 固定安装合同中的可选宿主指标。注册名称不等于有采集值；未挂载/普通身份仍返回缺值。
        public static readonly string[] RegisteredMetrics = Metrics.Concat(new[] { "disk.usedPercent", "data.availablePercent", "data.availableBytes", "cpu.temperature" })
            .Concat(Enumerable.Range(0, 8).SelectMany(index => new[] { "gpu." + index + ".usedPercent", "gpu." + index + ".memory.usedPercent", "gpu." + index + ".memory.usedBytes", "gpu." + index + ".temperature" }))
            .Concat(Enumerable.Range(0, 16).SelectMany(index => new[] { "disk." + index + ".usedPercent", "disk." + index + ".temperature" }))
            .Concat(Enumerable.Range(16, 16).Select(index => "disk." + index + ".usedPercent")).ToArray();
        private static readonly string NodeId = "api-" + FrameworkStatusProtocol.Hash(Environment.MachineName).Substring(0, 16);

        public async Task<JObject> ReadAsync(bool trustedAdministrator, CancellationToken cancellation)
        {
            if (trustedAdministrator && File.Exists(HostSnapshotPath))
            {
                try { return await Shared.ReadAsync("host-collector:fixed-mount-v1", ct => Task.FromResult(TryReadHostSnapshot(DateTime.UtcNow) ?? throw new InvalidOperationException("HostCollectorUnavailable")), cancellation).ConfigureAwait(false); }
                catch (OperationCanceledException) { throw; }
                catch { /* 无可信宿主采集时回到清楚标识的API视角，不造整机0值。 */ }
            }
            // Windows 裸机可以安全地直接读系统原子；仍只向本次主库验证的管理员开放宿主视角。
            // 与普通会话使用不同采样键，避免管理员的宿主快照经共享缓存泄漏到普通用户。
            if (trustedAdministrator && RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
                return await Shared.ReadAsync("windows-host:" + NodeId, ct => Task.FromResult(ReadWindowsHost(ct)), cancellation).ConfigureAwait(false);
            return await Shared.ReadAsync(NodeId, ct => Task.FromResult(Read(ct)), cancellation).ConfigureAwait(false);
        }

        private JObject ReadWindowsHost(CancellationToken cancellation)
        {
            cancellation.ThrowIfCancellationRequested();
            var now = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
            var sample = windows.Read();
            cancellation.ThrowIfCancellationRequested();
            return FrameworkStatusProtocol.ValidateSnapshot(new JObject
            {
                ["schemaVersion"] = 1,
                ["resource"] = new JObject { ["id"] = NodeId, ["sourceScope"] = "host", ["label"] = "Windows宿主机" },
                ["observedAtUtc"] = now, ["staleAfterMs"] = 30000, ["transport"] = "http",
                ["metrics"] = new JArray
                {
                    Metric("cpu.usedPercent", "系统CPU", "percent", sample.CpuUsedPercent, null, "host", null, now),
                    Metric("memory.usedPercent", "物理内存已用", "percent", Percentage(sample.MemoryUsedBytes, sample.MemoryTotalBytes), sample.MemoryTotalBytes, "host", null, now),
                    Metric("memory.usedBytes", "物理内存用量", "bytes", sample.MemoryUsedBytes, sample.MemoryTotalBytes, "host", null, now),
                    Metric("disk.availablePercent", "Windows系统盘剩余", "percent", Percentage(sample.DiskAvailableBytes, sample.DiskTotalBytes), sample.DiskTotalBytes, "host", sample.SystemVolume, now),
                    Metric("disk.availableBytes", "Windows系统盘可用空间", "bytes", sample.DiskAvailableBytes, sample.DiskTotalBytes, "host", sample.SystemVolume, now)
                },
                ["sections"] = new JArray(new JObject { ["id"] = "resources", ["label"] = "宿主机资源", ["metricIds"] = new JArray(Metrics) })
            });
        }

        private JObject Read(CancellationToken cancellation)
        {
            cancellation.ThrowIfCancellationRequested();
            var now = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
            var container = RuntimeInformation.IsOSPlatform(OSPlatform.Linux) && (File.Exists("/.dockerenv") || File.Exists("/run/.containerenv"));
            var scope = container ? "container" : "service";
            decimal? current = null, limit = null;
            // 有界固定cgroup v2路径；未知namespace、无限limit或旧内核不能猜成整机RAM。
            if (container)
            {
                current = ParseCounter(ReadBounded("/sys/fs/cgroup/memory.current", 128));
                limit = ParseCounter(ReadBounded("/sys/fs/cgroup/memory.max", 128));
                if (limit <= 0 || limit > 9007199254740991m) limit = null;
            }
            decimal? available = null, diskTotal = null;
            // 这里只声明该API容器可写盘，不把overlay当系统SSD；普通裸进程不泄漏宿主磁盘。
            if (container)
            {
                try { var drive = new DriveInfo(Path.GetPathRoot(AppContext.BaseDirectory)); if (drive.IsReady) { available = drive.AvailableFreeSpace; diskTotal = drive.TotalSize; } } catch { }
            }
            var metrics = new JArray
            {
                Metric("cpu.usedPercent", "API进程CPU", "percent", ProcessCpu(), null, "service", null, now),
                Metric("memory.usedPercent", container ? "容器内存已用" : "内存采集未连接", "percent", Percentage(current,limit), limit, scope, null, now),
                Metric("memory.usedBytes", "容器内存用量", "bytes", current, limit, scope, null, now),
                Metric("disk.availablePercent", "API容器可用盘", "percent", Percentage(available,diskTotal), diskTotal, scope, container ? "/" : null, now),
                Metric("disk.availableBytes", "API容器可用空间", "bytes", available, diskTotal, scope, container ? "/" : null, now)
            };
            return FrameworkStatusProtocol.ValidateSnapshot(new JObject
            {
                ["schemaVersion"] = 1, ["resource"] = new JObject { ["id"] = NodeId, ["sourceScope"] = scope, ["label"] = container ? "API容器" : "API服务" },
                ["observedAtUtc"] = now, ["staleAfterMs"] = 30000, ["transport"] = "http", ["metrics"] = metrics,
                ["sections"] = new JArray(new JObject { ["id"] = "resources", ["label"] = "当前节点资源", ["metricIds"] = new JArray(Metrics) })
            });
        }

        private static string HostSnapshotPath => Path.Combine(AppContext.BaseDirectory, "App_Data", "framework-status", "host.snapshot.json");
        private static JObject TryReadHostSnapshot(DateTime now)
        {
            try
            {
                var raw = ReadBounded(HostSnapshotPath, 32768); if (raw == null) return null;
                var snapshot = FrameworkStatusProtocol.ValidateSnapshot(FrameworkStatusProtocol.ParseObject(raw));
                if (snapshot["resource"]?["sourceScope"]?.ToString() != "host") return null;
                var at = DateTimeOffset.Parse(snapshot["observedAtUtc"].ToString(), CultureInfo.InvariantCulture);
                var age = new DateTimeOffset(now) - at;
                if (age < TimeSpan.FromSeconds(-2) || age > TimeSpan.FromSeconds(30)) return null;
                return snapshot;
            }
            catch { return null; }
        }
        private decimal? ProcessCpu()
        {
            try
            {
                using var process = Process.GetCurrentProcess(); var ticks = Stopwatch.GetTimestamp(); var cpu = process.TotalProcessorTime;
                lock (cpuGate)
                {
                    decimal? result = null;
                    if (lastTimestamp > 0 && ticks > lastTimestamp && cpu >= lastProcessCpu)
                    {
                        var percent = (cpu - lastProcessCpu).TotalSeconds * Stopwatch.Frequency * 100d / (ticks - lastTimestamp) / Math.Max(1, Environment.ProcessorCount);
                        if (!double.IsNaN(percent) && !double.IsInfinity(percent) && percent >= 0 && percent <= 100) result = Math.Round((decimal)percent, 2);
                    }
                    lastTimestamp = ticks; lastProcessCpu = cpu; return result;
                }
            }
            catch { return null; }
        }
        internal static decimal? Percentage(decimal? value, decimal? total) => value.HasValue && total > 0 ? Math.Round(Math.Min(100m, value.Value * 100m / total.Value), 2) : (decimal?)null;
        internal static decimal? ParseCounter(string text) => ulong.TryParse(text?.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var value) && value <= 9007199254740991UL ? value : (decimal?)null;
        internal static string ReadBounded(string path, int maximum)
        {
            try { using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete); using var reader = new StreamReader(file); var chars = new char[maximum + 1]; var count = reader.ReadBlock(chars, 0, chars.Length); return count <= maximum ? new string(chars, 0, count) : null; } catch { return null; }
        }
        internal static JObject Metric(string id, string label, string unit, decimal? value, decimal? total, string scope, string mount, string at) => new JObject
        {
            ["id"] = id, ["label"] = label, ["unit"] = unit, ["value"] = value.HasValue ? new JValue(value.Value) : JValue.CreateNull(),
            ["total"] = total.HasValue ? new JValue(total.Value) : JValue.CreateNull(), ["status"] = value.HasValue ? "ok" : "unavailable",
            ["sourceScope"] = scope, ["resourceId"] = NodeId, ["mountPoint"] = mount == null ? JValue.CreateNull() : new JValue(mount),
            ["observedAtUtc"] = value.HasValue ? new JValue(at) : JValue.CreateNull()
        };
    }
}
