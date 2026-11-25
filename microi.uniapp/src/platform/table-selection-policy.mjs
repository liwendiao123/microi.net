export function tableSelectionFieldNames(fields) {
  return (Array.isArray(fields) ? fields : [fields])
    .filter(field => typeof field === 'string' && field.trim())
    .map(field => field.trim())
}

export function tableSelectionStatus(row, fields = '') {
  const keys = Object.keys(row || {})
  let missing = false
  for (const field of tableSelectionFieldNames(fields)) {
    const key = keys.includes(field) ? field : keys.find(name => name.toLowerCase() === field.toLowerCase())
    if (!key) {
      missing = true
      continue
    }
    const value = row[key]
    const text = String(value ?? '').trim()
    if (value !== false && text !== '' && text !== '0') return 'occupied'
  }
  // 单独显示状态缺失，既避免误报已占用，也避免缺列时放行选择。
  return missing ? 'unknown' : 'available'
}

export function tableSelectionDisabled(row, fields) {
  return tableSelectionStatus(row, fields) !== 'available'
}
