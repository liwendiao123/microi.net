using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

// Exercises the actual Core decision boundaries, not a test copy of the algorithm.
// Native descriptors/receipts below are test fixtures, not client authorization inputs.
public sealed class GenericPublicResourcePlannerTests
{
    private const long GiB = 1073741824;
    private const int ChunkBytes = 8 * 1024 * 1024;
    private static readonly string Binding = new('b', 64);
    private static readonly string Hash = new('a', 64);
    private static readonly string Target = new('c', 64);
    private static readonly string Run = new('d', 32);
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-10-26T02:00:00Z");
    private static readonly DateTimeOffset Start = DateTimeOffset.Parse("2026-10-24T16:00:00Z");
    private static readonly DateTimeOffset End = Start.AddDays(1);
    private const string Entry = "tenant/app/main.js";
    private const string GltfJson = "{\"asset\":{\"version\":\"2.0\"},\"buffers\":[{\"uri\":\"mesh.bin\",\"byteLength\":4}],\"images\":[{\"uri\":\"../shared/texture.png\"},{\"uri\":\"data:image/png;base64,AAAA\"}]}";

    private static NativePublicResource Asset(string key, params string[] dependencies) => new()
    {
        OwnerTenant = "iTdos", StorageBindingHash = Binding, ObjectKey = key, SourceVersion = "etag:" + key,
        Sha256 = Hash, Size = 50, ContentType = key.EndsWith(".js", StringComparison.Ordinal) ? "text/javascript"
            : key.EndsWith(".gltf", StringComparison.Ordinal) ? "model/gltf+json"
            : key.EndsWith(".png", StringComparison.Ordinal) ? "image/png" : "application/octet-stream",
        CurrentPublicAuthorityVerified = true, DependenciesComplete = true, DependencyKeys = dependencies
    };

    private static NativePublicResource[] Catalog() => new[]
    {
        Asset(Entry, "tenant/app/model.gltf", "tenant/app/chunk.js"),
        Asset("tenant/app/chunk.js", Entry),
        Asset("tenant/app/model.gltf", "tenant/app/mesh.bin", "tenant/shared/texture.png"),
        Asset("tenant/app/mesh.bin"), Asset("tenant/shared/texture.png")
    };

    private static PublicResourceCopyPlan Plan(NativePublicResource[]? catalog = null)
        => GenericPublicResourcePlanner.BuildCopyPlan("iTdos", Binding, Entry, catalog ?? Catalog(), 128, 256 * 1024 * 1024);

    private static NativeResourceTrafficBatch Batch(long bytes, string scope = "file.example/report", int ageMinutes = 0,
        ResourceMeteringPlane plane = ResourceMeteringPlane.CdnResponse) => new()
    {
        Scope = scope, StorageBindingHash = Binding, Plane = plane, WindowStart = Start, WindowEnd = End,
        CollectedAt = Now.AddMinutes(-ageMinutes), Rows = new[] { new ResourceTrafficRow { ObjectKey = Entry, Bytes = bytes } }
    };

    private static ResourceTrafficDecision Traffic(params NativeResourceTrafficBatch[] batches)
        => GenericPublicResourcePlanner.EvaluateTraffic(Plan(), batches, Start, End, Now, 1m);

    private static NativeReplicaVerification[] Receipts(PublicResourceCopyPlan? plan = null)
    {
        plan ??= Plan();
        return plan.Assets.Select(asset => new NativeReplicaVerification
        {
            ObjectKey = asset.ObjectKey, SourceVersion = asset.SourceVersion, Sha256 = asset.Sha256, Size = asset.Size,
            ContentType = asset.ContentType, TargetConfigHash = Target,
            TargetKey = GenericPublicResourcePlanner.TargetPrefix(plan, Run) + asset.ObjectKey,
            SignedReceiptVerified = true, StrictTls = true, AnonymousReadVerified = true, CorsVerified = true,
            ByteRangeVerified = true, VerifiedAt = Now.AddMinutes(-1), HealthCheckedAt = Now, HealthExpiresAt = Now.AddMinutes(3)
        }).ToArray();
    }

    private static PublicResourceActivationDecision Activate(NativeReplicaVerification[]? receipts = null,
        PublicResourceCopyPlan? current = null, ResourceTrafficDecision? traffic = null, bool retained = false, decimal threshold = 1m)
        => GenericPublicResourcePlanner.EvaluateActivation(Plan(), current ?? Plan(), traffic ?? Traffic(Batch(GiB)),
            retained, receipts ?? Receipts(), Target, "https://nas.example:1120", "public-bucket", Run, threshold, Now);

