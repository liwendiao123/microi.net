export const paymentFields = { amount: 'ShouhouFY', expectedPaymentDate: 'YujiSKSJ', invoiceDate: 'KaipiaoSJ', paymentReceivedDate: 'ShoukuanDZSJ', result: 'Jieguo', photos: 'JieguoTP', videos: 'ShipinSC' }

export function paymentValues(form) {
  return Object.fromEntries(Object.entries(paymentFields).map(([key, field]) => [field, String(form[key] ?? (['photos', 'videos'].includes(key) ? '[]' : ''))]))
}

export function paymentForm(form, values) {
  const next = { ...form }
  Object.entries(paymentFields).forEach(([key, field]) => { if (Object.hasOwn(values || {}, field)) next[key] = String(values[field] ?? '') })
  return next
}

export function paymentRequestId() {
  return `payment-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
}

export function paymentResultForDisplay(value) {
  if (typeof value !== 'string' || !value.includes('（已由第')) return value

  const headers = [...value.matchAll(/^(\d+)\. \[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}|时间未记录)\] /gm)]
  if (headers[0]?.index !== 0 || headers.some((header, index) => Number(header[1]) !== index + 1)) return value
  const entries = headers.map((header, index) => {
    const body = value.slice(header.index + header[0].length, headers[index + 1]?.index).trimEnd()
    const replacement = /（已由第(\d+)条更正）$/.exec(body)
    const correction = /^更正(?:\[([^\]\r\n]+)\]|原)记录：/.exec(body)
    return {
      time: header[2],
      replacedBy: Number(replacement?.[1]) || 0,
      correction,
      text: body.slice(correction?.[0].length || 0, replacement?.index).trimEnd()
    }
  })
  const owners = new Map()
  for (const [index, entry] of entries.entries()) {
    if (!entry.replacedBy) continue
    const replacement = entries[entry.replacedBy - 1]
    if (entry.replacedBy <= index + 1 || !replacement?.correction ||
      (replacement.correction[1] && replacement.correction[1] !== entry.time) || owners.has(entry.replacedBy)) return value
    owners.set(entry.replacedBy, index)
  }
  if (!owners.size) return value

  const roots = [], result = [], previousByTime = new Map()
  for (const [index, entry] of entries.entries()) {
    if (entry.correction) {
      const owner = owners.get(index + 1) ?? previousByTime.get(entry.correction[1])
      if (owner === undefined || owner === -1) return value
      const root = roots[owner]
      roots.push(root)
      result[root].text = entry.text
    } else {
      roots.push(result.length)
      result.push({ time: entry.time, text: entry.text })
    }
    previousByTime.set(entry.time, previousByTime.has(entry.time) ? -1 : index)
  }
  return result.map((entry, index) => `${index + 1}. [${entry.time}] ${entry.text}`).join('\n')
}
