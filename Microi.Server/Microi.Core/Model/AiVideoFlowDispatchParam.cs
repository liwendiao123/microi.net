using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>网页工作台的有界业务请求；身份、地址、密钥和响应模式只能由可信宿主决定。</summary>
    public sealed class AiVideoFlowDispatchParam
    {
        public string Method { get; set; }
        public string Path { get; set; }
        public JObject Query { get; set; }
        public JToken Body { get; set; }
        public string RequestId { get; set; }
    }
}
