using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net.Api
{
    /// <summary>
    /// 无公开路由的媒体并发配置身份适配器。业务动作由 Managed 接口引擎分派，
    /// 当前真实会话从宿主读取，不允许参数伪造用户或租户。
    /// </summary>
    public sealed class LocalMediaLimitsRuntime : IPlatformApiRuntime
    {
        public async Task<object> ExecuteAsync(string action, JObject parameters)
        {
            var token = await DiyToken.GetCurrentToken(false).ConfigureAwait(false);
            return await V8McpLogic.ManageSaasLocalMediaLimits(action, NormalizeIntegerParameters(action, parameters), token,
                DiyHttpContext.Current?.RequestAborted ?? CancellationToken.None).ConfigureAwait(false);
        }

        // Jint 将 JavaScript number 转成 CLR double。只在此已受管入口无损恢复
        // 整数参数，再交给原有范围、版本和租户校验。MCP 仍保留严格 JSON 合同。
        internal static JObject NormalizeIntegerParameters(string action, JObject parameters)
        {
            if (parameters == null) return parameters;
            JObject copy;
            switch (action)
            {
                case "Plan":
                case "Save":
                    copy = (JObject)parameters.DeepClone();
                    NormalizeInteger(copy, "ImageConcurrency");
                    NormalizeInteger(copy, "VideoConcurrency");
                    return copy;
                case "PlanTimeouts":
                case "SaveTimeouts":
                    if (parameters["Timeouts"] is not JObject) return parameters;
                    copy = (JObject)parameters.DeepClone();
                    var values = (JObject)copy["Timeouts"];
                    NormalizeInteger(values, "ImageBaselineSeconds");
                    NormalizeInteger(values, "VideoBaselineSeconds");
                    NormalizeInteger(values, "ImageQueueTimeoutSeconds");
                    NormalizeInteger(values, "VideoQueueTimeoutSeconds");
                    return copy;
                default:
                    return parameters;
            }
        }

        private static void NormalizeInteger(JObject parameters, string key)
        {
            if (parameters[key] is JValue { Type: JTokenType.Float, Value: double number }
                && double.IsFinite(number) && number >= int.MinValue && number <= int.MaxValue
                && number == System.Math.Truncate(number))
                parameters[key] = (int)number;
        }
    }
}
