using System;
using System.Collections.Generic;
using System.Data.Common;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using Dos.ORM;
using MySql.Data.MySqlClient;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>关键事故的独立 MySQL 持久存储。只使用已加载租户主库；建表由系统日志应用包交付。
    /// 业务池故障时使用有界无池连接，绝不共享业务事务或向普通 V8 开放任意 SQL。</summary>
    public sealed class RelationalIncidentRepository
    {
        public const string TableName = "mci_runtime_incident";
        public const int MaximumPayloadBytes = 256 * 1024;
        private static readonly SemaphoreSlim Connections = new SemaphoreSlim(2, 2);
        private const int RetentionBatchSize = 32;
        private const int RetentionCacheLimit = 1024;
        private static readonly TimeSpan RetentionSweepInterval = TimeSpan.FromMinutes(1);
        private readonly Func<string, DbSession> _resolve;
        private readonly object _retentionGate = new object();
        private readonly Dictionary<string, DateTime> _retentionNextSweep = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);
        public RelationalIncidentRepository() : this(Resolve) { }
        public RelationalIncidentRepository(Func<string, DbSession> resolve) { _resolve = resolve; }
        private static DbSession Resolve(string tenant)
        {
            if (OsClientExtend.ClientList.TryGetValue(tenant, out var client) && string.Equals(client.OsClient, tenant, StringComparison.OrdinalIgnoreCase)) return client.Db;
            throw new InvalidOperationException("IncidentTenantNotLoaded");
        }

        private DbConnection Open(string tenant)
        {
            if (string.IsNullOrWhiteSpace(tenant) || tenant.Length > 80) throw new ArgumentException("InvalidIncidentTenant");
            var db = _resolve(tenant)?.Db ?? throw new InvalidOperationException("IncidentDatabaseUnavailable");
            DbConnection connection;
            if (db.DbProviderFactory is MySqlConnector.MySqlConnectorFactory)
                connection = new MySqlConnector.MySqlConnection(new MySqlConnector.MySqlConnectionStringBuilder(db.ConnectionString)
                    { Pooling = false, ConnectionTimeout = 2, DefaultCommandTimeout = 2, UseAffectedRows = true }.ConnectionString);
            else if (db.DbProviderFactory is MySqlClientFactory)
                connection = new MySqlConnection(new MySqlConnectionStringBuilder(db.ConnectionString)
                    { Pooling = false, ConnectionTimeout = 2, DefaultCommandTimeout = 2, UseAffectedRows = true }.ConnectionString);
            else throw new NotSupportedException("IncidentRelationalProviderRequiresMySql");
            try { connection.Open(); return connection; } catch { connection.Dispose(); throw; }
        }

        private static void Bind(DbCommand command, string name, object value)
        {
            var parameter = command.CreateParameter();
            parameter.ParameterName = name;
            parameter.Value = value;
            command.Parameters.Add(parameter);
        }

        /// <summary>幂等键包含租户；原子版本比较防止多节点重放旧记录覆盖新证据。</summary>
        public void Save(string tenant, JObject incident)
        {
            var id = incident.Value<string>("Id");
            if (!Guid.TryParseExact(id, "N", out _) || !string.Equals(tenant, incident.Value<string>("Tenant"), StringComparison.OrdinalIgnoreCase)) throw new ArgumentException("InvalidIncidentIdentity");
            var payload = incident.ToString(Formatting.None);
            if (Encoding.UTF8.GetByteCount(payload) > MaximumPayloadBytes) throw new ArgumentException("IncidentPayloadTooLarge");
            var occurred = incident.Value<DateTime>("OccurredAtUtc").ToUniversalTime();
            var updated = incident.Value<DateTime>("UpdatedAtUtc").ToUniversalTime();
            var utcNow = DateTime.UtcNow;
            if (occurred < utcNow.AddDays(-14)) throw new ArgumentOutOfRangeException("OccurredAtUtc", "IncidentOutsideRetentionWindow");
            if (!Connections.Wait(0)) throw new InvalidOperationException("IncidentStorageBusy");
            try
            {
                using var connection = Open(tenant);
                using var command = connection.CreateCommand(); command.CommandTimeout = 2;
                command.CommandText = "INSERT INTO mci_runtime_incident (Id,Tenant,IncidentId,OccurredAtUtc,UpdatedVersion,Payload,Summary) VALUES (@id,@tenant,@incident,@at,@version,@payload,@summary) ON DUPLICATE KEY UPDATE Payload=IF(UpdatedVersion<=VALUES(UpdatedVersion),VALUES(Payload),Payload),Summary=IF(UpdatedVersion<=VALUES(UpdatedVersion),VALUES(Summary),Summary),UpdatedVersion=GREATEST(UpdatedVersion,VALUES(UpdatedVersion))";
                Bind(command, "@id", Identity(tenant, id)); Bind(command, "@tenant", tenant.ToLowerInvariant());
                Bind(command, "@incident", id); Bind(command, "@at", TimeText(occurred));
                Bind(command, "@version", updated.Ticks); Bind(command, "@payload", payload);
                Bind(command, "@summary", Summary(incident).ToString(Formatting.None));
                // UseAffectedRows 令 MySQL 的 upsert 返回 1=插入、2=更新、0=未变化。
                // 更新不增加行数，不必为每次快照反复扫描 512 条索引并申请清理锁。
                var inserted = command.ExecuteNonQuery() == 1;
                if (RequiresRetentionSweep(tenant, utcNow, inserted))
                {
                    var complete = false;
                    try { complete = SweepRetention(connection, tenant, utcNow); }
                    finally { RecordRetentionSweep(tenant, utcNow, complete); }
                }
            }
            finally { Connections.Release(); }
        }

        private bool RequiresRetentionSweep(string tenant, DateTime utcNow, bool inserted)
        {
            lock (_retentionGate)
            {
                if (!inserted && _retentionNextSweep.TryGetValue(tenant, out var next) && utcNow < next) return false;
                // 清理未完成时不建立新期限。即使本次新行已经提交，下一次幂等重试也应继续清理。
                _retentionNextSweep.Remove(tenant);
                return true;
            }
        }

        private void RecordRetentionSweep(string tenant, DateTime utcNow, bool complete)
        {
            lock (_retentionGate)
            {
                if (!complete)
                {
                    _retentionNextSweep.Remove(tenant);
                    return;
                }
                if (_retentionNextSweep.Count >= RetentionCacheLimit && !_retentionNextSweep.ContainsKey(tenant))
                    _retentionNextSweep.Remove(_retentionNextSweep.Keys.First());
                _retentionNextSweep[tenant] = utcNow.Add(RetentionSweepInterval);
            }
        }

        private static bool SweepRetention(DbConnection connection, string tenant, DateTime utcNow)
        {
            var tenantKey = tenant.ToLowerInvariant();
            using var trim = connection.CreateCommand();
            trim.CommandTimeout = 2;
            trim.CommandText = "DELETE FROM mci_runtime_incident WHERE Tenant=@tenant AND OccurredAtUtc<@expired ORDER BY OccurredAtUtc LIMIT 32";
            Bind(trim, "@tenant", tenantKey);
            Bind(trim, "@expired", TimeText(utcNow.AddDays(-14)));
            var expired = trim.ExecuteNonQuery();

            // 新事故仍立即清理超出 512 条的记录。历史积压每次最多删除 32 条，满批时续做。
            using var cutoff = connection.CreateCommand();
            cutoff.CommandTimeout = 2;
            cutoff.CommandText = "SELECT OccurredAtUtc,Id FROM mci_runtime_incident WHERE Tenant=@tenant ORDER BY OccurredAtUtc DESC,Id DESC LIMIT 1 OFFSET 511";
            Bind(cutoff, "@tenant", tenantKey);
            string oldest = null, oldestId = null;
            using (var reader = cutoff.ExecuteReader())
                if (reader.Read()) { oldest = reader.GetString(0); oldestId = reader.GetString(1); }
            if (oldest == null) return expired < RetentionBatchSize;

            trim.CommandText = "DELETE FROM mci_runtime_incident WHERE Tenant=@tenant AND (OccurredAtUtc<@expired OR (OccurredAtUtc=@expired AND Id<@oldestId)) ORDER BY OccurredAtUtc,Id LIMIT 32";
            trim.Parameters["@expired"].Value = oldest;
            Bind(trim, "@oldestId", oldestId);
            var excess = trim.ExecuteNonQuery();
            return expired < RetentionBatchSize && excess < RetentionBatchSize;
        }

        public IReadOnlyList<JObject> Read(string tenant, string incidentId = null)
        {
            if (incidentId != null && !Guid.TryParseExact(incidentId, "N", out _)) throw new ArgumentException("InvalidIncidentIdentity");
            if (!Connections.Wait(0)) throw new InvalidOperationException("IncidentStorageBusy");
            try
            {
                using var connection = Open(tenant);
                using var command = connection.CreateCommand(); command.CommandTimeout = 2;
                command.CommandText = incidentId == null
                    ? "SELECT Summary FROM mci_runtime_incident WHERE Tenant=@tenant AND OccurredAtUtc>=@expired ORDER BY OccurredAtUtc DESC LIMIT 50"
                    : "SELECT Payload FROM mci_runtime_incident WHERE Tenant=@tenant AND Id=@id AND OccurredAtUtc>=@expired LIMIT 1";
                Bind(command, "@tenant", tenant.ToLowerInvariant()); Bind(command, "@expired", TimeText(DateTime.UtcNow.AddDays(-14)));
                if (incidentId != null) Bind(command, "@id", Identity(tenant, incidentId));
                using var reader = command.ExecuteReader(); var result = new List<JObject>();
                while (reader.Read())
                {
                    var text = reader.GetString(0);
                    if (Encoding.UTF8.GetByteCount(text) <= MaximumPayloadBytes)
                    {
                        var value = JObject.Parse(text);
                        if (string.Equals(value.Value<string>("Tenant"), tenant, StringComparison.OrdinalIgnoreCase)) result.Add(value);
                    }
                }
                return result;
            }
            finally { Connections.Release(); }
        }
        public static JObject Summary(JObject value) => new JObject(new[] { "Id", "Tenant", "BootId", "NodeId", "OccurredAtUtc", "UpdatedAtUtc", "Trigger", "Status", "PeakRssBytes", "BuildVersion", "Evidence", "StorageKind" }
            .Where(k => value[k] != null).Select(k => new JProperty(k, value[k].DeepClone())));
        private static string TimeText(DateTime date) => date.ToUniversalTime().ToString("yyyy-MM-dd HH:mm:ss.fff", System.Globalization.CultureInfo.InvariantCulture);
        private static string Identity(string tenant, string id)
        {
            using var sha = SHA256.Create();
            return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(tenant.ToLowerInvariant() + ":" + id))).Replace("-", "").ToLowerInvariant().Substring(0, 32);
        }
    }
}
