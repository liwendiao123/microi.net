using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;

namespace Microi.net
{
    /// <summary>Linux 容器的固定只读资源入口；文件委托仅用于内部确定性回归，不接受 V8 或租户路径。</summary>
    internal sealed class FrameworkResourceLinuxReader
    {
        internal sealed class Reading
        {
            internal decimal? CpuUsedPercent;
            internal decimal? MemoryUsedBytes;
            internal decimal? MemoryTotalBytes;
        }
        private readonly Func<string, int, string> read;
        private readonly Func<long> timestamp;
        private readonly long frequency;
        private readonly int processors;
        private decimal? previousCpu;
        private long previousTimestamp;
        private string previousCpuResource;

        internal FrameworkResourceLinuxReader()
            : this(ReadFixedFile, Stopwatch.GetTimestamp, Stopwatch.Frequency, Environment.ProcessorCount) { }

        internal FrameworkResourceLinuxReader(Func<string, int, string> read, Func<long> timestamp, long frequency, int processors)
        { this.read = read; this.timestamp = timestamp; this.frequency = frequency; this.processors = processors; }

        internal Reading ReadContainer()
        {
            var membership = read("/proc/self/cgroup", 4096);
            var mounts = read("/proc/self/mountinfo", 16384);
            var value = ReadMemory(read, membership, mounts);
            decimal? usage = null, cores = processors > 0 ? processors : (decimal?)null;
            string resource = null;
            if (LinuxCgroupPaths.TryFind(membership, mounts, "cpuacct", out var counter))
            {
                resource = (counter.V2 ? "v2:" : "v1:") + counter.Leaf;
                if (counter.V2)
                {
                    var stat = read(counter.Leaf + "/cpu.stat", 2048)?.Split('\n').FirstOrDefault(x => x.StartsWith("usage_usec ", StringComparison.Ordinal));
                    usage = Counter(stat?.Substring(11));
                }
                else usage = Counter(read(counter.Leaf + "/cpuacct.usage", 128)) / 1000m;
            }
            if (LinuxCgroupPaths.TryFind(membership, mounts, "cpu", out var quotaGroup))
            {
                var current = quotaGroup.Leaf;
                // 可见父组仍可能限制不限额的叶组；只读配额，不读其它组的CPU用量，也不越过本namespace挂载根。
                for (var depth = 0; depth < 16; depth++)
                {
                    decimal? quota, period;
                    if (quotaGroup.V2)
                    {
                        var parts = read(current + "/cpu.max", 128)?.Split(new[] { ' ', '\t', '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                        quota = parts?.Length == 2 ? Counter(parts[0]) : null;
                        period = parts?.Length == 2 ? Counter(parts[1]) : null;
                    }
                    else
                    {
                        quota = Counter(read(current + "/cpu.cfs_quota_us", 128));
                        period = Counter(read(current + "/cpu.cfs_period_us", 128));
                    }
                    // max/-1 没有有限配额，仍以运行时实际可用 CPU 数为分母；有限的小数核配额不能向上取整。
                    if (quota > 0 && period > 0) cores = Minimum(cores, quota / period);
                    if (current == quotaGroup.Root) break;
                    var slash = current.LastIndexOf('/');
                    current = slash <= 0 ? "/" : current.Substring(0, slash);
                    if (current.Length < quotaGroup.Root.Length) break;
                }
            }
            if (LinuxCgroupPaths.TryFind(membership, mounts, "cpuset", out var cpuset))
            {
                var text = read(cpuset.Leaf + (cpuset.V2 ? "/cpuset.cpus.effective" : "/cpuset.effective_cpus"), 4096);
                if (string.IsNullOrWhiteSpace(text) && !cpuset.V2) text = read(cpuset.Leaf + "/cpuset.cpus", 4096);
                cores = Minimum(cores, CpuSetCount(text));
            }
            var now = timestamp();
            if (resource != null && resource == previousCpuResource && usage.HasValue && previousCpu.HasValue && usage >= previousCpu && cores > 0 && now > previousTimestamp)
                value.CpuUsedPercent = Math.Round(Math.Min(100m, (usage.Value - previousCpu.Value) * frequency / (now - previousTimestamp) / 10000m / cores.Value), 2);
            previousCpu = usage; previousTimestamp = now; previousCpuResource = resource;
            return value;
        }

        /// <summary>只共享当前组的内存事实；不能把内存保护的宿主容量回退当作容器的有限上限。</summary>
        internal static Reading ReadContainerMemory() => ReadMemory(ReadFixedFile, ReadFixedFile("/proc/self/cgroup", 4096), ReadFixedFile("/proc/self/mountinfo", 16384));

        private static Reading ReadMemory(Func<string, int, string> read, string membership, string mounts)
        {
            var value = new Reading();
            if (!LinuxCgroupPaths.TryFind(membership, mounts, "memory", out var group)) return value;
            value.MemoryUsedBytes = Number(read(group.Leaf + (group.V2 ? "/memory.current" : "/memory.usage_in_bytes"), 128));
            value.MemoryTotalBytes = Number(read(group.Leaf + (group.V2 ? "/memory.max" : "/memory.limit_in_bytes"), 128));
            if (value.MemoryTotalBytes <= 0) value.MemoryTotalBytes = null;
            return value;
        }

        internal static bool IsDirectoryVolume(DriveType type, string format, bool directoryExists)
            => type == DriveType.Fixed && directoryExists && !new[] { "proc", "sysfs", "devtmpfs", "devpts", "tmpfs", "ramfs", "cgroup", "cgroup2", "securityfs", "pstore", "debugfs", "tracefs", "configfs", "mqueue", "hugetlbfs", "bpf", "autofs", "fusectl", "nsfs", "rpc_pipefs", "binfmt_misc" }.Contains(format, StringComparer.OrdinalIgnoreCase);

        // 区间排序合并而非逐核展开；恶意/损坏的巨大 cpuset 范围不能放大内存与CPU成本。
        internal static int? CpuSetCount(string value)
        {
            if (string.IsNullOrWhiteSpace(value) || value.Length > 4096) return null;
            var parts = value.Trim().Split(','); if (parts.Length > 256) return null;
            var ranges = new System.Collections.Generic.List<Tuple<int, int>>();
            foreach (var part in parts)
            {
                var bounds = part.Split('-');
                if (bounds.Length > 2 || !int.TryParse(bounds[0], NumberStyles.None, CultureInfo.InvariantCulture, out var first) || first < 0
                    || !int.TryParse(bounds.Length == 1 ? bounds[0] : bounds[1], NumberStyles.None, CultureInfo.InvariantCulture, out var last) || last < first) return null;
                ranges.Add(Tuple.Create(first, last));
            }
            long count = 0, start = -1, end = -1;
            foreach (var range in ranges.OrderBy(x => x.Item1))
            {
                if (start < 0) { start = range.Item1; end = range.Item2; }
                else if ((long)range.Item1 <= end + 1) end = Math.Max(end, range.Item2);
                else { count += end - start + 1; start = range.Item1; end = range.Item2; }
            }
            count += end - start + 1;
            return count > 0 && count <= int.MaxValue ? (int?)count : null;
        }
        private static decimal? Minimum(decimal? first, decimal? second) => second > 0 ? first > 0 ? Math.Min(first.Value, second.Value) : second : first;
        // cpuacct 累计纳秒可正常超过 JSON 安全整数上限；只在求 delta 后返回有界百分比。
        private static decimal? Counter(string value) => ulong.TryParse(value?.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var parsed) ? parsed : (decimal?)null;
        private static decimal? Number(string value) => decimal.TryParse(value?.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var parsed) && parsed <= 9007199254740991m ? parsed : (decimal?)null;
        private static string ReadFixedFile(string path, int size)
        {
            if (path != "/proc/self/mountinfo") return FrameworkStatusNodeProvider.ReadBounded(path, size);
            try { using var reader = new StreamReader(path); var buffer = new char[size]; return new string(buffer, 0, reader.ReadBlock(buffer, 0, buffer.Length)); }
            catch (IOException) { return null; } catch (UnauthorizedAccessException) { return null; }
        }
    }
}
