using System;
using System.Collections.Generic;
using System.Security.Claims;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    internal static class PasswordCredentialStateRuntime
    {
        internal static JObject ReadPrimary(string tenant, string userId)
        {
            if (string.IsNullOrWhiteSpace(tenant) || string.IsNullOrWhiteSpace(userId))
                throw new InvalidOperationException("PasswordStateIdentityRequired");
            // SELECT *兼容还未安装905两列的老租户；结果仅在可信Core内，不回传密码材料。
            var row = OsClientExtend.GetClient(tenant)?.Db?.FromSql("SELECT * FROM sys_user WHERE Id=@Id")
                .AddInParameter("Id", userId).First<dynamic>();
            var user = row == null ? null : JObject.FromObject((object)row);
            if (!PasswordResetSecurity.IsResettable(user)) throw new InvalidOperationException("PasswordStateUserUnavailable");
            return user;
        }

        internal static bool AllowsSession(string tenant, string userId, IEnumerable<Claim> claims)
        {
            try
            {
                var primary = ReadPrimary(tenant, userId);
                return EnterpriseDirectoryRuntime.AllowsLocalCredentialState(tenant, primary, claims)
                    && EnterpriseDirectoryRuntime.AllowsSession(tenant, userId, primary, claims);
            }
            catch { return false; } // 主库失败不能复活旧JWT或待改密会话。
        }

        internal static string CredentialFingerprint(JObject user) => OpaqueTokenSecurity.HashOpaqueToken(
            (user["PwdEncode"]?.ToString() ?? "") + "\n" + (user["Pwd"]?.ToString() ?? ""));
    }
}