    private static PublicResourceChunkPlan Chunks(IReadOnlyCollection<NativePublicResourceChunkReceipt>? receipts = null)
        => PublicResourceChunkPlanner.Resume("tenant/video.mp4", "version-1", ChunkBytes * 2L + 7, Target, Run, ChunkBytes, receipts!);

    private static NativePublicResourceChunkReceipt ChunkReceipt(PublicResourceChunkRange range) => new()
    {
        Index = range.Index, Offset = range.Offset, Length = range.Length, SourceVersion = "version-1",
        TargetConfigHash = Target, PrivateStagingKey = range.PrivateStagingKey, SourceChunkSha256 = Hash,
        TargetReadbackSha256 = Hash, SignatureVerified = true, PrivateStagingReadbackVerified = true
    };

    private static void Reject(string code, Action action)
        => Assert.Equal(code, Assert.Throws<ResourcePolicyException>(action).Message);

    [Fact]
    public void OneBinaryGiBQualifiesButShortAndMissingObservationsDoNot()
    {
        Assert.True(Traffic(Batch(GiB)).ThresholdConfirmed);
        Assert.False(Traffic(Batch(GiB - 1)).ThresholdConfirmed);
        Assert.Equal("ThresholdNotProven", Traffic(Batch(GiB - 1)).State);
        Assert.Null(Traffic().ConfirmedBytesLowerBound);
        Assert.Equal("Unknown", Traffic().State);
        Assert.False(Traffic(Batch(GiB)).AllDeliveryCoverageClaimed);
    }

    [Fact]
    public void OnlyFinishedFreshBeijingCalendarDaysAreAccepted()
    {
        Assert.True(GenericPublicResourcePlanner.CompleteDay(Start, End, Now));
        Assert.False(GenericPublicResourcePlanner.CompleteDay(Start, End, End.AddSeconds(-1)));
        Reject("CompleteFreshBeijingDayRequired", () => GenericPublicResourcePlanner.EvaluateTraffic(Plan(),
            Array.Empty<NativeResourceTrafficBatch>(), Start.AddHours(8), End.AddHours(8), Now, 1m));
        Reject("CompleteFreshBeijingDayRequired", () => GenericPublicResourcePlanner.EvaluateTraffic(Plan(),
            Array.Empty<NativeResourceTrafficBatch>(), Start, End, Now.AddDays(3), 1m));
    }

    [Fact]
    public void RepeatedCollectionReplacesSameScopeInsteadOfDoubleCounting()
    {
        Assert.Equal(700000000L, Traffic(Batch(600000000, ageMinutes: 10), Batch(700000000)).ConfirmedBytesLowerBound);
        Assert.Equal(GiB, Traffic(Batch(GiB), Batch(GiB)).ConfirmedBytesLowerBound);
        Assert.Equal(GiB, Traffic(Batch(GiB, "file/report"), Batch(GiB, "FILE/REPORT")).ConfirmedBytesLowerBound);
        Assert.Equal("Unknown", Traffic(Batch(GiB, ageMinutes: 10), Batch(-1)).State);
    }

    [Fact]
    public void EqualTimeConflictingOrDuplicateRowsFailClosed()
    {
        Assert.Equal("Unknown", Traffic(Batch(GiB), Batch(GiB + 1)).State);
        var duplicate = Batch(GiB);
        duplicate.Rows = new[] { duplicate.Rows[0], duplicate.Rows[0] };
        Assert.Equal("Unknown", Traffic(duplicate).State);
    }

    [Fact]
    public void PartialWindowWrongStorageAndMigrationDoNotProveThreshold()
    {
        var partial = Batch(GiB); partial.WindowStart = Start.AddHours(1);
        var wrongStorage = Batch(GiB); wrongStorage.StorageBindingHash = Target;
        var migration = Batch(GiB); migration.IsMigrationTraffic = true;
        foreach (var rejected in new[] { partial, wrongStorage, migration })
        {
            Assert.Equal("Unknown", Traffic(rejected).State);
            Assert.Null(Traffic(rejected).ConfirmedBytesLowerBound);
        }
    }

    [Fact]
    public void OverlappingOriginTotalsAreNotAddedToCdnAndSdkAgain()
    {
        var result = Traffic(Batch(600000000), Batch(100000000, plane: ResourceMeteringPlane.DirectOssSdkResponse),
            Batch(900000000, plane: ResourceMeteringPlane.AllOssEgress));
        Assert.Equal(900000000L, result.ConfirmedBytesLowerBound);
        Assert.False(result.ThresholdConfirmed);
        Reject("TrafficOverflow", () => Traffic(Batch(GenericPublicResourcePlanner.MaxSafeBytes, "a"), Batch(1, "b")));
    }

