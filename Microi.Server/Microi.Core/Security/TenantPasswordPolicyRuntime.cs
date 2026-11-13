using System;
using System.Linq;
using Dos.Common;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>
    /// 只从明确租户的写库读取有效系统设置。无启用设置沿用历史安全默认；
    /// 数据库失败、多个有效设置或非法配置不能伪装成“没有策略”。
    /// </summary>
    internal static class TenantPasswordPolicyRuntime
    {
        internal static TenantPasswordPolicy Load(string tenant)
        {
            if (string.IsNullOrWhiteSpace(tenant))
                throw new InvalidOperationException("PasswordPolicyTenantRequired");
            var client = OsClientExtend.GetClient(tenant);
            if (client?.Db == null) throw new InvalidOperationException("PasswordPolicyDatabaseUnavailable");
            var rows = client.Db.FromSql(
                    "SELECT * FROM sys_config WHERE IsEnable=@Enabled AND (IsDeleted IS NULL OR IsDeleted=0)")
                .AddInParameter("Enabled", 1).ToList<dynamic>();
            if (rows.Count > 1) throw new InvalidOperationException("PasswordPolicyActiveConfigurationAmbiguous");
            var config = rows.Count == 0 ? null : JObject.FromObject((object)rows.Single());
            return PasswordPolicyRules.Resolve(config);
        }

        internal static string Validate(string tenant, string password)
        {
            try { return PasswordPolicyRules.Validate(password, Load(tenant)); }
            catch
            {
                // 只返回固定诊断，不回显设置、密码、SQL或连接信息。
                return "当前租户密码策略暂不可用，请管理员核对有效系统设置后重试。";
            }
        }
    }
}
