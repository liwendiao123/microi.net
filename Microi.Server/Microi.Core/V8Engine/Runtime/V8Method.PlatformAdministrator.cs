using System;

namespace Microi.net
{
    public partial class V8Method
    {
        /// <summary>统一复用既有平台管理员矩阵；账号名、请求Level和普通V8快照都不能单独授予权限。</summary>
        public bool IsCurrentPlatformAdministrator()
        {
            try
            {
                var tenant = V8TenantContext.Current?.OsClient;
                if (string.IsNullOrWhiteSpace(tenant)) return false;
                var current = DiyToken.GetCurrentToken(false).ConfigureAwait(false).GetAwaiter().GetResult();
                if (current?.CurrentUser == null || string.IsNullOrWhiteSpace(current.Token)
                    || !string.Equals(current.OsClient, tenant, StringComparison.OrdinalIgnoreCase)
                    || UserAccessKeySecurity.IsSession(current.CurrentUser)) return false;
                return PlatformAdministratorSecurity.IsCurrentPlatformAdministrator(tenant, current.CurrentUser);
            }
            catch { return false; }
        }
    }
}
