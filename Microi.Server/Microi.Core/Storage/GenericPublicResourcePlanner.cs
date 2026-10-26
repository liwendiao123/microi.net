// 原生运行时共用的纯决策边界：只处理已验证事实，不做网络、注册或 V8 暴露。
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Microi.net
{
    internal sealed class ResourcePolicyException : Exception
    {
        internal ResourcePolicyException(string code) : base(code) { }
    }

    // A native provider/committed-release adapter creates these after checking the
    // current public authority. Never deserialize these models from MCP/V8 input.
    internal sealed class NativePublicResource
    {
        internal string OwnerTenant { get; set; }
        internal string StorageBindingHash { get; set; }
        internal string ObjectKey { get; set; }
        internal string SourceVersion { get; set; }
        internal string Sha256 { get; set; }
        internal long Size { get; set; }
        internal string ContentType { get; set; }
        internal bool CurrentPublicAuthorityVerified { get; set; }
        internal bool DependenciesComplete { get; set; }
        internal bool RequiresByteRange { get; set; }
        internal IReadOnlyCollection<string> DependencyKeys { get; set; } = Array.Empty<string>();
    }

    internal sealed class PublicResourceCopyPlan
    {
        internal string OwnerTenant { get; set; }
        internal string StorageBindingHash { get; set; }
        internal string EntryKey { get; set; }
        internal string ResourceId { get; set; }
        internal string SourceRevision { get; set; }
        internal long TotalBytes { get; set; }
        internal IReadOnlyList<NativePublicResource> Assets { get; set; }
    }

    internal enum ResourceMeteringPlane { CdnResponse, DirectOssSdkResponse, AllOssEgress }
    internal sealed class ResourceTrafficRow
    {
        internal string ObjectKey { get; set; }
        internal long Bytes { get; set; }
    }
    internal sealed class NativeResourceTrafficBatch
    {
        // Scope is a native dataset identity (for example CDN domain + report ID).
        // A new collection of the same scope replaces the older snapshot.
        internal string Scope { get; set; }
        internal string StorageBindingHash { get; set; }
        internal ResourceMeteringPlane Plane { get; set; }
        internal DateTimeOffset WindowStart { get; set; }
        internal DateTimeOffset WindowEnd { get; set; }
        internal DateTimeOffset CollectedAt { get; set; }
        internal bool IsMigrationTraffic { get; set; }
        internal IReadOnlyList<ResourceTrafficRow> Rows { get; set; } = Array.Empty<ResourceTrafficRow>();
    }
    internal sealed class ResourceTrafficDecision
    {
        internal string ResourceId { get; set; }
        internal string SourceRevision { get; set; }
        internal DateTimeOffset WindowStart { get; set; }
        internal DateTimeOffset WindowEnd { get; set; }
        internal long? ConfirmedBytesLowerBound { get; set; }
        internal bool ThresholdConfirmed { get; set; }
        internal bool AllDeliveryCoverageClaimed { get; set; } = false;
        internal string State { get; set; }
        internal IReadOnlyList<string> UnknownKeys { get; set; }
        internal IReadOnlyList<string> RejectedScopes { get; set; }
    }

    // Construct only after validating the native signed copy receipt. A table's
    // Ready string or a client-provided hash is not a NativeReplicaVerification.
    internal sealed class NativeReplicaVerification
    {
        internal string ObjectKey { get; set; }
        internal string SourceVersion { get; set; }
        internal string TargetKey { get; set; }
        internal string TargetConfigHash { get; set; }
        internal string Sha256 { get; set; }
        internal long Size { get; set; }
        internal string ContentType { get; set; }
        internal bool SignedReceiptVerified { get; set; }
        internal bool StrictTls { get; set; }
        internal bool AnonymousReadVerified { get; set; }
        internal bool CorsVerified { get; set; }
        internal bool ByteRangeVerified { get; set; }
        internal DateTimeOffset VerifiedAt { get; set; }
        internal DateTimeOffset HealthCheckedAt { get; set; }
        internal DateTimeOffset HealthExpiresAt { get; set; }
    }
    internal sealed class PublicResourceActivationDecision
    {
        internal bool UseBackup { get; set; }
        internal string Reason { get; set; }
        internal DateTimeOffset ExpiresAt { get; set; }
        internal IReadOnlyDictionary<string, string> Routes { get; set; } = new Dictionary<string, string>();
    }

    internal static class GenericPublicResourcePlanner
    {
        internal const long GiB = 1073741824;
        internal const long MaxSafeBytes = 9007199254740991;
        internal const string Prefix = "_microi-hotspot/public/v3/";
        private static readonly UTF8Encoding StrictUtf8 = new UTF8Encoding(false, true);
        private static bool Hash(string value) => Regex.IsMatch(value ?? "", "\\A[a-f0-9]{64}\\z");
        private static void Require(bool value, string code) { if (!value) throw new ResourcePolicyException(code); }
        internal static string Digest(string value)
        {
            using var sha = SHA256.Create();
            return BitConverter.ToString(sha.ComputeHash(StrictUtf8.GetBytes(value))).Replace("-", "").ToLowerInvariant();
        }

        internal static string ObjectKey(string value)
        {
            Require(!string.IsNullOrWhiteSpace(value) && value.Length <= 1000, "InvalidObjectKey");
            Require(!value.Any(char.IsControl) && value.IndexOfAny(new[] { '\\', '%', '?', '#', ':' }) < 0,
                "InvalidObjectKey");
            try { StrictUtf8.GetBytes(value); } catch { throw new ResourcePolicyException("InvalidObjectKeyUnicode"); }
            foreach (var part in value.Split('/'))
                Require(part.Length > 0 && part != "." && part != ".."
                    && !Regex.IsMatch(part, "\\A(?:\\.git|\\.env|private|private-source|privatesource|source|_origin)\\z", RegexOptions.IgnoreCase),
                    "ForbiddenObjectNamespace");
            Require(!value.EndsWith(".map", StringComparison.OrdinalIgnoreCase), "SourceMapNotPublicResource");
            return value;
        }

        private static string DecodeUrlSegment(string value)
        {
            Require(!Regex.IsMatch(value, "%(?![0-9a-fA-F]{2})"), "InvalidUrlEncoding");
            var decoded = Uri.UnescapeDataString(value);
            Require(decoded.IndexOfAny(new[] { '/', '\\', '%', '?', '#', ':' }) < 0
                && !decoded.Any(char.IsControl), "EncodedPathSeparatorOrControl");
            if (value.Contains('%')) Require(decoded != "." && decoded != "..", "EncodedPathTraversal");
            try { StrictUtf8.GetBytes(decoded); } catch { throw new ResourcePolicyException("InvalidUrlEncoding"); }
            return decoded;
        }

        // The origin and prefix are obtained from a native mapping to one configured
        // public bucket. This function never follows or fetches the supplied URL.
        internal static string MapReportUrl(string value, string allowedOrigin, string bucketPathPrefix = "")
        {
            Require(value != null && value.Length <= 4096 && value.IndexOfAny(new[] { '\\', '?', '#', '@' }) < 0
                && !value.Any(char.IsControl), "ReportUrlNotPlainPublicUrl");
            Require(Uri.TryCreate(allowedOrigin, UriKind.Absolute, out var origin) && origin.Scheme == "https"
                && origin.AbsolutePath == "/" && origin.Query.Length == 0 && origin.Fragment.Length == 0
                && origin.UserInfo.Length == 0 && origin.HostNameType == UriHostNameType.Dns, "InvalidTrustedOrigin");
            Require(Uri.TryCreate(value, UriKind.Absolute, out var uri) && uri.Scheme == "https"
                && uri.GetLeftPart(UriPartial.Authority) == origin.GetLeftPart(UriPartial.Authority), "UnexpectedReportOrigin");
            var offset = value.IndexOf('/', value.IndexOf("://", StringComparison.Ordinal) + 3);
            Require(offset >= 0, "MissingReportObjectKey");
            var raw = value.Substring(offset + 1);
            var key = ObjectKey(string.Join("/", raw.Split('/').Select(DecodeUrlSegment)));
            if (bucketPathPrefix.Length > 0)
            {
                var prefix = ObjectKey(bucketPathPrefix.TrimEnd('/')) + "/";
                Require(key.StartsWith(prefix, StringComparison.Ordinal), "UnexpectedBucketPathPrefix");
                key = ObjectKey(key.Substring(prefix.Length));
            }
            return key;
        }

        internal static string ResolveRelativeDependency(string ownerKey, string reference)
        {
            ObjectKey(ownerKey);
            Require(!string.IsNullOrWhiteSpace(reference) && reference.Length <= 1000
                && reference.IndexOfAny(new[] { '\\', '?', '#', ':' }) < 0, "DependencyIsNotRelativeObject");
            Require(!reference.StartsWith("/", StringComparison.Ordinal), "RootAbsoluteDependencyRequiresRewrite");
            var parts = ownerKey.Split('/').ToList(); parts.RemoveAt(parts.Count - 1);
            foreach (var raw in reference.Split('/'))
            {
                var part = DecodeUrlSegment(raw);
                Require(part.Length > 0, "InvalidDependencySegment");
                if (part == ".") continue;
                if (part == "..")
                {
                    Require(parts.Count > 0, "DependencyEscapesBucket");
                    parts.RemoveAt(parts.Count - 1);
                }
                else parts.Add(part);
            }
            return ObjectKey(string.Join("/", parts));
        }

        internal static PublicResourceCopyPlan BuildCopyPlan(string owner, string bindingHash, string entryKey,
            IReadOnlyCollection<NativePublicResource> catalog, int maxObjects, long maxBytes)
        {
            Require(Regex.IsMatch(owner ?? "", "\\A[a-zA-Z0-9_-]{1,64}\\z") && Hash(bindingHash), "InvalidStorageOwner");
            ObjectKey(entryKey);
            Require(maxObjects > 0 && maxObjects <= 10000 && maxBytes > 0 && maxBytes <= MaxSafeBytes, "InvalidCopyBudget");
            var index = new Dictionary<string, NativePublicResource>(StringComparer.Ordinal);
            foreach (var item in catalog)
            {
                Require(item != null, "InvalidCatalogRecord");
                ObjectKey(item.ObjectKey);
                Require(!index.ContainsKey(item.ObjectKey), "AmbiguousCatalogObject");
                index.Add(item.ObjectKey, item);
            }
            var visited = new HashSet<string>(StringComparer.Ordinal);
            var pending = new Queue<string>(); pending.Enqueue(entryKey);
            var assets = new List<NativePublicResource>(); long bytes = 0;
            while (pending.Count > 0)
            {
                var key = pending.Dequeue();
                if (!visited.Add(key)) continue;
                Require(index.TryGetValue(key, out var item), "DependencyMissingFromAuthoritativeCatalog");
                Require(item.CurrentPublicAuthorityVerified && item.DependenciesComplete, "CurrentPublicDependencyAuthorityRequired");
                Require(string.Equals(item.OwnerTenant, owner, StringComparison.OrdinalIgnoreCase)
                    && item.StorageBindingHash == bindingHash, "CrossStorageDependencyRejected");
                Require(Hash(item.Sha256) && !string.IsNullOrWhiteSpace(item.SourceVersion)
                    && item.SourceVersion.Length <= 256 && !item.SourceVersion.Any(char.IsControl)
                    && item.Size > 0 && item.Size <= MaxSafeBytes && DeliveryMimeMatchesKey(item.ObjectKey, item.ContentType), "InvalidNativeObjectSnapshot");
                Require(item.DependencyKeys != null && item.DependencyKeys.Count <= maxObjects, "DependencyCountExceeded");
                Require(assets.Count < maxObjects && bytes <= maxBytes - item.Size, "CopyBudgetExceeded");
                bytes += item.Size;
                // Copy a detached snapshot; mutable table/model objects cannot mutate a
                // frozen plan while the worker is copying or evaluating its receipt.
                var clone = new NativePublicResource { OwnerTenant = item.OwnerTenant, StorageBindingHash = item.StorageBindingHash,
                    ObjectKey = item.ObjectKey, SourceVersion = item.SourceVersion, Sha256 = item.Sha256, Size = item.Size,
                    ContentType = item.ContentType, CurrentPublicAuthorityVerified = true, DependenciesComplete = true,
                    RequiresByteRange = item.RequiresByteRange,
                    DependencyKeys = item.DependencyKeys.Select(ObjectKey).Distinct(StringComparer.Ordinal).OrderBy(x => x, StringComparer.Ordinal).ToArray() };
                assets.Add(clone);
                foreach (var dependency in clone.DependencyKeys) pending.Enqueue(dependency);
            }
            assets = assets.OrderBy(x => x.ObjectKey, StringComparer.Ordinal).ToList();
            using var buffer = new MemoryStream();
            using (var writer = new BinaryWriter(buffer, StrictUtf8, true))
            {
                writer.Write(owner.ToLowerInvariant()); writer.Write(bindingHash); writer.Write(entryKey);
                foreach (var asset in assets)
                {
                    writer.Write(asset.ObjectKey); writer.Write(asset.SourceVersion); writer.Write(asset.Sha256);
                    writer.Write(asset.Size); writer.Write(asset.ContentType); writer.Write(asset.RequiresByteRange);
                    writer.Write(asset.DependencyKeys.Count);
                    foreach (var dependency in asset.DependencyKeys) writer.Write(dependency);
                }
            }
            using var hasher = SHA256.Create();
            var revision = BitConverter.ToString(hasher.ComputeHash(buffer.ToArray())).Replace("-", "").ToLowerInvariant();
            return new PublicResourceCopyPlan { OwnerTenant = owner.ToLowerInvariant(), StorageBindingHash = bindingHash,
                EntryKey = entryKey, ResourceId = Digest(owner.ToLowerInvariant() + "\n" + bindingHash + "\n" + entryKey),
                SourceRevision = revision, Assets = assets.AsReadOnly(), TotalBytes = bytes };
        }

        internal static bool CompleteDay(DateTimeOffset start, DateTimeOffset end, DateTimeOffset now) =>
            start.Offset == TimeSpan.Zero && end.Offset == TimeSpan.Zero && end - start == TimeSpan.FromDays(1)
            && start.AddHours(8).TimeOfDay == TimeSpan.Zero && end <= now && now - end <= TimeSpan.FromHours(48);

        internal static ResourceTrafficDecision EvaluateTraffic(PublicResourceCopyPlan plan,
            IReadOnlyCollection<NativeResourceTrafficBatch> batches, DateTimeOffset start, DateTimeOffset end,
            DateTimeOffset now, decimal thresholdGiB)
        {
            Require(CompleteDay(start, end, now), "CompleteFreshBeijingDayRequired");
            Require(thresholdGiB > 0 && thresholdGiB <= 1000000, "InvalidThreshold");
            var threshold = decimal.Ceiling(thresholdGiB * GiB);
            var rejected = new SortedSet<string>(StringComparer.Ordinal);
            var chosen = new Dictionary<string, NativeResourceTrafficBatch>(StringComparer.Ordinal);
            var ambiguous = new HashSet<string>(StringComparer.Ordinal);
            var invalidAt = new Dictionary<string, DateTimeOffset>(StringComparer.Ordinal);
            foreach (var batch in batches)
            {
                if (batch == null) { rejected.Add("InvalidBatch"); continue; }
                var id = batch.Plane + ":" + batch.Scope?.ToLowerInvariant();
                if (batch.IsMigrationTraffic) continue;
                if (!Regex.IsMatch(batch.Scope ?? "", "\\A[a-zA-Z0-9._:/-]{1,200}\\z")
                    || batch.StorageBindingHash != plan.StorageBindingHash || batch.WindowStart != start || batch.WindowEnd != end
                    || batch.CollectedAt < end || batch.CollectedAt > now || !Enum.IsDefined(typeof(ResourceMeteringPlane), batch.Plane))
                { rejected.Add("InvalidScopeOrWindow:" + id); continue; }
                try
                {
                    var keys = new HashSet<string>(StringComparer.Ordinal);
                    Require(batch.Rows != null && batch.Rows.Count <= 100000, "InvalidRows");
                    foreach (var row in batch.Rows)
                        Require(row != null && keys.Add(ObjectKey(row.ObjectKey)) && row.Bytes >= 0 && row.Bytes <= MaxSafeBytes,
                            "AmbiguousOrInvalidTrafficRow");
                }
                catch (ResourcePolicyException) {
                    rejected.Add("InvalidRows:" + id);
                    if (!invalidAt.TryGetValue(id, out var priorInvalid) || batch.CollectedAt > priorInvalid)
                        invalidAt[id] = batch.CollectedAt;
                    continue;
                }
                if (!chosen.TryGetValue(id, out var previous) || batch.CollectedAt > previous.CollectedAt)
                { chosen[id] = batch; ambiguous.Remove(id); }
                else if (batch.CollectedAt == previous.CollectedAt && TrafficFingerprint(batch) != TrafficFingerprint(previous))
                { ambiguous.Add(id); rejected.Add("ConflictingSameTimeSnapshot:" + id); }
            }
            var totals = new Dictionary<string, long[]>(StringComparer.Ordinal);
            foreach (var pair in chosen)
            {
                if (ambiguous.Contains(pair.Key)
                    || invalidAt.TryGetValue(pair.Key, out var latestInvalid) && latestInvalid >= pair.Value.CollectedAt) continue;
                foreach (var row in pair.Value.Rows)
                {
                    if (!totals.TryGetValue(row.ObjectKey, out var values)) totals[row.ObjectKey] = values = new long[3];
                    var plane = (int)pair.Value.Plane;
                    Require(values[plane] <= MaxSafeBytes - row.Bytes, "TrafficOverflow");
                    values[plane] += row.Bytes;
                }
            }
            long lower = 0; var observed = 0; var unknown = new List<string>();
            foreach (var asset in plan.Assets)
            {
                if (!totals.TryGetValue(asset.ObjectKey, out var values)) { unknown.Add(asset.ObjectKey); continue; }
                observed++;
                Require(values[0] <= MaxSafeBytes - values[1], "TrafficOverflow");
                // CDN responses and direct native OSS SDK responses are disjoint;
                // all-OSS egress may include CDN origin and SDK reads, so it must
                // not be added to both. Max preserves a conservative lower bound.
                var objectLower = Math.Max(values[0] + values[1], values[2]);
                Require(lower <= MaxSafeBytes - objectLower, "TrafficOverflow");
                lower += objectLower;
            }
            return new ResourceTrafficDecision { ResourceId = plan.ResourceId, SourceRevision = plan.SourceRevision,
                WindowStart = start, WindowEnd = end, ConfirmedBytesLowerBound = observed == 0 ? (long?)null : lower,
                ThresholdConfirmed = observed > 0 && lower >= threshold,
                State = observed == 0 ? "Unknown" : lower >= threshold ? "ThresholdConfirmed" : "ThresholdNotProven",
                UnknownKeys = unknown.AsReadOnly(), RejectedScopes = rejected.ToArray() };
        }

        private static string TrafficFingerprint(NativeResourceTrafficBatch batch) => Digest(string.Join("\n",
            batch.Rows.OrderBy(x => x.ObjectKey, StringComparer.Ordinal).Select(x => x.ObjectKey + "\t" + x.Bytes.ToString(CultureInfo.InvariantCulture))));

        internal static string TargetPrefix(PublicResourceCopyPlan plan, string runId)
        {
            Require(Regex.IsMatch(runId ?? "", "\\A[a-f0-9]{32}\\z"), "InvalidReplicaRunId");
            return Prefix + plan.OwnerTenant + "/" + plan.ResourceId + "/" + plan.SourceRevision + "/" + runId + "/";
        }

        internal static PublicResourceActivationDecision EvaluateActivation(PublicResourceCopyPlan plan,
            PublicResourceCopyPlan current, ResourceTrafficDecision traffic, bool verifiedPriorActivationForSameRevision,
            IReadOnlyCollection<NativeReplicaVerification> receipts, string expectedTargetConfigHash,
            string backupOrigin, string publicBucket, string runId, decimal currentThresholdGiB, DateTimeOffset now)
        {
            PublicResourceActivationDecision No(string reason) => new PublicResourceActivationDecision { Reason = reason };
            if (current == null || current.SourceRevision != plan.SourceRevision || current.ResourceId != plan.ResourceId)
                return No("SourceAuthorityOrRevisionChanged");
            if (currentThresholdGiB <= 0 || currentThresholdGiB > 1000000) return No("ThresholdMissingOrDisabled");
            if (!verifiedPriorActivationForSameRevision && (traffic?.ThresholdConfirmed != true
                || traffic.ResourceId != plan.ResourceId || traffic.SourceRevision != plan.SourceRevision
                || !CompleteDay(traffic.WindowStart, traffic.WindowEnd, now)
                || !traffic.ConfirmedBytesLowerBound.HasValue || traffic.ConfirmedBytesLowerBound > MaxSafeBytes
                || traffic.ConfirmedBytesLowerBound.Value < decimal.Ceiling(currentThresholdGiB * GiB))) return No("ThresholdEvidenceRequired");
            if (!Hash(expectedTargetConfigHash) || !Uri.TryCreate(backupOrigin, UriKind.Absolute, out var origin)
                || origin.Scheme != "https" || origin.HostNameType != UriHostNameType.Dns || origin.AbsolutePath != "/"
                || origin.UserInfo.Length > 0 || origin.Query.Length > 0 || origin.Fragment.Length > 0
                || !Regex.IsMatch(publicBucket ?? "", "\\A[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\\z") || publicBucket.Contains(".."))
                return No("InvalidBackupBinding");
            if (receipts == null || receipts.Count != plan.Assets.Count) return No("CompleteReplicaSetRequired");
            var index = new Dictionary<string, NativeReplicaVerification>(StringComparer.Ordinal);
            foreach (var receipt in receipts)
                if (receipt == null || receipt.ObjectKey == null || !index.TryAdd(receipt.ObjectKey, receipt)) return No("AmbiguousReplicaReceipt");
            var prefix = TargetPrefix(plan, runId); var urls = new Dictionary<string, string>(StringComparer.Ordinal);
            var expiry = now.AddMinutes(5);
            foreach (var asset in plan.Assets)
            {
                if (!index.TryGetValue(asset.ObjectKey, out var proof) || !proof.SignedReceiptVerified
                    || proof.SourceVersion != asset.SourceVersion || proof.TargetConfigHash != expectedTargetConfigHash
                    || proof.TargetKey != prefix + asset.ObjectKey || proof.Sha256 != asset.Sha256 || proof.Size != asset.Size)
                    return No("VerifiedReplicaMismatch");
                if (!proof.StrictTls || !proof.AnonymousReadVerified || !proof.CorsVerified
                    || asset.RequiresByteRange && !proof.ByteRangeVerified || !MimeMatches(asset.ContentType, proof.ContentType))
                    return No("ReplicaDeliveryCheckFailed");
                if (proof.VerifiedAt > now || proof.VerifiedAt < now.AddDays(-1) || proof.HealthCheckedAt < proof.VerifiedAt
                    || proof.HealthCheckedAt > now || proof.HealthExpiresAt <= now
                    || proof.HealthExpiresAt > proof.HealthCheckedAt.AddMinutes(5)) return No("ReplicaHealthExpiredOrInvalid");
                if (proof.HealthExpiresAt < expiry) expiry = proof.HealthExpiresAt;
                urls[asset.ObjectKey] = origin.GetLeftPart(UriPartial.Authority) + "/" + publicBucket + "/"
                    + string.Join("/", (prefix + asset.ObjectKey).Split('/').Select(Uri.EscapeDataString));
            }
            return new PublicResourceActivationDecision { UseBackup = true, Reason = "VerifiedCompleteDependencyGroup",
                ExpiresAt = expiry, Routes = urls };
        }
        private static bool ValidMime(string value) => Regex.IsMatch(value ?? "", "\\A[a-zA-Z0-9!#$&^_.+-]+/[a-zA-Z0-9!#$&^_.+-]+(?:;[ a-zA-Z0-9=._-]+)?\\z");
        // Use the same desired delivery type selected by the native copy worker;
        // an old source object's application/octet-stream metadata must not make
        // a browser module or model Ready with a broken target response type.
        private static bool DeliveryMimeMatchesKey(string key, string mime)
        {
            if (!ValidMime(mime)) return false;
            var extension = Path.GetExtension(key).ToLowerInvariant();
            var expected = extension == ".js" || extension == ".mjs" ? "text/javascript"
                : extension == ".css" ? "text/css" : extension == ".wasm" ? "application/wasm"
                : extension == ".gltf" ? "model/gltf+json" : extension == ".glb" ? "model/gltf-binary"
                : extension == ".png" ? "image/png" : extension == ".jpg" || extension == ".jpeg" ? "image/jpeg"
                : extension == ".webp" ? "image/webp" : extension == ".mp4" ? "video/mp4"
                : extension == ".webm" ? "video/webm" : null;
            return expected == null || MimeMatches(expected, mime);
        }
        private static bool MimeMatches(string expected, string actual)
        {
            if (!ValidMime(expected) || !ValidMime(actual)) return false;
            string Normalize(string text)
            {
                var result = text.Split(';')[0].ToLowerInvariant();
                return result == "application/javascript" ? "text/javascript" : result;
            }
            return Normalize(expected) == Normalize(actual);
        }
    }
}
