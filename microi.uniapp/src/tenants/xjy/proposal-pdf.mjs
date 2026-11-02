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

function gatewayFailure(error) {
  if (error?.Code != null) return false // 权限、会话和业务错误不重试。
  const status = Number(error?.statusCode || error?.status || error?.response?.status)
  if (status) return [502, 503, 504].includes(status)
  // RunDirect 遇到网关 HTML 时会直接抛出字符串，而不是 Error。
  const message = typeof error === 'string' ? error : error?.message || error?.errMsg || ''
  return /\b(?:502|503|504)\b|bad gateway|service unavailable|gateway time-?out/i.test(message)
}

async function requestPdf(api, id, ui, wait, now) {
  const deadline = now() + 120000
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await api('xjy_export_proposal_pdf', { ProposalId: id }, {
        checkCode: false, silentError: true, timeout: Math.max(1, deadline - now())
      })
    } catch (error) {
      if (!gatewayFailure(error)) throw error
      const delay = 1500 * (attempt + 1)
      if (attempt === 2 || now() + delay >= deadline) throw new Error('导出服务暂时不可用，请稍后重试')
      ui.showLoading({ title: '连接恢复中，请稍候', mask: true })
      await wait(delay)
      if (now() >= deadline) throw new Error('导出服务暂时不可用，请稍后重试')
    }
  }
}

export async function exportProposalPdf(context, { api, open, ui, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now }) {
  if (!proposalPdfPresentation(context) || context.state.proposalPdfExporting) return
  context.state.proposalPdfExporting = true
  let message = ''
  try {
    ui.showLoading({ title: '正在生成 PDF', mask: true })
    // 只提交已保存的方案 ID，全部点位、照片和费用在服务端重新读取。
    const result = await requestPdf(api, context.rowId, ui, wait, now)
    if (Number(result?.Code) !== 1 || !result?.Data?.FileByteBase64) throw new Error(result?.Msg || 'PDF 生成失败')
    ui.hideLoading()
    await open(result.Data, context.form?.FanganMC || '需求方案')
    if (Number(result.Data.WarningCount) > 0) {
      message = '已导出，待完善项见 PDF 内提示'
    }
  } catch (error) {
    message = error?.Msg || error?.message || error?.errMsg || 'PDF 导出失败'
  } finally {
    ui.hideLoading()
    context.state.proposalPdfExporting = false
  }
  // 关闭加载层后再提示，避免跨端弹层共用状态吞掉失败或缺图提示。
  if (message) ui.showToast({ title: message, icon: 'none', duration: 3500 })
}
