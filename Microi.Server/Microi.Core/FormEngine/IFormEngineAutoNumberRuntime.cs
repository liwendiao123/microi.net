using System.Threading.Tasks;
using Dos.Common;

namespace Microi.net
{
    /// <summary>通用自动编号只读预估；权限和配置由真实表单元数据决定。</summary>
    internal interface IFormEngineAutoNumberRuntime
    {
        Task<DosResult> PreviewAutoNumbersAsync(DiyTableRowParam param);
    }
}
