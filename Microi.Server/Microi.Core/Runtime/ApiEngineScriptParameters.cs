using System;
using System.Collections;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>Script business parameters are separate from the authenticated V8.CurrentUser.</summary>
    internal static class ApiEngineScriptParameters
    {
        // 仅由 HTTP 与显式 Key 调用入口设置。根正文以注解附在请求上，
        // 不占用业务字段名，也不能参与 OsClient、接口路由、鉴权等命名参数解析。
        private sealed record RootInput(JToken Value);

        internal static void SetRootInput(JObject request, JToken body)
        {
            if (body == null || body is JObject) return;
            request.RemoveAnnotations<RootInput>();
            request.AddAnnotation(new RootInput(body));
        }

        internal static JToken GetRootInput(JObject request) => request.Annotation<RootInput>()?.Value;

        internal static JObject CreateKeyedRequest(string key, object value)
        {
            // 旧式 Run(key) 和 Run(key, null) 继续使用原来的空请求对象。
            value ??= new ApiEngineParam();
            JObject request;
            // JObject 也实现了 IList。模块与数据源网关转发的命名参数必须保留字段，
            // 否则进入根值分支后会丢失 Id、FormEngineKey 和父子表授权链。
            if (value is JObject namedRequest)
            {
                request = namedRequest;
            }
            else if (value is JArray or JValue or IList or string or decimal || value.GetType().IsPrimitive)
            {
                request = new JObject();
                SetRootInput(request, value as JToken ?? JToken.FromObject(value));
            }
            else
            {
                request = JsonHelper.ToJObject(value);
            }
            request["ApiEngineKey"] = key;
            return request;
        }

        internal static JObject Copy(JObject source)
        {
            var result = new JObject();
            if (source == null) return result;
            foreach (var item in source)
            {
                // This host-only identity already has an independent snapshot in
                // V8.CurrentUser. Copying it into Param duplicates every role limit
                // and forwards that entire identity to native business arguments.
                if (string.Equals(item.Key, "_CurrentUser", StringComparison.OrdinalIgnoreCase)
                    || item.Key == "_McpDebugExecute" || item.Key == "_McpDebugV8Code") continue;
                result.Add(item.Key, item.Value);
            }
            return result;
        }
    }
}
