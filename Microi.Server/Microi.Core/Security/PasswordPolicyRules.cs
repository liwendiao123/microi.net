using System;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>当前租户 sys_config 的纯规则解析；不缓存策略、不读取用户提交的策略。</summary>
    public sealed class TenantPasswordPolicy
    {
        public int MinimumLength { get; }
        public int? MaximumLength { get; }
        public bool RequireNumber { get; }
        public bool RequireUpperAndLower { get; }
        public bool RequireSpecial { get; }
        public bool ForceFirstPasswordChange { get; }

        internal TenantPasswordPolicy(int minimum, int? maximum, bool number, bool upperLower, bool special, bool firstChange)
        {
            MinimumLength = minimum; MaximumLength = maximum; RequireNumber = number;
            RequireUpperAndLower = upperLower; RequireSpecial = special; ForceFirstPasswordChange = firstChange;
        }
    }

    public static class PasswordPolicyRules
    {
        private static readonly string[] HistoricalSpecialCharacters = {
            "~", "`", "!", "@", "#", "$", "%", "^", "&", "*", "(", ")", "-", "_", "=", "+", "[", "{", "]", "}", "\\",
            "、", "【", "】", "|", "·", ";", ":", "\"", "'", ",", "<", "《", "。", ".", "》", ">", "/", "?", "？", "、", "￥", "……"
        };

        public static TenantPasswordPolicy Resolve(JObject trustedSysConfig)
        {
            var minimum = Integer(trustedSysConfig, "PwdShortestLength");
            if (minimum < 0) throw new InvalidOperationException("PasswordPolicyMinimumLengthInvalid");
            // 保留已有语义：未指定最短长度时为6–20；显式正数沿用既有无额外最大长度。
            return new TenantPasswordPolicy(minimum == 0 ? 6 : minimum, minimum == 0 ? (int?)20 : null,
                Flag(trustedSysConfig, "PwdContainNumber"), Flag(trustedSysConfig, "PwdContainUpperLower"),
                Flag(trustedSysConfig, "PwdContainSpecial"), Flag(trustedSysConfig, "PwdForceFirstChange"));
        }

        public static string Validate(string password, TenantPasswordPolicy policy)
        {
            if (policy == null) throw new ArgumentNullException(nameof(policy));
            if (string.IsNullOrWhiteSpace(password)) return "新密码不能为空！";
            if (password.Length < policy.MinimumLength) return "密码最低长度：" + policy.MinimumLength;
            if (policy.MaximumLength.HasValue && password.Length > policy.MaximumLength.Value) return "密码长度必须为6到20位。";
            if (policy.RequireNumber && !password.Any(ch => ch >= '0' && ch <= '9')) return "密码必须包含数字！";
            if (policy.RequireUpperAndLower && (!password.Any(ch => ch >= 'A' && ch <= 'Z') || !password.Any(ch => ch >= 'a' && ch <= 'z')))
                return "密码必须同时包含大写字母和小写字母！";
            if (policy.RequireSpecial && !HistoricalSpecialCharacters.Any(password.Contains)) return "密码必须包含特殊字符！";
            return string.Empty;
        }

        private static JToken Value(JObject config, string name)
        {
            var values = config?.Properties().Where(p => string.Equals(p.Name, name, StringComparison.OrdinalIgnoreCase)).ToList();
            if (values?.Count > 1) throw new InvalidOperationException("PasswordPolicyDuplicateField");
            return values?.SingleOrDefault()?.Value;
        }

        private static bool Empty(JToken value) => value == null || value.Type == JTokenType.Null
            || (value.Type == JTokenType.String && string.IsNullOrWhiteSpace(value.Value<string>()));

        private static int Integer(JObject config, string name)
        {
            var value = Value(config, name); if (Empty(value)) return 0;
            if ((value.Type == JTokenType.Integer || value.Type == JTokenType.String)
                && int.TryParse(value.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var result)) return result;
            throw new InvalidOperationException("PasswordPolicyIntegerInvalid");
        }

        private static bool Flag(JObject config, string name)
        {
            var value = Value(config, name); if (Empty(value)) return false;
            if (value.Type == JTokenType.Boolean) return value.Value<bool>();
            var text = value.ToString();
            if ((value.Type == JTokenType.Integer || value.Type == JTokenType.String) && text == "1") return true;
            if ((value.Type == JTokenType.Integer || value.Type == JTokenType.String) && text == "0") return false;
            if (value.Type == JTokenType.String && bool.TryParse(text, out var result)) return result;
            throw new InvalidOperationException("PasswordPolicyFlagInvalid");
        }
    }
}