    [Fact]
    public void ObjectKeysRejectPrivateNamespacesTraversalAndSourceMaps()
    {
        Assert.Equal("tenant/A.PNG", GenericPublicResourcePlanner.ObjectKey("tenant/A.PNG"));
        Reject("ForbiddenObjectNamespace", () => GenericPublicResourcePlanner.ObjectKey("tenant/private/a.png"));
        Reject("ForbiddenObjectNamespace", () => GenericPublicResourcePlanner.ObjectKey("tenant/../a.png"));
        Reject("SourceMapNotPublicResource", () => GenericPublicResourcePlanner.ObjectKey("tenant/main.js.map"));
    }

    [Fact]
    public void ReportUrlRequiresExactOriginPlainPublicPathAndSingleDecode()
    {
        Assert.Equal("tenant/图 片.png", GenericPublicResourcePlanner.MapReportUrl(
            "https://file.example/tenant/%E5%9B%BE%20%E7%89%87.png", "https://file.example"));
        Reject("ReportUrlNotPlainPublicUrl", () => GenericPublicResourcePlanner.MapReportUrl(
            "https://file.example/a.png?Signature=x", "https://file.example"));
        Reject("UnexpectedReportOrigin", () => GenericPublicResourcePlanner.MapReportUrl(
            "https://file.example.evil/a.png", "https://file.example"));
        Reject("EncodedPathTraversal", () => GenericPublicResourcePlanner.MapReportUrl(
            "https://file.example/tenant/%2e%2e/a.png", "https://file.example"));
        Reject("EncodedPathSeparatorOrControl", () => GenericPublicResourcePlanner.MapReportUrl(
            "https://file.example/tenant/%252e%252e/a.png", "https://file.example"));
    }

    [Fact]
    public void RelativeDependenciesPreserveSiblingsButRejectExternalAndEscapingPaths()
    {
        Assert.Equal("tenant/shared/a.png", GenericPublicResourcePlanner.ResolveRelativeDependency("tenant/app/a.gltf", "../shared/a.png"));
        Reject("DependencyEscapesBucket", () => GenericPublicResourcePlanner.ResolveRelativeDependency("a.gltf", "../a.png"));
        Reject("RootAbsoluteDependencyRequiresRewrite", () => GenericPublicResourcePlanner.ResolveRelativeDependency("tenant/a.gltf", "/a.png"));
        Reject("DependencyIsNotRelativeObject", () => GenericPublicResourcePlanner.ResolveRelativeDependency("tenant/a.gltf", "https://other.example/a.png"));
    }

    [Fact]
    public void ClosureDeduplicatesCyclesAndDetachesFromMutableCatalog()
    {
        var catalog = Catalog(); var plan = Plan(catalog);
        Assert.Equal(5, plan.Assets.Count);
        Assert.Equal(250L, plan.TotalBytes);
        Assert.Equal(plan.SourceRevision, Plan(catalog.Reverse().ToArray()).SourceRevision);
        catalog[0].Sha256 = Target;
        Assert.Equal(Hash, plan.Assets.Single(x => x.ObjectKey == Entry).Sha256);
    }

    [Fact]
    public void MissingPrivateIncompleteAndCrossStorageDependenciesBlockWholeGroup()
    {
        Reject("DependencyMissingFromAuthoritativeCatalog", () => Plan(Catalog().Take(4).ToArray()));
        var privateAsset = Catalog(); privateAsset[4].CurrentPublicAuthorityVerified = false;
        Reject("CurrentPublicDependencyAuthorityRequired", () => Plan(privateAsset));
        var incomplete = Catalog(); incomplete[0].DependenciesComplete = false;
        Reject("CurrentPublicDependencyAuthorityRequired", () => Plan(incomplete));
        var foreign = Catalog(); foreign[4].StorageBindingHash = Target;
        Reject("CrossStorageDependencyRejected", () => Plan(foreign));
    }

    [Fact]
    public void ObjectCountAndByteBudgetsRejectRatherThanTruncateClosure()
    {
        Reject("CopyBudgetExceeded", () => GenericPublicResourcePlanner.BuildCopyPlan("itdos", Binding, Entry, Catalog(), 4, 10000));
        Reject("CopyBudgetExceeded", () => GenericPublicResourcePlanner.BuildCopyPlan("itdos", Binding, Entry, Catalog(), 128, 249));
        Reject("AmbiguousCatalogObject", () => Plan(Catalog().Concat(new[] { Catalog()[0] }).ToArray()));
    }

