using Dos.Common;
using Microi.net.Payments;

namespace Microi.net
{
    public partial class V8Method
    {
        /// <summary>消费宿主一次性付款上下文；租户、引擎和数据均从内核取得。</summary>
        public DosResult RequirePaymentGatewayContext()
        {
            var context=V8TenantContext.Current;
            if(context==null)return new DosResult(0,null,"PaymentGatewayContextRequired");
            try
            {
                // Managed授权与付款proof同时绑定固定服务器业务引擎，普通脚本参数无效。
                if(!V8TrustedExecutionContext.TryConsumeManagedProtocol(context.ApiEngineKey,context.OsClient))
                    return new DosResult(0,null,"PaymentGatewayProtocolRequired");
                return new DosResult(1,TrustedPaymentScope.Consume(context.OsClient,context.ApiEngineKey));
            }
            catch(PaymentGatewayException){return new DosResult(0,null,"PaymentGatewayContextRejected");}
        }
    }
}
