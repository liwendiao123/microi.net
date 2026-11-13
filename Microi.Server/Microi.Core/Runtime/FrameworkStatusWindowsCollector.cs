using System;
using System.IO;
using System.Runtime.InteropServices;

namespace Microi.net
{
    /// <summary>
    /// Windows 本机只读资源原子。只读固定系统 API 与系统卷，不接受脚本、命令、路径或租户参数。
    /// 调用方必须先完成当前主库管理员校验；接口引擎继续拥有业务编排和状态投影。
    /// </summary>
    internal sealed class FrameworkStatusWindowsCollector
    {
        private const ulong MaximumSafeInteger = 9007199254740991UL;
        private readonly object cpuGate = new object();
        private CpuCounters? previousCpu;

        internal FrameworkStatusWindowsCollector()
        {
            // CPU 必须来自两个实际计数窗口；首次没有增量时保持未知，不能用开机累计均值冒充瞬时值。
            previousCpu = ReadCpuCounters();
        }

        internal Sample Read(bool includeSystemVolume = true)
        {
            var sample = new Sample { CpuUsedPercent = ReadCpuPercent() };
            var memory = new MemoryStatus { Length = (uint)Marshal.SizeOf<MemoryStatus>() };
            try
            {
                if (GlobalMemoryStatusEx(ref memory) && ValidPhysicalMemory(memory.TotalPhysical, memory.AvailablePhysical))
                {
                    sample.MemoryTotalBytes = memory.TotalPhysical;
                    sample.MemoryUsedBytes = memory.TotalPhysical - memory.AvailablePhysical;
                }
            }
            catch (Exception error) when (error is DllNotFoundException || error is EntryPointNotFoundException || error is BadImageFormatException)
            {
                // 不支持的运行环境不降级成页文件、GC上限或进程工作集；它们不是物理内存。
            }
            try
            {
                // 系统卷由 Windows 自身目录确定；不能把程序所在卷或第一个非系统盘猜成业务数据盘。
                var root = includeSystemVolume ? Path.GetPathRoot(Environment.SystemDirectory) : null;
                if (!string.IsNullOrEmpty(root))
                {
                    var drive = new DriveInfo(root);
                    if (drive.IsReady && drive.TotalSize > 0 && drive.TotalSize <= (long)MaximumSafeInteger
                        && drive.AvailableFreeSpace >= 0 && drive.AvailableFreeSpace <= drive.TotalSize)
                    {
                        sample.SystemVolume = root;
                        sample.DiskTotalBytes = drive.TotalSize;
                        sample.DiskAvailableBytes = drive.AvailableFreeSpace;
                    }
                }
            }
            catch (Exception error) when (error is IOException || error is UnauthorizedAccessException || error is ArgumentException)
            {
                // 单个来源不可读只使该指标未知，不暴露异常中的物理路径，也不影响其它成功指标。
            }
            return sample;
        }

        private decimal? ReadCpuPercent()
        {
            lock (cpuGate)
            {
                var current = ReadCpuCounters();
                var percent = current.HasValue && previousCpu.HasValue ? CpuUsedPercent(previousCpu.Value, current.Value) : null;
                // 计数器读取失败后重新建立窗口，不能把跨失败的旧窗口当成一次正常周期。
                previousCpu = current;
                return percent;
            }
        }

        internal static decimal? CpuUsedPercent(CpuCounters previous, CpuCounters current)
        {
            if (current.Idle < previous.Idle || current.Kernel < previous.Kernel || current.User < previous.User) return null;
            var idle = (decimal)current.Idle - previous.Idle;
            var total = (decimal)current.Kernel - previous.Kernel + ((decimal)current.User - previous.User);
            // GetSystemTimes 的 Kernel 包含 Idle；只扣一次。零窗口、回绕或不一致的计数不能填零。
            if (total <= 0 || idle > total) return null;
            return Math.Round((total - idle) * 100m / total, 2);
        }

        internal static bool ValidPhysicalMemory(ulong total, ulong available) => total > 0 && total <= MaximumSafeInteger && available <= total;

        private static CpuCounters? ReadCpuCounters()
        {
            if (!RuntimeInformation.IsOSPlatform(OSPlatform.Windows)) return null;
            try
            {
                return GetSystemTimes(out var idle, out var kernel, out var user)
                    ? new CpuCounters(idle.Ticks, kernel.Ticks, user.Ticks) : (CpuCounters?)null;
            }
            catch (Exception error) when (error is DllNotFoundException || error is EntryPointNotFoundException || error is BadImageFormatException) { return null; }
        }

        internal sealed class Sample
        {
            internal decimal? CpuUsedPercent;
            internal decimal? MemoryUsedBytes;
            internal decimal? MemoryTotalBytes;
            internal decimal? DiskAvailableBytes;
            internal decimal? DiskTotalBytes;
            internal string SystemVolume;
        }

        internal readonly struct CpuCounters
        {
            internal CpuCounters(ulong idle, ulong kernel, ulong user) { Idle = idle; Kernel = kernel; User = user; }
            internal ulong Idle { get; }
            internal ulong Kernel { get; }
            internal ulong User { get; }
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MemoryStatus
        {
            internal uint Length;
            internal uint Load;
            internal ulong TotalPhysical;
            internal ulong AvailablePhysical;
            internal ulong TotalPageFile;
            internal ulong AvailablePageFile;
            internal ulong TotalVirtual;
            internal ulong AvailableVirtual;
            internal ulong AvailableExtendedVirtual;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct FileTime
        {
            internal uint Low;
            internal uint High;
            internal ulong Ticks => ((ulong)High << 32) | Low;
        }

        [DllImport("kernel32.dll", ExactSpelling = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);

        [DllImport("kernel32.dll", ExactSpelling = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GetSystemTimes(out FileTime idle, out FileTime kernel, out FileTime user);
    }
}
