using System.Threading;
using System.Threading.Tasks;
using Dos.Common;

namespace Microi.net
{
    /// <summary>仅供可信媒体配置控制面验证固定批准图及模型发现；不加载权重、不提交推理。</summary>
    public interface IAiLocalMediaProfileValidationRuntime
    {
        Task<DosResult> ValidateProfilesAsync(string tenant, string candidateRuntimeJson, string[] profileKeys,
            CancellationToken cancellationToken);
    }
}
