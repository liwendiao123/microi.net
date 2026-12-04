using System.Threading.Tasks;
using System.Threading;
using Dos.Common;

namespace Microi.net
{
    /// <summary>
    /// V8.OCR 租户代理。脚本传入的 OsClient 永远被当前执行租户覆盖，网络目标与认证
    /// 信息不在请求模型中，因此无法从接口引擎构造跨租户或任意目标请求。
    /// </summary>
    public sealed class V8TenantOcr : IV8Ocr
    {
        private readonly string _osClient;
        private readonly Newtonsoft.Json.Linq.JObject _currentUser;
        private readonly CancellationToken _executionCancellation;

        public int VideoProtocolVersion =>
            (MicroiEngine.TryGetService<IMicroiOcr>() as IMicroiOcrVideoCapabilities)?.VideoProtocolVersion ?? 0;
        public int ImagePreprocessProtocolVersion =>
            (MicroiEngine.TryGetService<IMicroiOcr>() as IMicroiOcrImageCapabilities)?.ImagePreprocessProtocolVersion ?? 0;

        public V8TenantOcr(string osClient) : this(osClient, null, CancellationToken.None) { }

        public V8TenantOcr(string osClient, Newtonsoft.Json.Linq.JObject currentUser)
            : this(osClient, currentUser, CancellationToken.None) { }

        public V8TenantOcr(string osClient, Newtonsoft.Json.Linq.JObject currentUser, CancellationToken executionCancellation)
        {
            _osClient = TenantConfigurationSecurity.NormalizeTenantId(osClient);
            _currentUser = currentUser?.DeepClone() as Newtonsoft.Json.Linq.JObject;
            _executionCancellation = executionCancellation;
        }

        /// <summary>JS 对象和 JObject 先经 JSON 合同归一化，避免 Jint 对嵌套数组逐项强制转换。</summary>
        public Task<DosResult<MicroiOcrRecognizeResult>> Recognize(object param)
        {
            if (param is MicroiOcrRecognizeParam typed) return Recognize(typed);
            try
            {
                var json = param as Newtonsoft.Json.Linq.JObject
                    ?? (param == null ? new Newtonsoft.Json.Linq.JObject() : Newtonsoft.Json.Linq.JObject.FromObject(param));
                return Recognize(json.ToObject<MicroiOcrRecognizeParam>());
            }
            catch (Newtonsoft.Json.JsonException)
            {
                return Task.FromResult(new DosResult<MicroiOcrRecognizeResult>(0, null, "OCR 参数结构无效。"));
            }
            catch (System.ArgumentException)
            {
                return Task.FromResult(new DosResult<MicroiOcrRecognizeResult>(0, null, "OCR 参数结构无效。"));
            }
        }

        public async Task<DosResult<MicroiOcrRecognizeResult>> Recognize(MicroiOcrRecognizeParam param)
        {
            param = param ?? new MicroiOcrRecognizeParam();
            var contextOsClient = V8TenantContext.Current?.OsClient;
            if (!string.IsNullOrWhiteSpace(contextOsClient)
                && !string.Equals(contextOsClient, _osClient,
                    System.StringComparison.OrdinalIgnoreCase))
            {
                return new DosResult<MicroiOcrRecognizeResult>(
                    0, null, "OCR 租户与当前 V8 执行租户不一致。");
            }
            param.OsClient = _osClient;
            // 身份与取消信号只能来自当前可信执行环境，脚本不能伪造文件读取者。
            param._CurrentUser = _currentUser?.DeepClone() as Newtonsoft.Json.Linq.JObject;
            using (var cancellation = CancellationTokenSource.CreateLinkedTokenSource(
                MicroiEngine.TryGetService<Microsoft.AspNetCore.Http.IHttpContextAccessor>()?.HttpContext?.RequestAborted
                    ?? CancellationToken.None, _executionCancellation))
                return await MicroiEngine.OCR.RecognizeAsync(param, cancellation.Token).ConfigureAwait(false);
        }
    }
}
