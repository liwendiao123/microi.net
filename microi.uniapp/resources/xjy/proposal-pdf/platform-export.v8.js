// 需求方案 FormBtns / MoreBtns 共用；只导出已保存数据，不提交或修改当前表单。
var proposalId = String(V8.Form && V8.Form.Id || '');
if (!proposalId || V8.FormMode === 'Add') { V8.Tips('请先保存需求方案后再导出 PDF', false); return; }
if (typeof self === 'undefined' || !V8.Http || !V8.Http.PostResponse) { V8.Tips('当前平台版本不支持导出请求，请刷新或升级客户端', false); return; }
if (self.__xjyProposalPdfExporting) { V8.Tips('PDF 正在生成，请稍候', true); return; }
self.__xjyProposalPdfExporting = true;
V8.Tips(V8.FormMode === 'Edit' ? '正在导出已保存的方案，未保存的修改不包含在内' : '正在生成 PDF，请稍候', true);
try {
    var deadline = Date.now() + 120000, result;
    for (var attempt = 0; attempt < 3; attempt++) {
        var response = await V8.Http.PostResponse({
            Url: '/apiengine/xjy_export_proposal_pdf',
            PostParam: { ProposalId: proposalId }, ParamType: 'json',
            Timeout: Math.max(0.001, (deadline - Date.now()) / 1000)
        });
        if ([502, 503, 504].indexOf(Number(response.StatusCode)) >= 0) {
            var delay = 1500 * (attempt + 1);
            if (attempt === 2 || Date.now() + delay >= deadline) throw new Error('导出服务暂时不可用，请稍后重试');
            await new Promise(function(resolve) { setTimeout(resolve, delay); });
            if (Date.now() >= deadline) throw new Error('导出服务暂时不可用，请稍后重试');
            continue;
        }
        if (response.ErrorMessage) throw new Error(response.ErrorMessage);
        try { result = typeof response.Content === 'string' ? JSON.parse(response.Content) : response.Content; }
        catch (invalidJson) { throw new Error('导出服务返回异常，请稍后重试'); }
        if (Number(response.StatusCode) !== 200 || !result || Number(result.Code) !== 1) throw new Error(result && result.Msg || 'PDF 生成失败');
        break;
    }
    var data = result && result.Data;
    if (!data || !data.FileByteBase64) throw new Error('导出结果缺少 PDF 文件');
    var binary = atob(data.FileByteBase64);
    if (binary.substring(0, 5) !== '%PDF-') throw new Error('导出结果不是有效的 PDF 文件');
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    var url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    var link = document.createElement('a');
    link.href = url;
    link.download = String(data.FileName || '需求方案.pdf').replace(/[\\/:*?"<>|]/g, '_');
    try { document.body.appendChild(link); link.click(); }
    finally { link.remove(); setTimeout(function() { URL.revokeObjectURL(url); }, 60000); }
    V8.Tips(data.WarningCount > 0 ? 'PDF 已下载，待完善项目请查看文档末页' : 'PDF 已下载', true);
} catch (error) {
    V8.Tips(error && error.message || 'PDF 导出失败', false);
} finally {
    self.__xjyProposalPdfExporting = false;
}
