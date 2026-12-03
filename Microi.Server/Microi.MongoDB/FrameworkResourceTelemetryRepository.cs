using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MongoDB.Bson;
using MongoDB.Driver;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>宿主遥测专属集合，不进入通用 V8 CRUD；最新值与 30 秒历史桶分别保存。</summary>
    public partial class V8MongoDB : IFrameworkResourceTelemetryRepository
    {
        private static readonly ConcurrentDictionary<string, SemaphoreSlim> ResourceIndexGates = new ConcurrentDictionary<string, SemaphoreSlim>();
        private static readonly ConcurrentDictionary<string, bool> ResourceIndexesReady = new ConcurrentDictionary<string, bool>();

        private static IMongoCollection<BsonDocument> ResourceCollection(string tenant, string name)
        {
            var host = CreateTenantMongoHost(tenant, name);
            return MongodbClient<SysLog>.MongodbDatabase(host).GetCollection<BsonDocument>(name);
        }

        public async Task SaveResourceSamplesAsync(string tenant, IReadOnlyList<JObject> samples, CancellationToken cancellationToken)
        {
            if (string.IsNullOrWhiteSpace(tenant) || samples == null || samples.Count < 1 || samples.Count > 12) throw new ArgumentException("TelemetryBatchRejected");
            var values = samples.Select(FrameworkResourceTelemetry.ValidateSample).OrderBy(x => x.Value<string>("observedAtUtc"), StringComparer.Ordinal).ToArray();
            var latest = ResourceCollection(tenant, "framework_resource_latest");
            var history = ResourceCollection(tenant, "framework_resource_history");
            // 首次建索引属于后台初始化，独立10秒预算；日常遥测写入仍最多3秒，不延长页面查询预算。
            using (var preparation = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken))
            {
                preparation.CancelAfter(TimeSpan.FromSeconds(10));
                await EnsureResourceIndexesAsync(tenant, latest, history, preparation.Token).ConfigureAwait(false);
            }
            using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            budget.CancelAfter(TimeSpan.FromSeconds(3));
            // 同一批仅写最后一个 latest；历史桶每 30 秒留一个真实样本，不重复保存六份慢设备数组。
            var newest = values.Last();
            await ReplaceResourceAsync(latest, ResourceDocument(tenant, newest, false), budget.Token).ConfigureAwait(false);
            var writes = values.Where(x => x["capabilities"].Value<bool?>("historyWriteDue") != false)
                .GroupBy(x => ResourceSlot(FrameworkResourceTelemetry.ParseUtc(x.Value<string>("observedAtUtc"))))
                .Select(group => group.Last()).Select(value =>
                {
                    var doc = ResourceDocument(tenant, value, true);
                    return (WriteModel<BsonDocument>)new ReplaceOneModel<BsonDocument>(Builders<BsonDocument>.Filter.Eq("_id", doc["_id"]) & Builders<BsonDocument>.Filter.Lte("ObservedAtUtc", doc["ObservedAtUtc"]), doc) { IsUpsert = true };
                }).ToArray();
            if (writes.Length == 0) return;
            try { await history.BulkWriteAsync(writes, new BulkWriteOptions { IsOrdered = false }, budget.Token).ConfigureAwait(false); }
            catch (MongoBulkWriteException<BsonDocument> error) when (error.WriteErrors.Count > 0 && error.WriteErrors.All(x => x.Category == ServerErrorCategory.DuplicateKey) && error.WriteConcernError == null)
            { /* 较旧历史重放也不得覆盖更新的桶样本；只有全部明确重复键才视为幂等成功。 */ }
        }

        private static async Task ReplaceResourceAsync(IMongoCollection<BsonDocument> collection, BsonDocument document, CancellationToken cancellationToken)
        {
            var filter = Builders<BsonDocument>.Filter.Eq("_id", document["_id"]) & Builders<BsonDocument>.Filter.Lte("ObservedAtUtc", document["ObservedAtUtc"]);
            try { await collection.ReplaceOneAsync(filter, document, new ReplaceOptions { IsUpsert = true }, cancellationToken).ConfigureAwait(false); }
            catch (MongoWriteException error) when (error.WriteError?.Category == ServerErrorCategory.DuplicateKey)
            {
                // 超时后重放旧批次不能把新 latest 回滚；_id 冲突说明更晚样本已存在。
            }
        }

        private static async Task EnsureResourceIndexesAsync(string tenant, IMongoCollection<BsonDocument> latest, IMongoCollection<BsonDocument> history, CancellationToken cancellationToken)
        {
            // 索引准备仅后台执行；页面读取不触发 DDL，多节点同名同规格创建仍幂等。
            var host = CreateTenantMongoHost(tenant, "framework_resource_history");
            var key = FrameworkStatusProtocol.Hash(host.Connection + "\n" + host.DataBase);
            if (ResourceIndexesReady.ContainsKey(key)) return;
            var gate = ResourceIndexGates.GetOrAdd(key, _ => new SemaphoreSlim(1, 1));
            await gate.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                if (ResourceIndexesReady.ContainsKey(key)) return;
                var ttl = new CreateIndexModel<BsonDocument>(Builders<BsonDocument>.IndexKeys.Ascending("ExpiresAtUtc"), new CreateIndexOptions { Name = "framework_resource_ttl", ExpireAfter = TimeSpan.Zero });
                var latestKeys = Builders<BsonDocument>.IndexKeys.Ascending("Tenant").Descending("ObservedAtUtc");
                await latest.Indexes.CreateManyAsync(new[]
                {
                    ttl,
                    new CreateIndexModel<BsonDocument>(latestKeys, new CreateIndexOptions { Name = "framework_resource_latest_tenant_time" })
                }, cancellationToken: cancellationToken).ConfigureAwait(false);
                await history.Indexes.CreateManyAsync(new[]
                {
                    ttl,
                    new CreateIndexModel<BsonDocument>(Builders<BsonDocument>.IndexKeys.Ascending("Tenant").Ascending("NodeId").Ascending("SampleSlot"), new CreateIndexOptions { Name = "framework_resource_node_time", Unique = true })
                }, cancellationToken: cancellationToken).ConfigureAwait(false);
                ResourceIndexesReady.TryAdd(key, true);
            }
            finally { gate.Release(); }
        }

        private static BsonDocument ResourceDocument(string tenant, JObject sample, bool history)
        {
            var observed = FrameworkResourceTelemetry.ParseUtc(sample.Value<string>("observedAtUtc"));
            var node = sample.Value<string>("nodeId"); var slot = ResourceSlot(observed);
            return new BsonDocument
            {
                ["_id"] = history ? node + ":" + slot.ToString(CultureInfo.InvariantCulture) : node,
                ["Tenant"] = tenant.ToLowerInvariant(), ["NodeId"] = node, ["ObservedAtUtc"] = observed,
                ["SampleSlot"] = slot, ["ExpiresAtUtc"] = observed.AddDays(FrameworkResourceTelemetry.RetentionDays),
                ["Payload"] = sample.ToString(Formatting.None)
            };
        }

        public async Task<JObject> ReadLatestResourceSampleAsync(string tenant, string nodeId, CancellationToken cancellationToken)
        {
            ValidateResourceNode(nodeId);
            using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken); budget.CancelAfter(TimeSpan.FromSeconds(3));
            var filter = Builders<BsonDocument>.Filter.Eq("_id", nodeId) & Builders<BsonDocument>.Filter.Eq("Tenant", tenant.ToLowerInvariant())
                & Builders<BsonDocument>.Filter.Gt("ExpiresAtUtc", DateTime.UtcNow);
            var row = await ResourceCollection(tenant, "framework_resource_latest").Find(filter, new FindOptions { MaxTime = TimeSpan.FromSeconds(2) })
                .Project(Builders<BsonDocument>.Projection.Include("Payload")).FirstOrDefaultAsync(budget.Token).ConfigureAwait(false);
            return row == null ? null : FrameworkResourceTelemetry.ParseSample(row["Payload"].AsString, nodeId);
        }

        public async Task<JObject> ReadResourceHistoryAsync(string tenant, string nodeId, DateTime fromUtc, DateTime toUtc, int take, CancellationToken cancellationToken)
        {
            ValidateResourceNode(nodeId); FrameworkResourceTelemetry.ValidateHistory(fromUtc, toUtc, take, DateTime.UtcNow);
            var fromSlot = ResourceSlot(fromUtc); var toSlot = ResourceSlot(toUtc.AddTicks(-1));
            var stride = Math.Max(1L, (long)Math.Ceiling((toSlot - fromSlot + 1m) / take));
            // Mongo 先按有索引的节点/时间范围筛选，再按等宽时间桶选择最后一条；最多返回 720 行。
            // Truncated 表示代表点省略了真实历史样本，不能把降采样曲线称为每次采样的完整明细。
            var match = new BsonDocument { ["Tenant"] = tenant.ToLowerInvariant(), ["NodeId"] = nodeId,
                ["SampleSlot"] = new BsonDocument { ["$gte"] = fromSlot, ["$lte"] = toSlot },
                ["ObservedAtUtc"] = new BsonDocument { ["$gte"] = fromUtc, ["$lt"] = toUtc } };
            var pipeline = new[]
            {
                new BsonDocument("$match", match), new BsonDocument("$sort", new BsonDocument("SampleSlot", 1)),
                new BsonDocument("$group", new BsonDocument
                {
                    ["_id"] = new BsonDocument("$floor", new BsonDocument("$divide", new BsonArray { new BsonDocument("$subtract", new BsonArray { "$SampleSlot", fromSlot }), stride })),
                    ["Payload"] = new BsonDocument("$last", "$Payload"), ["Count"] = new BsonDocument("$sum", 1)
                }), new BsonDocument("$sort", new BsonDocument("_id", 1)), new BsonDocument("$limit", take)
            };
            using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken); budget.CancelAfter(TimeSpan.FromSeconds(3));
            var rows = await ResourceCollection(tenant, "framework_resource_history").Aggregate<BsonDocument>(pipeline, new AggregateOptions { MaxTime = TimeSpan.FromSeconds(2), AllowDiskUse = false, BatchSize = take })
                .ToListAsync(budget.Token).ConfigureAwait(false);
            return new JObject
            {
                ["Rows"] = new JArray(rows.Select(x => FrameworkResourceTelemetry.ParseSample(x["Payload"].AsString, nodeId))),
                ["FromUtc"] = fromUtc.ToString("O"), ["ToUtc"] = toUtc.ToString("O"), ["Take"] = take,
                ["Truncated"] = rows.Any(x => x["Count"].ToInt64() > 1),
                ["BucketSeconds"] = stride * FrameworkResourceTelemetry.HistoryIntervalSeconds, ["Aggregation"] = "last-per-time-bucket"
            };
        }
        public async Task<JObject> ReadResourceNodesAsync(string tenant, CancellationToken cancellationToken)
        {
            const int limit = 100;
            using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            budget.CancelAfter(TimeSpan.FromSeconds(3));
            var filters = Builders<BsonDocument>.Filter;
            var rows = await ResourceCollection(tenant, "framework_resource_latest")
                .Find(filters.Eq("Tenant", tenant.ToLowerInvariant()) & filters.Gt("ExpiresAtUtc", DateTime.UtcNow),
                    new FindOptions { MaxTime = TimeSpan.FromSeconds(2) })
                .Sort(Builders<BsonDocument>.Sort.Descending("ObservedAtUtc")).Limit(limit + 1)
                .Project(Builders<BsonDocument>.Projection.Include("NodeId").Include("ObservedAtUtc").Exclude("_id"))
                .ToListAsync(budget.Token).ConfigureAwait(false);
            return new JObject
            {
                ["CurrentNodeId"] = FrameworkResourceTelemetry.NodeId,
                ["Truncated"] = rows.Count > limit,
                ["Nodes"] = JArray.FromObject(rows.Take(limit).Select(row => new
                { NodeId = row["NodeId"].AsString, LastObservedAtUtc = row["ObservedAtUtc"].ToUniversalTime() }))
            };
        }
        private static long ResourceSlot(DateTime date) => new DateTimeOffset(date).ToUnixTimeSeconds() / FrameworkResourceTelemetry.HistoryIntervalSeconds;
        private static void ValidateResourceNode(string nodeId) { if (!FrameworkResourceTelemetry.IsNodeId(nodeId)) throw new ArgumentException("TelemetryNodeRejected"); }
    }
}
