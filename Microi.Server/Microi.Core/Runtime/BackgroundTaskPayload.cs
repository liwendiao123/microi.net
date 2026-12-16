using System;
using System.IO;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using Dos.ORM;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    internal static class BackgroundTaskPayload
    {
        internal const int InlineLimit = 64 * 1024;
        internal const string Table = "mci_background_task_payload";
        internal const string Marker = "_MicroiTaskPayloadV1";
        private const string Prefix = "{\"" + Marker + "\":\"";
        private sealed class SchemaState { internal bool Ready; }
        private static readonly ConditionalWeakTable<DbSession, SchemaState> Schemas = new();
        private static readonly string[] PublicFields =
        {
            "ApiEngineKey", "BusinessId", "RequestHash", "ProfileHash", "RuntimeHash",
            "EnvelopeHash", "Mode", "Fingerprint", "OsClient"
        };

        internal static bool IsReference(string value) => value?.StartsWith(Prefix, StringComparison.Ordinal) == true;

        internal static bool Large(string value)
            => value != null && value.Length >= InlineLimit / 4 && Encoding.UTF8.GetByteCount(value) >= InlineLimit;

        internal static bool Supported(OsClientSecret client)
            => client?.Db?.Db?.DbProvider?.DatabaseType == DatabaseType.MySql;

        internal static string OwnerKey(BackgroundTaskRecord item)
        {
            if (string.IsNullOrEmpty(item.Id) || string.IsNullOrEmpty(item.OsClient))
                throw new InvalidDataException("后台任务缺少归属信息。");
            return Hash(new JArray(item.OsClient, item.Id, item.UserKey ?? "", item.ApiEngineKey ?? "",
                item.RuntimeOsClientType ?? "", item.RuntimeOsClientNetwork ?? "").ToString(Formatting.None));
        }

        internal static string Hash(string value)
            => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();

        internal static string Reference(string json)
        {
            using var input = new JsonTextReader(new StringReader(json)) { DateParseHandling = DateParseHandling.None };
            var source = JObject.Load(input);
            if (source.Property(Marker) != null) throw new InvalidDataException("后台任务参数包含保留字段。");
            var projection = new JObject { [Marker] = Hash(json) };
            foreach (var name in PublicFields)
                if (source[name] is JValue field && field.ToString().Length <= 512)
                    projection[name] = field.DeepClone();
            if (source["FrozenProfile"] is JObject profile && profile["Kind"] is JValue kind && kind.ToString().Length <= 80)
                projection["FrozenProfile"] = new JObject { ["Kind"] = kind.DeepClone() };
            return projection.ToString(Formatting.None);
        }

        internal static string Verify(string reference, string json)
        {
            if (string.IsNullOrEmpty(json) || IsReference(json) || !string.Equals(reference, Reference(json), StringComparison.Ordinal))
                throw new InvalidDataException("后台任务大参数缺失或校验失败，已中止本次执行。");
            return json;
        }

        internal static void EnsureTable(DbSession session)
        {
            var state = Schemas.GetOrCreateValue(session);
            lock (state)
            {
                if (state.Ready) return;
                // MySQL 5.7 联查两个元数据视图可能展开其它库的列。分别限定当前库和表，
                // 保留原有校验；并发建表时也必须检查最终落地的表是否支持事务。
                const string tableSql = @"SELECT COUNT(*) FROM information_schema.tables
                    WHERE table_schema=DATABASE() AND table_name='mci_background_task_payload' AND engine='InnoDB'";
                if (session.FromSql(tableSql).SetCommandTimeout(5).ToScalar<int>() == 0)
                {
                    session.FromSql(@"CREATE TABLE IF NOT EXISTS mci_background_task_payload (
                        OwnerKey char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
                        PayloadJson longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL
                    ) ENGINE=InnoDB").SetCommandTimeout(10).ExecuteNonQuery();
                    if (session.FromSql(tableSql).SetCommandTimeout(5).ToScalar<int>() != 1)
                        throw new InvalidDataException("后台任务独立参数表必须使用 InnoDB。");
                }
                if (session.FromSql(@"SELECT COUNT(*) FROM information_schema.columns
                    WHERE table_schema=DATABASE() AND table_name='mci_background_task_payload'
                    AND ((column_name='OwnerKey' AND column_key='PRI' AND character_maximum_length=64)
                    OR (column_name='PayloadJson' AND data_type='longtext' AND character_set_name='utf8mb4'))")
                    .SetCommandTimeout(5).ToScalar<int>() != 2)
                    throw new InvalidDataException("后台任务独立参数表结构不兼容。");
                state.Ready = true;
            }
        }

        internal static string ContinuationBody(BackgroundTaskRecord item, JObject nextParam, bool supported)
        {
            var param = nextParam ?? new JObject();
            var json = param.ToString(Formatting.None);
            if (!supported || !Large(json) || string.IsNullOrEmpty(item.RuntimeOsClientType)
                || string.IsNullOrEmpty(item.RuntimeOsClientNetwork) || param["_BackgroundTaskCheckpoint"] == null)
                return json;
            var withoutCheckpoint = new JObject();
            foreach (var field in param.Properties())
                if (field.Name != "_BackgroundTaskCheckpoint") withoutCheckpoint.Add(field.Name, field.Value.DeepClone());
            var payload = withoutCheckpoint.ToString(Formatting.None);
            if (!Large(payload)) return json;
            item.CheckpointJson = param["_BackgroundTaskCheckpoint"].ToString(Formatting.None);
            return payload;
        }

        internal static void Restore(OsClientSecret client, BackgroundTaskRecord item, DbTrans transaction)
        {
            if (item == null || !IsReference(item.ParamJson) || !Supported(client)) return;
            const string sql = "SELECT PayloadJson FROM mci_background_task_payload WHERE OwnerKey=@owner";
            var command = transaction == null ? client.Db.FromSql(sql) : transaction.FromSql(sql + " FOR UPDATE");
            var json = command.AddInParameter("owner", OwnerKey(item)).SetCommandTimeout(30).ToScalar<string>();
            item.StoredParamJson = item.ParamJson;
            item.ParamJson = Verify(item.StoredParamJson, json);
        }

        internal static bool Write(OsClientSecret client, BackgroundTaskRecord item, string json,
            DbTrans transaction, Func<DbTrans, string, bool> writeTask)
        {
            if (IsReference(json)) throw new InvalidDataException("不允许外部传入后台任务参数引用。");
            if (!Supported(client)) return writeTask(transaction, json);
            var separate = Large(json) && !string.IsNullOrEmpty(item.RuntimeOsClientType)
                && !string.IsNullOrEmpty(item.RuntimeOsClientNetwork);
            if (!separate && item.StoredParamJson == null) return writeTask(transaction, json);
            if (separate && item.StoredParamJson != null && item.StoredParamJson.StartsWith(Prefix + Hash(json) + "\"", StringComparison.Ordinal))
                return writeTask(transaction, item.StoredParamJson);
            var reference = separate ? Reference(json) : json;
            var owner = OwnerKey(item);
            EnsureTable(client.Db);
            using var owned = transaction == null ? client.Db.BeginTransaction() : null;
            var current = transaction ?? owned;
            try
            {
                if (!writeTask(current, reference))
                {
                    owned?.Rollback();
                    return false;
                }
                if (separate)
                {
                    current.FromSql(@"INSERT INTO mci_background_task_payload (OwnerKey,PayloadJson)
                        VALUES(@owner,@body) ON DUPLICATE KEY UPDATE PayloadJson=VALUES(PayloadJson)")
                        .AddInParameter("owner", owner).AddSensitiveInParameter("body", json).ExecuteNonQuery();
                }
                else
                {
                    current.FromSql("DELETE FROM mci_background_task_payload WHERE OwnerKey=@owner")
                        .AddInParameter("owner", owner).ExecuteNonQuery();
                }
                owned?.Commit();
                item.StoredParamJson = separate ? reference : null;
                return true;
            }
            catch
            {
                owned?.Rollback();
                throw;
            }
        }
    }
}
