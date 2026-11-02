export const PROPOSAL_PDF_ACTION = 'xjy-export-proposal-pdf'

export function proposalPdfPresentation(context) {
  if (String(context.tableName || '').toLowerCase() !== 'diy_kehufaxx' ||
    context.mode !== 'View' || !context.rowId) return null
  const busy = Boolean(context.state?.proposalPdfExporting)
  return {
    viewActions: [{ key: PROPOSAL_PDF_ACTION, label: busy ? '正在生成 PDF' : '导出并分享 PDF', icon: '▣', loading: busy, disabled: busy }],
    editLabel: '编辑方案',
    actionsBusy: busy
  }
}

export async function exportProposalPdf(context, { api, open, ui }) {
  if (!proposalPdfPresentation(context) || context.state.proposalPdfExporting) return
  context.state.proposalPdfExporting = true
  let message = ''
  try {
    ui.showLoading({ title: '正在生成 PDF', mask: true })
    // 只提交已保存的方案 ID，全部点位、照片和费用在服务端重新读取。
    const result = await api('xjy_export_proposal_pdf', { ProposalId: context.rowId }, { checkCode: false, silentError: true, timeout: 120000 })
    if (Number(result?.Code) !== 1 || !result?.Data?.FileByteBase64) throw new Error(result?.Msg || 'PDF 生成失败')
    ui.hideLoading()
    await open(result.Data, context.form?.FanganMC || '需求方案')
    if (Number(result.Data.WarningCount) > 0) {
      message = '已导出，待完善项见 PDF 内提示'
    }
  } catch (error) {
    message = error.message || 'PDF 导出失败'
  } finally {
    ui.hideLoading()
    context.state.proposalPdfExporting = false
  }
  // 关闭加载层后再提示，避免跨端弹层共用状态吞掉失败或缺图提示。
  if (message) ui.showToast({ title: message, icon: 'none', duration: 3500 })
}
