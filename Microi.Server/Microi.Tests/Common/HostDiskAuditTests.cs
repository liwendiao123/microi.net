using System.Net;
using System.Net.Sockets;
using System.Text.Json.Nodes;
using Dos.Common;
using Dos.ORM;
using Microi.net;
using Microi.net.Api;
using Microsoft.Extensions.Logging.Abstractions;
using MongoDB.Bson;
using MongoDB.Driver;
using Newtonsoft.Json.Linq;

namespace Microi.Tests.Common;

public sealed class HostDiskAuditTests : IDisposable
{
    private const string MainTenant = "HostAuditMain";
    private readonly DirectoryInfo directory = Directory.CreateTempSubdirectory("microi-host-disk-audit-");
    private readonly DateTimeOffset occurredAt = new(2026, 8, 31, 23, 59, 59, TimeSpan.Zero);

    [Fact]
    public async Task MongoUnavailable_KeepsPersistentFile_ThenReplaysStableId()
    {
        var path = WriteEvent();
        var original = File.ReadAllBytes(path);
        var records = new Dictionary<string, SysLogParam>();
        var attempts = new List<SysLogParam>();
        var acknowledged = false;
        Task<DosResult> Persist(IReadOnlyCollection<SysLogParam> batch)
        {
            var row = Assert.Single(batch);
            attempts.Add(row);
            records[row.EventId] = row;
            return Task.FromResult(new DosResult(acknowledged ? 1 : 0, acknowledged ? 1 : 0));
        }

        var delivery = Delivery(Persist);
        Assert.Equal(TimeSpan.FromSeconds(30), (await delivery.DeliverBatchAsync(CancellationToken.None)).RetryDelay);
        Assert.Equal(original, File.ReadAllBytes(path));
        acknowledged = true;
        Assert.Equal(1, (await delivery.DeliverBatchAsync(CancellationToken.None)).ConfirmedCount);
        Assert.False(File.Exists(path));
        Assert.Equal(0, await Deliver(Persist));
        var persisted = Assert.Single(records).Value;
        Assert.Equal(2, attempts.Count);
        Assert.Equal(attempts[0].EventId, attempts[1].EventId);
        Assert.Equal(occurredAt.LocalDateTime, persisted.OccurredAt);
        Assert.Equal(MainTenant, persisted.OsClient);
        Assert.Equal(HostDiskAuditService.Source, persisted.Source);
        Assert.Equal("Operations", persisted.Category);
        Assert.Equal("CleanupFinished", persisted.Action);
        Assert.Equal("maintenance-node", persisted.NodeId);
        Assert.Equal("job-001", persisted.TargetId);
        Assert.False(persisted.Success);
        Assert.Contains("NeedsReview", persisted.Content);
    }

    [Fact]
    public async Task UnreadableEvent_IsQuarantined_WithoutBlockingValidEvents()
    {
        var invalid = WriteEvent(entry => entry["action"] = "UnknownAction");
        var incomplete = Path.Combine(directory.FullName, Guid.NewGuid().ToString("N") + ".tmp");
        File.WriteAllText(incomplete, "{");
        var valid = WriteEvent();

        var count = await Deliver(batch =>
        {
            Assert.Single(batch);
            return Task.FromResult(new DosResult(1, 1));
        });

        Assert.Equal(1, count);
        Assert.False(File.Exists(invalid));
        Assert.True(File.Exists(invalid + ".invalid"));
        Assert.True(File.Exists(incomplete));
        Assert.False(File.Exists(valid));
    }

    [Fact]
    public async Task LostConnectionOrShutdown_KeepsOriginalMountedEvent()
    {
        var path = WriteEvent();
        var delivery = Delivery(_ => throw new IOException("Mongo unavailable"));
        Assert.Equal(TimeSpan.FromSeconds(30), (await delivery.DeliverBatchAsync(CancellationToken.None)).RetryDelay);
        Assert.True(File.Exists(path));

        using var stopping = new CancellationTokenSource();
        stopping.Cancel();
        await Assert.ThrowsAsync<OperationCanceledException>(() => delivery.DeliverBatchAsync(stopping.Token));
        Assert.True(File.Exists(path));
    }

    [Fact]
    public async Task HostLogDelivery_LimitsMongoBatchAndDrainsRemainder()
    {
        for (var index = 0; index < 65; index++) WriteEvent();
        Task<DosResult> Persist(IReadOnlyCollection<SysLogParam> batch) => Task.FromResult(new DosResult(1, batch.Count));

        Assert.Equal(64, await Deliver(Persist));
        Assert.Single(directory.EnumerateFiles());
        Assert.Equal(1, await Deliver(Persist));
        Assert.Empty(directory.EnumerateFiles());
    }

