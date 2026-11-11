using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>业务失败回包的有界、脱敏持久投影；不把整包、凭据或任意大对象留在任务详情。</summary>
    internal static class BackgroundTaskBusinessFailure
    {
        internal const int MaximumCharacters = 12000;
        internal const int MaximumNodes = 256;
        internal const int MaximumDepth = 8;

        internal static JObject Project(JObject result)
        {
            if (result == null) return new JObject();
            var remaining = 6000; // 最坏情况下 JSON 转义放大后仍低于日志脱敏入口的 16Ki 字符边界。
            var nodes = MaximumNodes;
            var truncated = false;
            JToken Copy(JToken value, int depth)
            {
                if (depth > MaximumDepth || --nodes < 0 || remaining <= 0)
                { truncated = true; return JValue.CreateNull(); }
                if (value is JObject obj)
                {
                    var copy = new JObject();
                    foreach (var property in obj.Properties())
                    {
                        if (remaining < property.Name.Length + 8 || nodes <= 0)
                        { truncated = true; break; }
                        remaining -= property.Name.Length + 8;
                        var key = property.Name.ToLowerInvariant();
                        copy[property.Name] = key.Contains("signature") || key.Contains("credential")
                            || key.Contains("privatekey") || key.Contains("certificate") ? new JValue("***") : Copy(property.Value, depth + 1);
                    }
                    return copy;
                }
                if (value is JArray array)
                {
                    var copy = new JArray();
                    foreach (var entry in array)
                    {
                        if (remaining <= 0 || nodes <= 0) { truncated = true; break; }
                        remaining -= 2;
                        copy.Add(Copy(entry, depth + 1));
                    }
                    return copy;
                }
                if (value.Type == JTokenType.String)
                {
                    var text = value.Value<string>() ?? "";
                    var length = Math.Min(text.Length, Math.Min(2048, remaining));
                    remaining -= length;
                    if (length != text.Length) truncated = true;
                    // 必须在截断前脱敏；否则切断敏感赋值可能使残余片段失去识别条件。
                    var inspected = text.Substring(0, Math.Min(text.Length, 16384));
                    var lower = inspected.ToLowerInvariant();
                    var safe = lower.Contains("bearer ") || lower.Contains("-----begin ")
                        || lower.Contains("x-amz-") || lower.Contains("?signature=") || lower.Contains("&signature=")
                        || lower.Contains("?ticket=") || lower.Contains("&ticket=")
                        ? "[敏感凭据或临时访问地址已隐藏]" : OperationalLogStorage.SanitizeContent(inspected);
                    return new JValue(safe.Length <= length ? safe : safe.Substring(0, length));
                }
                remaining -= 32;
                return value.DeepClone();
            }
            var projected = (JObject)Copy(result, 0);
            var serialized = projected.ToString(Formatting.None);
            if (serialized.Length > MaximumCharacters)
                return new JObject { ["Code"] = 0, ["ResultTruncated"] = true,
                    ["ReasonCode"] = "BusinessFailureResultTooLarge" };
            // 复用运行日志的结构化敏感字段规则，含多层 JSON 字符串；不修改原接口回包。
            projected = JObject.Parse(OperationalLogStorage.SanitizeContent(serialized));
            if (truncated) projected["ResultTruncated"] = true;
            return projected;
        }

        internal static void Capture(BackgroundTaskRecord item, JObject result)
        {
            if (result == null) return;
            item.Result = Project(result);
            item.ResultJson = item.Result.ToString(Formatting.None);
        }
    }
}
