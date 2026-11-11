using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Dos.Common;
using Microi.net.Payments;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Newtonsoft.Json.Linq;

namespace Microi.net.Api
{
    /// <summary>仅原始支付协议：不含订单/钱包SQL，不接受客户端金额/积分/付款状态。</summary>
    [Route("api/payment")]
    public sealed class PaymentGatewayController : Controller
    {
        private readonly PaymentGateway _gateway;
        private readonly TenantPaymentChannelStore _channels;
        public PaymentGatewayController(PaymentGateway gateway,TenantPaymentChannelStore channels){_gateway=gateway;_channels=channels;}

        [HttpGet("channels/{channelKey}/availability")]
        public async Task<IActionResult> Availability(string channelKey,CancellationToken cancellation)
        {
            Response.Headers["Cache-Control"]="no-store";
            var token=await DiyToken.GetCurrentToken(false).ConfigureAwait(false);
            if(token?.CurrentUser==null||UserAccessKeySecurity.IsSession(token.CurrentUser))return Unauthorized();
            try
            {
                var channel=await _channels.LoadForCreateAsync(token.OsClient,channelKey,cancellation).ConfigureAwait(false);
                return Json(new DosResult(1,new{ChannelKey=channel.ChannelKey,Provider=channel.Provider,Products=channel.Products,Available=channel.NewOrdersEnabled}));
            }
            catch{return Json(new DosResult(1,new{ChannelKey=channelKey,Available=false}));}
        }

        [HttpPost("orders/{businessId}/create")]
        [RequestSizeLimit(4096)]
        public async Task<IActionResult> Create(string businessId,[FromBody]JObject input,CancellationToken cancellation)
        {
            Response.Headers["Cache-Control"]="no-store";
            var token=await DiyToken.GetCurrentToken(false).ConfigureAwait(false);
            if(token?.CurrentUser==null||UserAccessKeySecurity.IsSession(token.CurrentUser))return Unauthorized();
            if(input==null||input.Properties().Any(p=>p.Name!="ChannelKey"&&p.Name!="Product"))return BadRequest(new DosResult(0,null,"PaymentInputRejected"));
            try
            {
                var result=await _gateway.CreateAsync(token.OsClient,token.CurrentUser["Id"].Val<string>(),businessId,
                    input["ChannelKey"]?.Value<string>(),input["Product"]?.Value<string>(),HttpContext.Connection.RemoteIpAddress?.ToString(),cancellation).ConfigureAwait(false);
                return Json(new DosResult(1,result));
            }
            catch(PaymentGatewayException e){return Json(new DosResult(0,new{Reason=e.Reason},"支付通道尚未就绪或结果待核实，请查看原订单。"));}
        }

        [HttpPost("orders/{businessId}/query")]
        [RequestSizeLimit(1024)]
        public async Task<IActionResult> Query(string businessId,CancellationToken cancellation)
        {
            Response.Headers["Cache-Control"]="no-store";
            var token=await DiyToken.GetCurrentToken(false).ConfigureAwait(false);
            if(token?.CurrentUser==null||UserAccessKeySecurity.IsSession(token.CurrentUser))return Unauthorized();
            try
            {
                var result=await _gateway.QueryOwnedAsync(token.OsClient,token.CurrentUser["Id"].Val<string>(),businessId,cancellation).ConfigureAwait(false);
                // 仅返回状态，不把供应商消息/买家资料、内部证明或商户配置返回浏览器。
                return Json(new DosResult(1,new{result.State}));
            }
            catch(PaymentGatewayException e){return Json(new DosResult(0,new{Reason=e.Reason},"支付结果尚未确认，请保留原订单。"));}
        }

        [AllowAnonymous]
        [HttpPost("{osClient}/{channelKey}/{revision:int}/notify")]
        [RequestSizeLimit(PaymentProtocol.MaximumBodyBytes)]
        public async Task<IActionResult> Notify(string osClient,string channelKey,int revision,CancellationToken cancellation)
        {
            Response.Headers["Cache-Control"]="no-store";
            try
            {
                if(Request.ContentLength>PaymentProtocol.MaximumBodyBytes)return StatusCode(413);
                var bytes=await ReadBody(Request.Body,cancellation).ConfigureAwait(false);
                var headers=new List<KeyValuePair<string,string>>();
                // 枚举四个头的全部值，重复签名头不能被字符串拼接悄悄规范化。
                foreach(var key in new[]{"Wechatpay-Timestamp","Wechatpay-Nonce","Wechatpay-Serial","Wechatpay-Signature"})
                    foreach(var value in Request.Headers[key])headers.Add(new KeyValuePair<string,string>(key,value));
                var media=(Request.ContentType??"").Split(';')[0].Trim().ToLowerInvariant();
                var result=await _gateway.NotifyAsync(osClient,channelKey,revision,bytes,headers,media,cancellation).ConfigureAwait(false);
                if(!result.Durable)return StatusCode(503);
                // 微信接受204，支付宝必须纯文本success；仅在业务持久提交后应答。
                return media=="application/x-www-form-urlencoded"?Content("success","text/plain"):NoContent();
            }
            catch
            {
                // 不输出原始报文、表单、签名、订单或秘密。非成功状态允许官方重发。
                return StatusCode(503);
            }
        }

        private static async Task<byte[]> ReadBody(Stream stream,CancellationToken token)
        {
            if(stream.CanSeek)stream.Position=0;
            using(var output=new MemoryStream())
            {
                var buffer=new byte[8192];int count;
                while((count=await stream.ReadAsync(buffer,0,buffer.Length,token).ConfigureAwait(false))>0)
                { if(output.Length+count>PaymentProtocol.MaximumBodyBytes)throw new PaymentGatewayException("BodySize");output.Write(buffer,0,count); }
                return output.ToArray();
            }
        }
    }
}