    [Fact]
    public async Task StorageRetry_ReusesParsedBatchAndBoundsBackoff()
    {
        var path = WriteEvent();
        var original = File.ReadAllBytes(path);
        var clock = new FixedClock(DateTimeOffset.UtcNow);
        var attempts = new List<IReadOnlyCollection<SysLogParam>>();
        var recovered = false;
        var delivery = Delivery(rows =>
        {
            attempts.Add(rows);
            var result = new DosResult(recovered ? 1 : 0, rows.Count)
            {
                DataAppend = new SysLogStorageRetry(clock.GetUtcNow().UtcDateTime.AddMinutes(2))
            };
            return Task.FromResult(result);
        }, clock);
        var token = TestContext.Current.CancellationToken;
        foreach (var seconds in new[] { 120, 120, 120, 240, 300, 300 })
        {
            var result = await delivery.DeliverBatchAsync(token);
            Assert.Equal(TimeSpan.FromSeconds(seconds), result.RetryDelay);
            Assert.Equal(original, File.ReadAllBytes(path));
        }
        Assert.All(attempts, attempt => Assert.Same(attempts[0], attempt));
        recovered = true;
        Assert.Equal(1, (await delivery.DeliverBatchAsync(token)).ConfirmedCount);
        Assert.False(File.Exists(path));
    }

    [Fact]
    public async Task AcknowledgedMongoBatch_RetriesOnlyFileCleanup()
    {
        var path = WriteEvent();
        var moved = path + ".fixture";
        var writes = 0;
        var delivery = Delivery(rows =>
        {
            writes++;
            File.Move(path, moved);
            Directory.CreateDirectory(path);
            return Task.FromResult(new DosResult(1, rows.Count));
        });
        try
        {
            Assert.Equal(TimeSpan.FromSeconds(30), (await delivery.DeliverBatchAsync(CancellationToken.None)).RetryDelay);
            Directory.Delete(path);
            File.Move(moved, path);
            Assert.Equal(1, (await delivery.DeliverBatchAsync(CancellationToken.None)).ConfirmedCount);
            Assert.False(File.Exists(path));
            Assert.Equal(1, writes);
        }
        finally
        {
            if (Directory.Exists(path)) Directory.Delete(path);
        }
    }

    [Fact]
    public async Task Watcher_DeliversExistingAndRenamedFilesInPacedBatches()
    {
        for (var index = 0; index < 65; index++) WriteEvent();
        using var stopping = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        stopping.CancelAfter(TimeSpan.FromSeconds(15));
        var calls = System.Threading.Channels.Channel.CreateUnbounded<(int Count, long Timestamp)>();
        var delivery = Delivery(rows =>
        {
            calls.Writer.TryWrite((rows.Count, TimeProvider.System.GetTimestamp()));
            return Task.FromResult(new DosResult(1, rows.Count));
        });
        var worker = HostDiskAuditService.MonitorAsync(directory.FullName, delivery.DeliverBatchAsync, NullLogger.Instance, stopping.Token);
        try
        {
            var first = await calls.Reader.ReadAsync(stopping.Token);
            var second = await calls.Reader.ReadAsync(stopping.Token);
            Assert.Equal(64, first.Count);
            Assert.Equal(1, second.Count);
            Assert.True(TimeProvider.System.GetElapsedTime(first.Timestamp, second.Timestamp) >= TimeSpan.FromMilliseconds(950));

            var path = WriteEvent(temporary: true);
            File.Move(path, Path.ChangeExtension(path, ".event.json"));
            Assert.Equal(1, (await calls.Reader.ReadAsync(stopping.Token)).Count);
        }
        finally
        {
            await stopping.CancelAsync();
            try { await worker; }
            catch (OperationCanceledException) when (stopping.IsCancellationRequested) { }
        }
    }

    [Fact]
    public async Task IdleDirectory_IsNotRescannedUntilAnEventArrives()
    {
        var token = TestContext.Current.CancellationToken;
        using var stopping = CancellationTokenSource.CreateLinkedTokenSource(token);
        stopping.CancelAfter(TimeSpan.FromSeconds(15));
        var cycles = System.Threading.Channels.Channel.CreateUnbounded<int>();
        var scans = 0;
        var delivery = Delivery(rows => Task.FromResult(new DosResult(1, rows.Count)));
        async Task<HostDiskAuditService.DeliveryResult> DeliverAndCount(CancellationToken cancellation)
        {
            Interlocked.Increment(ref scans);
            var result = await delivery.DeliverBatchAsync(cancellation);
            cycles.Writer.TryWrite(result.ConfirmedCount);
            return result;
        }
        var worker = HostDiskAuditService.MonitorAsync(directory.FullName, DeliverAndCount, NullLogger.Instance, stopping.Token);
        try
        {
            Assert.Equal(0, await cycles.Reader.ReadAsync(stopping.Token));
            WriteEvent(temporary: true);
            await Task.Delay(TimeSpan.FromMilliseconds(1250), stopping.Token);
            Assert.Equal(1, Volatile.Read(ref scans));
            WriteEvent();
            Assert.Equal(1, await cycles.Reader.ReadAsync(stopping.Token));
        }
        finally
        {
            await stopping.CancelAsync();
            try { await worker; }
            catch (OperationCanceledException) when (stopping.IsCancellationRequested) { }
        }
    }

