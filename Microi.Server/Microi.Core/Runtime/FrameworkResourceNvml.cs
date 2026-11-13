using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>NVIDIA 固定只读 NVML 查询。只从驱动标准位置加载，不运行 nvidia-smi 或任何可配置命令。</summary>
    internal sealed class FrameworkResourceNvml
    {
        private IntPtr library;
        private bool initialized;
        private Init init;
        private Count count;
        private Handle handle;
        private Util utilization;
        private Memory memory;
        private Temperature temperature;
        private Name name;
        internal bool Available { get; private set; }
        internal bool Truncated { get; private set; }

        internal JArray Read(string observedAtUtc)
        {
            var result = new JArray();
            try
            {
                if (!initialized)
                {
                    initialized = true;
                    library = Load();
                    if (library == IntPtr.Zero) return result;
                    init = Bind<Init>("nvmlInit_v2"); count = Bind<Count>("nvmlDeviceGetCount_v2");
                    handle = Bind<Handle>("nvmlDeviceGetHandleByIndex_v2"); utilization = Bind<Util>("nvmlDeviceGetUtilizationRates");
                    memory = Bind<Memory>("nvmlDeviceGetMemoryInfo"); temperature = Bind<Temperature>("nvmlDeviceGetTemperature"); name = Bind<Name>("nvmlDeviceGetName");
                    Available = init != null && count != null && handle != null && init() == 0;
                }
                if (!Available || count(out var total) != 0) return result;
                Truncated = total > FrameworkResourceTelemetry.MaximumGpus;
                for (uint index = 0; index < Math.Min(total, FrameworkResourceTelemetry.MaximumGpus); index++)
                {
                    if (handle(index, out var device) != 0) continue;
                    decimal? used = null, usedBytes = null, totalBytes = null, degrees = null;
                    if (utilization != null && utilization(device, out var usage) == 0 && usage.Gpu <= 100) used = usage.Gpu;
                    if (memory != null && memory(device, out var vram) == 0 && FrameworkStatusWindowsCollector.ValidPhysicalMemory(vram.Total, vram.Free)
                        && vram.Used <= vram.Total) { usedBytes = vram.Used; totalBytes = vram.Total; }
                    if (temperature != null && temperature(device, 0, out var temp) == 0 && temp <= 200) degrees = temp;
                    var gpuName = new StringBuilder(96);
                    if (name == null || name(device, gpuName, (uint)gpuName.Capacity) != 0) gpuName.Clear();
                    result.Add(new JObject
                    {
                        ["index"] = index, ["name"] = gpuName.ToString(), ["usedPercent"] = Nullable(used),
                        ["memoryUsedBytes"] = Nullable(usedBytes), ["memoryTotalBytes"] = Nullable(totalBytes),
                        ["memoryUsedPercent"] = Nullable(FrameworkStatusNodeProvider.Percentage(usedBytes, totalBytes)),
                        ["temperatureCelsius"] = Nullable(degrees), ["observedAtUtc"] = observedAtUtc,
                        ["source"] = "NVIDIA.NVML"
                    });
                }
            }
            catch (Exception error) when (error is DllNotFoundException || error is EntryPointNotFoundException || error is BadImageFormatException || error is MarshalDirectiveException)
            { Available = false; }
            return result;
        }

        private T Bind<T>(string symbol) where T : Delegate
        {
            var pointer = RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? GetProcAddress(library, symbol) : Dlsym(library, symbol);
            return pointer == IntPtr.Zero ? null : Marshal.GetDelegateForFunctionPointer<T>(pointer);
        }
        private static IntPtr Load()
        {
            if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
            {
                // DCH 和标准驱动的两个固定位置；绝不搜索工作目录、PATH 或租户字段。
                foreach (var file in new[] { Path.Combine(Environment.SystemDirectory, "nvml.dll"), Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "NVIDIA Corporation", "NVSMI", "nvml.dll") })
                    if (Path.IsPathRooted(file) && File.Exists(file)) { var loaded = LoadLibraryEx(file, IntPtr.Zero, 0x00001100); if (loaded != IntPtr.Zero) return loaded; }
                return IntPtr.Zero;
            }
            return RuntimeInformation.IsOSPlatform(OSPlatform.Linux) ? Dlopen("libnvidia-ml.so.1", 2) : IntPtr.Zero;
        }
        private static JToken Nullable(decimal? value) => value.HasValue ? new JValue(value.Value) : JValue.CreateNull();
        [StructLayout(LayoutKind.Sequential)] private struct Utilization { internal uint Gpu, Memory; }
        [StructLayout(LayoutKind.Sequential)] private struct MemoryInfo { internal ulong Total, Free, Used; }
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int Init();
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int Count(out uint count);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int Handle(uint index, out IntPtr device);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int Util(IntPtr device, out Utilization usage);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int Memory(IntPtr device, out MemoryInfo usage);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int Temperature(IntPtr device, uint sensor, out uint temperature);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl, CharSet = CharSet.Ansi)] private delegate int Name(IntPtr device, StringBuilder name, uint length);
        [DllImport("kernel32.dll", EntryPoint = "LoadLibraryExW", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr LoadLibraryEx(string file, IntPtr reserved, uint flags);
        [DllImport("kernel32.dll", CharSet = CharSet.Ansi, ExactSpelling = true)] private static extern IntPtr GetProcAddress(IntPtr module, string name);
        [DllImport("libdl.so.2", EntryPoint = "dlopen")] private static extern IntPtr Dlopen(string file, int flags);
        [DllImport("libdl.so.2", EntryPoint = "dlsym")] private static extern IntPtr Dlsym(IntPtr library, string symbol);
    }
}