    [Fact]
    public void GltfFindsExternalBuffersAndTexturesWithoutCopyingEmbeddedData()
        => Assert.Equal(new[] { "tenant/app/mesh.bin", "tenant/shared/texture.png" },
            GenericPublicResourceDependencies.Gltf("tenant/app/model.gltf", Encoding.UTF8.GetBytes(GltfJson)));

    [Fact]
    public void GltfUnknownExtensionsDuplicateKeysAndExternalUrlsAreRejected()
    {
        Reject("GltfExtensionDependencyUnsupported", () => GenericPublicResourceDependencies.Gltf("tenant/a.gltf",
            Encoding.UTF8.GetBytes("{\"asset\":{\"version\":\"2.0\"},\"extensionsUsed\":[\"EXT_unknown\"]}")));
        Reject("InvalidDependencyManifest", () => GenericPublicResourceDependencies.Gltf("tenant/a.gltf",
            Encoding.UTF8.GetBytes("{\"asset\":{\"version\":\"2.0\"},\"images\":[],\"images\":[]}")));
        Reject("DependencyIsNotRelativeObject", () => GenericPublicResourceDependencies.Gltf("tenant/app/a.gltf",
            Encoding.UTF8.GetBytes(GltfJson.Replace("../shared/texture.png", "https://other.example/a.png"))));
    }

    [Fact]
    public void GlbIsInspectedForExternalDependenciesAndTruncation()
    {
        var bytes = Glb(GltfJson);
        using var valid = new MemoryStream(bytes);
        Assert.Equal(2, GenericPublicResourceDependencies.Glb("tenant/app/a.glb", valid, bytes.Length).Count);
        var truncated = bytes.Take(bytes.Length - 1).ToArray();
        using var broken = new MemoryStream(truncated);
        Reject("InvalidGlbHeader", () => GenericPublicResourceDependencies.Glb("tenant/app/a.glb", broken, truncated.Length));
    }

    [Fact]
    public void TrustedBuildManifestClosesStaticDynamicCssAndImageDependencies()
    {
        const string manifest = "{\"entry\":{\"file\":\"assets/main.js\",\"imports\":[\"chunk\"],\"dynamicImports\":[\"lazy\"],\"css\":[\"assets/main.css\"],\"assets\":[\"assets/a.png\"]},\"chunk\":{\"file\":\"assets/chunk.js\",\"imports\":[\"entry\"]},\"lazy\":{\"file\":\"assets/lazy.js\"}}";
        Assert.Equal(5, GenericPublicResourceDependencies.ViteManifest("tenant/build", Encoding.UTF8.GetBytes(manifest), "entry").Count);
        Reject("BuildManifestImportMissing", () => GenericPublicResourceDependencies.ViteManifest("tenant/build",
            Encoding.UTF8.GetBytes(manifest.Replace("\"chunk\":{", "\"other\":{")), "entry"));
        Reject("InvalidObjectKey", () => GenericPublicResourceDependencies.ViteManifest("tenant/build",
            Encoding.UTF8.GetBytes(manifest.Replace("assets/main.js", "https://other.example/a.js")), "entry"));
    }

    [Fact]
    public void VerifiedEightMiBChunksResumeOnlyTheRemainingTail()
    {
        var original = Chunks();
        Assert.Equal(3, original.AllRanges.Count);
        Assert.Equal(ChunkBytes * 2L, original.AllRanges[2].Offset);
        var resumed = Chunks(original.AllRanges.Take(2).Select(ChunkReceipt).ToArray());
        var pending = Assert.Single(resumed.PendingRanges);
        Assert.Equal(2, pending.Index);
        Assert.Equal(7L, resumed.RemainingSourceBytes);
        Assert.All(original.AllRanges, range => Assert.StartsWith("_microi-hotspot/private-staging/v3/", range.PrivateStagingKey));
    }

    [Fact]
    public void AllChunksAllowPrivateAssemblyButNeverDirectPublicRouting()
    {
        var resumed = Chunks(Chunks().AllRanges.Select(ChunkReceipt).ToArray());
        Assert.True(resumed.ReadyForPrivateAssembly);
        Assert.False(resumed.ReadyForPublicRouting);
        Assert.Equal(0L, resumed.RemainingSourceBytes);
    }

