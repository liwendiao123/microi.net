using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using System.Text.RegularExpressions;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>
    /// 固定协议、租户自有凭据的外部登录供应商目录。端点由核心代码固定，避免管理员
    /// 自定义 URL 把 OAuth code/Secret 发送到任意主机；名称和开关来自当前租户设置。
    /// </summary>
    public sealed class ExternalLoginProviderOptions
    {
        public string Key { get; set; }
        public string Name { get; set; }
        public string Description { get; set; }
        public string Kind { get; set; }
        public string Icon { get; set; }
        public bool Enabled { get; set; }
        public string ClientId { get; set; }
        public string AgentId { get; set; }
        public string ClientSecret { get; set; }
        public string Scope { get; set; }
        public string AuthorizationEndpoint { get; set; }
        public string TokenEndpoint { get; set; }
        public string UserInfoEndpoint { get; set; }
        public int Sort { get; set; }
        public bool UsesApplicationScopedSubject => Key is "DingTalk" or "Feishu";
        public bool RequiresPkce => Key is "Microi" or "Feishu";

        // Microi 使用每个部署独立登记的公开客户端与 PKCE，不下发全平台共用 Secret。
        public bool Configured => Enabled
                                  && !string.IsNullOrWhiteSpace(ClientId)
                                  && (Key == "Microi" || !string.IsNullOrWhiteSpace(ClientSecret))
                                  && (Key != "WeCom" || IsWeComApplicationValid(ClientId, AgentId))
                                  && (!UsesApplicationScopedSubject || IsApplicationIdValid(ClientId));

        public static bool IsWeComApplicationValid(string corpId, string agentId) =>
            IsApplicationIdValid(corpId)
            && long.TryParse(agentId, NumberStyles.None, CultureInfo.InvariantCulture, out var numericAgentId)
            && numericAgentId > 0;

        private static bool IsApplicationIdValid(string value) =>
            Regex.IsMatch(value ?? string.Empty, @"\A[A-Za-z0-9_-]{1,128}\z", RegexOptions.CultureInvariant);
    }

    public static class ExternalLoginProviderCatalog
    {
        public static IReadOnlyList<ExternalLoginProviderOptions> Resolve(string osClient)
            => Resolve(osClient, out _, includeDisabledByTenant: false);

        /// <summary>
        /// 能力盘点可在总开关关闭时识别已编译的供应商。登录和绑定仍走默认的启用检查。
        /// </summary>
        public static IReadOnlyList<ExternalLoginProviderOptions> Resolve(
            string osClient, out bool externalLoginEnabled, bool includeDisabledByTenant)
        {
            var model = OsClientExtend.GetClient(osClient)?.OsClientModel ?? new JObject();
            var settings = TenantSystemSettingsSecurity.LoadSnapshot(osClient);
            var sysConfig = TenantSystemSettingsSecurity.LoadTenantSysConfigSnapshot(osClient);
            return ResolveConfigured(sysConfig, settings, model, out externalLoginEnabled, includeDisabledByTenant);
        }

        private static IReadOnlyList<ExternalLoginProviderOptions> ResolveConfigured(
            JObject sysConfig, IReadOnlyDictionary<string, TenantSystemSettingValue> settings, JObject model,
            out bool externalLoginEnabled, bool includeDisabledByTenant)
        {
            externalLoginEnabled = TenantSystemSettingsSecurity.GetPublicBehaviorBool(
                sysConfig, "ExternalLoginEnabled", settings, "Login.External.Enabled", true);
            if (!externalLoginEnabled && !includeDisabledByTenant)
                return Array.Empty<ExternalLoginProviderOptions>();

            // 诊断可以读取关闭租户的固定供应商目录。此时不解析任何应用 Secret。
            if (!externalLoginEnabled)
            {
                settings = null;
                model = new JObject();
            }

            return new[]
            {
                Create(sysConfig, settings, model, "Microi", "Microi 登录", "使用 microi.net 官方帐号登录已绑定的本系统帐号", "oauth", "microi", 25,
                    "https://api.microi.net/sso/iTdos/authorize", "https://api.microi.net/sso/iTdos/token",
                    "https://api.microi.net/sso/iTdos/userinfo", "openid profile email", null, null),
                Create(sysConfig, settings, model, "Gitee", "Gitee 登录", "使用已绑定的 Gitee 身份安全登录", "oauth", "gitee", 30,
                    "https://gitee.com/oauth/authorize", "https://gitee.com/oauth/token", "https://gitee.com/api/v5/user",
                    "user_info", "GiteeOAuthClientId", "GiteeOAuthClientSecret"),
                Create(sysConfig, settings, model, "WeChat", "微信扫码登录", "使用微信开放平台扫码并登录已绑定账号", "qr", "wechat", 40,
                    "https://open.weixin.qq.com/connect/qrconnect", "https://api.weixin.qq.com/sns/oauth2/access_token",
                    "https://api.weixin.qq.com/sns/userinfo", "snsapi_login", "WeChatAppId", "WeChatAppSecret"),
                Create(sysConfig, settings, model, "WeCom", "企业微信登录", "使用企业微信扫码登录已绑定的本系统账号", "qr", "wecom", 45,
                    "https://open.work.weixin.qq.com/wwopen/sso/qrConnect", "https://qyapi.weixin.qq.com/cgi-bin/gettoken",
                    "https://qyapi.weixin.qq.com/cgi-bin/auth/getuserinfo", "", null, null),
                Create(sysConfig, settings, model, "GitHub", "GitHub 登录", "使用已绑定的 GitHub 身份安全登录", "oauth", "github", 50,
                    "https://github.com/login/oauth/authorize", "https://github.com/login/oauth/access_token",
                    "https://api.github.com/user", "read:user user:email", null, null),
                Create(sysConfig, settings, model, "DingTalk", "钉钉登录", "使用钉钉授权登录已绑定的本系统账号", "oauth", "dingtalk", 55,
                    "https://login.dingtalk.com/oauth2/auth", "https://api.dingtalk.com/v1.0/oauth2/userAccessToken",
                    "https://api.dingtalk.com/v1.0/contact/users/me", "openid", null, null),
                Create(sysConfig, settings, model, "Feishu", "飞书登录", "使用飞书授权登录已绑定的本系统账号", "oauth", "feishu", 60,
                    "https://accounts.feishu.cn/open-apis/authen/v1/authorize", "https://accounts.feishu.cn/oauth/v3/token",
                    "https://open.feishu.cn/open-apis/authen/v1/user_info", "contact:user.base:readonly", null, null)
            };
        }

        public static ExternalLoginProviderOptions ResolveOne(string osClient, string providerKey)
        {
            return Resolve(osClient).FirstOrDefault(item => string.Equals(
                item.Key, (providerKey ?? string.Empty).Trim(), StringComparison.OrdinalIgnoreCase));
        }

        private static ExternalLoginProviderOptions Create(
            JObject sysConfig,
            IReadOnlyDictionary<string, TenantSystemSettingValue> settings,
            JObject legacy,
            string key,
            string defaultName,
            string defaultDescription,
            string kind,
            string icon,
            int sort,
            string authorizationEndpoint,
            string tokenEndpoint,
            string userInfoEndpoint,
            string defaultScope,
            string legacyClientId,
            string legacyClientSecret)
        {
            var prefix = "Login." + key + ".";
            // 新供应商的公开应用标识和开关以租户系统设置为准，不能被旧的私密参数覆盖。
            var applicationIdField = key switch
            {
                "WeCom" => "WeComCorpId",
                "DingTalk" => "DingTalkAppKey",
                "Feishu" => "FeishuAppId",
                _ => null
            };
            var enabled = TenantSystemSettingsSecurity.GetPublicBehaviorBool(
                sysConfig, key + "LoginEnabled", applicationIdField == null ? settings : null, prefix + "Enabled", false);
            var clientId = applicationIdField == null
                ? ReadText(settings, prefix + "ClientId", legacyClientId == null ? "" : legacy[legacyClientId]?.ToString())
                : sysConfig.GetValue(applicationIdField, StringComparison.OrdinalIgnoreCase)?.ToString().Trim();
            var secretKey = prefix + "ClientSecret";
            var requiresProtectedSecret = key is "DingTalk" or "Feishu";
            var clientSecret = !requiresProtectedSecret
                || (settings != null && settings.TryGetValue(secretKey, out var secret) && secret.IsSecret && !secret.IsPublic)
                ? ReadSecret(settings, secretKey, legacyClientSecret == null ? "" : legacy[legacyClientSecret]?.ToString())
                : string.Empty;
            return new ExternalLoginProviderOptions
            {
                Key = key,
                Name = applicationIdField == null ? ReadText(settings, prefix + "Name", defaultName) : defaultName,
                Description = applicationIdField == null ? ReadText(settings, prefix + "Description", defaultDescription) : defaultDescription,
                Kind = kind,
                Icon = icon,
                Enabled = enabled,
                ClientId = clientId,
                AgentId = key == "WeCom"
                    ? sysConfig.GetValue("WeComAgentId", StringComparison.OrdinalIgnoreCase)?.ToString().Trim()
                    : null,
                ClientSecret = clientSecret,
                Scope = applicationIdField == null ? ReadText(settings, prefix + "Scope", defaultScope) : defaultScope,
                AuthorizationEndpoint = authorizationEndpoint,
                TokenEndpoint = tokenEndpoint,
                UserInfoEndpoint = userInfoEndpoint,
                Sort = sort
            };
        }

        private static string ReadText(
            IReadOnlyDictionary<string, TenantSystemSettingValue> settings,
            string key,
            string fallback)
        {
            if (settings != null && settings.TryGetValue(key, out var item) && item.IsEnabled && !item.IsSecret)
                return item.Value ?? string.Empty;
            return fallback ?? string.Empty;
        }

        private static string ReadSecret(
            IReadOnlyDictionary<string, TenantSystemSettingValue> settings,
            string key,
            string fallback)
        {
            try { return TenantSystemSettingsSecurity.GetText(settings, key, fallback ?? string.Empty, true); }
            catch { return string.Empty; }
        }
    }
}
