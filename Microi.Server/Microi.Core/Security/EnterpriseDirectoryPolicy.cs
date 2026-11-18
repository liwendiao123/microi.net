using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>企业目录的可信协议边界；业务流程仍由固定官方接口引擎编排。</summary>
    public static class EnterpriseDirectoryPolicy
    {
        public const string EngineKey = "platform-enterprise-directory";
        public const string WorkerKey = "platform-enterprise-directory-worker";
        public const string SessionKey = "platform-enterprise-session";
        public const string Protocol = "EnterpriseDirectory/1";
        public const int PageSize = 100;
        public const int MaximumTargets = 100;
        public const int MaximumBatch = 100;

        private static readonly Dictionary<string, string> Tables = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["User"] = "sys_user",
            ["Department"] = "sys_dept",
            ["Job"] = "diy_job",
            ["Role"] = "sys_role"
        };

        private static readonly Dictionary<string, HashSet<string>> Fields =
            new Dictionary<string, HashSet<string>>(StringComparer.Ordinal)
            {
                ["User"] = Set("Account", "Name", "Email", "Phone", "Avatar", "HeadImgUrl", "State", "DeptId", "DeptName", "DeptIds", "Jobs"),
                ["Department"] = Set("Name", "ParentId", "Code", "Sort", "State"),
                ["Job"] = Set("JobName", "JobLevel", "Depts"),
                ["Role"] = Set("Name", "Remark", "BaseLimit", "DeptIds", "IsDeleted")
            };

        public static string[] Kinds => Tables.Keys.ToArray();

        public static string Table(string kind)
        {
            if (kind == null || !Tables.TryGetValue(kind, out var table))
                throw new ArgumentException("目录资源类型无效。");
            return table;
        }

        public static string Identifier(string value, string label = "标识")
        {
            if (string.IsNullOrWhiteSpace(value) || !Regex.IsMatch(value, "^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$"))
                throw new ArgumentException(label + "无效。");
            return value;
        }

        public static JObject ValidatePatch(string kind, JObject patch)
        {
            Table(kind);
            if (patch == null || patch.Count == 0 || patch.Count > 20
                || patch.ToString(Formatting.None).Length > 32768)
                throw new ArgumentException("目录变更为空或超过安全范围。");
            var result = new JObject();
            foreach (var property in patch.Properties())
            {
                if (!Fields[kind].Contains(property.Name))
                    throw new ArgumentException("不允许同步字段：" + property.Name);
                if (property.Value.Type != JTokenType.String && property.Value.Type != JTokenType.Null
                    && property.Value.Type != JTokenType.Integer && property.Value.Type != JTokenType.Boolean)
                    throw new ArgumentException("目录字段必须是标量；关联集合使用规范 JSON 字符串。");
                if (property.Value.Type == JTokenType.String && property.Value.ToString().Length > 8000)
                    throw new ArgumentException("目录字段长度超限。");
                result[property.Name] = property.Value.DeepClone();
            }
            if (kind == "User" && result["State"] != null
                && result["State"].Type != JTokenType.Null
                && result["State"].ToString() != "1" && result["State"].ToString() != "0"
                && result["State"].ToString() != "2")
                throw new ArgumentException("账号状态无效。");
            if (kind == "Role" && result["IsDeleted"] != null && result.Value<int>("IsDeleted") != 1)
                throw new ArgumentException("角色退役只允许软删除。");
            return result;
        }

        public static string Canonical(JToken token)
        {
            if (token == null) return "null";
            return Normalize(token).ToString(Formatting.None);
        }

        public static string Hash(JToken token)
        {
            using var algorithm = SHA256.Create();
            return BitConverter.ToString(algorithm.ComputeHash(Encoding.UTF8.GetBytes(Canonical(token))))
                .Replace("-", "").ToLowerInvariant();
        }

        public static string ObjectKey(string owner, string target, string kind, string localId)
        {
            Identifier(owner, "主租户");
            Identifier(target, "目标租户");
            Table(kind);
            Identifier(localId, "记录");
            return Hash(new JArray(owner.ToLowerInvariant(), target.ToLowerInvariant(), kind, localId));
        }

        public static bool IsProtectedAccount(JObject user)
        {
            return user == null || string.Equals(user.Value<string>("Account"), "admin", StringComparison.OrdinalIgnoreCase)
                || (user.Value<int?>("Level") ?? 0) >= DiyCommon.MaxRoleLevel;
        }

        /// <summary>按同一UTC时刻核对成员/租约期限；非空损坏值必须拒绝，不能降级为永久有效。</summary>
        internal static bool IsDeadlineCurrent(JToken value, DateTime utcNow, bool allowEmpty = false)
        {
            if (value == null || value.Type == JTokenType.Null || string.IsNullOrWhiteSpace(value.ToString()))
                return allowEmpty;
            DateTimeOffset deadline;
            if (value is JValue scalar && scalar.Value is DateTime time)
                deadline = new DateTimeOffset(time.Kind == DateTimeKind.Local ? time.ToUniversalTime()
                    : DateTime.SpecifyKind(time, DateTimeKind.Utc));
            else if (value is JValue offsetScalar && offsetScalar.Value is DateTimeOffset offset)
                deadline = offset;
            else if (!DateTimeOffset.TryParse(value.ToString(), CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out deadline))
                return false;
            return deadline.UtcDateTime > utcNow;
        }

        public static bool CanTransition(string before, string after)
        {
            if (before == after) return true;
            return (before, after) switch
            {
                ("Independent", "Prepared") => true,
                ("Observed", "Prepared") => true,
                ("Independent", "Observed") => true,
                ("Observed", "Independent") => true,
                ("Prepared", "Managed") => true,
                ("Prepared", "Independent") => true,
                ("Managed", "Detaching") => true,
                ("Detaching", "Independent") => true,
                ("Detaching", "Managed") => true,
                _ => false
            };
        }

        public static string[] ParseIds(JToken token, int maximum = MaximumBatch)
        {
            if (!(token is JArray values) || values.Count > maximum
                || values.Any(value => value.Type != JTokenType.String))
                throw new ArgumentException("标识列表无效。");
            var result = values.Select(value => Identifier(value.ToString())).ToArray();
            if (result.Distinct(StringComparer.OrdinalIgnoreCase).Count() != result.Length)
                throw new ArgumentException("标识列表不能重复。");
            return result;
        }

        private static JToken Normalize(JToken value)
        {
            if (value is JObject source)
                return new JObject(source.Properties().OrderBy(property => property.Name, StringComparer.Ordinal)
                    .Select(property => new JProperty(property.Name, Normalize(property.Value))));
            if (value is JArray array) return new JArray(array.Select(Normalize));
            return value.DeepClone();
        }

        private static HashSet<string> Set(params string[] values) =>
            new HashSet<string>(values, StringComparer.Ordinal);
    }
}
