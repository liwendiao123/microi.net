using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class V8Method
    {
        public DosResult RequireLocalMediaDispatchContext(dynamic parameters)
        {
            var context = V8TenantContext.Current;
            var parameter = JsonHelper.ToJObject((object)parameters);
            var owner = context?.AiApplicationUserId;
            var allowed = context != null && LocalMediaDispatchContext.Matches(context.ApiEngineKey,
                context.OsClient, owner, parameter);
            return new DosResult(allowed ? 1 : 1002, allowed ? new { Allowed = true } : null,
                allowed ? "已验证原生媒体调度上下文。" : "仅允许原生媒体调度器调用。");
        }
    }
}
