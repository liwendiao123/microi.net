using System;
using System.Collections.Generic;
using System.Dynamic;
using Newtonsoft.Json;

namespace Microi.net
{
    internal static class ApiEngineNumericResult
    {
        internal static bool TryRead(object result, out int code, out double data)
        {
            code = default;
            data = default;
            // 只直接读取 Jint 产生的标准数字响应。其他形状及已配置的 Json.NET
            // 自定义转换仍由原来的事务判定处理，避免把序列化失败改成回滚或提交。
            if (result is not ExpandoObject properties || JsonConvert.DefaultSettings != null)
                return false;
            var fields = (IDictionary<string, object>)properties;
            if (fields.Count != 2 || !fields.TryGetValue("Code", out var rawCode)
                || !fields.TryGetValue("Data", out var rawData))
                return false;

            code = rawCode switch
            {
                int value when value is 0 or 1 => value,
                double value when value is 0 or 1 => (int)value,
                _ => -1
            };
            if (code == -1) return false;
            if (rawData is int integer)
            {
                data = integer;
                return true;
            }
            if (rawData is double number && double.IsFinite(number))
            {
                data = number;
                return true;
            }
            return false;
        }
    }
}
