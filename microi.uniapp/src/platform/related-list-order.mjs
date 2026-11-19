const FIELD_NAME = /^[a-z_][a-z0-9_]*$/i
const direction = value => String(value || '').toUpperCase()

export function relatedListOrder(menu = {}, fields = [], fallback = {}) {
  const raw = menu?.DefaultOrderBy
  let configured = raw
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      configured = JSON.parse(raw)
    } catch {
      configured = []
    }
  }
  const entries = Array.isArray(configured) ? configured : [{ Name: configured, Type: menu?.DefaultOrderByType || 'DESC' }]
  const order = new Map()
  for (const entry of entries) {
    const field = entry?.Name || fields.find(item => item.Id && item.Id === entry?.Id)?.Name
    const type = direction(entry?.Type)
    if (typeof field === 'string' && FIELD_NAME.test(field) && ['ASC', 'DESC'].includes(type)) {
      order.set(field, type)
    }
  }
  if (!order.size) {
    const fallbackField = FIELD_NAME.test(fallback.defaultOrderBy || '') ? fallback.defaultOrderBy : 'CreateTime'
    order.set(fallbackField, direction(fallback.defaultOrderType) === 'ASC' ? 'ASC' : 'DESC')
  }
  const [[field, type]] = order
  // 排序相同的记录也需要固定次序，否则翻页可能漏行或重复。
  if (![...order.keys()].some(name => name.toLowerCase() === 'id')) order.set('Id', type)
  return { _OrderBy: field, _OrderByType: type, _OrderBys: Object.fromEntries(order) }
}
