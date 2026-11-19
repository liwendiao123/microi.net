/** 仅展示合同接口确认的临期结果；不在手机端重算业务状态或重排分页。 */
export function contractExpiryLabel(tableName, row) {
  if (String(tableName || '').toLowerCase() !== 'diy_dingdan') return ''
  const alert = row?.ContractExpiryAlert
  if (!alert || ![0, 1, 2, 3].includes(alert.Days) || typeof alert.EndDate !== 'string') return ''
  const timestamp = Date.parse(`${alert.EndDate}T00:00:00Z`)
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== alert.EndDate) return ''
  return alert.Days === 0 ? '今天到期' : `剩余 ${alert.Days} 天`
}
