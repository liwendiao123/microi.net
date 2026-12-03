using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    // Physical collection is controlled by the deployment's main SaaS row. The request
    // path only reads the last immutable policy and never waits for Redis or the database.
    internal sealed class ObservabilityCollectionPolicy
    {
        internal const string Field = "ObservabilityPolicy";
        internal const int MaxRetentionDays = 3650;
        private static readonly string[] Collectors =
        {
            "Requests", "HttpTraffic", "TrafficDetails", "ApiEngineLogs",
            "NetworkInterfaces", "DiskIo", "ResourceHistory"
        };
        private static ObservabilityCollectionPolicy _current = new(new(), 0);
        private static string _loadedValue;
        private readonly HashSet<string> _disabled;

        private ObservabilityCollectionPolicy(HashSet<string> disabled, int retentionDays)
        {
            _disabled = disabled;
            RetentionDays = retentionDays;
        }

        internal static ObservabilityCollectionPolicy Current => Volatile.Read(ref _current);
        internal bool Enabled(string collector) => !_disabled.Contains(collector);
        internal int RetentionDays { get; }

        internal static void Refresh()
        {
            var raw = ConfigHelper.GetRuntimeConfigurationValue("SystemObservability:" + Field);
            if (string.Equals(raw, _loadedValue, StringComparison.Ordinal)) return;
            // Malformed values fail toward monitoring and permanent retention.
            ObservabilityCollectionPolicy policy;
            try { policy = ParseStored(raw); }
            catch (Exception error) when (error is JsonException || error is ArgumentException)
            { policy = ParseStored(null); }
            Volatile.Write(ref _current, policy);
            _loadedValue = raw;
        }

        internal static ObservabilityCollectionPolicy ParseStored(string raw) =>
            string.IsNullOrWhiteSpace(raw) ? new(new(), 0) : raw.Length > 4096
                ? throw new ArgumentException("监控配置长度无效。") : Parse(JObject.Parse(raw));

        internal static ObservabilityCollectionPolicy Parse(JObject request)
        {
            if (request?["DisabledCollectors"] is not JArray disabled || disabled.Count > Collectors.Length
                || request["RetentionDays"] is not JValue days
                || (days.Type != JTokenType.Integer && days.Type != JTokenType.Float)
                || !decimal.TryParse(days.ToString(Formatting.None), System.Globalization.NumberStyles.Float,
                    System.Globalization.CultureInfo.InvariantCulture, out var parsedDays)
                || parsedDays != decimal.Truncate(parsedDays) || parsedDays < 0 || parsedDays > MaxRetentionDays)
                throw new ArgumentException("采集选项无效或日志留存天数超出范围。");

            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var token in disabled)
            {
                if (token.Type != JTokenType.String || !Collectors.Contains(token.Value<string>(), StringComparer.Ordinal)
                    || !names.Add(token.Value<string>()))
                    throw new ArgumentException("存在未知或重复的监控项。");
            }
            return new ObservabilityCollectionPolicy(names, (int)parsedDays);
        }

        internal JObject ToJson() => new()
        {
            ["DisabledCollectors"] = new JArray(Collectors.Where(_disabled.Contains)),
            ["RetentionDays"] = RetentionDays
        };

        internal static string Revision(string raw) =>
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw ?? ""))).ToLowerInvariant();

        internal static MicroiLockParam MutationLock(string tenant, CancellationToken cancellationToken) => new()
        {
            OsClient = tenant,
            Key = $"Microi:{tenant.ToLowerInvariant()}:ObservabilityPolicy",
            Expiry = TimeSpan.FromSeconds(30),
            AcquireTimeout = TimeSpan.FromSeconds(2),
            CancellationToken = cancellationToken
        };

        internal static async Task<string> ReadPersistedAsync(string tenant)
        {
            var (client, id) = GetPolicyOwner(tenant);
            var result = await client.Db.FromSql($"SELECT {Column(client, Field)} FROM {Column(client, "sys_osclients")} WHERE {Filter(client)}")
                .AddInParameter("id", id).AddInParameter("tenant", tenant).ToScalarAsync().ConfigureAwait(false);
            return result == null || result is DBNull ? null : Convert.ToString(result);
        }

        internal static async Task<bool> WritePersistedAsync(string tenant, string previous, string value)
        {
            var (client, id) = GetPolicyOwner(tenant);
            var field = Column(client, Field);
            var command = client.Db.FromSql($"UPDATE {Column(client, "sys_osclients")} SET {field} = @newPolicy WHERE {Filter(client)}"
                    + (previous == null ? $" AND {field} IS NULL" : $" AND {field} = @oldPolicy"))
                .AddInParameter("id", id).AddInParameter("tenant", tenant).AddInParameter("newPolicy", value);
            if (previous != null) command.AddInParameter("oldPolicy", previous);
            var affected = await command.ExecuteNonQueryAsync().ConfigureAwait(false);
            return affected == 1;
        }

        private static (OsClientSecret Client, string Id) GetPolicyOwner(string tenant)
        {
            if (!FrameworkResourceTelemetry.CanReadHost(tenant, OsClientDefault.OsClient, true))
                throw new InvalidOperationException("只有当前 API 的主租户可以管理节点监控配置。");
            var client = OsClientExtend.GetClient(OsClientDefault.OsClient);
            var id = client?.OsClientModel?["Id"]?.ToString();
            if (string.IsNullOrWhiteSpace(id) || client?.Db == null)
                throw new InvalidOperationException("主租户 SaaS 配置未就绪。");
            return (client, id);
        }

        private static string Column(OsClientSecret client, string name) => client.Db.LeftToken + name + client.Db.RightToken;

        private static string Filter(OsClientSecret client) =>
            $"{Column(client, "Id")} = @id AND {Column(client, "OsClient")} = @tenant"
            + $" AND ({Column(client, "IsDeleted")} IS NULL OR {Column(client, "IsDeleted")} = 0)";
    }
}
