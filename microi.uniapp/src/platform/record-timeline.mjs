// Read-only records are rendered only through explicitly configured display fields.
const record = value => value && typeof value === 'object' && !Array.isArray(value)
const scalar = value => ['string', 'number', 'boolean'].includes(typeof value) ? String(value).trim() : ''
const own = (value, key) => record(value) && Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined

export function recordTimelineConfig(field) {
  let config = field?.config || field?.Config || {}
  if (typeof config === 'string') {
    try { config = JSON.parse(config) } catch { return null }
  }
  const view = config?.ReadonlyView
  return record(view) && view.Type === 'Timeline' ? view : null
}

export function buildRecordTimeline(value, config = {}) {
  if (value === null || value === undefined || value === '') return { items: [], invalid: false }
  let rows = value
  if (typeof rows === 'string') {
    try { rows = JSON.parse(rows) } catch { return { items: [], invalid: true } }
  }
  if (!Array.isArray(rows)) return { items: [], invalid: true }
  const fields = Array.isArray(config.Fields) ? config.Fields.filter(record) : []
  const items = rows.filter(record).map((row, index) => {
    const title = scalar(own(row, config.TitleField)) || scalar(config.DefaultTitle) || '记录'
    const time = scalar(own(row, config.TimeField))
    const tone = scalar(own(config.ToneMap, title))
    return {
      key: String(index), title, time,
      tone: ['success', 'warning', 'danger', 'info'].includes(tone) ? tone : 'info',
      fields: fields.map(field => ({ label: scalar(field.Label), value: scalar(own(row, field.Name)) })).filter(field => field.value)
    }
  }).filter(item => item.time || item.fields.length || item.title !== '记录')
  // ISO-like timestamps sort without UTC conversion; preserve order for equal/missing times.
  items.sort((a, b) => b.time.localeCompare(a.time))
  return { items, invalid: rows.length > 0 && items.length === 0 }
}
