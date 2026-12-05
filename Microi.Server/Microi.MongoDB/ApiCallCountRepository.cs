using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Microi.net
{
    public partial class V8MongoDB
    {
        internal static async Task WriteApiCallCountBatchAsync(string tenant,
            IEnumerable<KeyValuePair<ApiCallCountKey, ApiCallCountDelta>> deltas, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var collection = MongodbClient<BsonDocument>.MongodbInfoClient(CreateTenantMongoHost(tenant, "api_call_count"));
            foreach (var batch in deltas.Chunk(512))
            {
                cancellationToken.ThrowIfCancellationRequested();
                var writes = batch.Select(entry => BuildApiCallCountUpdate(tenant, entry.Key.ApiEngineKey, entry.Value)).ToArray();
                try
                {
                    var result = await collection.BulkWriteAsync(writes, new BulkWriteOptions { IsOrdered = false }, cancellationToken)
                        .ConfigureAwait(false);
                    if (!result.IsAcknowledged) throw new InvalidOperationException("ApiCallCountWriteUnacknowledged");
                }
                catch (MongoBulkWriteException<BsonDocument> error) when (error.WriteConcernError == null
                    && error.UnprocessedRequests.Count == 0 && error.WriteErrors.Count > 0
                    && error.WriteErrors.All(item => item.Category == ServerErrorCategory.DuplicateKey))
                {
                    // 并行首次插入只重试服务端明确拒绝的条目，并以原租户及接口 Key 确认胜出文档。
                    var retries = error.WriteErrors.Select(item =>
                        new UpdateOneModel<BsonDocument>(writes[item.Index].Filter, writes[item.Index].Update)).ToArray();
                    var result = await collection.BulkWriteAsync(retries, new BulkWriteOptions { IsOrdered = false }, cancellationToken)
                        .ConfigureAwait(false);
                    if (!result.IsAcknowledged || result.MatchedCount != retries.Length) throw;
                }
            }
        }

        internal static UpdateOneModel<BsonDocument> BuildApiCallCountUpdate(string tenant, string key, ApiCallCountDelta value)
        {
            // 原字段匹配仍能更新历史 ObjectId。只有新文档使用稳定 ObjectId，防止两节点首次插入各建一条。
            var insertId = new ObjectId(SHA256.HashData(Encoding.UTF8.GetBytes(tenant + "\0" + key)).AsSpan(0, 12).ToArray());
            var filter = Builders<BsonDocument>.Filter.Eq("ApiEngineKey", key)
                       & Builders<BsonDocument>.Filter.Eq("OsClient", tenant);
            var update = Builders<BsonDocument>.Update
                .Inc("CallCount", value.Count)
                .Max("LastCallTime", value.LastCallUtc)
                .SetOnInsert("_id", insertId)
                .SetOnInsert("ApiEngineKey", key)
                .SetOnInsert("Name", value.Name ?? key)
                .SetOnInsert("OsClient", tenant)
                .SetOnInsert("CreateTime", value.FirstCallUtc);
            return new UpdateOneModel<BsonDocument>(filter, update) { IsUpsert = true };
        }
    }
}
