export function statusOnlyListSupported(table) {
  return ['diy_kehusb', 'diy_genjinjl'].includes(String(table || '').trim().toLowerCase())
}

export function listSummaryHidden(table) {
  return statusOnlyListSupported(table) || ['diy_kehufaxx', 'diy_anli', 'diy_anlice'].includes(String(table || '').trim().toLowerCase())
}

export async function loadStatusListCounts(config, options, loadRows, isCurrent = () => true, currentCount) {
  const statuses = ['', ...new Set((config.statusField ? config.statusOptions || [] : [])
    .filter(value => value !== '' && value !== null && value !== undefined).map(String))]
  const counts = Object.create(null)
  const currentStatus = String(options.status ?? '')
  const currentIndex = statuses.indexOf(currentStatus)
  if (currentIndex >= 0 && Number.isFinite(currentCount) && currentCount >= 0) {
    counts[currentStatus || 'All'] = currentCount
    statuses.splice(currentIndex, 1)
  }
  let cursor = 0
  let warning = ''
  const worker = async () => {
    while (cursor < statuses.length && isCurrent()) {
      const status = statuses[cursor++]
      const key = status === '' ? 'All' : status
      try {
        // 与列表复用同一授权、日期和高级筛选，只替换状态；一条记录的分页请求读取
        // 服务端总数，避免下载全表或把本页条数当统计，并限制并发以免挤占列表请求。
        const result = await loadRows(config, { ...options, status, pageIndex: 1, pageSize: 1 })
        const count = Number(result.count)
        if (!Number.isFinite(count) || count < 0) throw new Error('状态统计返回无效')
        counts[key] = count
      } catch (error) {
        counts[key] = '-'
        warning = error.message || '状态统计加载失败'
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(2, statuses.length) }, worker))
  return { counts, warning }
}
