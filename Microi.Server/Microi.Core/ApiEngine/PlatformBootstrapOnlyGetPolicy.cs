using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;

namespace Microi.net
{
    /// <summary>
    /// 平台内置启动入口的 OnlyGet 默认授权。混合接口只开放可进入系统所需的固定动作。
    /// </summary>
    internal static class PlatformBootstrapOnlyGetPolicy
    {
        private static readonly Regex TenantSuffix = new Regex(
            @"--OsClient--(.*?)--$", RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        // 空字符串表示专用读取入口，无需注入 Action；null 表示该请求没有默认授权。
        internal static string ResolveAction(string engineKey, string requestPath, string method, string requestedAction)
        {
            var isPost = HttpMethods.IsPost(method);
            if (!isPost && !HttpMethods.IsGet(method)) return null;

            var path = TenantSuffix.Replace(requestPath ?? string.Empty, string.Empty).ToLowerInvariant();
            switch (engineKey?.ToLowerInvariant(), path)
            {
                case ("platform-current-user", "/apiengine/platform-current-user" or "/api/sysuser/getcurrentuser"):
                case ("platform-sys-config", "/apiengine/platform-sys-config" or "/api/formengine/getsysconfig" or "/api/diytable/getsysconfig"):
                case ("platform-lang-bundle", "/apiengine/platform-lang-bundle" or "/api/formengine/getlangbundle"):
                case ("platform-login-wallpapers", "/apiengine/platform-login-wallpapers" or "/api/formengine/getloginwallpapers"):
                case ("platform-os-client-by-domain", "/apiengine/platform-os-client-by-domain" or "/api/os/getosclientbydomain"):
                case ("platform-service-health", "/apiengine/platform-service-health" or "/api/diagnostics/health" or "/api/diagnostics/liveness" or "/itdos-heart"):
                case ("microi-init", "/apiengine/microi-init"):
                    return string.Empty;
                case ("platform-sys-menu", "/api/sysmenu/getsysmenustep" or "/api/os/getdesktop"):
                    return "GetSysMenuStep";
                case ("platform-sys-menu", "/apiengine/platform-sys-menu"):
                    return requestedAction?.Trim().ToLowerInvariant() == "getsysmenustep" ? "GetSysMenuStep" : null;
                case ("platform-sys-user-session", "/api/sysuser/tokenlogin"):
                    return "TokenLogin";
                case ("platform-sys-user-session", "/api/sysuser/login") when isPost:
                    return "Login";
                case ("platform-sys-user-session", "/api/sysuser/refreshtoken") when isPost:
                    return "RefreshToken";
                case ("platform-sys-user-session", "/api/sysuser/logout") when isPost:
                    return "Logout";
                case ("platform-sys-user-session", "/apiengine/platform-sys-user-session"):
                    return requestedAction?.Trim().ToLowerInvariant() switch
                    {
                        "tokenlogin" => "TokenLogin",
                        "login" when isPost => "Login",
                        "refreshtoken" when isPost => "RefreshToken",
                        "logout" when isPost => "Logout",
                        _ => null
                    };
                default:
                    return null;
            }
        }
    }
}
