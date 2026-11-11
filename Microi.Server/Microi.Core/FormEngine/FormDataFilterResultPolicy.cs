using System;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>读取过滤事件的显式失败结果必须终止读取；普通数据加工返回值保持兼容。</summary>
    public static class FormDataFilterResultPolicy
    {
        public static bool TryGetFailure(object result, out int code, out string message)
        {
            code = 0;
            message = "记录读取被业务规则拒绝。";
            if (result == null || !TryRead(result, "Code", out var rawCode)) return false;
            rawCode = Unwrap(rawCode);
            if (rawCode != null && !(rawCode is bool)
                && decimal.TryParse(Convert.ToString(rawCode, CultureInfo.InvariantCulture),
                    NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint
                        | NumberStyles.AllowLeadingWhite | NumberStyles.AllowTrailingWhite,
                    CultureInfo.InvariantCulture, out var number))
            {
                if (number == 1) return false;
                if (number >= int.MinValue && number <= int.MaxValue && number == decimal.Truncate(number))
                    code = (int)number;
            }
            if (TryRead(result, "Msg", out var rawMessage))
            {
                var text = Unwrap(rawMessage) as string;
                if (!string.IsNullOrWhiteSpace(text)) message = text.Length > 2000 ? text.Substring(0, 2000) : text;
            }
            return true;
        }

        private static object Unwrap(object value)
        {
            return value is JValue scalar ? scalar.Value : value;
        }

        // 不序列化整条业务对象，避免普通加工事件返回大行数据时产生额外分配或泄露。
        private static bool TryRead(object value, string name, out object field)
        {
            field = null;
            if (value is JObject json)
            {
                if (!json.TryGetValue(name, StringComparison.Ordinal, out var token)) return false;
                field = token;
                return true;
            }
            if (value is IDictionary<string, object> dictionary) return dictionary.TryGetValue(name, out field);
            var property = value.GetType().GetProperty(name, BindingFlags.Public | BindingFlags.Instance);
            if (property == null || property.GetIndexParameters().Length != 0 || !property.CanRead) return false;
            try { field = property.GetValue(value); }
            catch { field = null; }
            return true;
        }
    }
}
