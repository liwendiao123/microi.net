using System;
using System.Collections.Generic;
using System.Data;
using System.Globalization;
using System.Linq;
using Dos.ORM;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>固定目录协议的持久 CAS 存储；不会创建结构，也不接收 SQL 或连接参数。</summary>
    internal static class EnterpriseDirectoryStore
    {
        internal const string Prefix = "mci_enterprise_directory_";
        internal static readonly Dictionary<string, string[]> Columns =
            new Dictionary<string, string[]>(StringComparer.Ordinal)
            {
                ["tenant"] = new[] { "TargetOsClient", "DomainKey", "Mode", "PolicyEpoch", "PolicyJson", "MappingJson", "LastSyncTime", "LastError", "RuntimeType", "RuntimeNetwork", "ExitPlanHash", "ExitRequestId", "ExitStartedTime" },
                ["plan"] = new[] { "TargetOsClient", "DomainKey", "Status", "PlanHash", "SnapshotJson", "ResolutionJson", "SummaryJson", "ActorId", "ExpiresTime", "PreparationTaskId", "ResolutionHash" },
                ["link"] = new[] { "TargetOsClient", "DomainKey", "Kind", "SourceId", "TargetId", "State", "SourceHash", "TargetHash", "ManagedFieldsJson", "LastSyncTime" },
                ["membership"] = new[] { "TargetOsClient", "DomainKey", "SourceUserId", "TargetUserId", "Enabled", "RoleIdsJson", "JobIdsJson", "DepartmentIdsJson", "AuthorizationSource", "ExpiresTime", "AdoptedCredentialRevision", "IndependentCredentialRevision" },
                ["change"] = new[] { "TargetOsClient", "DomainKey", "Status", "Kind", "SourceId", "TargetId", "PayloadJson", "PolicyRevision", "AttemptCount", "LeaseOwner", "LeaseUntil", "LastError", "RequestId", "ActorId", "ExpectedTargetHash" },
                ["job_grant"] = new[] { "TargetOsClient", "DomainKey", "SourceJobId", "RoleIdsJson", "Enabled" },
                ["audit"] = new[] { "TargetOsClient", "DomainKey", "Action", "ActorId", "SubjectId", "ResultJson", "RequestId" }
            };

        internal static DbSession Master => OsClientExtend.GetClient(OsClientDefault.OsClient).Db;

        internal static string Table(string kind)
        {
            if (kind == null || !Columns.ContainsKey(kind)) throw new ArgumentException("目录存储类型无效。");
            return Prefix + kind;
        }

        internal static bool Installed(DbSession database) => database.TableExists(Prefix + "tenant");

        internal static JObject Read(string kind, string id, DbSession database = null)
        {
            EnterpriseDirectoryPolicy.Identifier(id);
            var row = (database ?? Master).FromSql("SELECT * FROM " + Table(kind)
                + " WHERE Id=@id AND RuntimeType=@type AND RuntimeNetwork=@network")
                .AddInParameter("id", id).AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("network", OsClientDefault.OsClientNetwork).First<dynamic>();
            return row == null ? null : NormalizeDates(JObject.FromObject((object)row));
        }

        internal static JArray List(string kind, JObject filters, int page, int take, DbSession database = null)
        {
            var table = Table(kind);
            var allowed = new HashSet<string>(Columns[kind].Concat(new[] { "Id", "Revision", "IsDeleted", "RuntimeType", "RuntimeNetwork" }), StringComparer.Ordinal);
            filters ??= new JObject();
            if (filters.Count > 8 || filters.Properties().Any(property => !allowed.Contains(property.Name)))
                throw new ArgumentException("目录筛选字段无效。");
            page = Math.Max(1, page);
            take = Math.Min(EnterpriseDirectoryPolicy.PageSize, Math.Max(1, take));
            var query = (database ?? Master).FromSql(
                "SELECT * FROM " + table + " WHERE (IsDeleted=0 OR IsDeleted IS NULL)"
                + string.Concat(filters.Properties().Select((property, index) => " AND " + property.Name + "=@f" + index))
                + " AND RuntimeType=@type AND RuntimeNetwork=@network ORDER BY Id" + Pagination(database ?? Master, page, take))
                .AddInParameter("type", OsClientDefault.OsClientType).AddInParameter("network", OsClientDefault.OsClientNetwork);
            var index = 0;
            foreach (var property in filters.Properties()) query.AddInParameter("f" + index++, Scalar(property.Value));
            return new JArray(query.ToList<dynamic>().Select(row => NormalizeDates(JObject.FromObject((object)row))));
        }

        /// <summary>只读取当前分区的一页，成员姓名在主库一次关联，过滤在分页前完成。</summary>
        internal static JObject Browse(DbSession database, string kind, string target, int page, string keyword)
        {
            EnterpriseDirectoryPolicy.Identifier(target, "目标系统");
            var join = kind switch
            {
                "membership" => " LEFT JOIN sys_user u ON u.Id=m.SourceUserId AND (u.IsDeleted=0 OR u.IsDeleted IS NULL)",
                "job_grant" => " LEFT JOIN diy_job j ON j.Id=m.SourceJobId AND (j.IsDeleted=0 OR j.IsDeleted IS NULL)",
                "change" => "",
                _ => throw new ArgumentException("无效的目录列表。")
            };
            var select = kind switch
            {
                "membership" => "m.*,u.Name AS SourceName,u.Account AS SourceAccount,u.DeptName AS SourceDepartment",
                "job_grant" => "m.*,j.JobName AS SourceName",
                _ => "m.Id,m.Revision,m.TargetOsClient,m.Kind,m.Status,m.AttemptCount,m.LastError"
            };
            var filter = kind == "membership" ? " AND (m.AuthorizationSource IS NULL OR m.AuthorizationSource<>'Released')" : "";
            keyword = (keyword ?? "").Trim();
            if (keyword.Length > 100) throw new ArgumentException("搜索词不能超过 100 个字符。");
            var searching = kind == "membership" && keyword.Length > 0;
            if (searching) filter += " AND (LOWER(u.Name) LIKE @term ESCAPE '!' OR LOWER(u.Account) LIKE @term ESCAPE '!' OR LOWER(u.DeptName) LIKE @term ESCAPE '!')";
            var from = " FROM " + Table(kind) + " m" + join + " WHERE (m.IsDeleted=0 OR m.IsDeleted IS NULL)"
                + " AND m.RuntimeType=@type AND m.RuntimeNetwork=@network AND m.TargetOsClient=@target" + filter;
            const int size = 100;
            var sort = kind == "change" ? " ORDER BY m.CreateTime DESC,m.Id" : " ORDER BY m.Id";
            var query = database.FromSql("SELECT " + select + from + sort + Pagination(database, page, size, lookAhead: true))
                .AddInParameter("type", OsClientDefault.OsClientType).AddInParameter("network", OsClientDefault.OsClientNetwork)
                .AddInParameter("target", target);
            if (searching) query.AddInParameter("term", "%" + keyword.ToLowerInvariant().Replace("!", "!!").Replace("%", "!%").Replace("_", "!_").Replace("[", "![") + "%");
            var rows = new JArray(query.ToList<dynamic>().Select(row => NormalizeDates(JObject.FromObject((object)row))));
            var more = rows.Count > size;
            if (more) rows.RemoveAt(size);
            return new JObject { ["Rows"] = rows, ["HasMore"] = more };
        }

        internal static JObject Cas(string kind, string id, long expectedRevision, JObject values, JObject admission = null)
        {
            var table = Table(kind);
            EnterpriseDirectoryPolicy.Identifier(id);
            if (values == null || values.Count == 0 || values.Properties().Any(property => !Columns[kind].Contains(property.Name))
                || values.ToString(Formatting.None).Length > 16777216)
                throw new ArgumentException("目录持久化字段无效或超过安全范围。");
            var database = Master;
            using var transaction = database.BeginTransaction(IsolationLevel.Serializable);
            if (admission != null) ValidateAdmission(transaction, admission);
            var found = transaction.FromSql("SELECT * FROM " + table + " WHERE Id=@id")
                .AddInParameter("id", id).First<dynamic>();
            var current = found == null ? null : JObject.FromObject((object)found);
            if (current != null && (current.Value<string>("RuntimeType") != OsClientDefault.OsClientType
                || current.Value<string>("RuntimeNetwork") != OsClientDefault.OsClientNetwork))
                throw new InvalidOperationException("目录记录不属于当前运行分区。");
            if ((current?.Value<long?>("Revision") ?? 0) != expectedRevision
                || (expectedRevision == 0 && current != null))
                throw new InvalidOperationException("目录记录已变化，请刷新后重新操作。");
            if (kind == "tenant" && values.Value<string>("Mode") is string nextMode)
            {
                var previousMode = current?.Value<string>("Mode") ?? "Independent";
                if (!EnterpriseDirectoryPolicy.CanTransition(previousMode, nextMode))
                    throw new InvalidOperationException("纳管状态转换无效。");
                if (previousMode != nextMode && values.Value<long?>("PolicyEpoch") != (current?.Value<long?>("PolicyEpoch") ?? 0) + 1)
                    throw new InvalidOperationException("纳管状态转换必须推进共享版本。");
            }
            var now = DateTime.UtcNow;
            var payload = (JObject)values.DeepClone();
            if (current == null)
            {
                payload["RuntimeType"] = OsClientDefault.OsClientType;
                payload["RuntimeNetwork"] = OsClientDefault.OsClientNetwork;
            }
            payload["Revision"] = expectedRevision + 1;
            payload["UpdateTime"] = now;
            string sql;
            if (current == null)
            {
                payload["Id"] = id;
                payload["CreateTime"] = now;
                payload["IsDeleted"] = 0;
                sql = "INSERT INTO " + table + " (" + string.Join(",", payload.Properties().Select(property => property.Name))
                    + ") VALUES (" + string.Join(",", payload.Properties().Select((property, index) => "@p" + index)) + ")";
            }
            else
                sql = "UPDATE " + table + " SET "
                    + string.Join(",", payload.Properties().Select((property, index) => property.Name + "=@p" + index))
                    + " WHERE Id=@id AND Revision=@revision";
            var command = transaction.FromSql(sql).AddInParameter("id", id).AddInParameter("revision", expectedRevision);
            var parameterIndex = 0;
            foreach (var property in payload.Properties())
            {
                var value = Scalar(property.Value);
                if ((property.Name.EndsWith("Time", StringComparison.Ordinal) || property.Name == "LeaseUntil")
                    && Columns[kind].Contains(property.Name)
                    && DateTimeOffset.TryParse(property.Value.ToString(), CultureInfo.InvariantCulture,
                        DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var timestamp))
                    value = timestamp.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
                command.AddInParameter("p" + parameterIndex++, value);
            }
            if (command.ExecuteNonQuery() != 1) throw new InvalidOperationException("目录并发写入冲突。");
            transaction.Commit();
            return Read(kind, id);
        }

        private static void ValidateAdmission(DbTrans transaction, JObject admission)
        {
            var policyRow = transaction.FromSql("SELECT Mode,PolicyEpoch FROM " + Prefix + "tenant WHERE Id=@id AND RuntimeType=@type AND RuntimeNetwork=@network")
                .AddInParameter("id", admission.Value<string>("PolicyId")).AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("network", OsClientDefault.OsClientNetwork).SetCommandTimeout(5).First<dynamic>();
            var policy = policyRow == null ? null : JObject.FromObject((object)policyRow);
            if (policy?.Value<string>("Mode") != "Managed" || policy.Value<long>("PolicyEpoch") != admission.Value<long>("PolicyEpoch"))
                throw new InvalidOperationException("同步纳管版本已失效。");
            if (string.IsNullOrEmpty(admission.Value<string>("ChangeId"))) return;
            var leaseRow = transaction.FromSql("SELECT Status,Revision,LeaseOwner,LeaseUntil FROM " + Prefix
                + "change WHERE Id=@id AND RuntimeType=@type AND RuntimeNetwork=@network")
                .AddInParameter("id", admission.Value<string>("ChangeId")).AddInParameter("type", OsClientDefault.OsClientType)
                .AddInParameter("network", OsClientDefault.OsClientNetwork).SetCommandTimeout(5).First<dynamic>();
            var lease = leaseRow == null ? null : NormalizeDates(JObject.FromObject((object)leaseRow));
            if (lease?.Value<string>("Status") != "Running" || lease.Value<long>("Revision") != admission.Value<long>("LeaseRevision")
                || lease.Value<string>("LeaseOwner") != admission.Value<string>("LeaseOwner")
                || !EnterpriseDirectoryPolicy.IsDeadlineCurrent(lease?["LeaseUntil"], DateTime.UtcNow))
                throw new InvalidOperationException("同步写入租约已失效。");
        }

        internal static object Scalar(JToken value)
        {
            if (value == null || value.Type == JTokenType.Null) return DBNull.Value;
            if (!(value is JValue scalar)) throw new ArgumentException("数据库参数必须为标量。");
            return scalar.Value ?? DBNull.Value;
        }

        private static JObject NormalizeDates(JObject row)
        {
            foreach (var property in row.Properties())
            {
                if (property.Value.Type == JTokenType.Date && property.Value is JValue scalar && scalar.Value is DateTime time)
                    property.Value = new JValue(time.Kind == DateTimeKind.Local ? time.ToUniversalTime()
                        : DateTime.SpecifyKind(time, DateTimeKind.Utc));
                else if ((property.Name.EndsWith("Time", StringComparison.Ordinal) || property.Name == "LeaseUntil")
                    && property.Value.Type == JTokenType.String
                    && DateTimeOffset.TryParse(property.Value.ToString(), CultureInfo.InvariantCulture,
                        DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var timestamp))
                    property.Value = new JValue(timestamp.UtcDateTime);
            }
            return row;
        }

        internal static string Pagination(DbSession database, int page, int take, bool lookAhead = false)
        {
            var offset = checked((Math.Max(1, page) - 1) * take);
            // 多取一行判断下一页，偏移始终按实际页容量计算，防止整百记录多出空页。
            if (lookAhead) take++;
            var provider = database.Db.DbProvider.DatabaseType;
            switch (provider)
            {
                case DatabaseType.MySql:
                case DatabaseType.PostgreSql:
                case DatabaseType.Sqlite3:
                case DatabaseType.KingBase:
                    return " LIMIT " + take + " OFFSET " + offset;
                case DatabaseType.SqlServer:
                case DatabaseType.SqlServer9:
                case DatabaseType.Oracle:
                case DatabaseType.DaMeng:
                    return " OFFSET " + offset + " ROWS FETCH NEXT " + take + " ROWS ONLY";
                default:
                    throw new InvalidOperationException("当前数据库尚未提供目录分页适配。");
            }
        }
    }
}