    [Fact, Trait("Category", "FullStack")]
    public async Task RealMongo_HostLogFallbackAndReplayLeavesOneRecord()
    {
        var connection = Environment.GetEnvironmentVariable("MICROI_TEST_MONGO_CURRENT");
        Assert.False(string.IsNullOrWhiteSpace(connection), "实库验收需要已授权的 MICROI_TEST_MONGO_CURRENT。");
        var token = TestContext.Current.CancellationToken;
        var nonce = Guid.NewGuid().ToString("N");
        var tenant = "mci_disk_" + nonce;
        var databaseName = "sys_log_" + tenant;
        using var mongo = new MongoClient(connection);
        using var existing = await mongo.ListDatabaseNamesAsync(
            new ListDatabaseNamesOptions { Filter = new BsonDocument("name", databaseName) }, token);
        Assert.Empty(await existing.ToListAsync(token));
        var database = mongo.GetDatabase(databaseName);
        var owner = database.GetCollection<BsonDocument>("fixture_owner");
        await owner.InsertOneAsync(new BsonDocument("_id", nonce), cancellationToken: token);

        using var unavailableMongo = new TcpListener(IPAddress.Loopback, 0);
        unavailableMongo.Start();
        var blockedConnection = $"mongodb://127.0.0.1:{((IPEndPoint)unavailableMongo.LocalEndpoint).Port}/?serverSelectionTimeoutMS=300";
        var unusedSql = new DbSession(DatabaseType.MySql, "Server=127.0.0.1;Port=1;Database=unused;User ID=unused;");
        var model = new OsClientSecret
        {
            OsClient = tenant, Db = unusedSql, DbRead = unusedSql,
            OsClientModel = new JObject { ["Id"] = tenant, ["DbMongoConnection"] = blockedConnection }
        };
        var registered = false;
        try
        {
            registered = OsClient.ClientList.TryAdd(tenant, model);
            Assert.True(registered);
            var path = WriteEvent();
            var source = File.ReadAllBytes(path);
            var writer = new V8MongoDB();
            var delivery = new HostDiskAuditService.Delivery(
                directory.FullName, tenant, writer.AddSysLogs, NullLogger.Instance, TimeProvider.System);
            async Task<int> Transfer() => (await delivery.DeliverBatchAsync(token)).ConfirmedCount;
            Assert.Equal(0, await Transfer());
            Assert.Equal(source, File.ReadAllBytes(path));
            model.OsClientModel["DbMongoConnection"] = connection;
            Assert.Equal(1, await Transfer());
            Assert.False(File.Exists(path));

            File.WriteAllBytes(path, source);
            Assert.Equal(1, await Transfer());
            Assert.False(File.Exists(path));
            var collection = database.GetCollection<BsonDocument>("log_" + occurredAt.LocalDateTime.ToString("yyyyMM"));
            var log = Assert.Single(await collection.Find(new BsonDocument()).ToListAsync(token));
            Assert.Equal(HostDiskAuditService.Source, log["Source"].AsString);
            Assert.Equal("CleanupFinished", log["Action"].AsString);
            Assert.Equal(occurredAt.UtcDateTime, log["CreateTime"].ToUniversalTime());
        }
        finally
        {
            if (registered) OsClient.ClientList.TryRemove(tenant, out _);
            using var cleanup = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            if (await owner.CountDocumentsAsync(new BsonDocument("_id", nonce), cancellationToken: cleanup.Token) == 1)
                await mongo.DropDatabaseAsync(databaseName, cleanup.Token);
        }
    }

    private HostDiskAuditService.Delivery Delivery(Func<IReadOnlyCollection<SysLogParam>, Task<DosResult>> persist, TimeProvider? clock = null) =>
        new(directory.FullName, MainTenant, persist, NullLogger.Instance, clock ?? TimeProvider.System);

    private async Task<int> Deliver(Func<IReadOnlyCollection<SysLogParam>, Task<DosResult>> persist) =>
        (await Delivery(persist).DeliverBatchAsync(CancellationToken.None)).ConfirmedCount;

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private string WriteEvent(Action<JsonObject>? edit = null, bool temporary = false)
    {
        var id = Guid.NewGuid().ToString("N");
        var entry = new JsonObject
        {
            ["schema"] = 1, ["id"] = id, ["occurredAt"] = occurredAt.ToUnixTimeMilliseconds(),
            ["node"] = "maintenance-node", ["action"] = "CleanupFinished", ["success"] = false,
            ["target"] = "job-001", ["details"] = new JsonObject { ["state"] = "NeedsReview" },
            ["osClient"] = "ignored-tenant", ["source"] = "ignored-source"
        };
        edit?.Invoke(entry);
        var path = Path.Combine(directory.FullName, id + (temporary ? ".tmp" : ".event.json"));
        File.WriteAllText(path, entry.ToJsonString());
        return path;
    }

    public void Dispose()
    {
        foreach (var file in directory.EnumerateFiles()) file.Delete();
        directory.Delete();
    }
}
