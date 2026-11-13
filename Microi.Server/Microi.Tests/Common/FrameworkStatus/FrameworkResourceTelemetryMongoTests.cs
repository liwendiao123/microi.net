using System.Reflection;
using Microi.net;
using MongoDB.Bson;
using Newtonsoft.Json.Linq;
using Xunit;

public sealed class FrameworkResourceTelemetryMongoTests
{
    [Fact]
    public void NativeCollectionsRejectGenericCrudAndEveryPartitionPrefixAlias()
    {
        var reject = typeof(V8MongoDB).GetMethod("RejectHostStorageCollection", BindingFlags.Static | BindingFlags.NonPublic)!;
        foreach (var table in new[] { "framework_resource_latest", "FRAMEWORK_RESOURCE_HISTORY", " framework_resource_latest " })
            Assert.Throws<TargetInvocationException>(() => reject.Invoke(null, new object[] { table, false }));
        foreach (var prefix in new[] { "framework", "framework_resource", "FRAMEWORK_RESOURCE_HISTORY" })
            Assert.Throws<TargetInvocationException>(() => reject.Invoke(null, new object[] { prefix, true }));
        reject.Invoke(null, new object[] { "business_events", false });
    }

    [Fact]
    public void LatestIdentityIsStableHistoryUsesThirtySecondBucketsAndDatesHaveThirtyDayTtl()
    {
        var build = typeof(V8MongoDB).GetMethod("ResourceDocument", BindingFlags.Static | BindingFlags.NonPublic)!;
        var sample = FrameworkResourceTelemetryTests.Sample(); sample["observedAtUtc"] = "2026-11-14T00:00:01.000Z";
        var latest = (BsonDocument)build.Invoke(null, new object[] { "iTdos", sample, false })!;
        var history = (BsonDocument)build.Invoke(null, new object[] { "iTdos", sample, true })!;
        sample["observedAtUtc"] = "2026-11-14T00:00:29.000Z";
        var sameBucket = (BsonDocument)build.Invoke(null, new object[] { "iTdos", sample, true })!;
        sample["observedAtUtc"] = "2026-11-14T00:00:30.000Z";
        var nextBucket = (BsonDocument)build.Invoke(null, new object[] { "iTdos", sample, true })!;
        Assert.Equal(FrameworkResourceTelemetry.NodeId, latest["_id"].AsString);
        Assert.Equal("itdos", history["Tenant"].AsString);
        Assert.Equal(history["_id"], sameBucket["_id"]);
        Assert.NotEqual(history["_id"], nextBucket["_id"]);
        Assert.Equal(TimeSpan.FromDays(30), history["ExpiresAtUtc"].ToUniversalTime() - history["ObservedAtUtc"].ToUniversalTime());
        FrameworkResourceTelemetry.ParseSample(history["Payload"].AsString);
    }

    [Fact]
    public async Task InvalidBatchesAndForeignNodeAreRejectedBeforeAnyStorageAccess()
    {
        var repository = new V8MongoDB();
        await Assert.ThrowsAsync<ArgumentException>(() => repository.SaveResourceSamplesAsync("iTdos", Array.Empty<JObject>(), CancellationToken.None));
        await Assert.ThrowsAsync<ArgumentException>(() => repository.SaveResourceSamplesAsync("iTdos", Enumerable.Range(0, 13).Select(_ => FrameworkResourceTelemetryTests.Sample()).ToArray(), CancellationToken.None));
        await Assert.ThrowsAsync<ArgumentException>(() => repository.ReadLatestResourceSampleAsync("iTdos", "foreign-node", CancellationToken.None));
    }
}
