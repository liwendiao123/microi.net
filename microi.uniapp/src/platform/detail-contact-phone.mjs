function object(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return {} }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function flag(value, fallback = true) {
  return value === undefined ? fallback : [true, 1, '1', 'true'].includes(value)
}

function fieldName(value) {
  const name = typeof value === 'string' ? value.trim() : ''
  return name.length <= 100 && !['__proto__', 'constructor', 'prototype'].includes(name.toLowerCase()) ? name : ''
}

// 这是标准详情的局部展示配置，与自定义表单开关独立；未配置时不产生任何字段替换。
export function readDetailPhoneBindings(viewSchema) {
  return readPhoneBindings(viewSchema, 'MobileDetail')
}

// 场景显式分开，详情配置不会隐式改变列表，旧调用保留原语义。
export function readPhoneBindings(viewSchema, scene) {
  if (!['MobileDetail', 'MobileCard'].includes(scene)) return []
  const source = object(object(viewSchema)[scene]).PhoneBindings
  if (!Array.isArray(source)) return []
  const bindings = source.slice(0, 50).filter(item => item && flag(item.Enabled)).map(item => ({
    PersonField: fieldName(item.PersonField), PhoneField: fieldName(item.PhoneField),
    ShowNumber: flag(item.ShowNumber), EnableDial: flag(item.EnableDial), HidePhoneRow: flag(item.HidePhoneRow)
  })).filter(item => item.PersonField && item.PhoneField &&
    item.PersonField.toLowerCase() !== item.PhoneField.toLowerCase() && (item.ShowNumber || item.EnableDial))
  const counts = new Map()
  bindings.forEach(item => [item.PersonField, item.PhoneField].forEach(name => {
    const key = name.toLowerCase()
    counts.set(key, (counts.get(key) || 0) + 1)
  }))
  // 重复/交叉绑定无法确定字段归属，整组回退原行，不猜测电话应显示在哪个人后。
  return bindings.filter(item => [item.PersonField, item.PhoneField].every(name => counts.get(name.toLowerCase()) === 1))
}

export function detailDialNumber(value) {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
  if (!/^\+?[\d\s().-]+$/.test(text)) return ''
  const normalized = text.replace(/[\s().-]/g, '')
  return /^\+?\d{3,20}$/.test(normalized) ? normalized : ''
}

export function composeDetailPhoneRows(rows, bindings = [], form = {}) {
  if (!bindings.length) return rows
  const visible = new Map(rows.map(row => [String(row.name).toLowerCase(), row]))
  const contacts = new Map()
  const consumed = new Set()
  bindings.forEach(binding => {
    const person = visible.get(binding.PersonField.toLowerCase())
    const phone = visible.get(binding.PhoneField.toLowerCase())
    // 只组合当前分组已通过原有显隐/权限过滤的两个字段。缺列不视为已知空值，更不额外取原文。
    if (!person || !phone || person.nativeField?.visible === false || phone.nativeField?.visible === false ||
      !Object.prototype.hasOwnProperty.call(form, phone.name)) return
    const raw = form[phone.name]
    if (raw !== null && raw !== undefined && !['string', 'number'].includes(typeof raw)) return
    const value = raw === null || raw === undefined ? '' : String(raw).trim()
    contacts.set(person.name, {
      value, label: phone.label, phoneField: phone.name, showNumber: binding.ShowNumber,
      dialNumber: binding.EnableDial ? detailDialNumber(value) : ''
    })
    if (binding.HidePhoneRow) consumed.add(phone.name)
  })
  return rows.filter(row => !consumed.has(row.name)).map(row =>
    contacts.has(row.name) ? { ...row, contactPhone: contacts.get(row.name) } : row)
}
