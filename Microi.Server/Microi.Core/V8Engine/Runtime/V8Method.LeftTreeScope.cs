using System;
using System.Linq;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class V8Method
    {
        /// <summary>固定 Managed 只读树范围动作；真实用户/租户由宿主解析，不接受调用者指定授权。</summary>
        public DosResult ResolveLeftTreeScope(dynamic input)
        {
            var denied = ResolveTrustedManagedCurrentUser(LeftTreeScopeRuntime.EngineKey, true, 0, out var tenant, out var user);
            if (denied != null) return denied;
            try
            {
                var request = JsonHelper.ToJObject((object)input);
                if (request == null || request.Properties().Count() != 2 || request.Properties().Any(p => p.Name != "SysMenuId" && p.Name != "SelectedId")
                    || request["SysMenuId"]?.Type != JTokenType.String || request["SelectedId"]?.Type != JTokenType.String
                    || string.IsNullOrWhiteSpace(request["SysMenuId"].ToString()) || string.IsNullOrWhiteSpace(request["SelectedId"].ToString())
                    || request["SysMenuId"].ToString().Length > 128 || request["SelectedId"].ToString().Length > 200)
                    return new DosResult(0, null, "树范围参数无效。");
                return LeftTreeScopeRuntime.ResolveAsync(tenant, user, request["SysMenuId"].ToString(), request["SelectedId"].ToString()).GetAwaiter().GetResult();
            }
            catch { return new DosResult(0, null, "树范围读取失败或已变化，请刷新后重试。"); }
        }
    }
}
