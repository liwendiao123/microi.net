using System;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace Microi.net.Payments
{
    /// <summary>合入Core的内部一次性付款作用域；不注册到V8、不接受HTTP JSON签发。</summary>
    internal static class TrustedPaymentScope
    {
        private sealed class State
        {
            internal string Tenant;
            internal string Engine;
            internal string Purpose;
            internal JObject Payload;
            internal int Consumed;
        }
        private static readonly AsyncLocal<State> Current=new AsyncLocal<State>();
        internal static bool HasActiveScope => Current.Value != null;

        internal static async Task<T> DispatchAsync<T>(string tenant,string engine,string purpose,JObject payload,Func<Task<T>> action)
        {
            if(Current.Value!=null)throw new PaymentGatewayException("NestedPaymentContext");
            var state=new State{Tenant=tenant,Engine=engine,Purpose=purpose,Payload=(JObject)payload.DeepClone()};
            Current.Value=state;
            try
            {
                var result=await action().ConfigureAwait(false);
                if(Volatile.Read(ref state.Consumed)!=1)throw new PaymentGatewayException("PaymentContextNotConsumed");
                return result;
            }
            finally
            {
                // 关闭共享frame，派生Task即使继承AsyncLocal也不能在请求结束后消费。
                Interlocked.Exchange(ref state.Consumed,2);Current.Value=null;
            }
        }
        internal static JObject Consume(string actualTenant,string actualEngine)
        {
            var state=Current.Value;
            if(state==null||state.Tenant!=actualTenant||state.Engine!=actualEngine)throw new PaymentGatewayException("PaymentContextBinding");
            if(Interlocked.CompareExchange(ref state.Consumed,1,0)!=0)throw new PaymentGatewayException("PaymentContextConsumed");
            return new JObject{["Purpose"]=state.Purpose,["Tenant"]=state.Tenant,["EngineKey"]=state.Engine,["Input"]=state.Payload.DeepClone()};
        }
    }
}
