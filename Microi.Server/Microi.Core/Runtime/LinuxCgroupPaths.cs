#nullable enable
using System;
using System.Linq;

namespace Microi.net
{
    /// <summary>按公开内核 proc/mountinfo 协议独立解析遥测可见路径，不接受租户路径或读取闭源内存保护实现。</summary>
    internal static class LinuxCgroupPaths
    {
        internal sealed class Location
        {
            internal string Root = "";
            internal string Leaf = "";
            internal bool V2;
        }

        /// <summary>分别定位 controller；v1 的 cpu、cpuacct、memory、cpuset 可以拥有不同的挂载和成员路径。</summary>
        internal static bool TryFind(string membership, string mounts, string controller, out Location location)
        {
            location = new Location();
            var lines = (membership ?? "").Split('\n').Take(128).ToArray();
            var member = lines.FirstOrDefault(line => line.StartsWith("0::", StringComparison.Ordinal));
            var v1 = lines.Select(line => line.Split(':')).FirstOrDefault(parts => parts.Length == 3 && parts[1].Split(',').Contains(controller));
            // hybrid 宿主可能同时具有空的 unified hierarchy；明确属于 v1 的 controller 不能误读 v2 根。
            var v2 = v1 == null && member != null;
            var path = v2 ? member!.Substring(3).Trim() : v1?.Last().Trim();
            var type = v2 ? "cgroup2" : "cgroup";
            if (path == null || !SafeAbsolute(path)) return false;
            string? mountPoint = null;
            string[] filesystemRoot = Array.Empty<string>();
            foreach (var line in (mounts ?? "").Split('\n').Take(256))
            {
                var split = line.IndexOf(" - " + type + " ", StringComparison.Ordinal);
                if (split < 0) continue;
                var before = line.Substring(0, split).Split(' ');
                var after = line.Substring(split + 3).Split(' ');
                if (before.Length < 5 || after.Length < 3 || (!v2 && !after.Skip(2).SelectMany(x => x.Split(',')).Contains(controller))) continue;
                // 来源只能是内核 mountinfo 的绝对挂载点；不尝试解释未知转义或穿越片段。
                if (!SafeAbsolute(before[3]) || !SafeAbsolute(before[4])) continue;
                mountPoint = before[4];
                filesystemRoot = before[3].Split(new[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
                break;
            }
            // mountinfo 第4列描述文件系统内的挂载根，第5列是namespace内挂载点。
            // 使用路径段比较，避免 /pool 和 /pool-other 的字符串前缀误配；没有匹配挂载不能猜目录。
            if (mountPoint == null) return false;
            var memberParts = path.Split(new[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
            var skip = 0;
            if (memberParts.Length != 0 && filesystemRoot.Length != 0)
            {
                if (filesystemRoot.Length > memberParts.Length) return false;
                for (var index = 0; index < filesystemRoot.Length; index++)
                    if (!string.Equals(filesystemRoot[index], memberParts[index], StringComparison.Ordinal)) return false;
                skip = filesystemRoot.Length;
            }
            // membership 为 / 表示当前cgroup namespace根；不再把宿主路径重复附加到挂载点。
            var components = new[] { mountPoint.TrimEnd('/') }.Concat(memberParts.Skip(skip));
            var resolved = string.Join("/", components);
            location = new Location { Root = mountPoint, Leaf = resolved.Length == 0 ? "/" : resolved, V2 = v2 };
            return true;
        }

        private static bool SafeAbsolute(string value) => value.StartsWith("/", StringComparison.Ordinal)
            && !value.Any(char.IsControl) && !value.Contains('\\') && !value.Split('/').Any(part => part == "." || part == "..");
    }
}
