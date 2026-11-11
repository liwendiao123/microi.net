using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Microi.net.Payments;
using Microsoft.AspNetCore.Mvc;
using Newtonsoft.Json.Linq;

namespace Microi.net.Api
{
    /// <summary>
    /// Native merchant-secret boundary. Reads raw bytes inside the fixed-error handler, avoiding
    /// JSON model-binding errors/debug logs that could contain a secret fragment. No V8 handoff.
    /// </summary>
    [Route("api/payment/admin/channels")]
    public sealed class PaymentChannelAdminController : Controller
    {
        private readonly TenantPaymentChannelStore _store;
        public PaymentChannelAdminController(TenantPaymentChannelStore store){_store=store;}
        [HttpGet("{channelKey}")]
        public async Task<IActionResult> Inspect(string channelKey)
        {
            Response.Headers["Cache-Control"]="no-store";
            try
            {
                var token=await Administrator().ConfigureAwait(false);
                if(token==null)return StatusCode(403,new DosResult(0,null,"需要当前有效的平台管理员身份。"));
                return Json(new DosResult(1,_store.Inspect(token.OsClient,channelKey)));
            }
            catch { return Json(new DosResult(0,null,"支付配置状态无法读取。")); }
        }
        [HttpPost("{channelKey}")]
        [RequestSizeLimit(PaymentProtocol.MaximumBodyBytes)]
        public async Task<IActionResult> Save(string channelKey,CancellationToken cancellation)
        {
            Response.Headers["Cache-Control"]="no-store";
            try
            {
                if(!Request.IsHttps)return StatusCode(400,new DosResult(0,null,"商户秘密必须通过 HTTPS 配置。"));
                var token=await Administrator().ConfigureAwait(false);
                if(token==null)return StatusCode(403,new DosResult(0,null,"需要当前有效的平台管理员身份。"));
                if((Request.ContentType??"").Split(';')[0].Trim()!="application/json")return BadRequest(new DosResult(0,null,"仅支持 JSON 配置。"));
                var input=PaymentProtocol.StrictJson(await ReadBody(Request.Body,cancellation).ConfigureAwait(false));
                var permitted=new[]{"ChannelKey","ExpectedVersion","Provider","MerchantId","AppId","BusinessEngineKey","MerchantCertificateSerial","MerchantPrivateKeyPem","WechatApiV3Key","Products","NotifyBase","PublicSiteBase","NewOrdersEnabled","VerificationKeys"};
                if(input.Properties().Any(p=>!permitted.Contains(p.Name,StringComparer.Ordinal))||input["ChannelKey"]?.Value<string>()!=channelKey)
                    return BadRequest(new DosResult(0,null,"支付配置字段或通道不匹配。"));
                var data=_store.Save(token.OsClient,input.ToObject<PaymentChannelUpdate>());
                // No secret, ciphertext, provider request, or secret-bearing DTO enters audit/error logs.
                MicroiEngine.QueueSysLog(new SysLogParam{Type="安全审计",Title="保存支付通道",OsClient=token.OsClient,
                    UserId=token.CurrentUser["Id"]?.ToString(),Content=new JObject{{"ChannelKey",channelKey},{"Revision",data["Revision"]},{"Fingerprint",data["Fingerprint"]}}.ToString()});
                return Json(new DosResult(1,data,"支付配置已保存为新版本。"));
            }
            catch(PaymentGatewayException e){return Json(new DosResult(0,new {Reason=e.Reason},"配置未确认保存，请刷新状态后核对；秘密不会回显。"));}
            catch { return Json(new DosResult(0,null,"配置结果尚未确认，请刷新状态后核对；秘密不会回显。")); }
        }
        private static async Task<CurrentToken> Administrator()
        {
            var result=await PlatformAdministratorRequestAuthorization.CheckCurrentRequestAsync(true).ConfigureAwait(false);
            var token=(object)result.token as CurrentToken;
            return result.ok&&token?.CurrentUser!=null&&!UserAccessKeySecurity.IsSession(token.CurrentUser)?token:null;
        }
        private static async Task<byte[]> ReadBody(Stream stream,CancellationToken cancellation)
        {
            if(stream.CanSeek)stream.Position=0;
            using(var output=new MemoryStream())
            {
                var buffer=new byte[8192];int read;
                while((read=await stream.ReadAsync(buffer,0,buffer.Length,cancellation).ConfigureAwait(false))>0)
                {if(output.Length+read>PaymentProtocol.MaximumBodyBytes)throw new PaymentGatewayException("BodySize");output.Write(buffer,0,read);}
                return output.ToArray();
            }
        }
    }
}
