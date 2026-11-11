using System;
using Dos.Common;
using StackExchange.Redis;

namespace Microi.net
{
    public partial class V8Method
    {
        /// <summary>消费当前V8可信租户的一次图形验证码；匿名业务可用，不能指定其它租户。</summary>
        public DosResult ValidateAndConsumeCaptcha(dynamic parameters)
        {
            var tenant = V8TenantContext.Current?.OsClient;
            if (string.IsNullOrWhiteSpace(tenant))
                return new DosResult(0, new { ReasonCode = "CAPTCHA_CONTEXT_REQUIRED" }, "缺少可信验证码租户上下文。");
            try
            {
                var input = JsonHelper.ToJObject((object)parameters);
                var runtime = MicroiEngine.TryGetService<ISaasTrialCaptcha>();
                var redis = MicroiEngine.CacheTenant.Cache(tenant).GetIDatabase();
                if (runtime == null || redis == null)
                    return new DosResult(0, new { ReasonCode = "CAPTCHA_RUNTIME_NOT_READY" }, "验证码服务暂不可用。");
                var valid = CaptchaConsumptionSecurity.ValidateAndConsume(tenant,
                    input?["CaptchaId"]?.ToString(), input?["CaptchaValue"]?.ToString(),
                    id => redis.StringSet("Microi:" + tenant + ":CaptchaConsumed:" + id,
                        "1", TimeSpan.FromMinutes(10), When.NotExists), runtime.Validate);
                return valid ? new DosResult(1, new { Valid = true })
                    : new DosResult(0, new { Valid = false, ReasonCode = "CAPTCHA_INVALID" }, "验证码不正确、已使用或已过期，请刷新后重试。");
            }
            catch
            {
                return new DosResult(0, new { ReasonCode = "CAPTCHA_UNAVAILABLE" }, "验证码服务暂不可用，请稍后重试。");
            }
        }
    }
}
