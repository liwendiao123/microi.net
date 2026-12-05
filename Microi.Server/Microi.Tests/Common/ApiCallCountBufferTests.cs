using System.Collections.Concurrent;
using Dos.ORM;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Microi.net;
using MongoDB.Bson;
using MongoDB.Bson.Serialization;
using MongoDB.Bson.Serialization.Serializers;
using MongoDB.Driver;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class ApiCallCountBufferTests
{
    [Fact]
    public async Task ConcurrentCallsAreCountedByTenantAndKeyWithoutStartingDatabaseWork()
    {
        var writes = new ConcurrentBag<(string Tenant, KeyValuePair<ApiCallCountKey, ApiCallCountDelta>[] Rows)>();
        using var buffer = Buffer(1024, (tenant, rows, _) =>
        {
            writes.Add((tenant, rows.ToArray()));
            return Task.CompletedTask;
        });

        Parallel.For(0, 1000, worker =>
        {
            var tenant = worker % 2 == 0 ? "first" : "second";
            for (var call = 0; call < 100; call++)
                buffer.Record(tenant, call % 2 == 0 ? "summary" : "detail", "name");
        });

        Assert.Empty(writes);
        await buffer.FlushAsync(TestContext.Current.CancellationToken);
        await buffer.FlushAsync(TestContext.Current.CancellationToken);
        Assert.Equal(2, writes.Count);
        foreach (var batch in writes)
        {
            Assert.Equal(2, batch.Rows.Length);
            Assert.All(batch.Rows, row =>
            {
                Assert.Equal(batch.Tenant, row.Key.OsClient);
                Assert.Equal(25_000, row.Value.Count);
                Assert.True(row.Value.LastCallUtc >= row.Value.FirstCallUtc);
            });
        }
    }

    [Fact]
    public async Task RecordingContinuesDuringAMongoWriteAndNormalStopDrainsTheNextBatch()
    {
        var cancellation = TestContext.Current.CancellationToken;
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var written = new List<long>();
        using var buffer = Buffer(8, async (_, rows, _) =>
        {
            if (started.TrySetResult()) await resume.Task.WaitAsync(cancellation);
            written.Add(Assert.Single(rows).Value.Count);
        });
        buffer.Record("first", "endpoint", "name");
        var first = buffer.FlushAsync(cancellation);
        await started.Task.WaitAsync(cancellation);
        buffer.Record("first", "endpoint", "name");
        buffer.Record("first", "endpoint", "name");
        resume.SetResult();
        await first;
        await buffer.StopAsync(cancellation);
        Assert.Equal(new long[] { 1, 2 }, written);
    }

    [Fact]
    public async Task AnUncertainWriteDoesNotRepeatAndAnExistingKeyKeepsReceivingCountsAtCapacity()
    {
        var written = new List<(string Tenant, long Count)>();
        using var buffer = Buffer(2, (tenant, rows, _) =>
        {
            written.Add((tenant, Assert.Single(rows).Value.Count));
            return tenant == "unavailable" ? Task.FromException(new TimeoutException()) : Task.CompletedTask;
        }, 1);

        buffer.Record("unavailable", "endpoint", "");
        buffer.Record("healthy", "endpoint", "");
        buffer.Record("overflow", "endpoint", "");
        buffer.Record("healthy", "endpoint", "");
        await buffer.FlushAsync(TestContext.Current.CancellationToken);
        buffer.Record("healthy", "endpoint", "");
        await buffer.FlushAsync(TestContext.Current.CancellationToken);

        Assert.Equal(new[] { ("unavailable", 1L), ("healthy", 2L), ("healthy", 1L) }, written);
    }

    [Fact]
    public void UpdateMatchesOldRowsAndAssignsAStableObjectIdOnlyOnInsert()
    {
        var now = DateTime.UtcNow;
        var arguments = new RenderArgs<BsonDocument>(BsonDocumentSerializer.Instance, BsonSerializer.SerializerRegistry);
        var model = V8MongoDB.BuildApiCallCountUpdate("tenant", "endpoint", new ApiCallCountDelta(null, 34, now, now));
        var filter = model.Filter.Render(arguments);
        var update = model.Update.Render(arguments).AsBsonDocument;
        var identity = update["$setOnInsert"]["_id"].AsObjectId;

        Assert.Equal("tenant", filter["OsClient"].AsString);
        Assert.Equal("endpoint", filter["ApiEngineKey"].AsString);
        Assert.False(filter.Contains("_id"));
        Assert.True(model.IsUpsert);
        Assert.Equal(34, update["$inc"]["CallCount"].ToInt64());
        Assert.Equal("endpoint", update["$setOnInsert"]["Name"].AsString);
        Assert.True(update["$max"].AsBsonDocument.Contains("LastCallTime"));
        Assert.Equal(identity, InsertIdentity("tenant", "endpoint"));
        Assert.NotEqual(identity, InsertIdentity("another-tenant", "endpoint"));

        ObjectId InsertIdentity(string tenant, string key) =>
            V8MongoDB.BuildApiCallCountUpdate(tenant, key, new ApiCallCountDelta("name", 1, now, now))
                .Update.Render(arguments).AsBsonDocument["$setOnInsert"]["_id"].AsObjectId;
    }

    [Fact]
    public void MongoRegistrationUsesTheSameInstanceAsTheApiRecorderAndHostedWorker()
    {
        using var services = new ServiceCollection().AddLogging().AddMicroiMongoDB().BuildServiceProvider();
        var worker = Assert.Single(services.GetServices<IHostedService>().OfType<ApiCallCountBuffer>());
        Assert.Same(worker, services.GetRequiredService<IApiCallCountRecorder>());
        Assert.IsType<V8MongoDB>(services.GetRequiredService<IMongoDB>());
    }

    [Fact, Trait("Category", "FullStack")]
    public async Task RealMongo_PreservesLegacyCountsAndCoalescesConcurrentFirstInserts()
    {
        var connection = Environment.GetEnvironmentVariable("MICROI_TEST_MONGO_CURRENT");
        Assert.False(string.IsNullOrWhiteSpace(connection), "真实调用排行回归需要已配置的 MongoDB 测试服务。");
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(45));
        var cancellation = deadline.Token;
        var owner = Guid.NewGuid().ToString("N");
        var tenant = "mci_callcount_" + owner;
        var databaseName = "sys_log_" + tenant;
        using var client = new MongoClient(connection);
        var database = client.GetDatabase(databaseName);
        using var existing = await client.ListDatabaseNamesAsync(
            new ListDatabaseNamesOptions { Filter = new BsonDocument("name", databaseName) }, cancellation);
        Assert.Empty(await existing.ToListAsync(cancellation));
        const string ownerCollection = "_mci_callcount_fixture_owner";
        await database.CreateCollectionAsync(ownerCollection, cancellationToken: cancellation);
        var ownership = database.GetCollection<BsonDocument>(ownerCollection);
        await ownership.InsertOneAsync(new BsonDocument("_id", owner), cancellationToken: cancellation);

        var unusedSql = new DbSession(DatabaseType.MySql, "Server=127.0.0.1;Port=1;Database=unused;User ID=unused;");
        var tenantContext = new OsClientSecret { OsClient = tenant, Db = unusedSql, DbRead = unusedSql,
            OsClientModel = new JObject { ["Id"] = tenant, ["DbMongoConnection"] = connection } };
        Assert.True(OsClient.ClientList.TryAdd(tenant, tenantContext));
        try
        {
            var now = DateTime.UtcNow;
            var collection = database.GetCollection<BsonDocument>("api_call_count");
            var previousId = ObjectId.GenerateNewId();
            await collection.InsertOneAsync(new BsonDocument
            {
                ["_id"] = previousId, ["ApiEngineKey"] = "legacy", ["OsClient"] = tenant, ["Name"] = "old name",
                ["CreateTime"] = now.AddDays(-2), ["LastCallTime"] = now.AddMinutes(10), ["CallCount"] = 77L
            }, cancellationToken: cancellation);

            using var first = Buffer(8, V8MongoDB.WriteApiCallCountBatchAsync);
            using var second = Buffer(8, V8MongoDB.WriteApiCallCountBatchAsync);
            Parallel.For(0, 36_000, index =>
            {
                var buffer = index % 2 == 0 ? first : second;
                buffer.Record(tenant, index % 3 == 0 ? "legacy" : "new", "new name");
            });
            await Task.WhenAll(first.FlushAsync(cancellation), second.FlushAsync(cancellation));

            var rows = await collection.Find(Builders<BsonDocument>.Filter.Eq("OsClient", tenant)).ToListAsync(cancellation);
            Assert.Equal(2, rows.Count);
            var legacy = Assert.Single(rows, row => row["ApiEngineKey"] == "legacy");
            Assert.Equal(previousId, legacy["_id"].AsObjectId);
            Assert.Equal("old name", legacy["Name"].AsString);
            Assert.Equal(12_077L, legacy["CallCount"].AsInt64);
            Assert.True(legacy["LastCallTime"].ToUniversalTime() > now.AddMinutes(9));
            var fresh = Assert.Single(rows, row => row["ApiEngineKey"] == "new");
            Assert.Equal(24_000L, fresh["CallCount"].AsInt64);
        }
        finally
        {
            OsClient.ClientList.TryRemove(new KeyValuePair<string, OsClientSecret>(tenant, tenantContext));
            using var cleanup = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            if (await ownership.Find(new BsonDocument("_id", owner)).AnyAsync(cleanup.Token))
                await client.DropDatabaseAsync(databaseName, cleanup.Token);
        }
    }

    private static ApiCallCountBuffer Buffer(int capacity,
        Func<string, IEnumerable<KeyValuePair<ApiCallCountKey, ApiCallCountDelta>>, CancellationToken, Task> write, int writers = 2)
        => new(capacity, writers, write, NullLogger<ApiCallCountBuffer>.Instance);
}
