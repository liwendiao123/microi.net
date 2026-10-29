// 原生复制使用版本锁定 Range 与签名私有暂存回执续传，避免预算到期后重复 OSS 全量读取。
// 本规划器不做存储操作；最终发布与匿名校验仍受运行时 64 MiB 单对象上限约束。
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;

namespace Microi.net
{
    internal sealed class PublicResourceChunkRange
    {
        internal int Index { get; set; }
        internal long Offset { get; set; }
        internal long Length { get; set; }
        internal string PrivateStagingKey { get; set; }
    }
    internal sealed class NativePublicResourceChunkReceipt
    {
        internal int Index { get; set; }
        internal long Offset { get; set; }
        internal long Length { get; set; }
        internal string SourceVersion { get; set; }
        internal string TargetConfigHash { get; set; }
        internal string PrivateStagingKey { get; set; }
        internal string SourceChunkSha256 { get; set; }
        internal string TargetReadbackSha256 { get; set; }
        internal bool SignatureVerified { get; set; }
        internal bool PrivateStagingReadbackVerified { get; set; }
    }
    internal sealed class PublicResourceChunkPlan
    {
        internal long RemainingSourceBytes { get; set; }
        internal bool ReadyForPrivateAssembly { get; set; }
        internal bool ReadyForPublicRouting { get; set; } = false;
        internal IReadOnlyList<PublicResourceChunkRange> AllRanges { get; set; }
        internal IReadOnlyList<PublicResourceChunkRange> PendingRanges { get; set; }
    }

    internal static class PublicResourceChunkPlanner
    {
        internal static PublicResourceChunkPlan Resume(string objectKey, string sourceVersion, long size,
            string targetConfigHash, string runId, int chunkBytes, IReadOnlyCollection<NativePublicResourceChunkReceipt> receipts)
        {
            void Require(bool condition, string code) { if (!condition) throw new ResourcePolicyException(code); }
            bool Hash(string value) => Regex.IsMatch(value ?? "", "\\A[a-f0-9]{64}\\z");
            GenericPublicResourcePlanner.ObjectKey(objectKey);
            Require(size > 0 && size <= GenericPublicResourcePlanner.MaxSafeBytes && !string.IsNullOrWhiteSpace(sourceVersion)
                && sourceVersion.Length <= 256 && !sourceVersion.Any(char.IsControl), "InvalidChunkSourceIdentity");
            Require(Hash(targetConfigHash) && Regex.IsMatch(runId ?? "", "\\A[a-f0-9]{32}\\z"), "InvalidChunkTargetIdentity");
            Require(chunkBytes >= 1024 * 1024 && chunkBytes <= 64 * 1024 * 1024, "InvalidChunkSize");
            var count = 1 + (size - 1) / chunkBytes;
            Require(count <= 100000, "ChunkCountBudgetExceeded");
            var ranges = new List<PublicResourceChunkRange>();
            var identity = GenericPublicResourcePlanner.Digest(objectKey + "\n" + sourceVersion + "\n" + size.ToString(CultureInfo.InvariantCulture));
            var prefix = "_microi-hotspot/private-staging/v3/" + targetConfigHash + "/" + identity + "/" + runId + "/";
            for (var index = 0; index < count; index++)
            {
                var offset = (long)index * chunkBytes;
                ranges.Add(new PublicResourceChunkRange { Index = index, Offset = offset, Length = Math.Min(chunkBytes, size - offset),
                    PrivateStagingKey = prefix + index.ToString("D8", CultureInfo.InvariantCulture) });
            }
            var completed = new HashSet<int>();
            foreach (var receipt in receipts ?? Array.Empty<NativePublicResourceChunkReceipt>())
            {
                Require(receipt != null && receipt.Index >= 0 && receipt.Index < count && completed.Add(receipt.Index), "AmbiguousChunkReceipt");
                var expected = ranges[receipt.Index];
                Require(receipt.SignatureVerified && receipt.PrivateStagingReadbackVerified
                    && receipt.SourceVersion == sourceVersion && receipt.TargetConfigHash == targetConfigHash
                    && receipt.Offset == expected.Offset && receipt.Length == expected.Length
                    && receipt.PrivateStagingKey == expected.PrivateStagingKey && Hash(receipt.SourceChunkSha256)
                    && receipt.SourceChunkSha256 == receipt.TargetReadbackSha256, "UnverifiedOrMismatchedChunkReceipt");
            }
            var pending = ranges.Where(range => !completed.Contains(range.Index)).ToArray();
            return new PublicResourceChunkPlan { AllRanges = ranges.AsReadOnly(), PendingRanges = pending,
                RemainingSourceBytes = pending.Sum(range => range.Length), ReadyForPrivateAssembly = pending.Length == 0 };
        }
    }
}
