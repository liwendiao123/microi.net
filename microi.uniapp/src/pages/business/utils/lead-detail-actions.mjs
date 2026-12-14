export function leadDetailActions(lead, currentUserId, isInternal) {
  const statusCode = Number(lead.ZhuangtaiZ)
  const ownerId = String(lead.FuzeRID || '').trim()
  const userId = String(currentUserId || '').trim()
  const assigned = Boolean(ownerId || String(lead.FuzeR || '').trim())
  const converted = Boolean(lead.KehuID || lead.ZhuanhuanSJ || lead.Zhuangtai === '已转客户' ||
    statusCode === 3 || statusCode === 9)
  const pending = !converted && (statusCode === 1 || statusCode === 2)

  return {
    status: converted ? '已转客户' : pending && assigned ? '待转客户' : lead.Zhuangtai || '',
    canClaim: Boolean(userId && isInternal && pending && statusCode === 1 && !assigned),
    canConvert: Boolean(userId && pending && ownerId === userId)
  }
}
