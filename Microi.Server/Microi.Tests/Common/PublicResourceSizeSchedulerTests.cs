using System.Reflection;
using Microi.net;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class PublicResourceSizeSchedulerTests
{
    [Fact]
    public async Task ActualNativeDiscoverySavesFairCursorAndResumesWithoutCopyingBodies()
    {
        var f = new Fixture();
        var first = await f.Run();
        Assert.Equal(5, first.Value<int>("LastQueued")); Assert.Equal("files/004.mp4", first.Value<string>("Marker"));
        Assert.Equal(1, f.ListCalls); Assert.Equal(5, f.Queued.Count);
        var restored = new Fixture(f.Store); // no Redis, same signed primary CAS
        var second = await restored.Run();
        Assert.Equal("files/004.mp4", Assert.Single(restored.RequestedMarkers));
        Assert.Equal(5, second.Value<int>("LastQueued")); Assert.Equal("files/009.mp4", second.Value<string>("Marker"));
    }


    [Fact]
    public async Task CompletedSecondPageIsDurableAndThirdWorkerDoesNotRepeatIt()
    {
        var first = new Fixture(); await first.Run();
        var second = new Fixture(first.Store); await second.Run();
        // 检查第三个独立 worker 读到的主库游标；方法返回的游标不能替代持久回执。
        var third = new Fixture(first.Store); var completed = await third.Run();
        Assert.Equal("files/009.mp4", Assert.Single(third.RequestedMarkers));
        Assert.Equal(new[] { "files/010.mp4", "files/011.mp4" }, third.Queued);
        Assert.Equal("MetadataPassCompleted", completed.Value<string>("State"));
        var fourth = new Fixture(first.Store); await fourth.Run();
        Assert.Equal(0, fourth.ListCalls);
    }

    [Fact]
    public async Task ExactBoundaryAndProtocolOversizeAreNotQueuedAndCompletedPassHasDueGate()
    {
        var f = new Fixture { Items = new[] { new PublicSourceInventoryItem { ObjectKey = "a.mp4", Size = 104857600 },
            new PublicSourceInventoryItem { ObjectKey = "b.mp4", Size = 3L * 1024 * 1024 * 1024 } } };
        var result = await f.Run();
        Assert.Empty(f.Queued); Assert.Equal("MetadataPassCompleted", result.Value<string>("State"));
        Assert.Equal(1, result.Value<int>("LastExcluded"));
        await f.Run(); Assert.Equal(1, f.ListCalls);
    }

    [Fact]
    public async Task ChangedThresholdStartsNewMetadataPassButDoesNotAlterExistingPreferences()
    {
        var f = new Fixture(); await f.Run();
        var restored = new Fixture(f.Store); restored.Config[PublicResourceSizePolicy.Field] = 200;
        await restored.Run(); Assert.Equal("", Assert.Single(restored.RequestedMarkers));
        Assert.Empty(restored.Queued);
    }

    [Fact]
    public async Task QueueBusyKeepsCursorAtUnprocessedCandidateAndCancellationDoesNotSkipIt()
    {
        var f = new Fixture { Busy = true };
        var result = await f.Run();
        Assert.Equal("", result.Value<string>("Marker")); Assert.Equal("PublicSizeObjectQueueBusy", result.Value<string>("LastExclusionCode"));
        f.Busy = false; await f.Run(); Assert.Equal(5, f.Queued.Count);
        var cancelled = new Fixture(); using var cts = new CancellationTokenSource(); cts.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => cancelled.Run(cts.Token));
        Assert.Empty(cancelled.Queued); Assert.Empty(cancelled.Store.Rows);
    }

    [Fact]
    public async Task LostTickLeaseCannotEnqueueOrAdvanceCursor()
    {
        var f = new Fixture(); f.Lease.IsLost = true;
        await Assert.ThrowsAnyAsync<InvalidOperationException>(() => f.Run());
        Assert.Empty(f.Queued); Assert.Equal(0, f.ListCalls); Assert.Empty(f.Store.Rows);
    }

    private sealed class Fixture
    {
        public readonly MemoryStore Store;
        public readonly Lease Lease = new();
        public readonly JObject Config = new() { [PublicResourceSizePolicy.Field] = 100 };
        public PublicSourceInventoryItem[] Items = Enumerable.Range(0, 12).Select(i => new PublicSourceInventoryItem { ObjectKey = $"files/{i:000}.mp4", Size = 104857601 }).ToArray();
        public readonly List<string> Queued = new(), RequestedMarkers = new();
        public int ListCalls; public bool Busy;
        private readonly object binding;
        public Fixture(MemoryStore? store = null)
        {
            Store = store ?? new(); var type = typeof(PublicResourceOffloadRuntime).GetNestedType("Binding", BindingFlags.NonPublic)!;
            binding = Activator.CreateInstance(type, true)!;
            void Set(string name, object value) => type.GetField(name, BindingFlags.Instance | BindingFlags.NonPublic)!.SetValue(binding, value);
            Set("Owner", "itdos"); Set("Client", new OsClientSecret { OsClientModel = new JObject { ["AliOssPublicEndpoint"] = "oss-cn-beijing.aliyuncs.com", ["AliOssPublicBucketName"] = "public-fixture" } });
            Set("Config", Config); Set("ConfigHash", new string('a', 64)); Set("SigningSecret", "fixture-signing-secret-at-least-16"); Set("DurableStore", Store);
            Set("SizeInventoryReader", (Func<string, int, CancellationToken, Task<PublicSourceInventoryPage>>)((marker, maximum, ct) => {
                ct.ThrowIfCancellationRequested(); Assert.Equal(200, maximum); ListCalls++; RequestedMarkers.Add(marker);
                return Task.FromResult(new PublicSourceInventoryPage { Items = Items.Where(x => string.CompareOrdinal(x.ObjectKey, marker) > 0).ToArray(), Truncated = false }); }));
            Set("SizeCandidateWriter", (Func<PublicSourceInventoryItem, CancellationToken, Task<bool>>)((item, ct) => {
                ct.ThrowIfCancellationRequested(); if (Busy) throw new InvalidOperationException("PublicSizeObjectQueueBusy");
                Queued.Add(item.ObjectKey); return Task.FromResult(true); }));
        }
        public async Task<JObject> Run(CancellationToken token = default)
        {
            var task = (Task<JObject>)typeof(PublicResourceOffloadRuntime).GetMethod("DiscoverLargeObjectsAsync", BindingFlags.Static | BindingFlags.NonPublic)!.Invoke(null, new[] { binding, Lease, (object)token })!;
            return await task;
        }
    }
    private sealed class MemoryStore : IPublicResourceOffloadStateStore
    {
        public readonly Dictionary<string, PublicResourceOffloadStateRow> Rows = new();
        public PublicResourceOffloadStateRow? Read(string key) => Rows.GetValueOrDefault(key);
        public IReadOnlyList<PublicResourceOffloadStateRow> List(CancellationToken token) => Rows.Values.ToArray();
        public bool CompareExchange(string key, string previous, string next, string receipt)
        { if ((Rows.GetValueOrDefault(key)?.Revision ?? "") != previous) return false;
            Rows[key] = new() { StateKey = key, Revision = next, Receipt = receipt }; return true; }
    }
    private sealed class Lease : IMicroiLockLease
    {
        public bool IsLost { get; set; } public string LossReason => "fixture"; public long FencingToken => 1;
        public void ThrowIfLost() { if (IsLost) throw new InvalidOperationException("LeaseLost"); }
        public Task EnsureHeldAsync() { ThrowIfLost(); return Task.CompletedTask; }
    }
}
