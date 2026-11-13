using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>收据必须有真实、完整且有效的 RequestId 单列唯一约束，不能把前缀或过滤索引当作全局幂等屏障。</summary>
    internal static class PasswordReceiptIndexPolicy
    {
        internal static bool HasFullRequestUnique(JArray evidence)
        {
            if (evidence == null) return false;
            return evidence.OfType<JObject>().GroupBy(r => Text(r, "IndexName"), StringComparer.Ordinal)
                .Any(group => !string.IsNullOrWhiteSpace(group.Key) && group.Count() == 1
                    && group.All(row => Text(row, "ColumnName").Equals("RequestId", StringComparison.OrdinalIgnoreCase)
                        && Number(row, "Ordinal") == 1 && Flag(row, "IsUnique")
                        && Flag(row, "IsValid") && Flag(row, "IsFull")));
        }

        // 数据库驱动可能返回 bool 或整数；字符串“true”/缺失值不能作为数据库证明。
        private static bool Flag(JObject row, string key) => row[key]?.Type == JTokenType.Boolean
            ? row[key].Value<bool>() : Number(row, key) == 1;
        private static long Number(JObject row, string key)
        {
            if (row[key]?.Type == JTokenType.Integer) return row[key].Value<long>();
            // Oracle NUMBER 的真实序号常由驱动映射为 decimal；只接受无小数且可精确表示的数值。
            if (row[key]?.Type == JTokenType.Float && row[key] is JValue value && value.Value is decimal number
                && decimal.Truncate(number) == number && number <= long.MaxValue && number >= long.MinValue)
                return (long)number;
            return long.MinValue;
        }
        private static string Text(JObject row, string key) => row[key]?.Type == JTokenType.String ? row[key].ToString() : "";
    }
}
