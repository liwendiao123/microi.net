using System;
using System.Text.RegularExpressions;
using Dos.ORM.Platform;

namespace Microi.net
{
    /// <summary>新增字段名的有界规则；目标库必须使用已解析的真实配置，不从主库猜外接库能力。</summary>
    public static class DiyFieldIdentifierPolicy
    {
        public const int AbsoluteMaximumLength = 64;
        public const int LegacyMaximumLength = 30;
        public static bool IsValidAbsoluteName(string name)
        {
            // 空名称保留现有平台自动命名；非空名称与DDL现有ASCII标识符规则一致。
            return string.IsNullOrEmpty(name) || name.Length <= AbsoluteMaximumLength
                && Regex.IsMatch(name, "^[A-Za-z_][A-Za-z0-9_]*$");
        }
        public static int MaximumLengthForTarget(string configuredTargetDatabaseType)
        {
            // unknown/空配置沿用正式resolver失败，不能默默按MySQL放开。
            DatabaseConfigurationResolver.Resolve(configuredTargetDatabaseType);
            switch (configuredTargetDatabaseType.Trim().ToLowerInvariant())
            {
                case "mysql":
                case "mysql5.7":
                case "mysql8": return AbsoluteMaximumLength;
                // OceanBase等兼容协议也保持旧限制；本次不宣称其长标识符兼容性已验收。
                default: return LegacyMaximumLength;
            }
        }
        public static bool IsValidForTarget(string name, string configuredTargetDatabaseType)
        {
            var maximum = MaximumLengthForTarget(configuredTargetDatabaseType);
            return IsValidAbsoluteName(name) && (name?.Length ?? 0) <= maximum;
        }
    }
}
