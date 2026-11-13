using System.Threading.Tasks;
using Dos.Common;

namespace Microi.net
{
    /// <summary>把对象存储私有签名地址替换为可审计、可匿名转发的短期代理地址。</summary>
    public interface IPrivateFileAuditLinkService
    {
        Task<DosResult> WrapAsync(DosResult result, DiyUploadParam param);
        /// <summary>原生协议已从永久回执核验名称与类型后签发强制下载票据，普通请求参数不能设置。</summary>
        Task<DosResult> WrapDownloadAsync(DosResult result, DiyUploadParam param, string fileName, string contentType);
    }
}
