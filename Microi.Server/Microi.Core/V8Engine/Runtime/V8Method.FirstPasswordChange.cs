using System;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class V8Method
    {
        /// <summary>固定Managed入口的首次改密能力；匿名调用必须持有真实认证后签发的短期证明。</summary>
        public DosResult ManageFirstPasswordChange(dynamic dynamicParam)
        {
            var denied = RequireTrustedApiEngine(FirstPasswordChangeService.EngineKey);
            if (denied != null) return denied;
            if (!string.Equals(DiyHttpContext.Current?.Request?.Method, "POST", StringComparison.OrdinalIgnoreCase))
                return new DosResult(0, null, "首次改密仅支持POST请求。");
            var request = JsonHelper.ToJObject((object)dynamicParam) ?? new JObject();
            var action = request["Action"]?.ToString();
            request.Remove("Action");
            var tenant = V8TenantContext.Current.OsClient;
            return action switch
            {
                "Complete" => FirstPasswordChangeService.CompleteAsync(tenant, request).GetAwaiter().GetResult(),
                "Inspect" => FirstPasswordChangeService.Inspect(tenant, request),
                _ => new DosResult(0, null, "不支持的首次改密动作。")
            };
        }
    }
}
