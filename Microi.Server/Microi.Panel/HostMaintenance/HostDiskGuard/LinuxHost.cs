using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

namespace Microi.HostDiskMaintenance;

internal sealed class GuardException(string message, int status = 409) : Exception(message)
{
    public int Status { get; } = status;
}

internal static partial class LinuxHost
{
    private const string Abi = "microi_host_disk";
    private const int PermissionMask = 0x1ff;
    private const int PrivateDirectory = 0x1c0;
    private const int PrivateFile = 0x180;
    private static readonly byte[] ReserveHeader = "MICROI_DISK_GUARD_RESERVE_V1\n"u8.ToArray();
    private const int ReserveLength = 16 * 1024 * 1024;

    [StructLayout(LayoutKind.Sequential)]
    internal struct Identity
    {
        public ulong Device, Inode, Links, Size;
        public uint Owner, Mode;
        public readonly bool Regular => (Mode & 0xf000) == 0x8000;
        public readonly bool Directory => (Mode & 0xf000) == 0x4000;
        public readonly bool Socket => (Mode & 0xf000) == 0xc000;
        public readonly bool Same(Identity other) => Device == other.Device && Inode == other.Inode;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Capacity
    {
        public ulong Fragment, Blocks, Available, Inodes, AvailableInodes;
    }

    [LibraryImport(Abi, EntryPoint = "mdg_identity", StringMarshalling = StringMarshalling.Utf8)]
    private static partial int Stat(string path, int follow, out Identity identity);
    [LibraryImport(Abi, EntryPoint = "mdg_open", StringMarshalling = StringMarshalling.Utf8)]
    private static partial int Open(string path, int operation, out Identity identity);
    [LibraryImport(Abi, EntryPoint = "mdg_capacity", StringMarshalling = StringMarshalling.Utf8)]
    private static partial int ReadCapacity(string path, out Capacity capacity);
    [LibraryImport(Abi, EntryPoint = "mdg_peer_is_root")]
    internal static partial int PeerIsRoot(int descriptor);
    [LibraryImport("libc", EntryPoint = "geteuid")]
    internal static partial uint UserId();
    [LibraryImport("libc", EntryPoint = "umask")]
    internal static partial uint Umask(uint mask);
    [LibraryImport("libc", EntryPoint = "flock")]
    private static partial int Flock(SafeFileHandle descriptor, int operation);
    [LibraryImport("libc", EntryPoint = "fsync")]
    private static partial int Fsync(SafeFileHandle descriptor);
    [LibraryImport("libc", EntryPoint = "posix_fallocate")]
    private static partial int Allocate(SafeFileHandle descriptor, long offset, long length);
    [LibraryImport("libc", EntryPoint = "realpath", StringMarshalling = StringMarshalling.Utf8)]
    private static partial nint RealPath(string path, nint buffer);
    [LibraryImport("libc", EntryPoint = "free")]
    private static partial void Free(nint pointer);

    internal static Identity? Inspect(string path, bool follow = false)
    {
        var result = Stat(path, follow ? 1 : 0, out var identity);
        return result switch
        {
            0 => identity,
            -2 => null,
            _ => throw new IOException($"无法检查维护路径 ({-result})。")
        };
    }

    internal static string CanonicalPath(string path)
    {
        var pointer = RealPath(path, 0);
        if (pointer == 0) throw new IOException("无法解析维护路径。");
        try { return Marshal.PtrToStringUTF8(pointer)!; }
        finally { Free(pointer); }
    }

    internal static void Private(string path)
    {
        if (!OperatingSystem.IsLinux()) throw new PlatformNotSupportedException();
        if (!Path.IsPathFullyQualified(path) || Path.GetFullPath(path) != path)
            throw new GuardException("维护目录必须是规范绝对路径。");
        for (var current = path; current is not null; current = Path.GetDirectoryName(current))
        {
            if (Inspect(current) is { } info && (!info.Directory || info.Owner != 0 || (info.Mode & 0x12) != 0))
                throw new GuardException("维护目录及祖先必须由 root 控制。");
        }
        Directory.CreateDirectory(path, (UnixFileMode)PrivateDirectory);
        var actual = Inspect(path);
        if (actual is not { Directory: true, Owner: 0 } || (actual.Value.Mode & PermissionMask) != PrivateDirectory)
            throw new GuardException("维护目录必须属于 root 且权限为 0700。");
    }

    internal static SafeFileHandle Lock(string path)
    {
        var descriptor = Open(path, 1, out var info);
        if (descriptor < 0) throw new GuardException("无法打开宿主维护锁。");
        var handle = new SafeFileHandle(descriptor, true);
        if (info.Regular && info.Owner == 0 && info.Links == 1 && (info.Mode & 0x12) == 0
            && Flock(handle, 2 | 4) == 0) return handle;
        handle.Dispose();
        throw new GuardException("维护锁归属异常，或其它安装、更新、清理正在维护主机。");
    }

    internal static void FlushDirectory(string path)
    {
        var descriptor = Open(path, 0, out var info);
        if (descriptor < 0) throw new IOException("无法打开维护日志目录以确认刷盘。");
        using var handle = new SafeFileHandle(descriptor, true);
        if (!info.Directory || info.Owner != 0 || Fsync(handle) != 0)
            throw new IOException("无法确认维护日志目录已刷盘。");
    }

