using System;
using System.Collections.Generic;
using Dos.ORM;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    public partial class SysRoleLogic
    {
        /// <summary>企业控制面复用原有表直连权限校验，不复制或放宽受保护表基线。</summary>
        internal static List<SysRoleLimits> NormalizeEnterpriseTableGrants(
            DbSession database, JArray requested, int roleLevel, string tenant)
        {
            var result = NormalizeDirectTableRoleLimits(database, requested.ToObject<List<SysRoleLimits>>(),
                roleLevel, tenant, "cn", out var normalized);
            if (result.Code != 1) throw new InvalidOperationException(result.Msg);
            return normalized;
        }
    }
}
