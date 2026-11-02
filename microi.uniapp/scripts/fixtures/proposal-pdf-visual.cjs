// 仅本地浏览器夹具；验证真实按钮到请求的链路，不写线上方案、不生成测试业务记录。
const row = { Id: 'a892f4a1-e82e-4a1e-b707-4cbfebf4d0f0', FanganMC: '办公楼饮水需求方案', KehuMC: '测试客户', HesuanNS: 5 }
const fields = [['FanganMC', '方案名称'], ['KehuMC', '客户名称'], ['HesuanNS', '试算年数']].map(([Name, Label], index) => ({
  Id: `proposal-pdf-${Name}`, Name, Label, Component: 'Text', Visible: 1, AppVisible: 1, Sort: index, Config: '{}'
}))
const target = {
  name: 'proposal-pdf', route: `/#/pages/native-form/index?table=diy_kehufaxx&menuId=visual-menu-diy_kehufaxx&id=${row.Id}&mode=View&title=需求方案详情`,
  selector: '.native-form-page .form-view-action',
  required: ['.form-view-actions', '.form-view-action', '.edit-command'],
  expectedText: ['办公楼饮水需求方案', '导出并分享 PDF', '编辑方案']
}
function respond(apiKey, url, table) {
  if (apiKey === 'xjy_compare_customer_proposals') return { Code: 1, Data: [{ CostFields: {} }] }
  if (apiKey === 'xjy_export_proposal_pdf') return { Code: 0, Msg: 'PDF 导出验收：模拟请求失败' }
  if (url.includes('getformdata') && String(table).toLowerCase() === 'diy_kehufaxx') return { Code: 1, Data: row }
  return null
}
async function inspect(cdp, requests, waitForExpression) {
  const start = requests.length
  const failures = []
  cdp.on('Runtime.exceptionThrown', event => failures.push(event.exceptionDetails?.exception?.description || event.exceptionDetails?.text))
  cdp.on('Runtime.consoleAPICalled', event => { if (['error','warn'].includes(event.type)) failures.push((event.args || []).map(item=>item.value || item.description).join(' ')) })
  await cdp.send('Runtime.evaluate', { expression: `document.querySelector('.form-view-action').click()` })
  try {
    await waitForExpression(cdp, `document.body.innerText.includes('PDF 导出验收：模拟请求失败') && document.querySelector('.form-view-action').innerText.includes('导出并分享 PDF')`)
  } catch (error) {
    const state = await cdp.send('Runtime.evaluate', { expression: `document.body.innerText`, returnByValue: true })
    throw new Error(`${error.message}; state=${JSON.stringify(state.result.value)}; failures=${JSON.stringify(failures)}; requests=${JSON.stringify(requests.slice(start))}`)
  }
  const exports = requests.slice(start).filter(item => item.body.ProposalId && /xjy_export_proposal_pdf/.test(item.url + ' ' + (item.body.ApiEngineKey || '')))
  if (failures.length) throw new Error(`方案导出浏览器异常：${JSON.stringify(failures)}`)
  if (exports.length !== 1 || exports[0].body.ProposalId !== row.Id || exports[0].body.Form) throw new Error('方案导出请求未使用唯一已保存 ID')
  if (requests.slice(start).some(item => /addformdata|uptformdata|delformdata/i.test(item.url))) throw new Error('只读导出触发了业务写入')
  const geometry = await cdp.send('Runtime.evaluate', { expression: `(() => {
    const left=document.querySelector('.form-view-action').getBoundingClientRect();
    const right=document.querySelector('.edit-command').getBoundingClientRect();
    return { aligned:Math.abs(left.top-right.top)<2, separated:left.right<=right.left, within:left.left>=0&&right.right<=innerWidth, editDisabled:document.querySelector('.edit-command').disabled };
  })()`, returnByValue: true })
  const value = geometry.result.value
  if (!value.aligned || !value.separated || !value.within || value.editDisabled) throw new Error(`方案按钮布局或失败恢复异常：${JSON.stringify(value)}`)
}
module.exports = { row, fields, target, respond, inspect }
