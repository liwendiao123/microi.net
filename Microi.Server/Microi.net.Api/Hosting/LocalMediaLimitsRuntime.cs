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
            return await V8McpLogic.ManageSaasLocalMediaLimits(action, parameters, token,
                DiyHttpContext.Current?.RequestAborted ?? CancellationToken.None).ConfigureAwait(false);
        }
    }
}
