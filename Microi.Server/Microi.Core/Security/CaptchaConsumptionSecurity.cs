using System;
using System.Text.RegularExpressions;

namespace Microi.net
{
    /// <summary>平台图形验证码的租户边界和一次性消费顺序，不读取或返回验证码答案。</summary>
    public static class CaptchaConsumptionSecurity
    {
        private static readonly Regex Ulid = new Regex("^[0-9A-HJKMNP-TV-Z]{26}$", RegexOptions.CultureInvariant);

        public static bool ValidateAndConsume(string tenant, string id, string value,
            Func<string, bool> claim, Func<string, string, string, bool> validate)
        {
            if (string.IsNullOrWhiteSpace(tenant) || string.IsNullOrWhiteSpace(value)
                || value.Length > 32 || id == null || id.Length > 192 || claim == null || validate == null)
                return false;
            var prefix = tenant + ":Captcha:";
            if (!id.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                || !Ulid.IsMatch(id.Substring(prefix.Length))) return false;
            try
            {
                // 占位先于提供方读取/删除；错误答案也消费机会，重输须刷新验证码。
                return claim(id.ToLowerInvariant()) && validate(tenant, id, value);
            }
            catch
            {
                // 缓存与验证提供方故障均失败关闭。
                return false;
            }
        }
    }
}
