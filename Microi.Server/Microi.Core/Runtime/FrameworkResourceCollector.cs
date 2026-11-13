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
    /// <summary>API 节点唯一后台采集器。快速与硬件组各只有一个在途读；超时后不再堆积新的阻塞读。</summary>
    internal sealed class FrameworkResourceCollector
    {
        private readonly SemaphoreSlim gate = new SemaphoreSlim(1, 1);
        private readonly FrameworkStatusWindowsCollector windows = new FrameworkStatusWindowsCollector();
        private readonly FrameworkResourceNvml nvml = new FrameworkResourceNvml();
        private readonly bool container = RuntimeInformation.IsOSPlatform(OSPlatform.Linux) && (File.Exists("/.dockerenv") || File.Exists("/run/.containerenv"));
        private Task<JObject> fastRead;
        private Task<JObject> slowRead;
        private JObject previousSlow;
        private DateTime nextSlow;
        private decimal? previousCpuTotal, previousCpuIdle;
        private long previousCpuTimestamp;
        private readonly Func<JObject> fastFactory;
        private readonly Func<JObject> slowFactory;
        private readonly int operationBudgetMs;

        internal FrameworkResourceCollector() { fastFactory = ReadFast; slowFactory = ReadSlow; operationBudgetMs = 2000; }
        // 测试替换固定读源，只验证在途/超时协议；生产入口不接收委托或可配置路径。
        internal FrameworkResourceCollector(Func<JObject> fast, Func<JObject> slow, int budgetMs)
        { fastFactory = fast; slowFactory = slow; operationBudgetMs = budgetMs; }

        public async Task<JObject> SampleAsync(CancellationToken cancellationToken)
        {
            if (!await gate.WaitAsync(0, cancellationToken).ConfigureAwait(false)) return null;
            try
            {
                if (fastRead == null) fastRead = Task.Run(fastFactory);
                if (await Task.WhenAny(fastRead, Task.Delay(operationBudgetMs, cancellationToken)).ConfigureAwait(false) != fastRead) return null;
                JObject fast;
                try { fast = await fastRead.ConfigureAwait(false); } finally { fastRead = null; }
                cancellationToken.ThrowIfCancellationRequested();
                var now = DateTime.UtcNow;
                if (slowRead == null && now >= nextSlow)
                {
                    nextSlow = now.AddSeconds(FrameworkResourceTelemetry.SlowIntervalSeconds);
                    slowRead = Task.Run(slowFactory);
                    await Task.WhenAny(slowRead, Task.Delay(operationBudgetMs, cancellationToken)).ConfigureAwait(false);
                }
                if (slowRead?.IsCompleted == true)
                {
                    try { previousSlow = await slowRead.ConfigureAwait(false); } catch { previousSlow = null; }
                    slowRead = null;
                }
                // 保留慢来源自己的时间；读超时沿用旧样本并明确陈旧，不标记为当前周期的新测量。
                var slow = previousSlow;
                var slowAt = slow?.Value<string>("observedAtUtc");
                fast["gpus"] = slow?["gpus"]?.DeepClone() ?? new JArray();
                fast["disks"] = slow?["disks"]?.DeepClone() ?? new JArray();
                fast["cpu"]["temperatureCelsius"] = slow?["cpuTemperatureCelsius"]?.DeepClone() ?? JValue.CreateNull();
                fast["cpu"]["temperatureObservedAtUtc"] = slowAt == null ? JValue.CreateNull() : new JValue(slowAt);
                var projectedCount = 6 + (Known(fast["cpu"]["temperatureCelsius"]) ? 1 : 0)
                    + ((JArray)fast["gpus"]).Sum(x => 2 + (Known(x["temperatureCelsius"]) ? 1 : 0))
                    + ((JArray)fast["disks"]).Count + ((JArray)fast["disks"]).Count(x => x.Value<int>("index") < 16 && Known(x["temperatureCelsius"]));
                fast["capabilities"] = new JObject
                {
                    ["cpuMemoryIntervalSeconds"] = FrameworkResourceTelemetry.FastIntervalSeconds,
                    ["hardwareIntervalSeconds"] = FrameworkResourceTelemetry.SlowIntervalSeconds,
                    ["historyIntervalSeconds"] = 30, ["historyRetentionDays"] = FrameworkResourceTelemetry.RetentionDays,
                    ["gpuProvider"] = nvml.Available ? "NVIDIA.NVML" : "unavailable",
                    ["gpuLimit"] = FrameworkResourceTelemetry.MaximumGpus, ["diskLimit"] = FrameworkResourceTelemetry.MaximumDisks,
                    ["gpusTruncated"] = nvml.Truncated, ["disksTruncated"] = slow?.Value<bool?>("disksTruncated") ?? false,
                    ["slowCollectionPending"] = slowRead != null,
                    ["slowObservedAtUtc"] = slowAt == null ? JValue.CreateNull() : new JValue(slowAt),
                    ["missingTemperatureMeaning"] = "UnsupportedOrNotExposedByDriver",
                    ["statusProjectionMetricLimit"] = 48,
                    ["statusProjectionTruncated"] = projectedCount > 48,
                    ["statusProjectionMetricCount"] = Math.Min(48, projectedCount), ["statusProjectionDiskTemperatureLimit"] = 16
                };
                // 普通/子租户复用一个后台受限 DTO；请求只读此副本，绝不从原始主机字段临时推导权限。
                fast["restrictedSnapshot"] = await FrameworkStatusNodeProvider.Instance.ReadAsync(false, cancellationToken).ConfigureAwait(false);
                return FrameworkResourceTelemetry.ValidateSample(fast);
            }
            finally { gate.Release(); }
        }

        private JObject ReadFast()
        {
            decimal? cpu = null, used = null, total = null;
            var scope = container ? "container" : "host";
            if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
            {
                var value = windows.Read(false); cpu = value.CpuUsedPercent; used = value.MemoryUsedBytes; total = value.MemoryTotalBytes;
            }
            else if (RuntimeInformation.IsOSPlatform(OSPlatform.Linux))
            {
                if (container)
                {
                    used = Counter("/sys/fs/cgroup/memory.current"); total = Counter("/sys/fs/cgroup/memory.max");
                    if (total <= 0) total = null;
                    var cpuStat = Read("/sys/fs/cgroup/cpu.stat", 2048)?.Split('\n').FirstOrDefault(x => x.StartsWith("usage_usec ", StringComparison.Ordinal));
                    var usage = Number(cpuStat?.Substring(11));
                    var quota = Read("/sys/fs/cgroup/cpu.max", 128)?.Split(new[] { ' ', '\t', '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                    var cores = quota?.Length == 2 && Number(quota[0]) > 0 && Number(quota[1]) > 0 ? Number(quota[0]) / Number(quota[1]) : null;
                    var ticks = Stopwatch.GetTimestamp();
                    if (usage.HasValue && previousCpuTotal.HasValue && usage >= previousCpuTotal && cores > 0 && ticks > previousCpuTimestamp)
                        cpu = Math.Round(Math.Min(100m, (usage.Value - previousCpuTotal.Value) * Stopwatch.Frequency / (ticks - previousCpuTimestamp) / 10000m / cores.Value), 2);
                    previousCpuTotal = usage; previousCpuTimestamp = ticks;
                }
                else
                {
                    var values = ReadProcCpuLine()?.Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries).Skip(1).Take(8).Select(Number).ToArray();
                    if (values?.Length >= 4 && values.All(x => x.HasValue))
                    {
                        var current = values.Sum(x => x.GetValueOrDefault()); var idle = values[3] + (values.Length > 4 ? values[4] : 0);
                        if (previousCpuTotal.HasValue && previousCpuIdle.HasValue && current > previousCpuTotal && idle >= previousCpuIdle && idle - previousCpuIdle <= current - previousCpuTotal)
                            cpu = Math.Round(100m * (1m - (idle.Value - previousCpuIdle.Value) / (current - previousCpuTotal.Value)), 2);
                        previousCpuTotal = current; previousCpuIdle = idle;
                    }
                    var lines = Read("/proc/meminfo", 16384)?.Split('\n');
                    total = KiloBytes(lines?.FirstOrDefault(x => x.StartsWith("MemTotal:", StringComparison.Ordinal)));
                    var available = KiloBytes(lines?.FirstOrDefault(x => x.StartsWith("MemAvailable:", StringComparison.Ordinal)));
                    if (available.HasValue && total > 0 && available <= total) used = total - available;
                }
            }
            else scope = "service";
            return new JObject
            {
                ["schemaVersion"] = 1, ["nodeId"] = FrameworkResourceTelemetry.NodeId, ["sourceScope"] = scope,
                ["observedAtUtc"] = UtcNow(), ["staleAfterMs"] = 15000,
                ["cpu"] = new JObject { ["usedPercent"] = Nullable(cpu) },
                ["memory"] = new JObject { ["usedBytes"] = Nullable(used), ["totalBytes"] = Nullable(total), ["usedPercent"] = Nullable(FrameworkStatusNodeProvider.Percentage(used, total)) }
            };
        }

        private JObject ReadSlow()
        {
            var now = UtcNow(); var disks = new JArray(); var truncated = false;
            try
            {
                var drives = DriveInfo.GetDrives().Where(x => x.DriveType == DriveType.Fixed).OrderBy(x => x.Name, StringComparer.Ordinal).Take(FrameworkResourceTelemetry.MaximumDisks + 1).ToArray();
                truncated = drives.Length > FrameworkResourceTelemetry.MaximumDisks;
                var system = RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? Path.GetPathRoot(Environment.SystemDirectory) : "/";
                foreach (var drive in drives.Take(FrameworkResourceTelemetry.MaximumDisks))
                {
                    decimal? size = null, available = null, temperature = null;
                    try
                    {
                        if (drive.IsReady && drive.TotalSize > 0 && drive.TotalSize <= 9007199254740991L && drive.AvailableFreeSpace >= 0 && drive.AvailableFreeSpace <= drive.TotalSize)
                        { size = drive.TotalSize; available = drive.AvailableFreeSpace; }
                        if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) temperature = FrameworkResourceDiskTemperature.ReadWindowsVolume(drive.Name);
                    }
                    catch (Exception error) when (error is IOException || error is UnauthorizedAccessException || error is ArgumentException) { }
                    disks.Add(new JObject
                    {
                        ["id"] = "volume-" + FrameworkStatusProtocol.Hash(drive.Name).Substring(0, 16), ["index"] = disks.Count,
                        ["mountPoint"] = drive.Name, ["system"] = string.Equals(drive.Name, system, StringComparison.OrdinalIgnoreCase),
                        ["totalBytes"] = Nullable(size), ["availableBytes"] = Nullable(available), ["usedPercent"] = Nullable(FrameworkStatusNodeProvider.Percentage(size - available, size)),
                        ["temperatureCelsius"] = Nullable(temperature), ["observedAtUtc"] = now
                    });
                }
            }
            catch (Exception error) when (error is IOException || error is UnauthorizedAccessException) { }
            return new JObject
            {
                ["observedAtUtc"] = now, ["gpus"] = nvml.Read(now), ["disks"] = disks, ["disksTruncated"] = truncated,
                ["cpuTemperatureCelsius"] = Nullable(RuntimeInformation.IsOSPlatform(OSPlatform.Linux) && !container ? LinuxCpuTemperature() : null)
            };
        }

        private static decimal? LinuxCpuTemperature()
        {
            decimal? result = null;
            try
            {
                foreach (var dir in Directory.EnumerateDirectories("/sys/class/hwmon", "hwmon*").Take(32))
                {
                    // 只接受内核已知 CPU 温度驱动；主板 ACPI 热区不能冒充 CPU 封装温度。
                    var name = Read(Path.Combine(dir, "name"), 64)?.Trim();
                    if (name != "coretemp" && name != "k10temp" && name != "zenpower") continue;
                    foreach (var file in Directory.EnumerateFiles(dir, "temp*_input").Take(64))
                    {
                        var value = Number(Read(file, 64)) / 1000m;
                        if (value >= -40 && value <= 200 && (!result.HasValue || value > result)) result = value;
                    }
                }
            }
            catch (Exception error) when (error is IOException || error is UnauthorizedAccessException) { }
            return result;
        }
        private static decimal? Counter(string path) => Number(Read(path, 128));
        private static string ReadProcCpuLine()
        {
            try
            {
                // /proc/stat 可随 CPU 数量超过普通小文件预算；只读有界首段中的总 cpu 行，不能要求整文件小于4KiB。
                using var reader = new StreamReader("/proc/stat"); var buffer = new char[4096]; var count = reader.ReadBlock(buffer, 0, buffer.Length);
                var end = Array.IndexOf(buffer, '\n', 0, count); return end >= 0 ? new string(buffer, 0, end) : null;
            }
            catch (Exception error) when (error is IOException || error is UnauthorizedAccessException) { return null; }
        }
        private static decimal? Number(string value) => decimal.TryParse(value?.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var parsed) && parsed <= 9007199254740991m ? parsed : (decimal?)null;
        private static decimal? KiloBytes(string line) => line == null ? null : Number(line.Substring(line.IndexOf(':') + 1).Replace("kB", "").Trim()) * 1024m;
        private static string Read(string path, int size) => FrameworkStatusNodeProvider.ReadBounded(path, size);
        private static string UtcNow() => DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
        private static JToken Nullable(decimal? value) => value.HasValue ? new JValue(value.Value) : JValue.CreateNull();
        private static bool Known(JToken value) => value != null && value.Type != JTokenType.Null;
    }
}