    internal static void RequireNoMutation(string path)
    {
        var descriptor = Open(path, 0, out var info);
        if (descriptor == -2) return;
        if (descriptor < 0) throw new GuardException("无法核对现有宿主维护任务。");
        using var handle = new SafeFileHandle(descriptor, true);
        if (!info.Regular || info.Owner != 0 || info.Links != 1 || (info.Mode & 0x12) != 0
            || Flock(handle, 2 | 4) != 0)
            throw new GuardException("旧维护任务仍在执行，稍后再切换宿主服务。");
    }

    internal static void VerifyLedger(string path)
    {
        foreach (var file in new[] { path, path + "-journal", path + "-wal", path + "-shm" })
        {
            if (Inspect(file) is { } info && (!info.Regular || info.Owner != 0 || info.Links != 1 || (info.Mode & 0x3f) != 0))
                throw new GuardException("维护账本文件归属或权限异常。");
        }
    }

    internal static DiskSample? Disk(string path)
    {
        var info = Inspect(path, follow: true) ?? throw new IOException("监测路径不存在。");
        if (!info.Directory && !info.Regular) return null;
        if (ReadCapacity(path, out var capacity) != 0 || capacity.Blocks == 0 || capacity.Fragment == 0)
            throw new IOException("无法读取实际磁盘容量。");
        return new DiskSample(path, checked((long)(capacity.Blocks * capacity.Fragment)),
            checked((long)(capacity.Available * capacity.Fragment)),
            100.0 * (1 - (double)capacity.Available / capacity.Blocks),
            capacity.Inodes == 0 ? null : 100.0 * (1 - (double)capacity.AvailableInodes / capacity.Inodes),
            HostReadOnly(CanonicalPath(path), File.ReadLines("/proc/1/mountinfo")));
    }

    internal static bool HostReadOnly(string path, IEnumerable<string> mountInfo)
    {
        var length = -1;
        var readOnly = false;
        foreach (var line in mountInfo)
        {
            var fields = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            var separator = Array.IndexOf(fields, "-");
            if (separator < 6 || separator + 3 >= fields.Length) continue;
            var mount = MountEscape().Replace(fields[4], match => ((char)Convert.ToInt32(match.Groups[1].Value, 8)).ToString());
            if (mount.Length < length || (path != mount && !path.StartsWith(mount.TrimEnd('/') + "/", StringComparison.Ordinal)))
                continue;
            length = mount.Length;
            readOnly = fields[5].Split(',').Contains("ro") || fields[separator + 3].Split(',').Contains("ro");
        }
        return length >= 0 ? readOnly : throw new GuardException("无法核对宿主实际挂载状态。", 503);
    }

    [GeneratedRegex(@"\\(040|011|012|134)")]
    private static partial Regex MountEscape();

    internal static void Reserve(string root)
    {
        if (ReadCapacity(root, out var capacity) != 0) throw new IOException("无法读取维护账本容量。");
        var free = capacity.Available * capacity.Fragment;
        var path = Path.Combine(root, "emergency.reserve");
        var descriptor = Open(path, 0, out var info);
        if (descriptor >= 0)
        {
            using var handle = new SafeFileHandle(descriptor, true);
            using var stream = new FileStream(handle, FileAccess.Read);
            Span<byte> header = stackalloc byte[ReserveHeader.Length];
            if (!info.Regular || info.Owner != 0 || info.Links != 1 || info.Size != ReserveLength
                || stream.ReadAtLeast(header, header.Length, false) != header.Length || !header.SequenceEqual(ReserveHeader))
                throw new GuardException("应急空间文件归属异常，保留并停止维护。");
            if (free < 8 * 1024 * 1024 && Inspect(path) is { } current && current.Same(info)) File.Delete(path);
            return;
        }
        if (descriptor != -2) throw new GuardException("无法安全读取应急空间文件。");
        if (free < 256 * 1024 * 1024) return;
        descriptor = Open(path, 2, out info);
        if (descriptor == -17) return;
        if (descriptor < 0) throw new IOException("无法创建维护应急空间文件。");
        try
        {
            using var handle = new SafeFileHandle(descriptor, true);
            using var stream = new FileStream(handle, FileAccess.Write);
            if (Allocate(handle, 0, ReserveLength) != 0)
            {
                var zeroes = new byte[64 * 1024];
                for (var offset = 0; offset < ReserveLength; offset += zeroes.Length) stream.Write(zeroes);
                stream.Position = 0;
            }
            stream.Write(ReserveHeader);
            stream.Flush(flushToDisk: true);
        }
        catch
        {
            if (Inspect(path) is { } current && current.Same(info)) File.Delete(path);
            throw;
        }
    }

    internal static void ProtectSocket(string path)
    {
        if (!OperatingSystem.IsLinux()) throw new PlatformNotSupportedException();
        File.SetUnixFileMode(path, (UnixFileMode)PrivateFile);
    }
}

internal sealed record DiskSample(string Path, long TotalBytes, long AvailableBytes, double UsedPercent, double? InodeUsedPercent, bool ReadOnly);
