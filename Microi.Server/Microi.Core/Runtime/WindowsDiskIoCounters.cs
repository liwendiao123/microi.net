using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>读取 Windows 英文 PDH 计数器。保留同一查询的两个时点，不启动外部进程。</summary>
    internal sealed class WindowsDiskIoCounters
    {
        private static readonly (string Path, string Name)[] Metrics =
        {
            ("Disk Read Bytes/sec", "ReadBytesPerSecond"), ("Disk Write Bytes/sec", "WriteBytesPerSecond"),
            ("Disk Reads/sec", "ReadIops"), ("Disk Writes/sec", "WriteIops"),
            ("Avg. Disk sec/Read", "ReadAwaitMs"), ("Avg. Disk sec/Write", "WriteAwaitMs"),
            ("Avg. Disk sec/Transfer", "AwaitMs"), ("Current Disk Queue Length", "QueueLength")
        };
        private PdhQuery query;
        private readonly IntPtr[] counters = new IntPtr[Metrics.Length];
        private DateTime? previousAt;

        internal void Reset()
        {
            query?.Dispose();
            query = null;
            previousAt = null;
        }

        internal JObject Capture()
        {
            if (query == null)
            {
                if (PdhOpenQuery(IntPtr.Zero, IntPtr.Zero, out query) != 0)
                {
                    query?.Dispose();
                    query = null;
                    return new JObject { ["Status"] = "Unavailable" };
                }
                for (var i = 0; i < Metrics.Length; i++)
                    if (PdhAddEnglishCounter(query, @"\PhysicalDisk(_Total)\" + Metrics[i].Path, IntPtr.Zero, out counters[i]) != 0)
                        counters[i] = IntPtr.Zero;
            }
            var now = DateTime.UtcNow;
            var result = new JObject { ["Scope"] = "WindowsPhysicalDiskTotal", ["SampledAtUtc"] = now };
            if (PdhCollectQueryData(query) != 0)
            {
                query.Dispose();
                query = null;
                previousAt = null;
                result["Status"] = "Unavailable";
                return result;
            }
            result["WindowSeconds"] = previousAt.HasValue ? new JValue((now - previousAt.Value).TotalSeconds) : JValue.CreateNull();
            for (var i = 0; i < Metrics.Length; i++)
            {
                double? value = null;
                if (previousAt.HasValue && counters[i] != IntPtr.Zero
                    && PdhGetFormattedCounterValue(counters[i], 0x00000200, IntPtr.Zero, out var reading) == 0
                    && reading.Status <= 1 && !double.IsNaN(reading.Value) && !double.IsInfinity(reading.Value) && reading.Value >= 0)
                    value = Math.Round(reading.Value * (Metrics[i].Name.EndsWith("AwaitMs", StringComparison.Ordinal) ? 1000 : 1), 3);
                result[Metrics[i].Name] = value.HasValue ? new JValue(value.Value) : JValue.CreateNull();
            }
            previousAt = now;
            return result;
        }

        // PDH 将状态和 double 放在包含 8 字节对齐的结构中。
        [StructLayout(LayoutKind.Explicit, Size = 16)]
        private struct PdhValue
        {
            [FieldOffset(0)] public uint Status;
            [FieldOffset(8)] public double Value;
        }

        private sealed class PdhQuery : SafeHandleZeroOrMinusOneIsInvalid
        {
            public PdhQuery() : base(true) { }
            protected override bool ReleaseHandle() => PdhCloseQuery(handle) == 0;
        }

        [DllImport("pdh.dll", EntryPoint = "PdhOpenQueryW")] private static extern uint PdhOpenQuery(IntPtr dataSource, IntPtr userData, out PdhQuery query);
        [DllImport("pdh.dll", EntryPoint = "PdhAddEnglishCounterW", CharSet = CharSet.Unicode)] private static extern uint PdhAddEnglishCounter(PdhQuery query, string path, IntPtr userData, out IntPtr counter);
        [DllImport("pdh.dll")] private static extern uint PdhCollectQueryData(PdhQuery query);
        [DllImport("pdh.dll")] private static extern uint PdhGetFormattedCounterValue(IntPtr counter, uint format, IntPtr type, out PdhValue value);
        [DllImport("pdh.dll")] private static extern uint PdhCloseQuery(IntPtr query);
    }
}