    [Fact]
    public void UnsignedOrWrongSourceTargetAndHashChunksCannotSkipDownloads()
    {
        Action<NativePublicResourceChunkReceipt>[] mutations =
        {
            x => x.SignatureVerified = false, x => x.PrivateStagingReadbackVerified = false,
            x => x.SourceVersion = "version-2", x => x.TargetConfigHash = Binding,
            x => x.TargetReadbackSha256 = Target, x => x.PrivateStagingKey += "-wrong"
        };
        foreach (var mutate in mutations)
        {
            var receipt = ChunkReceipt(Chunks().AllRanges[0]); mutate(receipt);
            Reject("UnverifiedOrMismatchedChunkReceipt", () => Chunks(new[] { receipt }));
        }
    }

    [Fact]
    public void DuplicateChunkReceiptsAndWrongTailLengthFailClosed()
    {
        var receipt = ChunkReceipt(Chunks().AllRanges[0]);
        Reject("AmbiguousChunkReceipt", () => Chunks(new[] { receipt, receipt }));
        var tail = ChunkReceipt(Chunks().AllRanges[2]); tail.Length = ChunkBytes;
        Reject("UnverifiedOrMismatchedChunkReceipt", () => Chunks(new[] { tail }));
    }

    [Fact]
    public void TableReadyStateCannotReplaceCompleteNativeSignedReceipts()
    {
        var tableState = new JObject { ["State"] = "Ready", ["Bytes"] = GiB, ["Sha256"] = Hash };
        Assert.Null(PublicResourceOffloadProtocol.Open(tableState.ToString(), "itdos", new string('s', 48)));
        Assert.Equal("CompleteReplicaSetRequired", Activate(Array.Empty<NativeReplicaVerification>()).Reason);
        var unsigned = Receipts(); unsigned[0].SignedReceiptVerified = false;
        Assert.Equal("VerifiedReplicaMismatch", Activate(unsigned).Reason);
    }

    [Fact]
    public void SourceRevisionAndTargetConfigDriftInvalidatePreviouslyReadyReceipt()
    {
        var changed = Catalog(); changed[0].SourceVersion = "changed-version";
        Assert.NotEqual(Plan().SourceRevision, Plan(changed).SourceRevision);
        Assert.Equal("SourceAuthorityOrRevisionChanged", Activate(current: Plan(changed)).Reason);
        var receipt = Receipts(); receipt[0].TargetConfigHash = Binding;
        Assert.Equal("VerifiedReplicaMismatch", Activate(receipt).Reason);
    }

    [Fact]
    public void TlsAnonymousMimeCorsHealthAndCurrentThresholdRemainRequired()
    {
        Action<NativeReplicaVerification>[] invalidDelivery =
        {
            x => x.StrictTls = false, x => x.AnonymousReadVerified = false,
            x => x.CorsVerified = false, x => x.ContentType = "text/html"
        };
        foreach (var mutate in invalidDelivery)
        {
            var receipts = Receipts(); mutate(receipts[0]);
            Assert.Equal("ReplicaDeliveryCheckFailed", Activate(receipts).Reason);
        }
        var expired = Receipts(); expired[0].HealthExpiresAt = Now;
        Assert.Equal("ReplicaHealthExpiredOrInvalid", Activate(expired).Reason);
        Assert.Equal("ThresholdEvidenceRequired", Activate(threshold: 10m).Reason);
        Assert.Equal("ThresholdMissingOrDisabled", Activate(retained: true, threshold: 0m).Reason);
    }

    [Fact]
    public void CompleteVerifiedGroupRoutesRelativeDependenciesAndRetainsSameRevision()
    {
        var result = Activate();
        Assert.True(result.UseBackup);
        Assert.Equal(5, result.Routes.Count);
        Assert.Equal(Now.AddMinutes(3), result.ExpiresAt);
        Assert.Equal(result.Routes["tenant/shared/texture.png"],
            new Uri(new Uri(result.Routes["tenant/app/model.gltf"]), "../shared/texture.png").AbsoluteUri);
        Assert.True(Activate(traffic: Traffic(Batch(1)), retained: true).UseBackup);
        Assert.False(Activate(traffic: Traffic(Batch(1))).UseBackup);
    }

    private static byte[] Glb(string json)
    {
        var text = Encoding.UTF8.GetBytes(json);
        var padded = Enumerable.Repeat((byte)' ', (text.Length + 3) / 4 * 4).ToArray();
        Buffer.BlockCopy(text, 0, padded, 0, text.Length);
        using var stream = new MemoryStream();
        using var writer = new BinaryWriter(stream);
        writer.Write(0x46546C67u); writer.Write(2u); writer.Write((uint)(20 + padded.Length));
        writer.Write((uint)padded.Length); writer.Write(0x4E4F534Au); writer.Write(padded);
        return stream.ToArray();
    }
}
