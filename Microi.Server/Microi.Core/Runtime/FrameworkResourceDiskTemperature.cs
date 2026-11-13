using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace Microi.net
{
    /// <summary>Windows 卷温度只读查询。驱动不支持、权限不足或多传感器无有效数据均返回未知。</summary>
    internal static class FrameworkResourceDiskTemperature
    {
        internal static decimal? ReadWindowsVolume(string discoveredMount)
        {
            // 参数只能来自本机 DriveInfo 发现的固定盘；即便内部误用，也不允许任意设备名或网络路径。
            if (discoveredMount == null || discoveredMount.Length != 3 || !char.IsLetter(discoveredMount[0]) || discoveredMount[1] != ':' || discoveredMount[2] != '\\') return null;
            using var handle = CreateFile("\\\\.\\" + discoveredMount.Substring(0, 2), 0, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
            if (handle.IsInvalid) return null;
            // StorageDeviceTemperatureProperty=50，PropertyStandardQuery=0；只有 QUERY，没有设置或透传命令。
            var query = new byte[12]; query[0] = 50;
            var buffer = new byte[1024];
            if (!DeviceIoControl(handle, 0x002D1400, query, query.Length, buffer, buffer.Length, out var bytes, IntPtr.Zero)) return null;
            return ParseDescriptor(buffer, bytes);
        }

        internal static decimal? ParseDescriptor(byte[] buffer, int bytes)
        {
            if (buffer == null || bytes < 40 || bytes > buffer.Length) return null;
            var declared = BitConverter.ToUInt32(buffer, 4); var count = BitConverter.ToUInt16(buffer, 12);
            if (declared > bytes || declared < 40 || count < 1 || count > 32 || 24 + count * 16 > bytes) return null;
            decimal? result = null;
            for (var index = 0; index < count; index++)
            {
                var reading = BitConverter.ToInt16(buffer, 26 + index * 16);
                // 0x8000 为协议未知；只保留物理合理范围，不能把默认零缓冲误作 0°C。
                if (reading == short.MinValue || reading < -40 || reading > 200) continue;
                if (!result.HasValue || reading > result) result = reading;
            }
            return result;
        }
        [DllImport("kernel32.dll", EntryPoint = "CreateFileW", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern SafeFileHandle CreateFile(string file, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);
        [DllImport("kernel32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool DeviceIoControl(SafeFileHandle handle, uint code, byte[] input, int inputBytes, byte[] output, int outputBytes, out int returned, IntPtr overlapped);
    }
}
